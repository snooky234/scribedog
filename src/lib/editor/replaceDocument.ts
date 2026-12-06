import { createDocument, type Editor } from "@tiptap/core";

import { captureEditorSource } from "@/lib/editor/extensions/sourcePreservation";

type MarkdownStorage = { markdown?: { parser?: { parse(markdown: string): string } } };

/**
 * Puts new markdown into the editor by replacing only the part that differs,
 * so the caret and the selection stay where they were in the text around it.
 *
 * TipTap's setContent swaps the whole document, which sends the caret to its
 * end. That is fine when a note is opened, and wrong when the new content
 * comes from a merge with someone else's edit while the user is typing: their
 * change two paragraphs further down must not pull the caret away from the
 * sentence being written. ProseMirror maps the selection through a replace of
 * the differing range by itself.
 *
 * Returns false when the markdown cannot be turned into a document here (no
 * markdown parser registered); the caller falls back to setContent.
 */
export function replaceDocumentKeepingSelection(editor: Editor, markdown: string): boolean {
  const replaced = replaceDocumentDiff(editor, markdown);

  // The nodes that stayed may now come from text formatted differently.
  if (replaced) {
    captureEditorSource(editor, markdown);
  }

  return replaced;
}

function replaceDocumentDiff(editor: Editor, markdown: string): boolean {
  const parser = (editor.storage as MarkdownStorage).markdown?.parser;

  if (!parser) {
    return false;
  }

  const nextDoc = createDocument(parser.parse(markdown), editor.schema, editor.options.parseOptions);
  const { doc } = editor.state;
  const start = doc.content.findDiffStart(nextDoc.content);

  if (start === null) {
    return true;
  }

  const end = doc.content.findDiffEnd(nextDoc.content);

  if (!end) {
    return false;
  }

  // Both ends can claim the same characters when the change repeats what is
  // next to it ("aa" -> "aaa"); the end is pushed back past the start then.
  let { a: endA, b: endB } = end;
  const overlap = start - Math.min(endA, endB);

  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }

  // The same meta setContent sets with emitUpdate: false; the store already
  // holds this content, so reporting it back as an edit would be an echo.
  editor.view.dispatch(editor.state.tr.replace(start, endA, nextDoc.slice(start, endB)).setMeta("preventUpdate", true));

  return true;
}

/** Above this many cells the block matching below is not worth its memory. */
const MAX_MATCH_CELLS = 4_000_000;

/**
 * Pairs the top-level blocks of two documents that are equal (longest common
 * subsequence) and returns the runs that differ, as index ranges of both.
 */
export function differingBlockRuns(
  current: Array<{ eq(other: never): boolean }>,
  next: Array<{ eq(other: never): boolean }>
): Array<{ fromA: number; toA: number; fromB: number; toB: number }> | null {
  const n = current.length;
  const m = next.length;

  if ((n + 1) * (m + 1) > MAX_MATCH_CELLS) {
    return null;
  }

  // lengths[i][j]: length of the common subsequence of current[i..] and next[j..].
  const lengths = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[at(i, j)] = current[i].eq(next[j] as never)
        ? lengths[at(i + 1, j + 1)] + 1
        : Math.max(lengths[at(i + 1, j)], lengths[at(i, j + 1)]);
    }
  }

  const runs: Array<{ fromA: number; toA: number; fromB: number; toB: number }> = [];
  let i = 0;
  let j = 0;
  let runA = -1;
  let runB = -1;

  const closeRun = () => {
    if (runA !== -1) {
      runs.push({ fromA: runA, toA: i, fromB: runB, toB: j });
      runA = -1;
      runB = -1;
    }
  };

  while (i < n || j < m) {
    if (i < n && j < m && current[i].eq(next[j] as never)) {
      closeRun();
      i++;
      j++;
      continue;
    }

    if (runA === -1) {
      runA = i;
      runB = j;
    }

    if (j >= m || (i < n && lengths[at(i + 1, j)] >= lengths[at(i, j + 1)])) {
      i++;
    } else {
      j++;
    }
  }

  closeRun();

  return runs;
}

/**
 * Reads the markdown into the editor again and replaces only the top-level
 * blocks that come out differently, each run on its own, in one transaction
 * outside the undo history. For a document whose text did not change but
 * whose parsing did (a setting that decides how raw HTML is read): what lies
 * between two changed blocks is left alone, so placemarks, an open AI
 * proposal and the caret there do not move. Returns false when the markdown
 * cannot be parsed here or the document is too large for the matching.
 */
export function replaceChangedBlocks(editor: Editor, markdown: string): boolean {
  const replaced = replaceChangedBlocksDiff(editor, markdown);

  if (replaced) {
    captureEditorSource(editor, markdown);
  }

  return replaced;
}

function replaceChangedBlocksDiff(editor: Editor, markdown: string): boolean {
  const parser = (editor.storage as MarkdownStorage).markdown?.parser;

  if (!parser) {
    return false;
  }

  const nextDoc = createDocument(parser.parse(markdown), editor.schema, editor.options.parseOptions);
  const { doc } = editor.state;
  const current = Array.from({ length: doc.childCount }, (_, index) => doc.child(index));
  const next = Array.from({ length: nextDoc.childCount }, (_, index) => nextDoc.child(index));
  const runs = differingBlockRuns(current, next);

  if (runs === null) {
    return false;
  }

  if (runs.length === 0) {
    return true;
  }

  const offsetOf = (children: typeof current, index: number) =>
    children.slice(0, index).reduce((size, child) => size + child.nodeSize, 0);
  const tr = editor.state.tr;

  // From the end, so the offsets of the runs before stay valid.
  for (const run of [...runs].reverse()) {
    const from = offsetOf(current, run.fromA);
    const to = offsetOf(current, run.toA);
    tr.replaceWith(from, to, next.slice(run.fromB, run.toB));
  }

  editor.view.dispatch(tr.setMeta("preventUpdate", true).setMeta("addToHistory", false));

  return true;
}
