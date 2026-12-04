// Pure text helpers between the VS Code document and the editor's markdown.
// The editor always works with LF and without a final newline policy of its
// own; the document keeps whatever convention the file already had.

export type DocumentConventions = {
  crlf: boolean;
  finalNewline: boolean;
};

export function conventionsOf(documentText: string, crlf: boolean): DocumentConventions {
  return { crlf, finalNewline: documentText.length === 0 || documentText.endsWith("\n") };
}

/** Document text as the editor wants it: LF only. */
export function fromDocumentText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/**
 * Editor markdown as the document should hold it. The final newline and the
 * line endings follow the file, not the serializer: tiptap-markdown writes no
 * final newline, and a file that had one would otherwise show
 * "\ No newline at end of file" in every git diff after the first edit.
 */
export function toDocumentText(editorText: string, conventions: DocumentConventions): string {
  let text = editorText;

  if (conventions.finalNewline && text.length > 0 && !text.endsWith("\n")) {
    text += "\n";
  }

  return conventions.crlf ? text.replace(/\n/g, "\r\n") : text;
}

export type TextReplacement = {
  /** Offsets into the old text. */
  start: number;
  end: number;
  text: string;
};

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * The smallest single replacement that turns `before` into `after`: common
 * prefix and suffix stay, the middle is replaced. One range is enough for a
 * keystroke and keeps VS Code's undo, its dirty diff and the git gutter
 * pointed at the place that actually changed.
 *
 * The cut never falls inside a surrogate pair or a CRLF, so the offsets are
 * always valid positions in the document.
 */
export function minimalReplacement(before: string, after: string): TextReplacement | null {
  if (before === after) {
    return null;
  }

  const maxPrefix = Math.min(before.length, after.length);
  let prefix = 0;

  while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) {
    prefix += 1;
  }

  while (
    prefix > 0 &&
    (isHighSurrogate(before.charCodeAt(prefix - 1)) || (before[prefix - 1] === "\r" && before[prefix] === "\n"))
  ) {
    prefix -= 1;
  }

  const maxSuffix = Math.min(before.length, after.length) - prefix;
  let suffix = 0;

  while (
    suffix < maxSuffix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  while (
    suffix > 0 &&
    (isLowSurrogate(before.charCodeAt(before.length - suffix)) ||
      (before[before.length - suffix] === "\n" && before[before.length - suffix - 1] === "\r"))
  ) {
    suffix -= 1;
  }

  return {
    start: prefix,
    end: before.length - suffix,
    text: after.slice(prefix, after.length - suffix)
  };
}

/**
 * Number of changed lines between two texts, for the status bar: lines only
 * one side has, counted as a multiset (removed vs. added, whichever is
 * larger). Ignores order, which is good enough to say "3 lines" instead of
 * the span between the first and the last difference.
 */
export function countChangedLines(before: string, after: string): number {
  const counts = new Map<string, number>();

  for (const line of fromDocumentText(before).split("\n")) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }

  let added = 0;

  for (const line of fromDocumentText(after).split("\n")) {
    const left = counts.get(line) ?? 0;

    if (left > 0) {
      counts.set(line, left - 1);
    } else {
      added += 1;
    }
  }

  let removed = 0;

  for (const left of counts.values()) {
    removed += left;
  }

  return Math.max(added, removed);
}
