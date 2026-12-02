// Where the reader was in each note (issue #94): the scroll offset and the
// selection, so opening a note again continues where it was left instead of
// at the top, also after a restart.
//
// Kept in localStorage, not in the vault: the place in a note belongs to this
// machine, not to the note (another device has another window height), and a
// file in the vault would mean a write on every switch, a request in a server
// vault and noise in a synced folder. The editor is remounted per file
// (key={selectedFilePath}), so this lives outside the component. Keys are the
// absolute paths the app store uses, remote roots included, so notes of
// different vaults never share an entry.

import type { TableWidth } from "@/lib/fonts";

export type ViewState = {
  scrollTop: number;
  /** Selection as ProseMirror positions; clamped against the document on restore. */
  anchor: number;
  head: number;
  /** Folded headings (headingFold.ts foldKeys); absent when none are folded. */
  folded?: string[];
  /** Tables with a width of their own (tableWidthOverride.ts keys); absent when none. */
  tableWidths?: [string, TableWidth][];
};

/** More than any note has headings worth folding; guards against a hand-edited store. */
const FOLDED_LIMIT = 500;

/** The same guard for tables with a width of their own. */
const TABLE_WIDTHS_LIMIT = 500;

/** Across all vaults; the note least recently looked at drops out beyond it. */
export const VIEW_MEMORY_LIMIT = 200;

export const VIEW_MEMORY_STORAGE_KEY = "scribedog-view-memory";

// Scrolling reports dozens of offsets a second; the stored copy only needs
// the one the reader stopped at.
const PERSIST_DELAY_MS = 500;

type StoredViewMemory = { version: 1; entries: [string, ViewState][] };

// A Map keeps insertion order, so re-inserting on every write makes the first
// key the least recently used one.
let memory: Map<string, ViewState> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isTableWidthEntry(value: unknown): value is [string, TableWidth] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "string" &&
    (value[1] === "full" || value[1] === "content")
  );
}

function isPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Strict on purpose: whatever is in localStorage may come from an older build or a hand edit. */
export function parseViewMemory(raw: string | null): Map<string, ViewState> {
  const result = new Map<string, ViewState>();

  if (!raw) {
    return result;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return result;
  }

  const entries = (parsed as { version?: unknown; entries?: unknown } | null)?.entries;

  if ((parsed as { version?: unknown } | null)?.version !== 1 || !Array.isArray(entries)) {
    return result;
  }

  for (const entry of entries.slice(-VIEW_MEMORY_LIMIT)) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || entry[0] === "") {
      continue;
    }

    const state = entry[1] as Partial<ViewState> | null;

    if (state && isPosition(state.scrollTop) && isPosition(state.anchor) && isPosition(state.head)) {
      const next: ViewState = { scrollTop: state.scrollTop, anchor: state.anchor, head: state.head };
      const folded = Array.isArray(state.folded)
        ? state.folded.filter((key): key is string => typeof key === "string").slice(0, FOLDED_LIMIT)
        : [];

      if (folded.length > 0) {
        next.folded = folded;
      }

      const tableWidths = Array.isArray(state.tableWidths)
        ? state.tableWidths.filter(isTableWidthEntry).slice(0, TABLE_WIDTHS_LIMIT)
        : [];

      if (tableWidths.length > 0) {
        next.tableWidths = tableWidths;
      }

      result.delete(entry[0]);
      result.set(entry[0], next);
    }
  }

  return result;
}

function getMemory(): Map<string, ViewState> {
  if (!memory) {
    let raw: string | null = null;

    try {
      raw = getStorage()?.getItem(VIEW_MEMORY_STORAGE_KEY) ?? null;
    } catch {
      raw = null;
    }

    memory = parseViewMemory(raw);
  }

  return memory;
}

/** Writes the pending state now; also called when the window goes away. */
export function flushViewMemory(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  if (!memory) {
    return;
  }

  const stored: StoredViewMemory = { version: 1, entries: [...memory.entries()] };

  try {
    getStorage()?.setItem(VIEW_MEMORY_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // A full or unavailable localStorage costs the remembered places, nothing else.
  }
}

function schedulePersist(): void {
  if (persistTimer === null) {
    persistTimer = setTimeout(flushViewMemory, PERSIST_DELAY_MS);
  }
}

export function rememberView(filePath: string, state: ViewState): void {
  const entries = getMemory();

  entries.delete(filePath);
  entries.set(filePath, state);

  while (entries.size > VIEW_MEMORY_LIMIT) {
    const oldest = entries.keys().next().value;

    if (oldest === undefined) {
      break;
    }

    entries.delete(oldest);
  }

  schedulePersist();
}

function previousOrStart(filePath: string): ViewState {
  return getMemory().get(filePath) ?? { scrollTop: 0, anchor: 0, head: 0 };
}

/** Only the scroll offset changed; a note without an entry starts one at the document start. */
export function rememberScroll(filePath: string, scrollTop: number): void {
  rememberView(filePath, { ...previousOrStart(filePath), scrollTop });
}

/** Only the selection changed. */
export function rememberSelection(filePath: string, anchor: number, head: number): void {
  rememberView(filePath, { ...previousOrStart(filePath), anchor, head });
}

/** Only the folded headings changed. */
export function rememberFolded(filePath: string, folded: string[]): void {
  const next: ViewState = { ...previousOrStart(filePath) };
  delete next.folded;

  if (folded.length > 0) {
    next.folded = folded.slice(0, FOLDED_LIMIT);
  }

  rememberView(filePath, next);
}

/** Only the tables' own widths changed. */
export function rememberTableWidths(filePath: string, tableWidths: [string, TableWidth][]): void {
  const next: ViewState = { ...previousOrStart(filePath) };
  delete next.tableWidths;

  if (tableWidths.length > 0) {
    next.tableWidths = tableWidths.slice(0, TABLE_WIDTHS_LIMIT);
  }

  rememberView(filePath, next);
}

export function recallView(filePath: string): ViewState | null {
  return getMemory().get(filePath) ?? null;
}

export function forgetView(filePath: string): void {
  if (getMemory().delete(filePath)) {
    schedulePersist();
  }
}

/** A renamed or moved note keeps its place. */
export function moveView(fromPath: string, toPath: string): void {
  const state = getMemory().get(fromPath);

  if (!state || fromPath === toPath) {
    return;
  }

  getMemory().delete(fromPath);
  rememberView(toPath, state);
}

/** Clamps a remembered selection into a document of the given size (the file may have changed meanwhile). */
export function clampSelection(state: ViewState, docSize: number): { anchor: number; head: number } {
  const clamp = (pos: number) => Math.max(0, Math.min(pos, docSize));

  return { anchor: clamp(state.anchor), head: clamp(state.head) };
}

if (typeof window !== "undefined") {
  // The debounce must not cost the last place when the window closes.
  window.addEventListener("pagehide", flushViewMemory);
  window.addEventListener("beforeunload", flushViewMemory);
}

/** Tests only: drops the in-memory copy so the next access reads storage again. */
export function resetViewMemory(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  memory = null;
}
