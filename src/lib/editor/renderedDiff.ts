import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { collectCompareBlocks, diffBlockKeys, type CompareBlock } from "@/lib/editor/compareNotes";
import { diffLines } from "@/lib/textDiff";

/**
 * A diff of two versions of one note, shown rendered: the old version on the
 * left with what it lost in red, the new one on the right with what it gained
 * in green, the way a code diff tints lines. It runs on rendered blocks
 * (compareNotes.ts), so a "*" bullet that became "-" is not a change; a word
 * made bold is, since the reader sees it.
 *
 * A removed block and an added block of the same kind at the same place in a
 * run of changes, sharing enough of their words, are one block, reworded
 * ("changed"): both get their tint, and inside them the words that differ
 * get a stronger one.
 */
export type RenderedDiffBlockKind = "removed" | "added" | "changed";

export type RenderedDiffBlock = { from: number; to: number; kind: RenderedDiffBlockKind; hunk: number };

export type RenderedDiffRange = { from: number; to: number };

/** Where the other side has blocks this side has none of, in front of `pos`. */
export type RenderedDiffGap = { pos: number; hunk: number };

export type RenderedDiffSide = {
  blocks: RenderedDiffBlock[];
  words: RenderedDiffRange[];
  gaps: RenderedDiffGap[];
};

export type RenderedDiff = {
  original: RenderedDiffSide;
  modified: RenderedDiffSide;
  /** Per run of changes, where it starts on each side (a block or a gap). */
  hunks: { original: number; modified: number }[];
  /**
   * Positions that belong together, in document order: equal blocks and the
   * two halves of a changed block. What keeps the two sides scrolled alike.
   */
  anchors: [number, number][];
};

/** Mark names plus the attributes a reader sees (a link's target). */
function markSignature(node: ProseMirrorNode): string {
  return node.marks
    .map((mark) => (typeof mark.attrs.href === "string" ? `${mark.type.name}=${mark.attrs.href}` : mark.type.name))
    .join(",");
}

/**
 * Exact keys: unlike "Open as reference", two versions of one note are
 * compared, so a changed letter case or a word made bold is a change. Block
 * attributes count only where they are visible (heading level, code
 * language, a checked task), since others may be generated per parse.
 */
export function exactBlockKey(node: ProseMirrorNode, parent: ProseMirrorNode | null): string | null | undefined {
  if (node.isTextblock) {
    let body = "";

    node.forEach((child) => {
      if (child.isText) {
        const marks = markSignature(child);
        body += marks ? `\u0001${marks}\u0002${child.text ?? ""}\u0003` : (child.text ?? "");
      } else {
        body += `\u0004${child.type.name}${JSON.stringify(child.attrs)}\u0004`;
      }
    });

    if (!body.trim()) {
      return null;
    }

    const visible = [
      node.attrs.level ?? "",
      node.attrs.language ?? "",
      parent && typeof parent.attrs.checked === "boolean" ? String(parent.attrs.checked) : ""
    ].join("/");

    return `t|${node.type.name}|${visible}|${body}`;
  }

  if (node.isBlock && (node.isAtom || node.isLeaf)) {
    return `a|${node.type.name}|${JSON.stringify(node.attrs)}`;
  }

  return undefined;
}

/** Text with text, a block leaf only with one of the same type. */
function family(key: string): string {
  return key.startsWith("t|") ? "t" : key.split("|", 2).join("|");
}

/** The visible text of a textblock, and the document position of each of its characters. */
function textWithPositions(doc: ProseMirrorNode, block: CompareBlock): { text: string; positions: number[] } {
  const node = doc.nodeAt(block.from);
  let text = "";
  const positions: number[] = [];

  node?.forEach((child, offset) => {
    if (child.isText && child.text) {
      const start = block.from + 1 + offset;

      for (let index = 0; index < child.text.length; index += 1) {
        positions.push(start + index);
      }

      text += child.text;
    }
  });

  return { text, positions };
}

/**
 * The diffs below compare lines; a value that may hold a line break is
 * replaced by an id first, equal values by equal ids.
 */
function interner(): (value: string) => string {
  const ids = new Map<string, string>();

  return (value) => {
    let id = ids.get(value);

    if (id === undefined) {
      id = String(ids.size);
      ids.set(value, id);
    }

    return id;
  };
}

/** Share of words two text blocks must have in common to count as one block, changed. */
const MIN_SIMILARITY = 0.4;
/** Up to this many words a block pairs with its counterpart regardless. */
const SHORT_BLOCK_WORDS = 3;

const TOKEN_PATTERN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

const isSpace = (token: string) => /^\s+$/.test(token);

export function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

/**
 * Which tokens of each side the other side does not have. A space between
 * two changed tokens counts as changed too, so "a b c" → "x y z" is one
 * stretch of tint instead of three.
 */
export function diffTokens(
  oldTokens: readonly string[],
  newTokens: readonly string[]
): { removed: boolean[]; added: boolean[]; similarity: number } {
  // A token may hold a line break (code blocks).
  const idOf = interner();
  const ops = diffLines(oldTokens.map(idOf).join("\n"), newTokens.map(idOf).join("\n"));
  const removed = oldTokens.map(() => false);
  const added = newTokens.map(() => false);

  for (const op of ops) {
    if (op.type === "remove" && op.oldIndex !== null) {
      removed[op.oldIndex] = true;
    } else if (op.type === "add" && op.newIndex !== null) {
      added[op.newIndex] = true;
    }
  }

  const bridge = (tokens: readonly string[], changed: boolean[]) => {
    for (let index = 1; index < tokens.length - 1; index += 1) {
      if (!changed[index] && isSpace(tokens[index]) && changed[index - 1] && changed[index + 1]) {
        changed[index] = true;
      }
    }
  };

  // How much of the words the two share, before the spaces are bridged.
  const kept = oldTokens.filter((token, index) => !isSpace(token) && !removed[index]).length;
  const total = [...oldTokens, ...newTokens].filter((token) => !isSpace(token)).length;
  const similarity = total === 0 ? 1 : (2 * kept) / total;

  bridge(oldTokens, removed);
  bridge(newTokens, added);

  return { removed, added, similarity };
}

/** The document ranges of the changed tokens, adjacent ones merged. */
function changedRanges(tokens: readonly string[], changed: readonly boolean[], positions: readonly number[]): RenderedDiffRange[] {
  const ranges: RenderedDiffRange[] = [];
  let offset = 0;

  tokens.forEach((token, index) => {
    const start = offset;
    offset += token.length;

    if (!changed[index] || token.length === 0) {
      return;
    }

    const from = positions[start];
    const to = positions[offset - 1] + 1;
    const last = ranges[ranges.length - 1];

    if (last && last.to === from) {
      last.to = to;
    } else {
      ranges.push({ from, to });
    }
  });

  return ranges;
}

function wordRanges(
  originalDoc: ProseMirrorNode,
  originalBlock: CompareBlock,
  modifiedDoc: ProseMirrorNode,
  modifiedBlock: CompareBlock
): { original: RenderedDiffRange[]; modified: RenderedDiffRange[]; related: boolean } {
  const before = textWithPositions(originalDoc, originalBlock);
  const after = textWithPositions(modifiedDoc, modifiedBlock);
  const oldTokens = tokenize(before.text);
  const newTokens = tokenize(after.text);
  const { removed, added, similarity } = diffTokens(oldTokens, newTokens);
  const wordCount = (tokens: string[]) => tokens.filter((token) => !isSpace(token)).length;
  // A table cell "300" that became "600" shares no word and is still the
  // same cell, changed.
  const short = Math.max(wordCount(oldTokens), wordCount(newTokens)) <= SHORT_BLOCK_WORDS;

  return {
    original: changedRanges(oldTokens, removed, before.positions),
    modified: changedRanges(newTokens, added, after.positions),
    related: short || similarity >= MIN_SIMILARITY
  };
}

export function computeRenderedDiff(originalDoc: ProseMirrorNode, modifiedDoc: ProseMirrorNode): RenderedDiff {
  const originalBlocks = collectCompareBlocks(originalDoc, exactBlockKey);
  const modifiedBlocks = collectCompareBlocks(modifiedDoc, exactBlockKey);
  const originalKeys = originalBlocks.map((block) => block.key);
  const modifiedKeys = modifiedBlocks.map((block) => block.key);

  // An exact key may hold a line break.
  const idOf = interner();
  const hunks = diffBlockKeys(originalKeys.map(idOf), modifiedKeys.map(idOf));

  const result: RenderedDiff = {
    original: { blocks: [], words: [], gaps: [] },
    modified: { blocks: [], words: [], gaps: [] },
    hunks: [],
    anchors: []
  };

  const endOf = (blocks: CompareBlock[], index: number, doc: ProseMirrorNode) => blocks[index]?.from ?? doc.content.size;
  let originalIndex = 0;
  let modifiedIndex = 0;

  hunks.forEach((hunk, hunkIndex) => {
    // The equal blocks in front of this run.
    while (originalIndex < hunk.refStart) {
      result.anchors.push([originalBlocks[originalIndex].from, modifiedBlocks[modifiedIndex].from]);
      originalIndex += 1;
      modifiedIndex += 1;
    }

    const originalCount = hunk.refEnd - hunk.refStart;
    const modifiedCount = hunk.mainCount;

    for (let offset = 0; offset < Math.max(originalCount, modifiedCount); offset += 1) {
      const before = offset < originalCount ? originalBlocks[hunk.refStart + offset] : undefined;
      const after = offset < modifiedCount ? modifiedBlocks[hunk.mainStart + offset] : undefined;
      const sameFamily = before !== undefined && after !== undefined && family(before.key) === family(after.key);
      const words = sameFamily && before.key.startsWith("t|") ? wordRanges(originalDoc, before, modifiedDoc, after) : null;
      // A paragraph that went and an unrelated one that came are not one
      // paragraph reworded: marking every word of both says nothing.
      const paired = sameFamily && (words === null || words.related);

      if (before) {
        result.original.blocks.push({ from: before.from, to: before.to, kind: paired ? "changed" : "removed", hunk: hunkIndex });
      }

      if (after) {
        result.modified.blocks.push({ from: after.from, to: after.to, kind: paired ? "changed" : "added", hunk: hunkIndex });
      }

      if (paired) {
        result.anchors.push([before.from, after.from]);

        if (words) {
          result.original.words.push(...words.original);
          result.modified.words.push(...words.modified);
        }
      }
    }

    const originalGap = endOf(originalBlocks, hunk.refEnd, originalDoc);
    const modifiedGap = endOf(modifiedBlocks, hunk.mainStart + modifiedCount, modifiedDoc);

    if (originalCount === 0) {
      result.original.gaps.push({ pos: originalGap, hunk: hunkIndex });
    }

    if (modifiedCount === 0) {
      result.modified.gaps.push({ pos: modifiedGap, hunk: hunkIndex });
    }

    result.hunks.push({
      original: originalCount > 0 ? originalBlocks[hunk.refStart].from : originalGap,
      modified: modifiedCount > 0 ? modifiedBlocks[hunk.mainStart].from : modifiedGap
    });

    originalIndex = hunk.refEnd;
    modifiedIndex = hunk.mainStart + modifiedCount;
  });

  while (originalIndex < originalBlocks.length && modifiedIndex < modifiedBlocks.length) {
    result.anchors.push([originalBlocks[originalIndex].from, modifiedBlocks[modifiedIndex].from]);
    originalIndex += 1;
    modifiedIndex += 1;
  }

  return result;
}

/**
 * The pairs of top-level blocks the two sides are lined up at, in document
 * order. Space can only be added between blocks of the document itself: a
 * spacer inside a table cell would stretch the whole row, one inside a list
 * would indent. An anchor inside a list or a table stands for the block it
 * is in, the first one only.
 */
export function topLevelPairs(
  originalDoc: ProseMirrorNode,
  modifiedDoc: ProseMirrorNode,
  anchors: readonly [number, number][]
): [number, number][] {
  const topOf = (doc: ProseMirrorNode, pos: number) => {
    const resolved = doc.resolve(pos);
    return resolved.depth === 0 ? pos : resolved.before(1);
  };
  const pairs: [number, number][] = [];

  for (const [original, modified] of anchors) {
    const pair: [number, number] = [topOf(originalDoc, original), topOf(modifiedDoc, modified)];
    const last = pairs[pairs.length - 1];

    // Each side has to move forward, or the pair would pull a block that is
    // already lined up somewhere else.
    if (!last || (pair[0] > last[0] && pair[1] > last[1])) {
      pairs.push(pair);
    }
  }

  return pairs;
}

/**
 * New heights for the spacers in front of each pair, so that the pair's
 * blocks start at the same height on both sides. `tops` are where the blocks
 * start now (null: not measurable), `heights` the spacers' present heights;
 * the last entry may be the end of the documents. Going down the page, each
 * spacer moves everything below it, which the running offsets account for.
 * A side that is too low first gives back space of its own before the other
 * side gets more, so the spacers stay as small as the alignment allows.
 */
export function alignSpacers(
  tops: readonly [number | null, number | null][],
  heights: readonly [number, number][]
): [number, number][] {
  const next = heights.map(([original, modified]) => [original, modified] as [number, number]);
  let originalShift = 0;
  let modifiedShift = 0;

  tops.forEach(([originalTop, modifiedTop], index) => {
    if (originalTop === null || modifiedTop === null) {
      return;
    }

    const difference = modifiedTop + modifiedShift - (originalTop + originalShift);

    if (Math.abs(difference) < 0.5) {
      return;
    }

    // The side that sits higher has to come down.
    const [low, high] = difference > 0 ? [1, 0] : [0, 1];
    const amount = Math.abs(difference);
    const giveBack = Math.min(next[index][low], amount);

    next[index][low] -= giveBack;
    next[index][high] += amount - giveBack;

    if (difference > 0) {
      modifiedShift -= giveBack;
      originalShift += amount - giveBack;
    } else {
      originalShift -= giveBack;
      modifiedShift += amount - giveBack;
    }
  });

  return next;
}
