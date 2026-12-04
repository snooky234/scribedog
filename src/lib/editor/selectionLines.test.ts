// Parsing goes through markdown-it and a DOM, hence the jsdom environment.
// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";

import { selectionLineRange } from "./selectionLines";

const editors: Editor[] = [];

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
});

function setup(markdown: string) {
  const editor = new Editor({ element: document.createElement("div"), extensions: buildPreviewExtensions(), content: markdown });
  editors.push(editor);
  const storage = editor.storage as unknown as { markdown: { serializer: { serialize: (doc: ProseMirrorNode) => string } } };
  const serialize = (doc: ProseMirrorNode) => storage.markdown.serializer.serialize(doc);

  // Document position of the first occurrence of `text`, plus `offset`.
  const positionOf = (text: string, offset = 0) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      const index = node.isText ? (node.text ?? "").indexOf(text) : -1;
      if (found === -1 && index !== -1) {
        found = pos + index + offset;
      }
    });
    return found;
  };

  return {
    doc: editor.state.doc,
    serialize,
    positionOf,
    range: (from: number, to: number) => selectionLineRange(editor.state.doc, from, to, serialize)
  };
}

const NOTE = [
  "# Title",
  "",
  "First paragraph",
  "with a second line.",
  "",
  "- one",
  "- two",
  "- three",
  "",
  "| A | B |",
  "| --- | --- |",
  "| cell | other |",
  "",
  "> [!NOTE]",
  "> inside a callout",
  "",
  "Last"
].join("\n");

describe("selectionLineRange", () => {
  it("finds a word inside a paragraph", () => {
    const { range, positionOf } = setup(NOTE);

    expect(range(positionOf("second"), positionOf("second", 6))).toEqual({ start: 4, end: 4 });
  });

  it("covers a selection across blocks", () => {
    const { range, positionOf } = setup(NOTE);

    expect(range(positionOf("First"), positionOf("two", 3))).toEqual({ start: 3, end: 7 });
  });

  it("finds a table cell and a callout's content", () => {
    const { range, positionOf } = setup(NOTE);

    expect(range(positionOf("cell"), positionOf("cell", 4))).toEqual({ start: 12, end: 12 });
    expect(range(positionOf("inside"), positionOf("inside", 6))).toEqual({ start: 15, end: 15 });
  });

  it("gives the cursor's line for an empty selection", () => {
    const { range, positionOf } = setup(NOTE);

    expect(range(positionOf("three"), positionOf("three"))).toEqual({ start: 8, end: 8 });
  });

  it("ends on the line before a block the selection only touches", () => {
    const { range, positionOf } = setup(NOTE);
    const paragraphStart = positionOf("First");
    // The start of the list's first item text: a triple click on the paragraph ends there.
    const nextBlock = positionOf("one");

    expect(range(paragraphStart, nextBlock)).toEqual({ start: 3, end: 4 });
  });

  it("covers the whole document", () => {
    const { range, doc } = setup(NOTE);

    expect(range(0, doc.content.size)).toEqual({ start: 1, end: 17 });
  });

  it("leaves the document itself alone", () => {
    const { range, positionOf, serialize, doc } = setup(NOTE);
    range(positionOf("First"), positionOf("Last"));

    expect(serialize(doc)).toBe(NOTE);
  });
});
