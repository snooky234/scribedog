import { join } from "@/platform/paths";
import { exists, mkdir, readTextFileVersioned, writeTextFile, writeTextFileIfMatch } from "@/platform/vaultFs";

import {
  applyAssistantChange,
  hasUserAssistants,
  parseAssistantsFile,
  serializeAssistantsFile,
  type Assistant,
  type AssistantChange
} from "@/lib/chat/assistantModel";
import { userMetaDirPath } from "@/lib/userMeta";

/**
 * The chat assistants of one vault, in `assistants.json` in the person's
 * sidecar folder (userMetaDirPath): plain `.scribedog/` in a vault of one, so
 * every device that opens the vault (a server vault from any browser, a synced
 * folder) has the same assistants; `.scribedog/users/<user>/` in a shared
 * vault, so one person's instructions are never another's.
 *
 * Several devices may write the file, so every write is conditional
 * (writeTextFileIfMatch): a write that finds a different file than the one it
 * read lays its change onto that file and tries again, instead of replacing
 * what the other device saved.
 */

const ASSISTANTS_FILE_NAME = "assistants.json";
/** Where a file that is not an assistants file is set aside before it is replaced. */
const DAMAGED_FILE_NAME = "assistants.damaged.json";
/** A conflict means another device just wrote; a handful of rounds is plenty. */
const MAX_WRITE_ATTEMPTS = 5;

async function assistantsFilePath(folderPath: string): Promise<string> {
  return join(await userMetaDirPath(folderPath), ASSISTANTS_FILE_NAME);
}

type FileState =
  | { kind: "missing" }
  | { kind: "ok"; assistants: Assistant[]; version: string }
  | { kind: "damaged"; content: string; version: string };

async function readFileState(filePath: string): Promise<FileState> {
  if (!(await exists(filePath))) {
    return { kind: "missing" };
  }

  const { content, version } = await readTextFileVersioned(filePath);
  const assistants = parseAssistantsFile(content);

  return assistants ? { kind: "ok", assistants, version } : { kind: "damaged", content, version };
}

function stateFromCurrent(current: { content: string; version: string } | null): FileState {
  if (!current) {
    return { kind: "missing" };
  }

  const assistants = parseAssistantsFile(current.content);

  return assistants
    ? { kind: "ok", assistants, version: current.version }
    : { kind: "damaged", content: current.content, version: current.version };
}

async function setDamagedFileAside(folderPath: string, content: string): Promise<void> {
  await writeTextFile(await join(await userMetaDirPath(folderPath), DAMAGED_FILE_NAME), content);
}

/**
 * The assistants of the vault at `folderPath`.
 *
 * A vault without a file takes `deviceAssistants`, the list this device kept
 * before assistants moved into the vault, so nobody loses theirs. When that
 * list holds anything the user made, it is written into the vault right away:
 * that is what lets the next device find it there. A file that another device
 * wrote first, between the check and the write, wins.
 *
 * A file that cannot be parsed is left alone here and answered with the
 * device's list; it is set aside only when an edit has to replace it. Errors
 * of the storage itself (server unreachable) reach the caller.
 */
export async function loadVaultAssistants(folderPath: string, deviceAssistants: Assistant[]): Promise<Assistant[]> {
  const filePath = await assistantsFilePath(folderPath);
  const state = await readFileState(filePath);

  if (state.kind === "ok") {
    return state.assistants;
  }

  if (state.kind === "damaged" || !hasUserAssistants(deviceAssistants)) {
    return deviceAssistants;
  }

  try {
    await mkdir(await userMetaDirPath(folderPath), { recursive: true });
    const result = await writeTextFileIfMatch(filePath, serializeAssistantsFile(deviceAssistants), null);

    if (result.ok) {
      return deviceAssistants;
    }

    const current = stateFromCurrent(result.current);

    return current.kind === "ok" ? current.assistants : deviceAssistants;
  } catch {
    // A vault that cannot be written (read-only folder, no permission) still
    // gets the assistants, for this session.
    return deviceAssistants;
  }
}

/**
 * Writes one change into the vault's file and returns the list as stored.
 * `fallback` is what the change is laid onto when the file holds nothing
 * usable (missing, or not an assistants file): the list as it is in memory.
 */
export async function commitAssistantChange(
  folderPath: string,
  change: AssistantChange,
  fallback: Assistant[]
): Promise<Assistant[]> {
  const filePath = await assistantsFilePath(folderPath);
  await mkdir(await userMetaDirPath(folderPath), { recursive: true });

  let state = await readFileState(filePath);

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    if (state.kind === "damaged") {
      await setDamagedFileAside(folderPath, state.content);
    }

    const base = state.kind === "ok" ? state.assistants : fallback;
    const next = applyAssistantChange(base, change);
    const result = await writeTextFileIfMatch(
      filePath,
      serializeAssistantsFile(next),
      state.kind === "missing" ? null : state.version
    );

    if (result.ok) {
      return next;
    }

    state = stateFromCurrent(result.current);
  }

  throw new Error("The assistants file kept changing while it was being saved.");
}
