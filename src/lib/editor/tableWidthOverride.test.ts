// A table's own width: the command, how it follows edits, that the note stays
// untouched, and the keys the view memory stores.
// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";

import {
  applyTableWidthKeys,
  currentTablePos,
  setTableWidthOverride,
  tableWidthAt,
  tableWidthKey,
  tableWidthKeys,
  TableWidthOverrides
} from "./tableWidthOverride";

const editors: Editor[] = [];

function createEditor(content: string): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...buildPreviewExtensions(), TableWidthOverrides],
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

function tablePositions(editor: Editor): number[] {
  const positions: number[] = [];

  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "table") {
      positions.push(pos);
      return false;
    }

    return true;
  });

  return positions;
}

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

const TWO_TABLES = [
  "Intro",
  "",
  "| Name | Wert |",
  "| --- | --- |",
  "| a | 1 |",
  "",
  "Between",
  "",
  "| Name | Wert |",
  "| --- | --- |",
  "| b | 2 |",
  ""
].join("\n");

describe("table width override", () => {
  it("finds the table of the caret and of a whole-table selection", () => {
    const editor = createEditor(TWO_TABLES);
    const [first, second] = tablePositions(editor);

    editor.commands.setTextSelection(textPos(editor, "b"));
    expect(currentTablePos(editor.state)).toBe(second);

    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, first)));
    expect(currentTablePos(editor.state)).toBe(first);

    editor.commands.setTextSelection(textPos(editor, "Intro"));
    expect(currentTablePos(editor.state)).toBeNull();
  });

  it("sets and clears one table's width without touching the note or the history", () => {
    const editor = createEditor(TWO_TABLES);
    const before = getMarkdown(editor);
    const [first, second] = tablePositions(editor);

    expect(setTableWidthOverride(editor.view, second, "content")).toBe(true);
    expect(tableWidthAt(editor.state, second)).toBe("content");
    expect(tableWidthAt(editor.state, first)).toBeNull();
    expect(getMarkdown(editor)).toBe(before);
    expect(editor.can().undo()).toBe(false);

    const wrapper = editor.view.nodeDOM(second) as HTMLElement;
    expect(wrapper.classList.contains("table-width--content")).toBe(true);

    setTableWidthOverride(editor.view, second, "full");
    expect(tableWidthAt(editor.state, second)).toBe("full");

    setTableWidthOverride(editor.view, second, null);
    expect(tableWidthKey.getState(editor.state)).toEqual([]);
  });

  it("refuses a position that is not a table", () => {
    const editor = createEditor(TWO_TABLES);

    expect(setTableWidthOverride(editor.view, 0, "content")).toBe(false);
    expect(tableWidthKey.getState(editor.state)).toEqual([]);
  });

  it("follows its table through edits above it and is dropped with it", () => {
    const editor = createEditor(TWO_TABLES);
    const [, second] = tablePositions(editor);

    setTableWidthOverride(editor.view, second, "content");
    editor.view.dispatch(editor.state.tr.insertText("More ", textPos(editor, "Intro")));

    const [, movedSecond] = tablePositions(editor);
    expect(movedSecond).toBe(second + 5);
    expect(tableWidthAt(editor.state, movedSecond)).toBe("content");

    const table = editor.state.doc.nodeAt(movedSecond)!;
    editor.view.dispatch(editor.state.tr.delete(movedSecond, movedSecond + table.nodeSize));
    expect(tableWidthKey.getState(editor.state)).toEqual([]);
  });

  it("names tables by header row and occurrence, and restores them from those keys", () => {
    const editor = createEditor(TWO_TABLES);
    const [first, second] = tablePositions(editor);

    setTableWidthOverride(editor.view, first, "full");
    setTableWidthOverride(editor.view, second, "content");

    const keys = tableWidthKeys(editor.state);
    expect(keys).toEqual([
      ["Name|Wert#0", "full"],
      ["Name|Wert#1", "content"]
    ]);

    const reopened = createEditor(TWO_TABLES);
    applyTableWidthKeys(reopened.view, [...keys, ["Gone#0", "content"]]);

    const [reFirst, reSecond] = tablePositions(reopened);
    expect(tableWidthAt(reopened.state, reFirst)).toBe("full");
    expect(tableWidthAt(reopened.state, reSecond)).toBe("content");
    expect(reopened.can().undo()).toBe(false);
  });

  it("changes the key when a header cell is renamed", () => {
    const editor = createEditor(TWO_TABLES);
    const [first] = tablePositions(editor);

    setTableWidthOverride(editor.view, first, "content");
    const namePos = textPos(editor, "Name");
    editor.view.dispatch(
      editor.state.tr
        .setSelection(TextSelection.create(editor.state.doc, namePos, namePos + 4))
        .insertText("Titel")
    );

    expect(tableWidthKeys(editor.state)).toEqual([["Titel|Wert#0", "content"]]);
  });
});
