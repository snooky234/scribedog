/**
 * Recognizing AI-written passages later on, without keeping the passages.
 *
 * When the user accepts AI text, its fingerprints (hashes of overlapping
 * stretches of characters) are remembered. An export asks whether any of them
 * still occurs in the note. Asking the text itself, instead of keeping a flag
 * per note, means an undo, a deletion, a rename or a passage moved to another
 * note needs no bookkeeping.
 *
 * The selection is "winnowing": of every WINDOW_SIZE neighbouring stretches the
 * one with the smallest hash is kept. Any run of GUARANTEED_MATCH_LENGTH
 * characters taken over unchanged is therefore found, while only about a fifth
 * of the hashes is stored.
 *
 * Lengths count letters and digits only. Characters rather than words, because
 * Chinese and Japanese do not separate words.
 */

/** Length of one hashed stretch: nothing shorter than this can ever match. */
const GRAM_LENGTH = 32;
const WINDOW_SIZE = 9;

/** An unchanged run of this many letters and digits is always recognized. */
export const GUARANTEED_MATCH_LENGTH = GRAM_LENGTH + WINDOW_SIZE - 1;

/**
 * Letters and digits only, in one case. Markdown markers, line breaks and
 * typographic variants must not hide a passage: the editor's serializer may
 * write accepted text differently from how the model did. HTML comments go
 * entirely: they hold the app's own markers (reminders) and reach no export.
 */
function normalize(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * 53-bit string hash (cyrb53). 32 bits would be too few: a long note checked
 * against a large vault's fingerprints would match by accident every so often.
 */
function hashGram(text: string, start: number): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let index = start; index < start + GRAM_LENGTH; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function hashGrams(normalized: string): number[] {
  const hashes: number[] = [];

  for (let start = 0; start + GRAM_LENGTH <= normalized.length; start += 1) {
    hashes.push(hashGram(normalized, start));
  }

  return hashes;
}

/**
 * The stretches of `text` that do not occur in `known`. A stretch counts only
 * without the characters it shares with the old wording: a hash that spans the
 * seam between the user's sentence and one changed word would otherwise claim
 * the sentence.
 */
function newRuns(text: string, known: ReadonlySet<number>): string[] {
  const runs: string[] = [];
  let runStart = 0;
  let keptUntil = 0;

  hashGrams(text).forEach((hash, start) => {
    if (!known.has(hash)) {
      return;
    }

    if (start > keptUntil) {
      runs.push(text.slice(runStart, start));
    }

    keptUntil = start + GRAM_LENGTH;
    runStart = keptUntil;
  });

  runs.push(text.slice(runStart));

  return runs;
}

/**
 * The fingerprints to remember for accepted AI text. `previousText` is what the
 * user had before: wording the model merely kept is the user's own, so a small
 * correction in a long passage leaves nothing to remember.
 */
export function fingerprintAiText(aiText: string, previousText = ""): string[] {
  const known = new Set(hashGrams(normalize(previousText)));
  const selected = new Set<number>();

  for (const run of newRuns(normalize(aiText), known)) {
    const hashes = hashGrams(run);

    for (let start = 0; start < hashes.length; start += 1) {
      selected.add(Math.min(...hashes.slice(start, start + WINDOW_SIZE)));

      if (start + WINDOW_SIZE >= hashes.length) {
        break;
      }
    }
  }

  return [...selected].map((hash) => hash.toString(36));
}

/** Whether the text still holds a passage the fingerprints were taken from. */
export function containsAiText(text: string, fingerprints: ReadonlySet<string>): boolean {
  return (
    fingerprints.size > 0 &&
    hashGrams(normalize(text)).some((hash) => fingerprints.has(hash.toString(36)))
  );
}
