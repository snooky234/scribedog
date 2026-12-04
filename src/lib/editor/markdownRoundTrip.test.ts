// Opening and saving a note written elsewhere must not rewrite it. These
// cases changed on every first save: a tight checklist came back loose, and a
// plain line break inside a paragraph came back as a backslash. Parsing goes
// through markdown-it and a DOM, hence the jsdom environment.
// @vitest-environment jsdom
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";

const editors: Editor[] = [];

function createEditor(content: string | JSONContent): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildPreviewExtensions(),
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

function roundTrip(markdown: string): string {
  return getMarkdown(createEditor(markdown));
}

describe("checklists", () => {
  it.each([
    "- [ ] open\n- [x] done",
    "- [ ] open\n- [x] done\n\nText after",
    "Intro\n\n- [ ] one\n  - [ ] nested\n- [x] two"
  ])("keeps a tight checklist tight (%j)", (markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("keeps a loose checklist loose", () => {
    const markdown = "- [ ] open\n\n- [x] done";

    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("writes a checklist made in the editor tight, like a bullet list", () => {
    const item = (text: string): JSONContent => ({
      type: "taskItem",
      attrs: { checked: false },
      content: [{ type: "paragraph", content: [{ type: "text", text }] }]
    });
    const editor = createEditor({ type: "doc", content: [{ type: "taskList", content: [item("one"), item("two")] }] });

    expect(getMarkdown(editor)).toBe("- [ ] one\n- [ ] two");
  });
});

describe("line breaks inside a paragraph", () => {
  it("keeps a plain line break as one", () => {
    expect(roundTrip("first line\nsecond line")).toBe("first line\nsecond line");
  });

  it("keeps a backslash break as one", () => {
    expect(roundTrip("first line\\\nsecond line")).toBe("first line\\\nsecond line");
  });

  it("keeps plain line breaks inside a list item and a quote", () => {
    for (const markdown of ["- first line\n  second line", "> first line\n> second line"]) {
      expect(roundTrip(markdown)).toBe(markdown);
    }
  });

  it("writes a break made in the editor as a backslash", () => {
    const editor = createEditor("first line");
    editor.commands.focus("end");
    editor.commands.setHardBreak();
    editor.commands.insertContent("second line");

    expect(getMarkdown(editor)).toBe("first line\\\nsecond line");
  });
});
