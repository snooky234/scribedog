import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// Writes back the source text of every top-level block the user has not
// touched, so saving a note changes only the blocks that were edited.
//
// The editor reads Markdown into a document and writes a document back as
// Markdown, and the same document can be written in many ways: "*" or "-"
// bullets, "|---|" or "| --- |" under a table header, "__bold__" or
// "**bold**", reference or inline links. Writing every block in the editor's
// own form turned the first keystroke in a file written elsewhere into a diff
// across the whole file, which buries the one change in a git history.
//
// How it stays safe:
//
// - A block's source text is only remembered when it provably stands for the
//   block: either it is exactly what the serializer would write for it, or it
//   parses on its own back into an equal node (`node.eq`). Anything else is
//   written in the editor's form, as before.
// - It is remembered per node *object*. ProseMirror keeps every node an edit
//   does not touch as the same object, so a block still found in the map is
//   unchanged by definition; an edited block is a new object and is written
//   in the editor's form. No diffing on every keystroke.
// - Where a remembered block meets one written in the editor's form, the two
//   could read as one block again (two lists in a row, indented code after a
//   list). Such a pair is written in the editor's form together, whose
//   serializer knows how to keep them apart.
// - Reference definitions ("[1]: https://...") are no blocks of their own.
//   They stay where they were while the blocks around them are unchanged and
//   move to the end of the note otherwise, so a kept "[text][1]" never loses
//   its target.

export type SourceRecord = {
  /** Source text index of each remembered top-level node. */
  entries: WeakMap<ProseMirrorNode, number>;
  /** Source text of each top-level block, without trailing blank lines. */
  segments: string[];
  /**
   * The lines between the blocks: gaps[i] lies before segment i, gaps[n]
   * after the last one. Blank lines, and reference definitions, which no
   * block owns.
   */
  gaps: string[][];
};

export type SourceDeps = {
  /** Line ranges [start, end) of the top-level blocks, or null when unknown. */
  blockRanges: (source: string) => Array<[number, number]> | null;
  /** The document a piece of Markdown parses into. */
  parse: (markdown: string) => ProseMirrorNode;
  /** The editor's own Markdown for a run of top-level nodes. */
  serializeNodes: (nodes: ProseMirrorNode[]) => string;
};

/** Above this many blocks, a note is written in the editor's form only. */
export const MAX_PRESERVED_BLOCKS = 5000;

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

const isBlank = (line: string) => line.trim().length === 0;

function trimTrailingNewlines(text: string): string {
  return text.replace(/\n+$/, "");
}

/** The non-blank part of a gap: the reference definitions it holds, if any. */
function gapContent(lines: string[]): string {
  let start = 0;
  let end = lines.length;

  while (start < end && isBlank(lines[start])) start += 1;
  while (end > start && isBlank(lines[end - 1])) end -= 1;

  return lines.slice(start, end).join("\n");
}

/** Whether the document ends in the empty paragraph the editor appends itself. */
function hasTrailingEmptyParagraph(doc: ProseMirrorNode): boolean {
  const last = doc.lastChild;
  return last !== null && last.type.name === "paragraph" && last.content.size === 0;
}

/**
 * Remembers the source text of each top-level block of `doc`, which was just
 * parsed from `source`. Null when the source cannot be matched to the blocks
 * one to one; the note is then written in the editor's form, as before.
 */
export function captureSource(doc: ProseMirrorNode, source: string, deps: SourceDeps): SourceRecord | null {
  const text = source.replace(/\r\n/g, "\n");

  if (text.includes("\r")) {
    return null;
  }

  const ranges = deps.blockRanges(text);

  if (!ranges || ranges.length === 0 || ranges.length > MAX_PRESERVED_BLOCKS) {
    return null;
  }

  const blockCount = doc.childCount;

  if (blockCount !== ranges.length && !(blockCount === ranges.length + 1 && hasTrailingEmptyParagraph(doc))) {
    return null;
  }

  const lines = text.split("\n");
  const segments: string[] = [];
  const gaps: string[][] = [];
  let previousEnd = 0;

  for (const [start, rangeEnd] of ranges) {
    if (start < previousEnd || rangeEnd > lines.length || rangeEnd <= start) {
      return null;
    }

    let end = rangeEnd;

    while (end > start + 1 && isBlank(lines[end - 1])) {
      end -= 1;
    }

    gaps.push(lines.slice(previousEnd, start));
    segments.push(lines.slice(start, end).join("\n"));
    previousEnd = end;
  }

  gaps.push(lines.slice(previousEnd));

  const entries = new WeakMap<ProseMirrorNode, number>();
  const toVerify: number[] = [];

  // Most blocks are already in the editor's form: nothing to prove there.
  segments.forEach((segment, index) => {
    const node = doc.child(index);

    if (trimTrailingNewlines(deps.serializeNodes([node])) === segment) {
      entries.set(node, index);
    } else {
      toVerify.push(index);
    }
  });

  if (toVerify.length > 0) {
    // Blocks are parsed with every reference definition of the note, so a
    // "[text][1]" in them still resolves to the link it stands for.
    const definitions = gaps.map(gapContent).filter((content) => content.length > 0).join("\n\n");

    for (const index of verifySegments(toVerify, segments, doc, definitions, deps)) {
      entries.set(doc.child(index), index);
    }
  }

  return { entries, segments, gaps };
}

// A paragraph no note contains, between the blocks of the batch parse.
const SPLIT_MARKER = "scribedogsourcesplit7f3a9c";

/**
 * The indices whose segment parses back into the node at that index. One
 * parse for all of them, with a marker paragraph between the blocks: a parse
 * runs markdown-it, every extension and a DOM, and one per block made a long
 * note slow to open. When the markers do not come back one between each
 * block (an unclosed fence or HTML block swallowed one), each block is
 * parsed on its own instead.
 */
function verifySegments(
  indices: number[],
  segments: string[],
  doc: ProseMirrorNode,
  definitions: string,
  deps: SourceDeps
): number[] {
  const matches = (index: number, parsed: ProseMirrorNode[]) => parsed.length === 1 && parsed[0].eq(doc.child(index));
  const withDefinitions = (markdown: string) => (definitions ? `${markdown}\n\n${definitions}` : markdown);

  if (indices.length > 1) {
    try {
      const batch = deps.parse(withDefinitions(indices.map((index) => segments[index]).join(`\n\n${SPLIT_MARKER}\n\n`)));
      const groups: ProseMirrorNode[][] = [[]];

      batch.forEach((node) => {
        if (node.type.name === "paragraph" && node.textContent === SPLIT_MARKER) {
          groups.push([]);
        } else {
          groups[groups.length - 1].push(node);
        }
      });

      if (groups.length === indices.length) {
        return indices.filter((index, position) => matches(index, groups[position]));
      }
    } catch {
      // Falls through to one parse per block.
    }
  }

  return indices.filter((index) => {
    try {
      const parsed = deps.parse(withDefinitions(segments[index]));
      const nodes: ProseMirrorNode[] = [];
      parsed.forEach((node) => nodes.push(node));
      return matches(index, nodes);
    } catch {
      // Not remembered: the block is written in the editor's form.
      return false;
    }
  });
}

type Item = { node: ProseMirrorNode; index: number };

/**
 * Whether writing `before` and `after` with a blank line between them could
 * read back as something else. Only pairs that were not next to each other in
 * the source are asked: there the source itself is the proof.
 */
function riskySeam(before: Item, after: Item, record: SourceRecord): boolean {
  const beforeList = LIST_TYPES.has(before.node.type.name);
  const afterList = LIST_TYPES.has(after.node.type.name);

  if (beforeList && afterList) {
    return true;
  }

  // An indented line right after a list continues the list.
  return beforeList && after.index >= 0 && /^[ \t]/.test(record.segments[after.index]);
}

/**
 * The Markdown of `doc`: remembered blocks in their source text, everything
 * else in the editor's form.
 */
export function serializePreserving(
  doc: ProseMirrorNode,
  record: SourceRecord,
  serializeNodes: (nodes: ProseMirrorNode[]) => string
): string {
  const items: Item[] = [];

  doc.forEach((node) => {
    items.push({ node, index: record.entries.get(node) ?? -1 });
  });

  // The editor's trailing paragraph is no block of the note.
  if (items.length > 0 && items[items.length - 1].index < 0 && hasTrailingEmptyParagraph(doc)) {
    items.pop();
  }

  const adjacent = (a: Item, b: Item) => a.index >= 0 && b.index === a.index + 1;

  // Remembered blocks at a seam that could merge are written in the editor's
  // form; that can create a new seam, hence the loop.
  let changed = true;

  while (changed) {
    changed = false;

    for (let i = 1; i < items.length; i += 1) {
      const before = items[i - 1];
      const after = items[i];

      if (adjacent(before, after) || (before.index < 0 && after.index < 0)) {
        continue;
      }

      if (riskySeam(before, after, record)) {
        if (before.index >= 0) before.index = -1;
        if (after.index >= 0) after.index = -1;
        changed = true;
      }
    }
  }

  const usedGaps = new Set<number>();
  let out = "";
  let previous: Item | null = null;
  let run: ProseMirrorNode[] = [];

  const append = (piece: string, item: Item) => {
    if (previous === null) {
      if (item.index === 0) {
        usedGaps.add(0);
        out += record.gaps[0].map((line) => `${line}\n`).join("");
      }
    } else if (adjacent(previous, item)) {
      usedGaps.add(item.index);
      out += `\n${record.gaps[item.index].map((line) => `${line}\n`).join("")}`;
    } else {
      out += "\n\n";
    }

    out += piece;
    previous = item;
  };

  const flushRun = () => {
    if (run.length === 0) {
      return;
    }

    const nodes = run;
    run = [];
    append(trimTrailingNewlines(serializeNodes(nodes)), { node: nodes[nodes.length - 1], index: -1 });
  };

  for (const item of items) {
    if (item.index < 0) {
      run.push(item.node);
      continue;
    }

    flushRun();
    append(record.segments[item.index], item);
  }

  flushRun();

  const lastGap = record.segments.length;
  const last = previous as Item | null;

  if (last !== null && last.index === lastGap - 1) {
    usedGaps.add(lastGap);
    const content = gapContent(record.gaps[lastGap]);

    if (content.length > 0) {
      // The lines between the block and the definitions stay as they were.
      const lines = record.gaps[lastGap];
      let end = lines.length;
      while (end > 0 && isBlank(lines[end - 1])) end -= 1;
      out += `\n${lines.slice(0, end).join("\n")}`;
    }
  }

  // Definitions whose neighbours changed move to the end, so no kept block
  // loses the target of a reference link.
  record.gaps.forEach((lines, index) => {
    if (usedGaps.has(index)) {
      return;
    }

    const content = gapContent(lines);

    if (content.length > 0) {
      out += out.length > 0 ? `\n\n${content}` : content;
    }
  });

  return out;
}
