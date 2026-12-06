import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

import { alignSpacers, computeRenderedDiff, diffTokens, tokenize, topLevelPairs } from "./renderedDiff";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    heading: { group: "block", content: "text*", attrs: { level: { default: 1 } } },
    taskList: { group: "block", content: "taskItem+" },
    taskItem: { content: "paragraph+", attrs: { checked: { default: false } } },
    image: { group: "block", attrs: { src: { default: "" } } },
    text: {}
  },
  marks: { bold: {} }
});

const p = (text: string) => schema.node("paragraph", null, text ? [schema.text(text)] : []);
const h = (text: string, level = 1) => schema.node("heading", { level }, [schema.text(text)]);
const doc = (...blocks: ProseMirrorNode[]) => schema.node("doc", null, blocks);
const task = (text: string, checked: boolean) =>
  schema.node("taskList", null, [schema.node("taskItem", { checked }, [p(text)])]);

/** The text a range covers. */
const textAt = (node: ProseMirrorNode, range: { from: number; to: number }) => node.textBetween(range.from, range.to);

describe("tokenize", () => {
  it("splits words, spaces and punctuation", () => {
    expect(tokenize("Hallo, Welt 42!")).toEqual(["Hallo", ",", " ", "Welt", " ", "42", "!"]);
  });
});

describe("diffTokens", () => {
  it("marks a replaced word on both sides", () => {
    const { removed, added } = diffTokens(["a", " ", "b", " ", "c"], ["a", " ", "x", " ", "c"]);
    expect(removed).toEqual([false, false, true, false, false]);
    expect(added).toEqual([false, false, true, false, false]);
  });

  it("joins changed words across the space between them", () => {
    const { added } = diffTokens(["a", " ", "b"], ["x", " ", "y"]);
    expect(added).toEqual([true, true, true]);
  });
});

describe("computeRenderedDiff", () => {
  it("finds nothing in equal notes", () => {
    const result = computeRenderedDiff(doc(h("T"), p("a")), doc(h("T"), p("a")));
    expect(result.hunks).toEqual([]);
    expect(result.anchors).toHaveLength(2);
  });

  it("pairs a reworded paragraph and marks the words that differ", () => {
    const before = doc(p("one"), p("The quick fox jumps"), p("three"));
    const after = doc(p("one"), p("The slow fox jumps"), p("three"));
    const result = computeRenderedDiff(before, after);

    expect(result.hunks).toHaveLength(1);
    expect(result.original.blocks.map((block) => block.kind)).toEqual(["changed"]);
    expect(result.modified.blocks.map((block) => block.kind)).toEqual(["changed"]);
    expect(result.original.words.map((range) => textAt(before, range))).toEqual(["quick"]);
    expect(result.modified.words.map((range) => textAt(after, range))).toEqual(["slow"]);
    expect(result.anchors).toHaveLength(3);
  });

  it("shows a removed paragraph red and a gap on the other side", () => {
    const before = doc(p("a"), p("b"), p("c"));
    const after = doc(p("a"), p("c"));
    const result = computeRenderedDiff(before, after);

    expect(result.original.blocks).toEqual([{ from: 3, to: 6, kind: "removed", hunk: 0 }]);
    expect(result.modified.blocks).toEqual([]);
    // In front of "c" in the new version.
    expect(result.modified.gaps).toEqual([{ pos: 3, hunk: 0 }]);
    expect(result.hunks).toEqual([{ original: 3, modified: 3 }]);
  });

  it("shows an added paragraph at the end green, with the gap at the end of the old version", () => {
    const before = doc(p("a"));
    const after = doc(p("a"), p("new"));
    const result = computeRenderedDiff(before, after);

    expect(result.modified.blocks.map((block) => block.kind)).toEqual(["added"]);
    expect(result.original.gaps).toEqual([{ pos: before.content.size, hunk: 0 }]);
  });

  it("does not pair a removed paragraph with an unrelated new one", () => {
    const before = doc(p("a"), p("Conflicts are written to a log file."));
    const after = doc(p("a"), p("Symbolic links are followed once."));
    const result = computeRenderedDiff(before, after);

    expect(result.original.blocks.map((block) => block.kind)).toEqual(["removed"]);
    expect(result.modified.blocks.map((block) => block.kind)).toEqual(["added"]);
    expect(result.original.words).toEqual([]);
  });

  it("pairs a paragraph whose formatting alone changed, without word marks", () => {
    const bold = schema.node("paragraph", null, [schema.text("a "), schema.text("word", [schema.marks.bold.create()])]);
    const result = computeRenderedDiff(doc(p("a word")), doc(bold));

    expect(result.modified.blocks.map((block) => block.kind)).toEqual(["changed"]);
    expect(result.modified.words).toEqual([]);
  });

  it("does not pair blocks of different kinds", () => {
    const result = computeRenderedDiff(doc(p("a"), p("x")), doc(p("a"), schema.node("image", { src: "x.png" })));

    expect(result.original.blocks.map((block) => block.kind)).toEqual(["removed"]);
    expect(result.modified.blocks.map((block) => block.kind)).toEqual(["added"]);
  });

  it("counts letter case, formatting, heading level and a checked task as changes", () => {
    const bold = schema.node("paragraph", null, [schema.text("a "), schema.text("word", [schema.marks.bold.create()])]);

    expect(computeRenderedDiff(doc(p("Word")), doc(p("word"))).hunks).toHaveLength(1);
    expect(computeRenderedDiff(doc(p("a word")), doc(bold)).hunks).toHaveLength(1);
    expect(computeRenderedDiff(doc(h("T", 1)), doc(h("T", 2))).hunks).toHaveLength(1);
    expect(computeRenderedDiff(doc(task("x", false)), doc(task("x", true))).hunks).toHaveLength(1);
  });

  it("leaves empty paragraphs out", () => {
    expect(computeRenderedDiff(doc(p("a"), p(""), p("b")), doc(p("a"), p("b"))).hunks).toEqual([]);
  });

  it("keeps the anchors in order across several runs", () => {
    const before = doc(p("a"), p("b"), p("c"), p("d"));
    const after = doc(p("a"), p("B"), p("c"), p("e"), p("d"));
    const result = computeRenderedDiff(before, after);

    expect(result.hunks).toHaveLength(2);
    const originals = result.anchors.map(([original]) => original);
    const modifieds = result.anchors.map(([, modified]) => modified);
    expect(originals).toEqual([...originals].sort((x, y) => x - y));
    expect(modifieds).toEqual([...modifieds].sort((x, y) => x - y));
    expect(result.anchors).toHaveLength(4);
  });
});

describe("topLevelPairs", () => {
  it("lines up a list by its start only", () => {
    const list = (...items: string[]) => schema.node("taskList", null, items.map((text) => schema.node("taskItem", null, [p(text)])));
    const before = doc(p("a"), list("x", "y"), p("b"));
    const after = doc(p("a"), list("x", "z", "y"), p("b"));
    const pairs = topLevelPairs(before, after, computeRenderedDiff(before, after).anchors);

    expect(pairs.map(([original]) => before.resolve(original).depth)).toEqual([0, 0, 0]);
    expect(pairs).toHaveLength(3);
  });
});

describe("alignSpacers", () => {
  it("pushes the side that sits higher down, and everything below it", () => {
    // Block 1 is level; block 2 sits 40px higher on the left, block 3 too.
    expect(alignSpacers([[0, 0], [100, 140], [200, 240]], [[0, 0], [0, 0], [0, 0]])).toEqual([[0, 0], [40, 0], [0, 0]]);
  });

  it("gives back space before it adds some on the other side", () => {
    // The right side sits 20px higher; the left gives back 20 of its 30.
    expect(alignSpacers([[100, 80]], [[30, 0]])).toEqual([[10, 0]]);
    // Only 5 to give back: the right side gets the other 15.
    expect(alignSpacers([[100, 80]], [[5, 0]])).toEqual([[0, 15]]);
  });

  it("skips what cannot be measured", () => {
    expect(alignSpacers([[null, 10], [20, 50]], [[0, 0], [0, 0]])).toEqual([[0, 0], [30, 0]]);
  });

  it("leaves aligned spacers as they are", () => {
    expect(alignSpacers([[50, 50]], [[12, 12]])).toEqual([[12, 12]]);
  });
});
