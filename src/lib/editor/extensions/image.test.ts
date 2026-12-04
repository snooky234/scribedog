// Round-trip tests for the image node's markdown serializer. Parsing goes
// through markdown-it and a DOM, hence the jsdom environment for this file.
// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";
import { EditorImage } from "@/lib/editor/extensions/image";

type JSONNode = { type?: string; attrs?: Record<string, unknown>; content?: JSONNode[] };

function roundTrip(markdown: string) {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...buildPreviewExtensions(), EditorImage],
    content: markdown
  });
  const storage = editor.storage as { markdown?: { getMarkdown?: () => string } };
  const result = {
    markdown: storage.markdown?.getMarkdown?.() ?? "",
    doc: editor.getJSON() as JSONNode
  };
  editor.destroy();

  return result;
}

function findNode(node: JSONNode, type: string): JSONNode | null {
  if (node.type === type) {
    return node;
  }

  for (const child of node.content ?? []) {
    const found = findNode(child, type);
    if (found) {
      return found;
    }
  }

  return null;
}

describe("image markdown round-trip", () => {
  it("keeps a purely numeric alt text a string (phone camera file names)", () => {
    // TipTap's default attribute parser turns "1000078813" into a Number,
    // which used to crash state.esc() and with it every save of the note.
    const { markdown, doc } = roundTrip("![1000078813](images/1000078813.jpg)\n");

    const image = findNode(doc, "image");
    expect(image?.attrs?.alt).toBe("1000078813");
    expect(image?.attrs?.src).toBe("images/1000078813.jpg");
    expect(markdown.trim()).toBe("![1000078813](images/1000078813.jpg)");
  });

  it("keeps an alt text that looks like a boolean a string", () => {
    const { markdown } = roundTrip("![true](images/true.png)\n");

    expect(markdown.trim()).toBe("![true](images/true.png)");
  });

  it("keeps a numeric width encoded in the title", () => {
    const { markdown } = roundTrip('![foto](images/foto.png "width=300")\n');

    expect(markdown.trim()).toBe('![foto](images/foto.png "width=300")');
  });
});

// README badges: a link around nothing but an image. The link used to be lost
// on save, since the image node is a block and had nothing to carry it.
describe("linked images", () => {
  it("keeps the link around an image", () => {
    const { markdown, doc } = roundTrip("[![Downloads](https://img.example/badge.svg)](https://example.com/releases)\n");

    expect(findNode(doc, "image")?.attrs).toMatchObject({ linkHref: "https://example.com/releases" });
    expect(markdown.trim()).toBe("[![Downloads](https://img.example/badge.svg)](https://example.com/releases)");
  });

  it("keeps the link's title, the image's width and a relative target", () => {
    const markdown = '[![logo](images/logo.png "width=120")](docs/README.md "The manual")';

    expect(roundTrip(markdown).markdown.trim()).toBe(markdown);
  });

  it("keeps a row of badges on consecutive lines, without empty paragraphs between them", () => {
    const row = "[![A](a.svg)](https://a.example)\n[![B](b.svg)](https://b.example)\n![C](c.svg)";
    const { markdown, doc } = roundTrip(`${row}\n`);

    expect((doc.content ?? []).map((child) => child.type)).toEqual(["image", "image", "image"]);
    expect(markdown.trim()).toBe(row);
  });

  it("leaves a link around text and an image to the link mark", () => {
    const { doc } = roundTrip("[see ![A](a.svg)](https://a.example)\n");

    expect(findNode(doc, "image")?.attrs?.linkHref ?? null).toBeNull();
  });
});

// The image node is a block node, but `breaks: true` makes markdown-it put a
// softbreak between two image lines inside one paragraph. ProseMirror then
// splits the paragraph around each image and the leftover break becomes a
// paragraph of its own — a blank line between images nobody typed, and one
// more block the caret gets stuck in.
describe("line breaks around images", () => {
  function blockTypes(doc: JSONNode): string[] {
    return (doc.content ?? []).map((child) => child.type ?? "");
  }

  it("does not leave an empty paragraph between consecutive images", () => {
    const { doc } = roundTrip(
      "![a](images/a.png)\n![b](images/b.png)\n![c](images/c.png)\n"
    );

    expect(blockTypes(doc)).toEqual(["image", "image", "image"]);
  });

  it("drops the break between a paragraph and the image below it", () => {
    const { doc } = roundTrip("Test\nsecond\n![a](images/a.png)\n![b](images/b.png)\n");

    expect(blockTypes(doc)).toEqual(["paragraph", "image", "image"]);

    // The break that used to sit between "second" and the image is gone; the
    // one between the two text lines has to stay.
    const paragraph = doc.content?.[0];
    expect((paragraph?.content ?? []).map((child) => child.type)).toEqual([
      "text",
      "hardBreak",
      "text"
    ]);
  });

  it.each([
    "![a](images/a.png)\n![b](images/b.png)",
    "![a](images/a.png)\\\n![b](images/b.png)",
    "![a](images/a.png)\n\n![b](images/b.png)",
    "- item\n\n  ![a](images/a.png)\n  ![b](images/b.png)",
    "Text\n\n![a](images/a.png)\n![b](images/b.png)\n\nMore text"
  ])("writes images back with the separation the file had (%j)", (markdown) => {
    expect(roundTrip(markdown).markdown).toBe(markdown);
  });

  it("separates an image added in the editor by a blank line", () => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: [...buildPreviewExtensions(), EditorImage],
      content: "![a](images/a.png)\n"
    });
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: "image", attrs: { src: "images/b.png", alt: "b" } });
    const storage = editor.storage as { markdown?: { getMarkdown?: () => string } };

    expect(storage.markdown?.getMarkdown?.().trim()).toBe("![a](images/a.png)\n\n![b](images/b.png)");
    editor.destroy();
  });

  it("keeps line breaks between plain text lines as the file wrote them", () => {
    const { markdown } = roundTrip("Test\nsecond\nthird\n");

    expect(markdown.trim()).toBe("Test\nsecond\nthird");
  });
});
