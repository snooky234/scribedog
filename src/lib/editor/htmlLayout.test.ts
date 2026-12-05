// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";
import { EditorImage } from "@/lib/editor/extensions/image";
import {
  alignmentsOfChildren,
  buildHtmlLayoutDecorations,
  htmlLayoutKey,
  IMAGE_ROW_ITEM_CLASS,
  IMAGE_ROW_START_CLASS,
  parseClosingTag,
  parseOpeningTag
} from "@/lib/editor/htmlLayout";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

describe("parseOpeningTag", () => {
  it.each([
    ['<div align="center">', { name: "div", align: "center" }],
    ["<p align=right>", { name: "p", align: "right" }],
    ["<center>", { name: "center", align: "center" }],
    ['<div style="text-align: center; color: red">', { name: "div", align: "center" }],
    ["<div>", { name: "div", align: null }],
    ['<div align="middle">', { name: "div", align: null }]
  ])("reads %s", (source, expected) => {
    expect(parseOpeningTag(source)).toEqual(expected);
  });

  it.each(['<img src="a.png">', "<br>", '<div align="center">text</div>', "<div/>", "text"])("ignores %s", (source) => {
    expect(parseOpeningTag(source)).toBeNull();
  });
});

describe("parseClosingTag", () => {
  it("reads a lone closing tag", () => {
    expect(parseClosingTag("</DIV >")).toBe("div");
    expect(parseClosingTag("</div> text")).toBeNull();
  });
});

describe("alignmentsOfChildren", () => {
  it("aligns what lies between an aligning tag and its closing tag", () => {
    expect(alignmentsOfChildren(['<div align="center">', null, null, "</div>", null])).toEqual([
      null,
      "center",
      "center",
      null,
      null
    ]);
  });

  it("lets an inner pair win and skips a pair without alignment", () => {
    expect(
      alignmentsOfChildren(['<div align="center">', null, '<p align="right">', null, "</p>", "<div>", null, "</div>", "</div>"])
    ).toEqual([null, "center", "center", "right", "center", "center", "center", "center", null]);
  });

  it("aligns nothing for a tag that is never closed", () => {
    expect(alignmentsOfChildren(['<div align="center">', null, null])).toEqual([null, null, null]);
  });
});

describe("buildHtmlLayoutDecorations", () => {
  const editors: Editor[] = [];

  beforeEach(() => useEditorSettingsStore.getState().setRenderHtml(true));
  afterEach(() => {
    editors.splice(0).forEach((editor) => editor.destroy());
    useEditorSettingsStore.getState().setRenderHtml(false);
  });

  function classesOf(markdown: string): string[] {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: [...buildPreviewExtensions(), EditorImage],
      content: markdown
    });
    editors.push(editor);

    const doc = editor.state.doc;
    return buildHtmlLayoutDecorations(doc)
      .find()
      .map((decoration) => {
        const node = doc.nodeAt(decoration.from);
        const spec = decoration as unknown as { type: { attrs: { class: string } } };
        return `${node?.type.name}:${spec.type.attrs.class}`;
      });
  }

  it("centres the Markdown of a README head", () => {
    expect(classesOf('<div align="center">\n\n# Title\n\nText\n\n</div>\n\nAfter')).toEqual([
      "heading:html-align-center",
      "paragraph:html-align-center"
    ]);
  });

  it("joins images on consecutive lines into a row, not across a blank line", () => {
    expect(classesOf("![a](a.svg)\n![b](b.svg)\n![c](c.svg)\n\n![d](d.svg)")).toEqual([
      `image:${IMAGE_ROW_ITEM_CLASS} ${IMAGE_ROW_START_CLASS}`,
      `image:${IMAGE_ROW_ITEM_CLASS}`,
      `image:${IMAGE_ROW_ITEM_CLASS}`
    ]);
  });

  it("keeps images apart that a hard line break separates", () => {
    expect(classesOf("![a](a.svg)\\\n![b](b.svg)")).toEqual([]);
  });

  it("lays nothing out while HTML rendering is off", () => {
    useEditorSettingsStore.getState().setRenderHtml(false);

    expect(classesOf("![a](a.svg)\n![b](b.svg)")).toEqual([]);
  });

  it("follows a switch of the setting in an open note without HTML", async () => {
    classesOf("![a](a.svg)\n![b](b.svg)");
    const editor = editors[editors.length - 1];
    const rows = () => htmlLayoutKey.getState(editor.state)?.find().length;
    expect(rows()).toBe(2);

    useEditorSettingsStore.getState().setRenderHtml(false);
    await Promise.resolve();
    expect(rows()).toBe(0);

    useEditorSettingsStore.getState().setRenderHtml(true);
    await Promise.resolve();
    expect(rows()).toBe(2);
    expect(editor.can().undo()).toBe(false);
  });
});
