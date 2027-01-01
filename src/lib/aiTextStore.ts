import { join } from "@/platform/paths";
import { getVaultStorage } from "@/platform";
import type { VaultStorage } from "@/platform/types";

import { containsAiText, fingerprintAiText } from "@/lib/aiProvenance";
import { VAULT_META_DIR_NAME } from "@/lib/vaultPaths";

/**
 * The fingerprints of accepted AI text (lib/aiProvenance.ts) in the open vault,
 * kept in `.scribedog/ai-text/`.
 *
 * One file per device: each one only ever writes its own, so a synced folder
 * gets no conflicting copies, and an export reads them all. In a shared vault
 * the folder is the common one on purpose, because a note one person wrote with
 * AI may be exported by another.
 */

const AI_TEXT_DIR_NAME = "ai-text";
const DEVICE_ID_STORAGE_KEY = "scribedog-ai-text-device";
const FINGERPRINT_PATTERN = /^[0-9a-z]{1,11}$/;

type OpenVault = {
  folderPath: string;
  // Held from the moment the vault was opened: a write that finishes after the
  // user switched vaults must not land in the next one's storage.
  storage: VaultStorage;
  /** Accepted in this session, so known to an export before the write is done. */
  recorded: Set<string>;
  writes: Promise<void>;
};

let vault: OpenVault | null = null;

export function openAiTextVault(folderPath: string | null): void {
  if (vault?.folderPath === folderPath) {
    return;
  }

  vault = folderPath
    ? { folderPath, storage: getVaultStorage(), recorded: new Set(), writes: Promise.resolve() }
    : null;
}

let sessionDeviceId: string | null = null;

function deviceId(): string {
  if (sessionDeviceId) {
    return sessionDeviceId;
  }

  let id = Math.random().toString(36).slice(2, 12).padEnd(10, "0");

  try {
    const stored = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);

    if (stored && /^[0-9a-z]{10}$/.test(stored)) {
      id = stored;
    } else {
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    }
  } catch {
    // Without storage the id lasts for this session, which costs one more file.
  }

  sessionDeviceId = id;

  return id;
}

async function readFingerprints(storage: VaultStorage, filePath: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await storage.readTextFile(filePath)) as { fingerprints?: unknown } | null;
    const entries = parsed?.fingerprints;

    return Array.isArray(entries)
      ? entries.filter((entry): entry is string => typeof entry === "string" && FINGERPRINT_PATTERN.test(entry))
      : [];
  } catch {
    return [];
  }
}

async function writeRecorded({ folderPath, storage, recorded }: OpenVault): Promise<void> {
  const dirPath = await join(folderPath, VAULT_META_DIR_NAME, AI_TEXT_DIR_NAME);
  const filePath = await join(dirPath, `${deviceId()}.json`);
  // Read again each time: a second window on this device writes the same file.
  const known = (await storage.exists(filePath)) ? await readFingerprints(storage, filePath) : [];
  const fingerprints = [...new Set([...known, ...recorded])];

  await storage.mkdir(dirPath, { recursive: true });
  await storage.writeTextFile(filePath, JSON.stringify({ version: 1, fingerprints }));
}

/**
 * Remembers AI text the user took over. `previousText` is the user's own
 * wording it may repeat. Returns at once; a failed write is not worth an error
 * dialog, and the next accepted text writes everything from this session again.
 */
export function recordAiText(aiText: string, previousText: string): void {
  const target = vault;

  if (!target) {
    return;
  }

  const fingerprints = fingerprintAiText(aiText, previousText);

  if (fingerprints.length === 0) {
    return;
  }

  fingerprints.forEach((entry) => target.recorded.add(entry));
  target.writes = target.writes.then(() => writeRecorded(target)).catch(() => undefined);
}

/** Everything known about the open vault, from every device that worked in it. */
async function loadFingerprints(): Promise<ReadonlySet<string>> {
  const source = vault;

  if (!source) {
    return new Set();
  }

  const known = new Set(source.recorded);

  try {
    const dirPath = await join(source.folderPath, VAULT_META_DIR_NAME, AI_TEXT_DIR_NAME);

    if (await source.storage.exists(dirPath)) {
      for (const entry of await source.storage.readDir(dirPath)) {
        if (entry.isFile && entry.name.endsWith(".json")) {
          const filePath = await join(dirPath, entry.name);
          (await readFingerprints(source.storage, filePath)).forEach((item) => known.add(item));
        }
      }
    }
  } catch {
    // What this session recorded still counts; an export never fails over this.
  }

  return known;
}

/** A check for one export run: reads the fingerprints once, then tests any number of notes. */
export async function createAiTextCheck(): Promise<(markdown: string) => boolean> {
  const fingerprints = await loadFingerprints();

  return (markdown) => containsAiText(markdown, fingerprints);
}
