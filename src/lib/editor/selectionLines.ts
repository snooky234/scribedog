import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";

/** Lines of a Markdown text, 1-based and inclusive, like an editor shows them. */
export type LineRange = { start: number; end: number };

// Two markers from the Private Use Area: the serializer escapes ASCII
// punctuation only, so they come out of it unchanged, and no note contains
// them by accident.
const START_MARKER = "scribedog-selection-start";
const END_MARKER = "scribedog-selection-end";

/** The nearest position that can hold text, looking in `bias` direction first. */
function textPosition(doc: ProseMirrorNode, pos: number, bias: 1 | -1): number | null {
  const $pos = doc.resolve(pos);

  if ($pos.parent.inlineContent) {
    return pos;
  }

  const near = Selection.findFrom($pos, bias, true) ?? Selection.findFrom($pos, -bias, true);
  return near ? near.from : null;
}

function lineOf(lines: string[], marker: string): number {
  return lines.findIndex((line) => line.includes(marker)) + 1;
}

/**
 * The lines of the serialized Markdown a selection covers. Marks both ends
 * with a text marker in a copy of the document, serializes it with the
 * editor's own serializer and looks the markers up, so every block the
 * serializer knows (tables, callouts, lists, soft line breaks) is counted as
 * the file writes it. A selection that ends at the very start of a block (a
 * triple click) ends on the line before it. Null when the document has no
 * text position at all.
 */
export function selectionLineRange(
  doc: ProseMirrorNode,
  from: number,
  to: number,
  serialize: (doc: ProseMirrorNode) => string
): LineRange | null {
  let end = textPosition(doc, to, -1);

  if (to > from && doc.resolve(to).parentOffset === 0 && doc.resolve(to).parent.inlineContent) {
    end = textPosition(doc, to - 1, -1) ?? end;
  }

  const start = textPosition(doc, from, 1);

  if (start === null || end === null) {
    return null;
  }

  const [first, last] = start <= end ? [start, end] : [end, start];
  const transform = new Transform(doc);
  const schema = doc.type.schema;

  // The later position first, so inserting there does not move the earlier one.
  transform.insert(last, schema.text(END_MARKER));
  transform.insert(first, schema.text(START_MARKER));

  const lines = serialize(transform.doc).split("\n");
  const startLine = lineOf(lines, START_MARKER);
  const endLine = lineOf(lines, END_MARKER);

  if (startLine === 0 || endLine === 0) {
    return null;
  }

  return { start: startLine, end: Math.max(startLine, endLine) };
}
