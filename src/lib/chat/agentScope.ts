import { getFolderNoteFolderPath, isFolderNotePath } from "@/lib/folderNotes";

import { normalizeVaultPath, vaultPathKey } from "./vaultStaging";

/**
 * How far an assistant reaches beyond the open note (Assistant.noteScope):
 *
 * - "vault": every note the agent's file access and the knowledge base allow.
 * - "folder": when the open note is a folder note, its folder and everything
 *   below it; for any other note only that note itself, never its siblings.
 * - "open": only the note open in the editor.
 *
 * Like toolAccess it only ever subtracts. agentFileAccess stays the consent
 * gate for reading other notes at all; this narrows what is left of it.
 */
export type AssistantNoteScope = "vault" | "folder" | "open";

export const NOTE_SCOPE_VALUES: readonly AssistantNoteScope[] = ["vault", "folder", "open"];

/**
 * The scope resolved for one turn, against the note open when it started.
 * Fixed for the whole turn: opening another note while an answer is coming in
 * must not move the boundary under the model's feet.
 */
export type AgentScope = { kind: "vault" } | { kind: "folder"; folder: string } | { kind: "open" };

export function resolveAgentScope(
  noteScope: AssistantNoteScope,
  openRelativePath: string | null
): AgentScope {
  if (noteScope === "vault") {
    return { kind: "vault" };
  }

  if (noteScope === "folder" && openRelativePath && isFolderNotePath(openRelativePath)) {
    const folder = normalizeVaultPath(getFolderNoteFolderPath(normalizeVaultPath(openRelativePath)));

    // A folder note in the vault root belongs to no folder row (the tree shows
    // it as an ordinary note), so it has no subtree of its own either. Treating
    // the root as its folder would quietly hand out the whole vault.
    if (folder) {
      return { kind: "folder", folder };
    }
  }

  return { kind: "open" };
}

/**
 * Whether a vault-relative path lies inside the scope. Case-insensitive like
 * every other path comparison of the agent, because Windows is. The scope's
 * own folder counts as inside, so create_folder can name a subfolder path that
 * starts there; a note can never equal a folder path anyway.
 *
 * "open" contains nothing: the open note is reached through the passage tools,
 * not through anything that asks this question.
 */
export function isInAgentScope(scope: AgentScope, relativePath: string): boolean {
  if (scope.kind === "vault") {
    return true;
  }

  if (scope.kind === "open") {
    return false;
  }

  const key = vaultPathKey(relativePath);
  const folderKey = vaultPathKey(scope.folder);

  return key === folderKey || key.startsWith(`${folderKey}/`);
}

export function normalizeNoteScope(raw: unknown): AssistantNoteScope {
  return NOTE_SCOPE_VALUES.includes(raw as AssistantNoteScope) ? (raw as AssistantNoteScope) : "vault";
}
