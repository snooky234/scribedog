import { describe, expect, it } from "vitest";

import {
  applyAssistantChange,
  createDefaultAssistant,
  hasUserAssistants,
  normalizeAssistants,
  parseAssistantsFile,
  serializeAssistantsFile,
  type Assistant
} from "./assistantModel";

function assistant(id: string, name = id): Assistant {
  return { id, emoji: "", name, description: "", instruction: "", toolAccess: "full", noteScope: "vault" };
}

describe("normalizeAssistants", () => {
  it("puts the default first and drops a second entry with the same id", () => {
    const list = normalizeAssistants([assistant("a"), assistant("a", "twin"), { id: "" }, null]);

    expect(list.map((entry) => [entry.id, entry.name])).toEqual([
      ["default", ""],
      ["a", "a"]
    ]);
  });
});

describe("hasUserAssistants", () => {
  it("is false for nothing but an untouched default", () => {
    expect(hasUserAssistants([createDefaultAssistant()])).toBe(false);
  });

  it("is true for an assistant of one's own or a changed default", () => {
    expect(hasUserAssistants([createDefaultAssistant(), assistant("a")])).toBe(true);
    expect(hasUserAssistants([{ ...createDefaultAssistant(), instruction: "Be brief." }])).toBe(true);
  });
});

describe("applyAssistantChange", () => {
  const base = [createDefaultAssistant(), assistant("a")];

  it("adds, replaces and removes, and does the same thing twice without harm", () => {
    const added = applyAssistantChange(base, { kind: "upsert", assistant: assistant("b") });
    const twice = applyAssistantChange(added, { kind: "upsert", assistant: assistant("b") });
    const renamed = applyAssistantChange(twice, { kind: "upsert", assistant: assistant("a", "Renamed") });
    const removed = applyAssistantChange(renamed, { kind: "remove", id: "b" });

    expect(twice).toEqual(added);
    expect(renamed.map((entry) => entry.name)).toEqual(["", "Renamed", "b"]);
    expect(removed.map((entry) => entry.id)).toEqual(["default", "a"]);
  });

  it("never removes the default", () => {
    expect(applyAssistantChange(base, { kind: "remove", id: "default" })).toEqual(base);
  });
});

describe("the assistants file", () => {
  it("survives a round trip", () => {
    const list = [createDefaultAssistant(), assistant("a")];

    expect(parseAssistantsFile(serializeAssistantsFile(list))).toEqual(list);
  });

  it("answers null for anything that is not an assistants file", () => {
    expect(parseAssistantsFile("{ broken")).toBeNull();
    expect(parseAssistantsFile("[]")).toBeNull();
    expect(parseAssistantsFile('{"version":1}')).toBeNull();
  });
});
