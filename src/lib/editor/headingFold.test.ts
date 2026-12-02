// Folding a heading's section: which blocks a fold hides, the commands, the
// selection opening a fold, and the keys the view memory stores.
// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";
import { detailsViewKey } from "@/lib/editor/extensions/details";

import {
  applyFoldKeys,
  foldableHeadings,
  foldKeys,
  HeadingFold,
  headingFoldKey,
  headingFoldRange,
  setAllHeadingsFolded,
  toggleFoldAtSelection,
  toggleHeadingFold
} from "./headingFold";

const editors: Editor[] = [];

function createEditor(content: string): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...buildPreviewExtensions(), HeadingFold],
    content
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
});

function getMarkdown(editor: Editor): string {
  const storage = editor.storage as { markdown?: { getMarkdown?: () => string } };
  return storage.markdown?.getMarkdown?.() ?? "";
}

/** Position of the first heading whose text is `title`. */
function headingPos(editor: Editor, title: string): number {
  let found = -1;

  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === "heading" && node.textContent === title) {
      found = pos;
    }
  });

  if (found === -1) {
    throw new Error(`no heading ${title}`);
  }

  return found;
}

/** Position just inside the first text block that contains `text`. */
function textPos(editor: Editor, text: string): number {
  let found = -1;

  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text?.includes(text)) {
      found = pos + node.text.indexOf(text);
    }
  });

  if (found === -1) {
    throw new Error(`no text ${text}`);
  }

  return found;
}

function hiddenTexts(editor: Editor): string[] {
  return [...editor.view.dom.querySelectorAll(".heading-fold-hidden")].map((element) => element.textContent ?? "");
}

const NOTE = "# One\n\nintro\n\n## Two\n\ntwo text\n\n### Three\n\nthree text\n\n## Four\n\nfour text\n\n# Five\n\nfive text";

describe("headingFoldRange", () => {
  it("runs to the next heading of the same or a higher level", () => {
    const editor = createEditor(NOTE);
    const doc = editor.state.doc;
    const two = headingPos(editor, "Two");
    const range = headingFoldRange(doc, two)!;

    expect(doc.textBetween(range.from, range.to, "|")).toBe("two text|Three|three text");
    const one = headingFoldRange(doc, headingPos(editor, "One"))!;
    expect(doc.textBetween(one.from, one.to, "|")).toBe("intro|Two|two text|Three|three text|Four|four text");
  });

  it("does not fold a heading with nothing below it, or one in a list item", () => {
    const editor = createEditor("# A\n\n# B\n\ntext\n\n- # In a list\n  - sub");

    expect(headingFoldRange(editor.state.doc, headingPos(editor, "A"))).toBeNull();
    expect(headingFoldRange(editor.state.doc, headingPos(editor, "In a list"))).toBeNull();
    expect(foldableHeadings(editor.state.doc).map(({ node }) => node.textContent)).toEqual(["B"]);
  });

  it("folds within the block that holds the heading", () => {
    const editor = createEditor("> ## Quoted\n>\n> inside\n\noutside");
    const range = headingFoldRange(editor.state.doc, headingPos(editor, "Quoted"))!;

    expect(editor.state.doc.textBetween(range.from, range.to, "|")).toBe("inside");
  });
});

describe("folding", () => {
  it("hides the section without changing the note or the undo history", () => {
    const editor = createEditor(NOTE);
    const before = getMarkdown(editor);
    const undoDepth = (editor.state as unknown as { history$?: { done: { eventCount: number } } }).history$?.done
      .eventCount;

    expect(toggleHeadingFold(editor.view, headingPos(editor, "Two"))).toBe(true);

    expect(hiddenTexts(editor)).toEqual(["two text", "Three", "three text"]);
    expect(editor.view.dom.querySelector(".heading-folded")?.textContent).toContain("Two");
    expect(getMarkdown(editor)).toBe(before);
    expect(
      (editor.state as unknown as { history$?: { done: { eventCount: number } } }).history$?.done.eventCount
    ).toBe(undoDepth);

    toggleHeadingFold(editor.view, headingPos(editor, "Two"));
    expect(hiddenTexts(editor)).toEqual([]);
  });

  it("moves a caret out of the section it folds", () => {
    const editor = createEditor(NOTE);
    editor.commands.setTextSelection(textPos(editor, "three text") + 2);

    toggleHeadingFold(editor.view, headingPos(editor, "Two"));

    expect(editor.state.selection.$head.parent.textContent).toBe("Two");
    expect(headingFoldKey.getState(editor.state)).toEqual([headingPos(editor, "Two")]);
  });

  it("opens a fold when the selection moves into it", () => {
    const editor = createEditor(NOTE);
    toggleHeadingFold(editor.view, headingPos(editor, "Two"));

    editor.commands.setTextSelection(textPos(editor, "three text"));

    expect(headingFoldKey.getState(editor.state)).toEqual([]);
  });

  it("keeps a fold on its heading while text above it changes", () => {
    const editor = createEditor(NOTE);
    toggleHeadingFold(editor.view, headingPos(editor, "Four"));

    editor.commands.insertContentAt(textPos(editor, "intro"), "more ");

    expect(headingFoldKey.getState(editor.state)).toEqual([headingPos(editor, "Four")]);
    expect(hiddenTexts(editor)).toEqual(["four text"]);
  });

  it("drops the fold of a deleted heading", () => {
    const editor = createEditor(NOTE);
    const pos = headingPos(editor, "Five");
    toggleHeadingFold(editor.view, pos);
    editor.commands.setTextSelection(textPos(editor, "intro"));

    const node = editor.state.doc.nodeAt(pos)!;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));

    expect(headingFoldKey.getState(editor.state)).toEqual([]);
  });

  it("folds and opens every section at once", () => {
    const editor = createEditor(NOTE);
    editor.commands.setTextSelection(textPos(editor, "three text"));

    setAllHeadingsFolded(editor.view, true);

    expect(headingFoldKey.getState(editor.state)).toHaveLength(5);
    expect(editor.state.selection.$head.parent.textContent).toBe("One");
    expect(hiddenTexts(editor)[0]).toBe("intro");

    setAllHeadingsFolded(editor.view, false);
    expect(headingFoldKey.getState(editor.state)).toEqual([]);
  });
});

describe("toggleFoldAtSelection", () => {
  it("folds the section the caret is in, from its text or from the heading", () => {
    const editor = createEditor(NOTE);

    editor.commands.setTextSelection(textPos(editor, "three text"));
    expect(toggleFoldAtSelection(editor.view)).toBe(true);
    expect(headingFoldKey.getState(editor.state)).toEqual([headingPos(editor, "Three")]);

    // The caret now sits in "Three"; the key opens it again.
    toggleFoldAtSelection(editor.view);
    expect(headingFoldKey.getState(editor.state)).toEqual([]);
  });

  it("hands over to the heading above when the nearest one folds nothing", () => {
    const editor = createEditor("# Top\n\n## Empty\n\n## Full\n\ntext");

    editor.commands.setTextSelection(headingPos(editor, "Empty") + 2);
    toggleFoldAtSelection(editor.view);

    expect(headingFoldKey.getState(editor.state)).toEqual([headingPos(editor, "Top")]);
  });

  it("toggles an expandable section around the caret before the heading section", () => {
    const editor = createEditor("# Head\n\n<details open>\n<summary>Title</summary>\n\ninside\n\n</details>");
    let detailsPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "details") {
        detailsPos = pos;
      }
    });

    editor.commands.setTextSelection(textPos(editor, "inside"));
    toggleFoldAtSelection(editor.view);

    const marker = detailsViewKey
      .getState(editor.state)
      ?.find(detailsPos, detailsPos + 1)
      .find((decoration) => decoration.from === detailsPos);
    expect((marker?.spec as { collapsed?: boolean }).collapsed).toBe(true);
    expect(headingFoldKey.getState(editor.state)).toEqual([]);
  });

  it("does nothing where nothing folds", () => {
    const editor = createEditor("plain text");

    editor.commands.setTextSelection(2);
    expect(toggleFoldAtSelection(editor.view)).toBe(false);
  });
});

describe("fold keys", () => {
  it("names folds by level, title and occurrence, and finds them again after an edit", () => {
    const editor = createEditor("## Notes\n\na\n\n## Notes\n\nb\n\n## Other\n\nc");
    let second = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.textContent === "Notes") {
        second = pos;
      }
    });

    toggleHeadingFold(editor.view, second);
    const keys = foldKeys(editor.state);
    expect(keys).toEqual(["2:Notes#1"]);

    const reopened = createEditor("New line on top\n\n## Notes\n\na\n\n## Notes\n\nb changed\n\n## Other\n\nc");
    applyFoldKeys(reopened.view, [...keys, "2:Missing#0"]);

    expect(hiddenTexts(reopened)).toEqual(["b changed"]);
  });
});
