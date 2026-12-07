// Saving writes back the blocks nobody edited in their source text. Parsing
// goes through markdown-it and a DOM, hence the jsdom environment.
// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createDocument, Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";

import { buildPreviewExtensions } from "@/lib/editor/extensions";
import { SourcePreservation } from "@/lib/editor/extensions/sourcePreservation";
import { replaceDocumentKeepingSelection } from "@/lib/editor/replaceDocument";

const editors: Editor[] = [];

function createEditor(content: string): Editor {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...buildPreviewExtensions(), SourcePreservation],
    content
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
});

type Storage = { markdown: { getMarkdown(): string; parser: { parse(markdown: string): string } } };

function getMarkdown(editor: Editor): string {
  return (editor.storage as unknown as Storage).markdown.getMarkdown();
}

/** The document the editor's own parser makes of `markdown`. */
function parse(editor: Editor, markdown: string) {
  const html = (editor.storage as unknown as Storage).markdown.parser.parse(markdown);
  return createDocument(html, editor.schema, editor.options.parseOptions);
}

type Doc = Editor["state"]["doc"];

/** The top-level blocks, without the empty paragraph the editor appends itself. */
function blocksOf(doc: Doc): Doc[] {
  const blocks: Doc[] = [];
  doc.forEach((node) => blocks.push(node));
  const last = blocks[blocks.length - 1];

  if (last && last.type.name === "paragraph" && last.content.size === 0) {
    blocks.pop();
  }

  return blocks;
}

/** Whether `markdown` reads back as the editor's document. */
function readsBackAs(editor: Editor, markdown: string): boolean {
  const expected = blocksOf(editor.state.doc);
  const actual = blocksOf(parse(editor, markdown));

  return expected.length === actual.length && expected.every((node, index) => node.eq(actual[index]));
}

/** What the plain serializer, without source preservation, writes for the document. */
function editorForm(editor: Editor): string {
  const plain = new Editor({ element: document.createElement("div"), extensions: buildPreviewExtensions() });
  editors.push(plain);
  const serializer = (plain.storage as unknown as { markdown: { serializer: { serialize(doc: unknown): string } } })
    .markdown.serializer;

  return serializer.serialize(plain.schema.nodeFromJSON(editor.state.doc.toJSON()));
}

/** Types `text` at the start of the first text in top-level block `index`. */
function typeInBlock(editor: Editor, index: number, text: string): boolean {
  let offset = 0;

  for (let i = 0; i < index; i += 1) {
    offset += editor.state.doc.child(i).nodeSize;
  }

  const block = editor.state.doc.child(index);
  let target: number | null = block.isTextblock ? offset + 1 : null;

  block.descendants((node, pos) => {
    if (target === null && node.isTextblock && !node.type.spec.code) {
      target = offset + 1 + pos + 1;
    }

    return target === null;
  });

  if (target === null) {
    return false;
  }

  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, target)).insertText(text));
  return true;
}

function changedLines(before: string, after: string): string[] {
  const counts = new Map<string, number>();

  for (const line of before.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);

  const added: string[] = [];

  for (const line of after.split("\n")) {
    const left = counts.get(line) ?? 0;

    if (left > 0) counts.set(line, left - 1);
    else added.push(line);
  }

  return added;
}

const withoutFinalNewline = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "");

describe("opening a note", () => {
  it("writes a note in another style back unchanged", () => {
    const markdown = [
      "Title",
      "=====",
      "",
      "* one",
      "* two",
      "",
      "1) first",
      "2) second",
      "",
      "Some __bold__ and _italic_ text.",
      "",
      "|a|b|",
      "|---|---|",
      "|1|2|",
      "",
      "    indented code"
    ].join("\n");

    expect(getMarkdown(createEditor(markdown))).toBe(markdown);
  });

  it("keeps several blank lines between blocks", () => {
    const markdown = "First\n\n\n\nSecond";

    expect(getMarkdown(createEditor(markdown))).toBe(markdown);
  });

  it("keeps a block that follows another without a blank line", () => {
    const markdown = "### Highlights\n- one\n- two";

    expect(getMarkdown(createEditor(markdown))).toBe(markdown);
  });

  it("keeps reference links and their definitions", () => {
    const markdown = "See [the docs][1] and [more].\n\nText.\n\n[1]: https://example.com/docs\n[more]: https://example.com/more";

    expect(getMarkdown(createEditor(markdown))).toBe(markdown);
  });

  it("normalizes nothing when CRLF line endings come in", () => {
    const editor = createEditor("* one\r\n* two\r\n\r\nText");

    expect(getMarkdown(editor)).toBe("* one\n* two\n\nText");
  });
});

describe("editing a note", () => {
  const note = [
    "Intro with __bold__.",
    "",
    "* alpha",
    "* beta",
    "",
    "A paragraph to edit.",
    "",
    "|a|b|",
    "|---|---|",
    "|1|2|"
  ].join("\n");

  it("writes only the edited block in the editor's form", () => {
    const editor = createEditor(note);

    typeInBlock(editor, 2, "New ");

    expect(getMarkdown(editor)).toBe(note.replace("A paragraph to edit.", "New A paragraph to edit."));
  });

  it("writes the edited block in the editor's form", () => {
    const editor = createEditor(note);

    typeInBlock(editor, 0, "X ");

    expect(getMarkdown(editor).split("\n")[0]).toBe("X Intro with **bold**.");
    expect(getMarkdown(editor)).toContain("|---|---|");
  });

  it("keeps reference definitions when the block before them is edited", () => {
    const markdown = "See [the docs][1].\n\nLast paragraph.\n\n[1]: https://example.com/docs";
    const editor = createEditor(markdown);

    typeInBlock(editor, 1, "Edited ");
    const written = getMarkdown(editor);

    expect(written).toContain("See [the docs][1].");
    expect(written).toContain("[1]: https://example.com/docs");
    expect(readsBackAs(editor, written)).toBe(true);
  });

  // Kept source text next to each other where they never were could read
  // back as one block. Such a pair goes to the plain serializer, so the
  // result is exactly what the editor wrote before source preservation.
  it.each([
    ["two lists", "* one\n* two\n\nBetween\n\n* three\n* four"],
    ["indented code after a list", "* one\n* two\n\nBetween\n\n    code"]
  ])("writes %s that meet after a deletion in the editor's form", (_name, markdown) => {
    const editor = createEditor(markdown);
    const first = editor.state.doc.child(0).nodeSize;
    const between = editor.state.doc.child(1).nodeSize;

    editor.view.dispatch(editor.state.tr.delete(first, first + between));

    expect(getMarkdown(editor)).toBe(editorForm(editor).replace(/\n+$/, ""));
  });

  it("keeps kept blocks next to a list apart", () => {
    const markdown = "* one\n* two\n\nBetween\n\nAfter";
    const editor = createEditor(markdown);
    const first = editor.state.doc.child(0).nodeSize;
    const between = editor.state.doc.child(1).nodeSize;

    editor.view.dispatch(editor.state.tr.delete(first, first + between));

    expect(getMarkdown(editor)).toBe("* one\n* two\n\nAfter");
    expect(readsBackAs(editor, getMarkdown(editor))).toBe(true);
  });
});

describe("content from outside", () => {
  it("takes over a new formatting of the same document", () => {
    const editor = createEditor("* one\n* two\n\nText");

    replaceDocumentKeepingSelection(editor, "- one\n- two\n\nText");

    expect(getMarkdown(editor)).toBe("- one\n- two\n\nText");
  });

  it("remembers the source of a note loaded with setContent", () => {
    const editor = createEditor("First note");

    editor.commands.setContent("* a\n* b", { emitUpdate: false });

    expect(getMarkdown(editor)).toBe("* a\n* b");
  });
});

// Real notes: every file is written back byte for byte, and after an edit
// in any one block the result still reads back as the edited document and
// differs from the file in that block only.
describe("documentation round trip", () => {
  const root = process.cwd();
  const files = [
    ...readdirSync(join(root, "docs"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => join(root, "docs", name)),
    ...readdirSync(join(root, "vscode", "sample"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => join(root, "vscode", "sample", name))
  ];

  it.each(files)("writes %s back unchanged", (file) => {
    const markdown = withoutFinalNewline(readFileSync(file, "utf8"));

    expect(getMarkdown(createEditor(markdown))).toBe(markdown);
  });

  it.each(files)("changes only the edited block in %s", (file) => {
    const markdown = withoutFinalNewline(readFileSync(file, "utf8"));
    const editor = createEditor(markdown);
    const count = editor.state.doc.childCount;

    // Every fifth block, to keep the run short; each from a fresh copy.
    for (let index = 0; index < count; index += 5) {
      editor.commands.setContent(markdown, { emitUpdate: false });

      if (!typeInBlock(editor, index, "Zq ")) {
        continue;
      }

      const written = getMarkdown(editor);

      expect(readsBackAs(editor, written), `block ${index}`).toBe(true);

      // The edit is among the new lines, and little else is: the edited
      // block in the editor's form, at most a list neighbour taken along.
      const added = changedLines(markdown, written);

      expect(added.some((line) => line.includes("Zq")), `block ${index}`).toBe(true);
      expect(added.length, `block ${index}: ${added.join(" / ")}`).toBeLessThan(40);
    }
    // A long manual page takes a few seconds on its own, and far longer late
    // in this file and on a busy CI runner, well past the default 5 s.
  }, 120_000);
});
