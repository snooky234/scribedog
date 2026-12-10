import { describe, expect, it } from "vitest";

import { findSection, lastLineWithin, outlineOf, parseLineArgument } from "./noteSlice";

const NOTE = [
  "# Kunde A", // 1
  "Einleitung", // 2
  "## Entscheidungen", // 3
  "Wir nehmen Variante B.", // 4
  "### Details", // 5
  "Budget 12k", // 6
  "## Offene Punkte", // 7
  "Termin klären", // 8
  "# Kunde B", // 9
  "## Entscheidungen", // 10
  "Noch keine." // 11
].join("\n");

describe("outlineOf", () => {
  it("lists headings with their level and line number", () => {
    expect(outlineOf("# Eins\ntext\n\n## Zwei\n### Drei")).toEqual([
      { level: 1, title: "Eins", line: 1 },
      { level: 2, title: "Zwei", line: 4 },
      { level: 3, title: "Drei", line: 5 }
    ]);
  });

  // A "# comment" inside a shell snippet is not a heading.
  it("ignores everything inside a code fence", () => {
    expect(outlineOf("# Echt\n```sh\n# nur ein Kommentar\n```\n## Auch echt")).toEqual([
      { level: 1, title: "Echt", line: 1 },
      { level: 2, title: "Auch echt", line: 5 }
    ]);
  });
});

describe("findSection", () => {
  it("runs from the heading to the next heading of the same or a higher level", () => {
    expect(findSection(NOTE, "Offene Punkte")).toMatchObject({ kind: "found", startLine: 7, endLine: 8 });
  });

  it("includes the subsections", () => {
    expect(findSection(NOTE, "Kunde A > Entscheidungen")).toMatchObject({
      kind: "found",
      startLine: 3,
      endLine: 6,
      trail: "Kunde A > Entscheidungen"
    });
  });

  it("runs to the end of the note for the last section", () => {
    expect(findSection(NOTE, "Kunde B")).toMatchObject({ startLine: 9, endLine: 11 });
  });

  it("tells a repeated heading apart by its parent, and counts it otherwise", () => {
    expect(findSection(NOTE, "Kunde B > Entscheidungen")).toMatchObject({ startLine: 10, endLine: 11 });
    expect(findSection(NOTE, "Entscheidungen")).toMatchObject({ startLine: 3, occurrences: 2 });
  });

  it("ignores case, extra spaces and leading #'s copied from the outline", () => {
    expect(findSection(NOTE, "## offene   punkte")).toMatchObject({ startLine: 7 });
  });

  it("accepts a shortened title when only one heading contains it", () => {
    expect(findSection(NOTE, "Offene")).toMatchObject({ startLine: 7 });
    // Both "Kunde A" and "Kunde B" contain it, so it is no answer.
    expect(findSection(NOTE, "Kunde")).toMatchObject({ kind: "missing" });
  });

  it("hands back the headings when the section is not there", () => {
    const lookup = findSection(NOTE, "Zeitplan");

    expect(lookup.kind).toBe("missing");
    expect(lookup.kind === "missing" && lookup.headings.map((heading) => heading.title)).toContain("Details");
  });
});

describe("lastLineWithin", () => {
  const lines = ["aaaa", "bbbb", "cccc", "dddd"];

  it("keeps the whole range when it fits", () => {
    expect(lastLineWithin(lines, 1, 4, 100)).toBe(4);
  });

  it("ends at the last whole line that fits", () => {
    // Each line costs five characters with its line break.
    expect(lastLineWithin(lines, 1, 4, 12)).toBe(2);
    expect(lastLineWithin(lines, 2, 4, 10)).toBe(3);
  });

  it("hands back one overlong line rather than nothing", () => {
    expect(lastLineWithin(["x".repeat(50), "y"], 1, 2, 10)).toBe(1);
  });
});

describe("parseLineArgument", () => {
  it("takes numbers and numeric strings, and nothing else", () => {
    expect(parseLineArgument(12)).toBe(12);
    expect(parseLineArgument("40")).toBe(40);
    expect(parseLineArgument(undefined)).toBeNull();
    expect(parseLineArgument("ab")).toBeNull();
  });
});
