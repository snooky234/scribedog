import { describe, expect, it } from "vitest";

import {
  assistantsExportFileName,
  buildImportedAssistants,
  MAX_IMPORT_BYTES,
  offeredAssistants,
  planAssistantImport,
  readImportSource
} from "./assistantImport";
import { createDefaultAssistant, serializeAssistantsFile, type Assistant } from "./assistantModel";

function assistant(id: string, name = id, instruction = ""): Assistant {
  return { id, emoji: "", name, description: "", instruction, toolAccess: "full", noteScope: "vault" };
}

let counter = 0;
const options = { defaultName: "Default (imported)", createId: () => `new-${++counter}` };

describe("readImportSource", () => {
  it("reads the vault file and the export, without an untouched default", () => {
    const source = readImportSource(serializeAssistantsFile([createDefaultAssistant(), assistant("a")]));

    expect(source).toEqual({ ok: true, assistants: [assistant("a")] });
  });

  it("reads the device list's shape too", () => {
    const content = JSON.stringify({ assistants: [assistant("a")], selectedAssistantId: "a" });

    expect(readImportSource(content).ok).toBe(true);
  });

  it("offers a changed default", () => {
    const changed = { ...createDefaultAssistant(), instruction: "Be brief." };
    const source = readImportSource(serializeAssistantsFile([changed]));

    expect(source.ok && source.assistants.map((entry) => entry.id)).toEqual(["default"]);
  });

  it("refuses what is not an assistants file, too large, or empty", () => {
    expect(readImportSource("{ broken")).toEqual({ ok: false, error: "unreadable" });
    expect(readImportSource(JSON.stringify({ theme: {} }))).toEqual({ ok: false, error: "unreadable" });
    expect(readImportSource(" ".repeat(MAX_IMPORT_BYTES + 1))).toEqual({ ok: false, error: "tooLarge" });
    expect(offeredAssistants([createDefaultAssistant()])).toEqual({ ok: false, error: "empty" });
  });
});

describe("planAssistantImport", () => {
  it("marks what the vault already has with the same content", () => {
    const existing = [createDefaultAssistant(), assistant("a"), assistant("b", "b", "old")];
    const plan = planAssistantImport([assistant("a"), assistant("b", "b", "new"), assistant("c")], existing);

    expect(plan.map((entry) => [entry.assistant.id, entry.alreadyPresent])).toEqual([
      ["a", true],
      ["b", false],
      ["c", false]
    ]);
  });

  it("finds a changed default that the vault's default already equals", () => {
    const changed = { ...createDefaultAssistant(), instruction: "Be brief." };

    expect(planAssistantImport([changed], [changed])[0].alreadyPresent).toBe(true);
  });
});

describe("buildImportedAssistants", () => {
  it("keeps a free id, so a second import of the same file finds them", () => {
    const [added] = buildImportedAssistants([assistant("c", "Translator")], [createDefaultAssistant()], options);

    expect(added).toEqual(assistant("c", "Translator"));
  });

  it("gives a taken id a new one and a taken name a number, never replacing anything", () => {
    const existing = [createDefaultAssistant(), assistant("a", "Editor", "mine")];
    const added = buildImportedAssistants(
      [assistant("a", "Editor", "theirs"), assistant("x", "Editor")],
      existing,
      options
    );

    expect(added.map((entry) => entry.name)).toEqual(["Editor (2)", "Editor (3)"]);
    expect(added[0].id).not.toBe("a");
    expect(added[1].id).toBe("x");
  });

  it("brings a default in as an ordinary assistant", () => {
    const changed = { ...createDefaultAssistant(), instruction: "Be brief." };
    const [added] = buildImportedAssistants([changed], [createDefaultAssistant()], options);

    expect(added.id).not.toBe("default");
    expect(added.name).toBe("Default (imported)");
    expect(added.instruction).toBe("Be brief.");
  });
});

describe("assistantsExportFileName", () => {
  it("names the file after the vault", () => {
    expect(assistantsExportFileName("My Novel")).toBe("scribedog-assistants-my-novel.json");
    expect(assistantsExportFileName("")).toBe("scribedog-assistants.json");
  });
});
