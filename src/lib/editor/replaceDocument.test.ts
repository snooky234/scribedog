// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";

import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

import { differingBlockRuns, replaceChangedBlocks, replaceDocumentKeepingSelection } from "./replaceDocument";

function markdownOf(editor: Editor): string {
  return ((editor.storage as { markdown?: { getMarkdown?: () => string } }).markdown?.getMarkdown?.() ?? "").trim();
}

let editor: Editor | null = null;

function createEditor(markdown: string): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: buildPreviewExtensions(),
    content: markdown
  });

  return editor;
}

// Places the caret right after `text` in the document.
function caretAfter(target: Editor, text: string) {
  let position = -1;

  target.state.doc.descendants((node, pos) => {
    if (position === -1 && node.isText && node.text?.includes(text)) {
      position = pos + node.text.indexOf(text) + text.length;
    }
  });

  target.commands.setTextSelection(position);
}

function textBeforeCaret(target: Editor, length: number): string {
  const { from } = target.state.selection;

  return target.state.doc.textBetween(Math.max(0, from - length), from);
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("replaceDocumentKeepingSelection", () => {
  it("replaces the content", () => {
    const target = createEditor("# Title\n\nFirst.\n\nSecond.");

    expect(replaceDocumentKeepingSelection(target, "# Title\n\nFirst, changed.\n\nSecond.")).toBe(true);
    expect(markdownOf(target)).toBe("# Title\n\nFirst, changed.\n\nSecond.");
  });

  it("keeps the caret in its sentence when text is inserted above it", () => {
    const target = createEditor("# Title\n\nFirst.\n\nI am typing here");
    caretAfter(target, "typing");

    replaceDocumentKeepingSelection(target, "# Title\n\nFirst.\n\nA whole new paragraph from someone else.\n\nI am typing here");

    expect(textBeforeCaret(target, "I am typing".length)).toBe("I am typing");
  });

  it("keeps the caret when text is changed below it", () => {
    const target = createEditor("I am typing here\n\nLast paragraph.");
    caretAfter(target, "typing");

    replaceDocumentKeepingSelection(target, "I am typing here\n\nLast paragraph, extended by someone else.");

    expect(textBeforeCaret(target, "I am typing".length)).toBe("I am typing");
  });

  it("does nothing for identical content", () => {
    const target = createEditor("Same.");
    const before = target.state.doc;

    expect(replaceDocumentKeepingSelection(target, "Same.")).toBe(true);
    expect(target.state.doc).toBe(before);
  });

  it("handles a change that repeats the text next to it", () => {
    const target = createEditor("aa");

    replaceDocumentKeepingSelection(target, "aaa");

    expect(markdownOf(target)).toBe("aaa");
  });
});

describe("differingBlockRuns", () => {
  const items = (values: string) => values.split("").map((value) => ({ eq: (other: never) => (other as { value: string }).value === value, value }));

  it("finds nothing for equal lists", () => {
    expect(differingBlockRuns(items("abc"), items("abc"))).toEqual([]);
  });

  it("returns each differing run on its own", () => {
    expect(differingBlockRuns(items("XbcY"), items("1bc23"))).toEqual([
      { fromA: 0, toA: 1, fromB: 0, toB: 1 },
      { fromA: 3, toA: 4, fromB: 3, toB: 5 }
    ]);
  });

  it("handles insertions and removals at the edges", () => {
    expect(differingBlockRuns(items("bc"), items("abcd"))).toEqual([
      { fromA: 0, toA: 0, fromB: 0, toB: 1 },
      { fromA: 2, toA: 2, fromB: 3, toB: 4 }
    ]);
  });
});

describe("replaceChangedBlocks", () => {
  afterEach(() => useEditorSettingsStore.getState().setRenderHtml(false));

  it("re-reads raw HTML blocks and leaves the blocks between them alone", () => {
    const markdown = '<div align="center">\n\n# Title\n\nMiddle paragraph.\n\n</div>';
    const target = createEditor(markdown);
    caretAfter(target, "Middle");
    const middleBefore = target.state.doc.child(2);

    useEditorSettingsStore.getState().setRenderHtml(true);
    expect(replaceChangedBlocks(target, markdown)).toBe(true);

    const types = Array.from({ length: target.state.doc.childCount }, (_, index) => target.state.doc.child(index).type.name);
    // The editor keeps an empty paragraph after a block at the very end.
    expect(types.slice(0, 4)).toEqual(["htmlBlock", "heading", "paragraph", "htmlBlock"]);
    // The very same node object: nothing between the two HTML blocks was replaced.
    expect(target.state.doc.child(2)).toBe(middleBefore);
    expect(textBeforeCaret(target, 6)).toBe("Middle");
    expect(markdownOf(target)).toBe(markdown);
  });

  it("adds no undo step", () => {
    const markdown = "<div>\n\nText\n\n</div>";
    const target = createEditor(markdown);

    useEditorSettingsStore.getState().setRenderHtml(true);
    replaceChangedBlocks(target, markdown);

    expect(target.can().undo()).toBe(false);
  });
});
