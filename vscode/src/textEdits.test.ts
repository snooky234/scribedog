import { describe, expect, it } from "vitest";

import {
  conventionsOf,
  countChangedLines,
  fromDocumentText,
  minimalReplacement,
  toDocumentText
} from "./textEdits";

function apply(before: string, after: string): string {
  const replacement = minimalReplacement(before, after);
  return replacement ? before.slice(0, replacement.start) + replacement.text + before.slice(replacement.end) : before;
}

describe("minimalReplacement", () => {
  it("needs no edit for identical texts", () => {
    expect(minimalReplacement("abc", "abc")).toBeNull();
  });

  it("turns a typed character into a one-character insert", () => {
    expect(minimalReplacement("Hallo Welt", "Hallo, Welt")).toEqual({ start: 5, end: 5, text: "," });
  });

  it.each([
    ["", "neu"],
    ["alt", ""],
    ["aa", "aaa"],
    ["a\r\nb\r\nc", "a\r\nX\r\nc"],
    ["a\r\nb", "a\r\n\r\nb"],
    ["Emoji 😀 hier", "Emoji 😃 hier"],
    ["x😀", "x😀😀"]
  ])("always yields the target (%j → %j)", (before, after) => {
    expect(apply(before, after)).toBe(after);
  });

  it("never cuts a surrogate pair", () => {
    expect(minimalReplacement("A😀B", "A😃B")?.text).toBe("😃");
  });

  it("never cuts between CR and LF", () => {
    const before = "a\r\nb";
    const replacement = minimalReplacement(before, "a\r\n\r\nb");

    expect(replacement).not.toBeNull();
    expect(before[(replacement?.start ?? 0) - 1]).not.toBe("\r");
    expect(before[(replacement?.end ?? 0) - 1]).not.toBe("\r");
  });
});

describe("document conventions", () => {
  it("survive the editor round trip (CRLF and final newline)", () => {
    const document = "# Titel\r\n\r\nText\r\n";
    const editorText = fromDocumentText(document).replace(/\n$/, "");

    expect(toDocumentText(editorText, conventionsOf(document, true))).toBe(document);
  });

  it("give a file without final newline none", () => {
    expect(toDocumentText("Text", conventionsOf("Text", false))).toBe("Text");
  });

  it("treat an empty document as one with a final newline", () => {
    expect(conventionsOf("", false).finalNewline).toBe(true);
  });
});

describe("countChangedLines", () => {
  it("counts only the lines that differ", () => {
    expect(countChangedLines("a\nb\nc", "a\nb\nc")).toBe(0);
    expect(countChangedLines("a\nb\nc", "a\nX\nc")).toBe(1);
    expect(countChangedLines("* a\n* b", "- a\n- b")).toBe(2);
    expect(countChangedLines("a\nb", "a\n\nb")).toBe(1);
  });

  it("counts two changes far apart as two lines, not the span between them", () => {
    expect(countChangedLines("x\n1\n2\n3\n4\ny", "X\n1\n2\n3\n4\nY")).toBe(2);
  });

  it("ignores line endings", () => {
    expect(countChangedLines("a\r\nb", "a\nb")).toBe(0);
  });
});
