import { describe, expect, it } from "vitest";

import { isInAgentScope, normalizeNoteScope, resolveAgentScope } from "./agentScope";

describe("resolveAgentScope", () => {
  it("keeps the whole vault for the vault scope, whatever is open", () => {
    expect(resolveAgentScope("vault", null)).toEqual({ kind: "vault" });
    expect(resolveAgentScope("vault", "Projekte/Plan.md")).toEqual({ kind: "vault" });
  });

  it("limits the folder scope to the folder of an open folder note", () => {
    expect(resolveAgentScope("folder", "Projekte/Kunde A/.scribedog-foldernote.md")).toEqual({
      kind: "folder",
      folder: "Projekte/Kunde A"
    });
  });

  it("normalizes backslashes in the open path", () => {
    expect(resolveAgentScope("folder", "Projekte\\.scribedog-foldernote.md")).toEqual({
      kind: "folder",
      folder: "Projekte"
    });
  });

  it("gives an ordinary note only itself, not its siblings", () => {
    expect(resolveAgentScope("folder", "Projekte/Plan.md")).toEqual({ kind: "open" });
  });

  it("does not turn a folder note in the vault root into the whole vault", () => {
    expect(resolveAgentScope("folder", ".scribedog-foldernote.md")).toEqual({ kind: "open" });
  });

  it("reaches nothing beyond the open note when no note is open", () => {
    expect(resolveAgentScope("folder", null)).toEqual({ kind: "open" });
    expect(resolveAgentScope("open", "Projekte/.scribedog-foldernote.md")).toEqual({ kind: "open" });
  });
});

describe("isInAgentScope", () => {
  const scope = { kind: "folder", folder: "Projekte/Kunde A" } as const;

  it("accepts notes in the folder and below it", () => {
    expect(isInAgentScope(scope, "Projekte/Kunde A/Angebot.md")).toBe(true);
    expect(isInAgentScope(scope, "Projekte/Kunde A/2026/Q1/Notizen.md")).toBe(true);
    expect(isInAgentScope(scope, "Projekte/Kunde A")).toBe(true);
  });

  it("compares case-insensitively and across separators", () => {
    expect(isInAgentScope(scope, "projekte\\kunde a\\Angebot.md")).toBe(true);
  });

  it("refuses siblings, parents and look-alike folder names", () => {
    expect(isInAgentScope(scope, "Projekte/Plan.md")).toBe(false);
    expect(isInAgentScope(scope, "Projekte/Kunde AB/Angebot.md")).toBe(false);
    expect(isInAgentScope(scope, "Kunde A/Angebot.md")).toBe(false);
  });

  it("contains everything for the vault scope and nothing for the open scope", () => {
    expect(isInAgentScope({ kind: "vault" }, "Irgendwo/Notiz.md")).toBe(true);
    expect(isInAgentScope({ kind: "open" }, "Projekte/Plan.md")).toBe(false);
  });
});

describe("normalizeNoteScope", () => {
  it("keeps known values and falls back to the vault for anything else", () => {
    expect(normalizeNoteScope("folder")).toBe("folder");
    expect(normalizeNoteScope("open")).toBe("open");
    expect(normalizeNoteScope(undefined)).toBe("vault");
    expect(normalizeNoteScope("everything")).toBe("vault");
  });
});
