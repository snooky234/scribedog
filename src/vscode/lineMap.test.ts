import { describe, expect, it } from "vitest";

import { mapLineRange } from "./lineMap";

describe("mapLineRange", () => {
  it("returns the range unchanged for the same text", () => {
    expect(mapLineRange({ start: 2, end: 3 }, "a\nb\nc", "a\nb\nc")).toEqual({ start: 2, end: 3 });
  });

  it("follows a line the file has twice the blank lines before", () => {
    // The editor writes one blank line where the file has two.
    const editor = "Title\n\nText\n\nMore";
    const file = "Title\n\n\nText\n\nMore";

    expect(mapLineRange({ start: 3, end: 3 }, editor, file)).toEqual({ start: 4, end: 4 });
    expect(mapLineRange({ start: 5, end: 5 }, editor, file)).toEqual({ start: 6, end: 6 });
  });

  it("maps a line the editor writes differently onto the file's line", () => {
    const editor = "| A |\n| --- |\n| 1 |";
    const file = "| A |\n|---|\n| 1 |";

    expect(mapLineRange({ start: 2, end: 2 }, editor, file)).toEqual({ start: 2, end: 2 });
    expect(mapLineRange({ start: 1, end: 3 }, editor, file)).toEqual({ start: 1, end: 3 });
  });

  it("widens to the whole changed stretch of the file", () => {
    const editor = "a\nx\nb";
    const file = "a\ny1\ny2\nb";

    expect(mapLineRange({ start: 2, end: 2 }, editor, file)).toEqual({ start: 2, end: 3 });
  });

  it("stays inside the file", () => {
    expect(mapLineRange({ start: 4, end: 9 }, "a\nb\nc\nd\ne", "a\nb")).toEqual({ start: 2, end: 2 });
  });
});
