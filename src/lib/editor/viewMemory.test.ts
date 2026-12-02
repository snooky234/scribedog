import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  VIEW_MEMORY_LIMIT,
  VIEW_MEMORY_STORAGE_KEY,
  clampSelection,
  flushViewMemory,
  forgetView,
  moveView,
  parseViewMemory,
  recallView,
  rememberFolded,
  rememberScroll,
  rememberSelection,
  rememberTableWidths,
  rememberView,
  resetViewMemory
} from "./viewMemory";

function fakeStorage(): Storage {
  const data = new Map<string, string>();

  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value))
  };
}

describe("viewMemory", () => {
  let storage: Storage;

  beforeEach(() => {
    vi.useFakeTimers();
    storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);
    resetViewMemory();
  });

  afterEach(() => {
    resetViewMemory();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("returns null for a note never seen", () => {
    expect(recallView("/v/a.md")).toBeNull();
  });

  it("keeps scroll and selection updates apart", () => {
    rememberScroll("/v/a.md", 420);
    rememberSelection("/v/a.md", 12, 30);
    rememberScroll("/v/a.md", 500);

    expect(recallView("/v/a.md")).toEqual({ scrollTop: 500, anchor: 12, head: 30 });
  });

  it("keeps the folded headings through scroll and selection updates, and drops an empty list", () => {
    rememberFolded("/v/a.md", ["2:Notes#0"]);
    rememberScroll("/v/a.md", 100);
    rememberSelection("/v/a.md", 3, 3);

    expect(recallView("/v/a.md")).toEqual({ scrollTop: 100, anchor: 3, head: 3, folded: ["2:Notes#0"] });

    rememberFolded("/v/a.md", []);
    expect(recallView("/v/a.md")).toEqual({ scrollTop: 100, anchor: 3, head: 3 });
  });

  it("keeps the tables' own widths next to the folds, and drops an empty list", () => {
    rememberFolded("/v/a.md", ["2:Notes#0"]);
    rememberTableWidths("/v/a.md", [["Name|Wert#0", "content"]]);
    rememberScroll("/v/a.md", 100);
    flushViewMemory();
    resetViewMemory();

    expect(recallView("/v/a.md")).toEqual({
      scrollTop: 100,
      anchor: 0,
      head: 0,
      folded: ["2:Notes#0"],
      tableWidths: [["Name|Wert#0", "content"]]
    });

    rememberTableWidths("/v/a.md", []);
    expect(recallView("/v/a.md")?.tableWidths).toBeUndefined();
  });

  it("keeps the folded headings across a restart", () => {
    rememberFolded("/v/a.md", ["1:One#0", "3:Three#2"]);
    flushViewMemory();
    resetViewMemory();

    expect(recallView("/v/a.md")?.folded).toEqual(["1:One#0", "3:Three#2"]);
  });

  it("drops the least recently used note beyond the limit", () => {
    for (let index = 0; index < VIEW_MEMORY_LIMIT; index++) {
      rememberScroll(`/v/${index}.md`, index);
    }

    // Touching the oldest one makes it the newest.
    rememberScroll("/v/0.md", 7);
    rememberScroll("/v/new.md", 1);

    expect(recallView("/v/0.md")?.scrollTop).toBe(7);
    expect(recallView("/v/1.md")).toBeNull();
    expect(recallView("/v/new.md")?.scrollTop).toBe(1);
  });

  it("follows a rename and forgets a deleted note", () => {
    rememberView("/v/a.md", { scrollTop: 300, anchor: 5, head: 5 });
    moveView("/v/a.md", "/v/b.md");

    expect(recallView("/v/a.md")).toBeNull();
    expect(recallView("/v/b.md")).toEqual({ scrollTop: 300, anchor: 5, head: 5 });

    forgetView("/v/b.md");
    expect(recallView("/v/b.md")).toBeNull();
  });

  it("clamps a selection into a document that shrank meanwhile", () => {
    expect(clampSelection({ scrollTop: 0, anchor: 80, head: 120 }, 100)).toEqual({ anchor: 80, head: 100 });
    expect(clampSelection({ scrollTop: 0, anchor: -3, head: 4 }, 100)).toEqual({ anchor: 0, head: 4 });
  });

  it("survives a restart through localStorage, written once after scrolling stops", () => {
    rememberScroll("/v/a.md", 100);
    rememberScroll("/v/a.md", 200);
    rememberSelection("/v/a.md", 3, 9);

    expect(storage.getItem(VIEW_MEMORY_STORAGE_KEY)).toBeNull();

    vi.runAllTimers();
    resetViewMemory();

    expect(recallView("/v/a.md")).toEqual({ scrollTop: 200, anchor: 3, head: 9 });
  });

  it("writes immediately on flush, for a closing window", () => {
    rememberScroll("/v/a.md", 640);
    flushViewMemory();

    expect(parseViewMemory(storage.getItem(VIEW_MEMORY_STORAGE_KEY)).get("/v/a.md")?.scrollTop).toBe(640);
  });

  it("works without localStorage", () => {
    vi.stubGlobal("localStorage", undefined);
    resetViewMemory();

    rememberScroll("/v/a.md", 50);
    vi.runAllTimers();

    expect(recallView("/v/a.md")?.scrollTop).toBe(50);
  });
});

describe("parseViewMemory", () => {
  it("ignores garbage, other versions and malformed entries", () => {
    expect(parseViewMemory(null).size).toBe(0);
    expect(parseViewMemory("{not json").size).toBe(0);
    expect(parseViewMemory(JSON.stringify({ version: 2, entries: [] })).size).toBe(0);

    const parsed = parseViewMemory(
      JSON.stringify({
        version: 1,
        entries: [
          ["/v/ok.md", { scrollTop: 10, anchor: 1, head: 2 }],
          ["/v/negative.md", { scrollTop: -1, anchor: 1, head: 2 }],
          ["/v/text.md", { scrollTop: "10", anchor: 1, head: 2 }],
          ["", { scrollTop: 10, anchor: 1, head: 2 }],
          ["/v/missing.md"],
          7
        ]
      })
    );

    expect([...parsed.keys()]).toEqual(["/v/ok.md"]);
  });

  it("reads the folded list leniently, keeping only strings", () => {
    const raw = JSON.stringify({
      version: 1,
      entries: [
        ["/v/a.md", { scrollTop: 0, anchor: 0, head: 0, folded: ["1:A#0", 4, null] }],
        ["/v/b.md", { scrollTop: 0, anchor: 0, head: 0, folded: "1:A#0" }]
      ]
    });
    const parsed = parseViewMemory(raw);

    expect(parsed.get("/v/a.md")?.folded).toEqual(["1:A#0"]);
    expect(parsed.get("/v/b.md")).toEqual({ scrollTop: 0, anchor: 0, head: 0 });
  });

  it("reads the table widths strictly, keeping only known widths", () => {
    const raw = JSON.stringify({
      version: 1,
      entries: [
        [
          "/v/a.md",
          {
            scrollTop: 0,
            anchor: 0,
            head: 0,
            tableWidths: [["A#0", "full"], ["B#0", "wide"], ["C#0"], "D#0", [4, "content"], ["E#0", "content"]]
          }
        ],
        ["/v/b.md", { scrollTop: 0, anchor: 0, head: 0, tableWidths: { "A#0": "full" } }]
      ]
    });
    const parsed = parseViewMemory(raw);

    expect(parsed.get("/v/a.md")?.tableWidths).toEqual([
      ["A#0", "full"],
      ["E#0", "content"]
    ]);
    expect(parsed.get("/v/b.md")).toEqual({ scrollTop: 0, anchor: 0, head: 0 });
  });

  it("keeps only the newest entries when the stored list is longer than the limit", () => {
    const entries = Array.from({ length: VIEW_MEMORY_LIMIT + 5 }, (_, index) => [
      `/v/${index}.md`,
      { scrollTop: index, anchor: 0, head: 0 }
    ]);
    const parsed = parseViewMemory(JSON.stringify({ version: 1, entries }));

    expect(parsed.size).toBe(VIEW_MEMORY_LIMIT);
    expect(parsed.has("/v/4.md")).toBe(false);
    expect(parsed.has(`/v/${VIEW_MEMORY_LIMIT + 4}.md`)).toBe(true);
  });
});
