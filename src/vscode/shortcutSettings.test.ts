import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { describeShortcutProblem, overridesFromSetting, VSCODE_SHORTCUT_IDS } from "./shortcutSettings";

describe("VSCODE_SHORTCUT_IDS", () => {
  it("are the editor's own actions without the AI and the hidden ones", () => {
    expect(VSCODE_SHORTCUT_IDS).toContain("bold");
    expect(VSCODE_SHORTCUT_IDS).toContain("heading6");
    expect(VSCODE_SHORTCUT_IDS).not.toContain("aiEditDialog");
    expect(VSCODE_SHORTCUT_IDS).not.toContain("insertPageBreak");
    expect(VSCODE_SHORTCUT_IDS).not.toContain("zenMode");
  });

  // settings.json completes the action names from the manifest's list, so a
  // new editor action has to be added there too.
  it("match the names vscode/package.json offers for scribedog.shortcuts", () => {
    const manifest = JSON.parse(readFileSync("vscode/package.json", "utf8")) as {
      contributes: { configuration: { properties: Record<string, { propertyNames?: { enum?: string[] } }> } };
    };
    const offered = manifest.contributes.configuration.properties["scribedog.shortcuts"].propertyNames?.enum;

    expect(offered).toEqual(VSCODE_SHORTCUT_IDS);
  });
});

describe("overridesFromSetting", () => {
  it("reads valid entries", () => {
    const { overrides, problems } = overridesFromSetting({ bold: "ctrl+alt+b", heading1: "alt+1" });

    expect(overrides.bold).toMatchObject({ ctrl: true, alt: true, code: "KeyB" });
    expect(overrides.heading1).toMatchObject({ alt: true, code: "Digit1" });
    expect(problems).toEqual([]);
  });

  it("lets two actions swap their shortcuts", () => {
    const { overrides, problems } = overridesFromSetting({ bold: "ctrl+i", italic: "ctrl+b" });

    expect(problems).toEqual([]);
    expect(Object.keys(overrides).sort()).toEqual(["bold", "italic"]);
  });

  it("drops an entry that takes another action's shortcut", () => {
    const { overrides, problems } = overridesFromSetting({ bold: "ctrl+i" });

    expect(overrides).toEqual({});
    expect(problems).toEqual([{ id: "bold", reason: "conflict", with: "italic" }]);
  });

  it("drops what the store would never accept and keeps the rest", () => {
    const { overrides, problems } = overridesFromSetting({
      zenMode: "ctrl+alt+z",
      bold: "shift+b",
      italic: "ctrl+c",
      underline: "nonsense",
      strikethrough: 5,
      highlight: "ctrl+alt+h"
    });

    expect(Object.keys(overrides)).toEqual(["highlight"]);
    expect(problems.map((problem) => [problem.id, problem.reason])).toEqual([
      ["zenMode", "unknownAction"],
      ["bold", "noModifier"],
      ["italic", "reservedCombo"],
      ["underline", "invalidCombo"],
      ["strikethrough", "invalidCombo"]
    ]);
  });

  it("ignores a value that is not an object", () => {
    expect(overridesFromSetting(["bold"])).toEqual({ overrides: {}, problems: [] });
    expect(overridesFromSetting(null)).toEqual({ overrides: {}, problems: [] });
  });

  it("describes a problem with the entry it is about", () => {
    expect(describeShortcutProblem({ id: "bold", reason: "conflict", with: "italic" }, "ctrl+i")).toBe(
      '"bold": "ctrl+i": the same combination as "italic"'
    );
  });
});
