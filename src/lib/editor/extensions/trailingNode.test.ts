// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function open(markdown: string): Editor {
  editor = new Editor({ element: document.createElement("div"), extensions: buildPreviewExtensions(), content: markdown });
  return editor;
}

function lastNodeName(target: Editor): string | undefined {
  return target.state.doc.lastChild?.type.name;
}

describe("TrailingNode", () => {
  it("adds the paragraph after a closing code block without an undo step", () => {
    const target = open("# Code\n\n```js\nlet a = 1;\n```");

    // A transaction that changes nothing, as plugins fire one at mount.
    target.view.dispatch(target.state.tr.setMeta("someMeta", true));

    expect(lastNodeName(target)).toBe("paragraph");
    expect(target.can().undo()).toBe(false);
  });

  it("keeps the paragraph in the undo step of the edit that needed it", () => {
    const target = open("Intro\n\nLast");
    target.view.dispatch(target.state.tr.setMeta("someMeta", true));
    expect(target.can().undo()).toBe(false);

    // Turn the last paragraph into a code block: the editor adds an empty
    // paragraph after it.
    target.commands.setTextSelection(target.state.doc.content.size - 2);
    target.commands.setCodeBlock();
    expect(lastNodeName(target)).toBe("paragraph");
    expect(target.state.doc.childCount).toBe(3);

    // One undo takes back the code block and the paragraph together.
    target.commands.undo();
    expect(target.state.doc.childCount).toBe(2);
    expect(lastNodeName(target)).toBe("paragraph");
    expect(target.state.doc.lastChild?.textContent).toBe("Last");
  });

  it("still lets the first real edit be undone", () => {
    const target = open("```js\nlet a = 1;\n```");
    target.view.dispatch(target.state.tr.setMeta("someMeta", true));

    target.commands.insertContentAt(target.state.doc.content.size - 1, "typed");
    expect(target.can().undo()).toBe(true);

    target.commands.undo();
    expect(target.state.doc.textContent).not.toContain("typed");
    expect(lastNodeName(target)).toBe("paragraph");
  });
});
