import {
  createDefaultAssistant,
  DEFAULT_ASSISTANT_ID,
  parseAssistantsFile,
  type Assistant
} from "@/lib/chat/assistantModel";

/**
 * Bringing assistants into the open vault from somewhere else: an exported
 * file, the `assistants.json` of another vault, or the list this device kept
 * before assistants moved into the vault. Pure; the dialog reads the source,
 * the store writes the result.
 *
 * An import only ever adds. It never replaces an assistant of the vault, the
 * default included, so nothing the vault already has can be lost by it.
 */

/** Far above any real list of assistants, small enough to stay a settings file. */
export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ASSISTANTS = 200;

export type AssistantImportError = "unreadable" | "tooLarge" | "empty";

export type AssistantImportSource = { ok: true; assistants: Assistant[] } | { ok: false; error: AssistantImportError };

/**
 * The assistants a file offers. Accepts the vault file and the export (the
 * same format), and the device list's shape, which also has an `assistants`
 * array. The default is only offered when it was changed; an untouched one
 * brings nothing the vault does not have.
 */
export function readImportSource(content: string): AssistantImportSource {
  if (content.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: "tooLarge" };
  }

  const parsed = parseAssistantsFile(content);

  if (!parsed) {
    return { ok: false, error: "unreadable" };
  }

  return offeredAssistants(parsed);
}

/** The same rules for a list that is already in memory (the device list). */
export function offeredAssistants(assistants: Assistant[]): AssistantImportSource {
  const offered = assistants.filter(
    (assistant) => assistant.id !== DEFAULT_ASSISTANT_ID || !sameContent(assistant, createDefaultAssistant())
  );

  if (offered.length === 0) {
    return { ok: false, error: "empty" };
  }

  if (offered.length > MAX_IMPORT_ASSISTANTS) {
    return { ok: false, error: "tooLarge" };
  }

  return { ok: true, assistants: offered };
}

/** Whether two assistants are the same apart from their id. */
export function sameContent(left: Assistant, right: Assistant): boolean {
  return (
    left.emoji === right.emoji &&
    left.name === right.name &&
    left.description === right.description &&
    left.instruction === right.instruction &&
    left.toolAccess === right.toolAccess &&
    left.noteScope === right.noteScope
  );
}

export type ImportCandidate = {
  assistant: Assistant;
  /** Already in the vault with the same content: nothing to import. */
  alreadyPresent: boolean;
};

export function planAssistantImport(offered: Assistant[], existing: Assistant[]): ImportCandidate[] {
  return offered.map((assistant) => ({
    assistant,
    alreadyPresent: existing.some(
      (entry) => (entry.id === assistant.id || assistant.id === DEFAULT_ASSISTANT_ID) && sameContent(entry, assistant)
    )
  }));
}

function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) {
    return name;
  }

  for (let counter = 2; ; counter += 1) {
    const candidate = `${name} (${counter})`;

    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

/**
 * The assistants to add for the chosen ones. An id the vault does not have
 * yet is kept, so importing the same file again finds them as already there;
 * a taken id (another assistant under it) and the default get a new one. The
 * default arrives as an ordinary assistant under `defaultName`, because the
 * vault's own default is never replaced. A name already used in the vault
 * gets a number.
 */
export function buildImportedAssistants(
  chosen: Assistant[],
  existing: Assistant[],
  options: { defaultName: string; createId: () => string }
): Assistant[] {
  const takenIds = new Set(existing.map((assistant) => assistant.id));
  const takenNames = new Set(existing.map((assistant) => assistant.name).filter(Boolean));
  const result: Assistant[] = [];

  for (const assistant of chosen) {
    const isDefault = assistant.id === DEFAULT_ASSISTANT_ID;
    const id = isDefault || takenIds.has(assistant.id) ? options.createId() : assistant.id;
    const name = uniqueName((isDefault && !assistant.name ? options.defaultName : assistant.name) || options.defaultName, takenNames);

    takenIds.add(id);
    takenNames.add(name);
    result.push({ ...assistant, id, name });
  }

  return result;
}

/** A file name for the export. */
export function assistantsExportFileName(vaultName: string): string {
  const slug = vaultName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug ? `scribedog-assistants-${slug}.json` : "scribedog-assistants.json";
}
