/**
 * Reading part of a note for read_file: one section by its heading, or a
 * range of lines. Pure string work, so the rules about where a section ends
 * and where a long read is cut are testable without a vault.
 *
 * Exists because a whole-file read is capped (a long note handed back whole
 * would eat the context window): without a way to ask for the rest, whatever
 * sits after the cap is out of the agent's reach, and a literal search only
 * finds it when the model already knows the wording.
 */

export type OutlineHeading = { level: number; title: string; line: number };

// Headings straight off the markdown. The knowledge base's own heading trails
// are built in the Rust index (src-tauri), which the frontend cannot call into
// for a single file — and a fenced-code-aware "# " scan is short enough that
// reaching across that boundary would cost more than it saves.
export function outlineOf(content: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  let inFence = false;

  content.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }

    if (inFence) {
      return;
    }

    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);

    if (match) {
      headings.push({ level: match[1].length, title: match[2].trim(), line: index + 1 });
    }
  });

  return headings;
}

/** "Kunde A > Entscheidungen": the same spelling read_note's sections use. */
export const SECTION_SEPARATOR = " > ";

function headingKey(text: string): string {
  return text.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Every heading with the titles of the headings it sits under. */
function headingTrails(headings: OutlineHeading[]): { heading: OutlineHeading; trail: string[] }[] {
  const stack: OutlineHeading[] = [];

  return headings.map((heading) => {
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
      stack.pop();
    }

    stack.push(heading);

    return { heading, trail: stack.map((entry) => entry.title) };
  });
}

export type SectionLookup =
  | { kind: "found"; startLine: number; endLine: number; trail: string; occurrences: number }
  | { kind: "missing"; headings: OutlineHeading[] };

/**
 * The lines of one section: from its heading to the line before the next
 * heading of the same or a higher level, subsections included.
 *
 * `section` is a heading title or a trail of them ("Kunde A > Entscheidungen"),
 * compared without case, extra spaces or leading #'s, because a model copies
 * them out of get_outline. A trail matches when it ends a heading's own trail,
 * so the bare title is enough unless it occurs twice. Failing that, a title
 * that merely contains the text is accepted when it is the only one: models
 * shorten long headings, and refusing a unique match sends them into a retry.
 */
export function findSection(content: string, section: string): SectionLookup {
  const headings = outlineOf(content);
  const wanted = section.split(">").map(headingKey).filter(Boolean);

  if (wanted.length === 0) {
    return { kind: "missing", headings };
  }

  const trails = headingTrails(headings);
  const exact = trails.filter(({ trail }) => {
    if (trail.length < wanted.length) {
      return false;
    }

    const tail = trail.slice(trail.length - wanted.length).map(headingKey);

    return tail.every((title, index) => title === wanted[index]);
  });
  const last = wanted[wanted.length - 1];
  const partial = trails.filter(({ heading }) => headingKey(heading.title).includes(last));
  const matches = exact.length > 0 ? exact : partial.length === 1 ? partial : [];

  if (matches.length === 0) {
    return { kind: "missing", headings };
  }

  const { heading, trail } = matches[0];
  const next = headings.find((other) => other.line > heading.line && other.level <= heading.level);
  const lineCount = content.split(/\r?\n/).length;

  return {
    kind: "found",
    startLine: heading.line,
    endLine: next ? next.line - 1 : lineCount,
    trail: trail.join(SECTION_SEPARATOR),
    occurrences: matches.length
  };
}

/**
 * The last line of `from..to` (1-based, inclusive) that still fits into
 * `maxChars`, so a capped read ends at a line break and the next one can
 * start exactly where it stopped. Always at least `from`: a single line
 * longer than the cap is handed back whole rather than not at all.
 */
export function lastLineWithin(lines: string[], from: number, to: number, maxChars: number): number {
  let used = 0;

  for (let line = from; line <= to; line += 1) {
    used += lines[line - 1].length + 1;

    if (used > maxChars && line > from) {
      return line - 1;
    }
  }

  return to;
}

/** A line number a model passed, as a number or a string; null when absent or unusable. */
export function parseLineArgument(raw: unknown): number | null {
  const value = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);

  return Number.isFinite(value) ? Math.trunc(value) : null;
}
