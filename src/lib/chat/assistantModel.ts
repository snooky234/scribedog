import { DEFAULT_CHAT_ASSISTANT_INSTRUCTION, DEFAULT_REWRITE_INSTRUCTION } from "@/lib/aiClient";
import { normalizeNoteScope, type AssistantNoteScope } from "@/lib/chat/agentScope";

/**
 * The chat assistants as data: the type, how a stored list is read back, the
 * vault file's format and how one change is laid onto a list. No IO here;
 * src/lib/chat/assistantsFile.ts reads and writes the file,
 * src/store/useAssistantsStore.ts holds the state.
 */

export const DEFAULT_ASSISTANT_ID = "default";

/**
 * What an assistant may do with the user's notes. "full" is everything the AI
 * settings allow, "read" keeps the reading tools and drops every tool that
 * changes something, "none" drops the tools altogether (a plain conversation).
 */
export type AssistantToolAccess = "full" | "read" | "none";

const TOOL_ACCESS_VALUES: readonly AssistantToolAccess[] = ["full", "read", "none"];

export type Assistant = {
  id: string;
  emoji: string;
  // The default assistant stores an empty name and is rendered with a
  // localized label instead, so it follows the UI language.
  name: string;
  description: string;
  instruction: string;
  // How far this assistant reaches into the user's notes (see
  // AssistantToolAccess). "none" turns it into a plain conversation partner: no
  // agent tools are offered at all, so it can neither read the open note nor
  // reach any other file. "read" lets it read the open note and (with file
  // access on) the rest of the vault, but offers no tool that proposes, writes,
  // renames, deletes or sets a reminder, and those tools refuse at run time as
  // well. The instruction text is not the place for either — a small model
  // routinely ignores "do not change anything", and a prompt was never a
  // boundary in the first place.
  //
  // It only ever takes capabilities away; the global switches in AI settings
  // still gate everything an assistant may do (see useChatStore). What the
  // *user* hands over is untouched: attached files and the selected passage
  // are folded into the request as ordinary context, not fetched through a
  // tool (see src/lib/chat/attachedFiles.ts).
  toolAccess: AssistantToolAccess;
  // Which notes beyond the open one this assistant may reach (see
  // AssistantNoteScope): all of them, the subtree of an open folder note, or
  // none. Ignored for toolAccess "none", which reaches nothing anyway. Narrows
  // what agentFileAccess and the knowledge base allow, never widens it, and is
  // enforced where the tools run (src/lib/chat/agentScope.ts).
  noteScope: AssistantNoteScope;
};

export function createDefaultAssistant(): Assistant {
  return {
    id: DEFAULT_ASSISTANT_ID,
    emoji: "🐾",
    name: "",
    description: "",
    instruction: DEFAULT_CHAT_ASSISTANT_INSTRUCTION,
    toolAccess: "full",
    noteScope: "vault"
  };
}

// Assistants used to also drive "Rewrite with AI" and were seeded from the
// internal rewrite instruction. Now assistants serve only the chat panel, so a
// default assistant still carrying that old rewrite text is silently migrated
// to the new conversational default. Custom assistants are left untouched.
function migrateDefaultAssistantInstruction(assistant: Assistant): Assistant {
  if (
    assistant.id === DEFAULT_ASSISTANT_ID &&
    assistant.instruction.trim() === DEFAULT_REWRITE_INSTRUCTION.trim()
  ) {
    return { ...assistant, instruction: DEFAULT_CHAT_ASSISTANT_INSTRUCTION };
  }

  return assistant;
}

// Opt-in by the exact value, like agentFileAccess: an assistant stored before
// the field existed, or one whose value is unparseable, keeps the tools it has
// always had rather than silently losing them. The one exception is the
// boolean this field replaced: an assistant saved with chatOnly: true was a
// chat-only one and stays that way.
function normalizeToolAccess(raw: { toolAccess?: unknown; chatOnly?: unknown }): AssistantToolAccess {
  if (TOOL_ACCESS_VALUES.includes(raw.toolAccess as AssistantToolAccess)) {
    return raw.toolAccess as AssistantToolAccess;
  }

  return raw.chatOnly === true ? "none" : "full";
}

function normalizeAssistant(raw: (Partial<Assistant> & { chatOnly?: unknown }) | null): Assistant | null {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id) {
    return null;
  }

  return {
    id: raw.id,
    emoji: typeof raw.emoji === "string" ? raw.emoji : "",
    name: typeof raw.name === "string" ? raw.name : "",
    description: typeof raw.description === "string" ? raw.description : "",
    instruction: typeof raw.instruction === "string" ? raw.instruction : "",
    toolAccess: normalizeToolAccess(raw),
    // Missing on everything stored before the field existed; those assistants
    // keep the reach they always had.
    noteScope: normalizeNoteScope(raw.noteScope)
  };
}

/**
 * The default assistant always exists and always comes first; anything
 * unparseable is dropped rather than surfaced as a broken entry, and a second
 * entry with an id already seen is dropped too (a hand-merged file).
 */
export function normalizeAssistants(rawList: unknown): Assistant[] {
  const seen = new Set<string>();
  const parsed = (Array.isArray(rawList) ? rawList : [])
    .map((entry) => normalizeAssistant(entry as Partial<Assistant>))
    .filter((entry): entry is Assistant => {
      if (entry === null || seen.has(entry.id)) {
        return false;
      }

      seen.add(entry.id);
      return true;
    });

  const defaultAssistant = migrateDefaultAssistantInstruction(
    parsed.find((assistant) => assistant.id === DEFAULT_ASSISTANT_ID) ?? createDefaultAssistant()
  );
  const customAssistants = parsed.filter((assistant) => assistant.id !== DEFAULT_ASSISTANT_ID);

  return [defaultAssistant, ...customAssistants];
}

/**
 * Whether a list holds anything a user made: at least one assistant of their
 * own, or a default they changed. Only such a list is written into a vault
 * that has no assistants file yet; an untouched default needs no file.
 */
export function hasUserAssistants(assistants: Assistant[]): boolean {
  const pristine = createDefaultAssistant();

  return assistants.some(
    (assistant) =>
      assistant.id !== DEFAULT_ASSISTANT_ID ||
      assistant.emoji !== pristine.emoji ||
      assistant.name !== pristine.name ||
      assistant.description !== pristine.description ||
      assistant.instruction !== pristine.instruction ||
      assistant.toolAccess !== pristine.toolAccess ||
      assistant.noteScope !== pristine.noteScope
  );
}

/** One edit, in a form that can be laid onto whatever the file holds by then. */
export type AssistantChange =
  | { kind: "upsert"; assistant: Assistant }
  | { kind: "upsertMany"; assistants: Assistant[] }
  | { kind: "remove"; id: string };

/**
 * Lays one change onto a list. Idempotent, so it can be applied to a list
 * that already has it (the in-memory one) and to a fresh copy from the file
 * that another device wrote in the meantime. An update of an assistant that
 * was deleted elsewhere brings it back: losing the edit would be worse.
 */
export function applyAssistantChange(assistants: Assistant[], change: AssistantChange): Assistant[] {
  if (change.kind === "upsertMany") {
    return change.assistants.reduce(
      (list, assistant) => applyAssistantChange(list, { kind: "upsert", assistant }),
      assistants
    );
  }

  if (change.kind === "remove") {
    return change.id === DEFAULT_ASSISTANT_ID
      ? assistants
      : assistants.filter((assistant) => assistant.id !== change.id);
  }

  return assistants.some((assistant) => assistant.id === change.assistant.id)
    ? assistants.map((assistant) => (assistant.id === change.assistant.id ? change.assistant : assistant))
    : [...assistants, change.assistant];
}

/** The vault file: versioned, so a later format can be told apart. */
export type AssistantsFile = { version: 1; assistants: Assistant[] };

export function serializeAssistantsFile(assistants: Assistant[]): string {
  const file: AssistantsFile = { version: 1, assistants };

  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * The list a file holds, or null when it is not an assistants file at all
 * (broken JSON, a different shape). Null is what keeps such a file from being
 * overwritten unseen: the caller sets it aside before writing.
 */
export function parseAssistantsFile(content: string): Assistant[] | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { assistants?: unknown }).assistants)) {
    return null;
  }

  return normalizeAssistants((parsed as { assistants: unknown[] }).assistants);
}
