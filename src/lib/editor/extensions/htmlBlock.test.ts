// Recognition and round trip of raw HTML sections. Parsing goes through
// markdown-it and a DOM, hence the jsdom environment for this file.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { Editor } from "@tiptap/core";
import MarkdownIt from "markdown-it";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";
import {
  HTML_BLOCK_TOKEN,
  htmlBlockMarkdownItPlugin,
  htmlBlockStopEvent,
  normalizeHtmlSource
} from "@/lib/editor/extensions/htmlBlock";
import { EditorImage } from "@/lib/editor/extensions/image";
import { PAGE_BREAK_MARKDOWN } from "@/lib/editor/extensions/pageBreak";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

type JSONNode = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: JSONNode[] };

const editors: Editor[] = [];

function createEditor(markdown: string): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    // The editor's own image node: without it a badge (a linked image) is lost.
    extensions: [...buildPreviewExtensions(), EditorImage],
    content: markdown
  });
  editors.push(editor);
  return editor;
}

beforeEach(() => {
  useEditorSettingsStore.getState().setRenderHtml(true);
});

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useEditorSettingsStore.getState().setRenderHtml(false);
});

function getMarkdown(editor: Editor): string {
  const storage = editor.storage as { markdown?: { getMarkdown?: () => string } };
  return storage.markdown?.getMarkdown?.() ?? "";
}

function htmlBlocks(node: JSONNode): string[] {
  const own = node.type === "htmlBlock" ? [String(node.attrs?.source ?? "")] : [];
  return [...own, ...(node.content ?? []).flatMap(htmlBlocks)];
}

function blocksOf(markdown: string): string[] {
  return htmlBlocks(createEditor(markdown).getJSON() as JSONNode);
}

function roundTrip(markdown: string): string {
  return getMarkdown(createEditor(markdown));
}

const README_HEAD = [
  '<div align="center">',
  "",
  '<img src="src/assets/logo.svg" alt="Logo" width="160">',
  "",
  "# Title",
  "",
  "**Tagline.**",
  "",
  '[![Release](https://img.shields.io/badge/release-1.0-blue)](https://example.com/releases)',
  "",
  '<a href="https://example.com/"><img src="docs/images/badge.svg" alt="Badge" width="100"></a>',
  "",
  "</div>",
  "",
  "Intro text."
].join("\n");

describe("htmlBlock recognition", () => {
  it("turns the sections of a README head into blocks", () => {
    expect(blocksOf(README_HEAD)).toEqual([
      '<div align="center">',
      '<img src="src/assets/logo.svg" alt="Logo" width="160">',
      '<a href="https://example.com/"><img src="docs/images/badge.svg" alt="Badge" width="100"></a>',
      "</div>"
    ]);
  });

  it("takes a paragraph of nothing but tags, such as an image link", () => {
    const markdown = '<a href="https://example.com/"><img src="badge.svg" width="100"></a>';

    expect(blocksOf(markdown)).toEqual([markdown]);
  });

  it("takes a row of linked badges over several lines", () => {
    const row = '<a href="https://a.example/"><img src="a.svg"></a>\n<a href="https://b.example/"><img src="b.svg"></a>';

    expect(blocksOf(`${row}\n\nText`)).toEqual([row]);
  });

  it.each([
    ["text between the tags", "Press <kbd>Ctrl</kbd> now"],
    ["text after the tags", '<a href="https://example.com/">link</a>'],
    ["an emoji between two links", '<a href="https://a.example/"></a> 📦 <a href="https://b.example/"></a>'],
    ["an autolink", "<https://example.com>"],
    ["a line of text below the tags", '<a href="https://example.com/"><img src="a.svg"></a>\nText']
  ])("leaves a paragraph with %s as text", (_label, markdown) => {
    expect(blocksOf(markdown)).toEqual([]);
  });

  it("finds a tags-only paragraph in a list item", () => {
    expect(blocksOf('- Item\n\n  <a href="https://example.com/"><img src="a.svg"></a>\n')).toEqual([
      '<a href="https://example.com/"><img src="a.svg"></a>'
    ]);
  });

  it("keeps a multi-line section together", () => {
    const markdown = '<p align="center">\n  <img src="a.png" width="80">\n  <b>Bold</b>\n</p>\n\nText';

    expect(blocksOf(markdown)).toEqual(['<p align="center">\n  <img src="a.png" width="80">\n  <b>Bold</b>\n</p>']);
  });

  it("takes a comment with blank lines inside as one block", () => {
    const markdown = "<!--\nhidden\n\nstill hidden\n-->\n\nText";

    expect(blocksOf(markdown)).toEqual(["<!--\nhidden\n\nstill hidden\n-->"]);
  });

  it("recognizes nothing while the setting is off", () => {
    useEditorSettingsStore.getState().setRenderHtml(false);

    expect(blocksOf(README_HEAD)).toEqual([]);
  });

  it("does not interrupt a paragraph", () => {
    expect(blocksOf("Text\n<div>\nmore\n</div>\n")).toEqual([]);
  });

  it("is not taken when text follows its closing line directly", () => {
    expect(blocksOf("<!-- note -->\nText right below\n")).toEqual([]);
  });

  it("leaves HTML inside a code block alone", () => {
    expect(blocksOf("```html\n<div>\n</div>\n```\n")).toEqual([]);
    expect(blocksOf("    <div>\n    </div>\n")).toEqual([]);
  });

  it("lets expandable sections and page breaks go first", () => {
    const editor = createEditor(`<details>\n<summary>More</summary>\n\nInside\n\n</details>\n\n${PAGE_BREAK_MARKDOWN}\n`);
    const types = ((editor.getJSON() as JSONNode).content ?? []).map((node) => node.type);

    expect(types).toEqual(["details", "pageBreak"]);
  });

  it("finds blocks in a list item and a quote", () => {
    expect(blocksOf("- Item\n\n  <div>\n  inside\n  </div>\n")).toEqual(["<div>\ninside\n</div>"]);
    expect(blocksOf("> Quote\n>\n> <div>\n> inside\n> </div>\n")).toEqual(["<div>\ninside\n</div>"]);
  });
});

describe("htmlBlock round trip", () => {
  it.each([
    ["a README head", README_HEAD],
    ["a logo with a width", 'Before\n\n<img src="images/logo.png" alt="Logo" width="160">\n\nAfter'],
    ["an image link inside <a>", '<a href="https://example.com/"><img src="badge.svg" alt="B" width="100"></a>\n\nText'],
    ["a comment", "<!-- a comment -->\n\n# Heading"],
    ["a comment with a blank line", "Text\n\n<!--\nhidden\n\nstill hidden\n-->\n\nMore"],
    ["a section at the end", 'Text\n\n<div align="right">\n  <sub>small</sub>\n</div>'],
    ["a block in a list", "- Item\n\n  <div>\n  inside\n  </div>\n\n- Next"],
    ["a block leading a list item", "- <div>inside</div>\n\n- Next"],
    ["a comment with a blank line in a list", "- Item\n\n  <!--\n  a\n\n  b\n  -->\n\n- Next"],
    ["a block in a quote", "> Quote\n>\n> <div>\n> inside\n> </div>"],
    ["a comment with a blank line in a quote", "> Quote\n>\n> <!--\n> a\n>\n> b\n> -->"],
    ["a section with entities and quotes", '<p title="&quot;x&quot; &amp; y">a &lt; b</p>\n\nText'],
    ["a pre section", "<pre>\n  keep   spacing\n\n  here\n</pre>\n\nText"],
    ["a row of linked badges", '<a href="https://a.example/"><img src="a.svg"></a>\n<a href="https://b.example/"><img src="b.svg"></a>\n\nText'],
    ["a tags-only paragraph in a list", '- Item\n\n  <a href="https://example.com/"><img src="a.svg"></a>\n\n- Next'],
    ["a paragraph with text between tags", "Press <kbd>Ctrl</kbd> now\n\nMore"]
  ])("keeps %s unchanged", (_label, markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("writes the project's own README the same way with the setting on and off", () => {
    const readme = readFileSync("README.md", "utf8").replace(/\r\n/g, "\n");
    const rendered = roundTrip(readme);

    useEditorSettingsStore.getState().setRenderHtml(false);

    expect(rendered).toBe(roundTrip(readme));
  });

  it("keeps the same files unchanged with the setting off", () => {
    useEditorSettingsStore.getState().setRenderHtml(false);

    expect(roundTrip(README_HEAD)).toBe(README_HEAD);
  });

  it("writes an edited source back as it is", () => {
    const editor = createEditor("Text\n\n<div>old</div>\n\nMore");
    let position = -1;

    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "htmlBlock") {
        position = pos;
      }
    });

    editor.view.dispatch(editor.state.tr.setNodeAttribute(position, "source", '<div align="center">\n  new\n</div>'));

    expect(getMarkdown(editor)).toBe('Text\n\n<div align="center">\n  new\n</div>\n\nMore');
  });
});

describe("htmlBlockMarkdownItPlugin", () => {
  it("emits one token per section and registers once", () => {
    const md = new MarkdownIt({ html: false });
    htmlBlockMarkdownItPlugin(md, { enabled: () => true });
    htmlBlockMarkdownItPlugin(md, { enabled: () => true });

    const tokens = md.parse("<div>\na\n</div>\n\ntext\n", {});

    expect(tokens.filter((token) => token.type === HTML_BLOCK_TOKEN).map((token) => token.content)).toEqual(["<div>\na\n</div>"]);
    expect(md.render("<div>x</div>\n")).toBe('<div data-html-block="" data-source="&lt;div&gt;x&lt;/div&gt;"></div>\n');
  });
});

describe("normalizeHtmlSource", () => {
  it("drops blank lines around the source and keeps the inside", () => {
    expect(normalizeHtmlSource("\n  \n<div>\r\n\n  x\n</div>\n\n  ")).toBe("<div>\n\n  x\n</div>");
  });
});

describe("htmlBlockStopEvent", () => {
  function eventOn(type: string, markup: string, selector: string): Event {
    const host = document.createElement("div");
    host.innerHTML = markup;
    const event = new Event(type);
    Object.defineProperty(event, "target", { value: host.querySelector(selector) });
    return event;
  }

  it("hands a click on a link to the editor's link handler", () => {
    expect(htmlBlockStopEvent({ event: eventOn("click", '<a href="https://example.com"><img></a>', "img") })).toBe(false);
  });

  it("keeps other clicks inside the block", () => {
    expect(htmlBlockStopEvent({ event: eventOn("click", "<p>text</p>", "p") })).toBe(true);
    expect(htmlBlockStopEvent({ event: eventOn("click", "<a>no href</a>", "a") })).toBe(true);
  });

  it("lets a mousedown select the block and clipboard events through", () => {
    for (const type of ["mousedown", "copy", "paste", "drop"]) {
      expect(htmlBlockStopEvent({ event: eventOn(type, "<p>text</p>", "p") })).toBe(false);
    }
  });

  it("keeps every event of the source's textarea", () => {
    for (const type of ["mousedown", "click", "keydown", "paste"]) {
      expect(htmlBlockStopEvent({ event: eventOn(type, "<textarea></textarea>", "textarea") })).toBe(true);
    }
  });
});
