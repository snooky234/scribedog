import { create } from "zustand";

import { DEFAULT_CHAT_ASSISTANT_INSTRUCTION, DEFAULT_REWRITE_INSTRUCTION } from "@/lib/aiClient";
import { normalizeNoteScope, type AssistantNoteScope } from "@/lib/chat/agentScope";

const ASSISTANTS_STORAGE_KEY = "scribedog-assistants";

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

type AssistantsState = {
  assistants: Assistant[];
  selectedAssistantId: string;
  addAssistant: (assistant: Omit<Assistant, "id">) => Assistant;
  updateAssistant: (id: string, patch: Partial<Omit<Assistant, "id">>) => void;
  removeAssistant: (id: string) => void;
  selectAssistant: (id: string) => void;
};

function createDefaultAssistant(): Assistant {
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
  if (!raw || typeof raw.id !== "string" || !raw.id) {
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

// The default assistant always exists and always comes first; anything
// unparseable is dropped rather than surfaced as a broken entry.
function normalizeAssistants(rawList: unknown): Assistant[] {
  const parsed = Array.isArray(rawList)
    ? rawList
        .map((entry) => normalizeAssistant(entry as Partial<Assistant>))
        .filter((entry): entry is Assistant => entry !== null)
    : [];

  const defaultAssistant = migrateDefaultAssistantInstruction(
    parsed.find((assistant) => assistant.id === DEFAULT_ASSISTANT_ID) ?? createDefaultAssistant()
  );
  const customAssistants = parsed.filter((assistant) => assistant.id !== DEFAULT_ASSISTANT_ID);

  return [defaultAssistant, ...customAssistants];
}

type StoredAssistantsState = {
  assistants: Assistant[];
  selectedAssistantId: string;
};

function readStoredState(): StoredAssistantsState {
  const fallback: StoredAssistantsState = {
    assistants: [createDefaultAssistant()],
    selectedAssistantId: DEFAULT_ASSISTANT_ID
  };

  if (typeof window === "undefined") {
    return fallback;
  }

  const storedValue = window.localStorage.getItem(ASSISTANTS_STORAGE_KEY);

  if (!storedValue) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(storedValue) as Partial<StoredAssistantsState>;
    const assistants = normalizeAssistants(parsed.assistants);
    const selectedAssistantId =
      typeof parsed.selectedAssistantId === "string" &&
      assistants.some((assistant) => assistant.id === parsed.selectedAssistantId)
        ? parsed.selectedAssistantId
        : DEFAULT_ASSISTANT_ID;

    return { assistants, selectedAssistantId };
  } catch {
    return fallback;
  }
}

function persistState(state: StoredAssistantsState) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(ASSISTANTS_STORAGE_KEY, JSON.stringify(state));
}

function createAssistantId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `assistant-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const storedState = readStoredState();

export const useAssistantsStore = create<AssistantsState>((set, get) => ({
  assistants: storedState.assistants,
  selectedAssistantId: storedState.selectedAssistantId,
  addAssistant: (assistant) => {
    const newAssistant: Assistant = { ...assistant, id: createAssistantId() };
    const assistants = [...get().assistants, newAssistant];

    persistState({ assistants, selectedAssistantId: get().selectedAssistantId });
    set({ assistants });

    return newAssistant;
  },
  updateAssistant: (id, patch) => {
    const assistants = get().assistants.map((assistant) =>
      assistant.id === id ? { ...assistant, ...patch, id } : assistant
    );

    persistState({ assistants, selectedAssistantId: get().selectedAssistantId });
    set({ assistants });
  },
  removeAssistant: (id) => {
    if (id === DEFAULT_ASSISTANT_ID) {
      return;
    }

    const assistants = get().assistants.filter((assistant) => assistant.id !== id);
    const selectedAssistantId =
      get().selectedAssistantId === id ? DEFAULT_ASSISTANT_ID : get().selectedAssistantId;

    persistState({ assistants, selectedAssistantId });
    set({ assistants, selectedAssistantId });
  },
  selectAssistant: (id) => {
    if (!get().assistants.some((assistant) => assistant.id === id)) {
      return;
    }

    persistState({ assistants: get().assistants, selectedAssistantId: id });
    set({ selectedAssistantId: id });
  }
}));

export function getSelectedAssistant(state: AssistantsState): Assistant {
  return (
    state.assistants.find((assistant) => assistant.id === state.selectedAssistantId) ??
    state.assistants[0]
  );
}

// The default assistant stores an empty name and is rendered with a localized
// label instead, so it follows the UI language. Prefixes the emoji when set.
export function assistantDisplayName(assistant: Assistant, defaultName: string): string {
  const name = assistant.id === DEFAULT_ASSISTANT_ID && !assistant.name ? defaultName : assistant.name;

  return assistant.emoji ? `${assistant.emoji} ${name}` : name;
}
