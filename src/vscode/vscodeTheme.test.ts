import { describe, expect, it } from "vitest";

import { findPresetTheme } from "@/lib/theme/presets";
import { resolveTheme } from "@/lib/theme/themeFormat";

import { isThemeSetting, THEME_SETTINGS } from "./protocol";
import { themeFromVsCodeColors } from "./vscodeTheme";

function reader(colors: Record<string, string>) {
  return (name: string) => colors[name] ?? "";
}

// Roughly VS Code's "Dark Modern" and "Light Modern".
const DARK_MODERN = {
  "--vscode-editor-background": "#1f1f1f",
  "--vscode-editor-foreground": "#cccccc",
  "--vscode-descriptionForeground": "#9d9d9d",
  "--vscode-textLink-foreground": "#4daafc"
};

const LIGHT_MODERN = {
  "--vscode-editor-background": "#ffffff",
  "--vscode-editor-foreground": "#3b3b3b",
  "--vscode-descriptionForeground": "#3b3b3b",
  "--vscode-textLink-foreground": "#005fb8"
};

describe("themeFromVsCodeColors", () => {
  it("builds a dark theme on the editor background of a dark VS Code theme", () => {
    const theme = themeFromVsCodeColors(reader(DARK_MODERN));

    expect(theme).toMatchObject({
      id: "vscode",
      mode: "dark",
      base: { background: "#1f1f1f", surface: "#1f1f1f", text: "#cccccc", muted: "#9d9d9d", accent: "#4daafc" }
    });
  });

  it("builds a light theme for a light VS Code theme", () => {
    expect(themeFromVsCodeColors(reader(LIGHT_MODERN))?.mode).toBe("light");
  });

  it("puts a transparent colour onto the editor background", () => {
    const theme = themeFromVsCodeColors(
      reader({ ...DARK_MODERN, "--vscode-descriptionForeground": "#ffffff80" })
    );

    // Half white on #1f1f1f.
    expect(theme?.base.muted).toBe("#8f8f8f");
  });

  it("reads the short hex spellings", () => {
    const theme = themeFromVsCodeColors(
      reader({ "--vscode-editor-background": "#000", "--vscode-editor-foreground": "#fff" })
    );

    expect(theme?.base).toMatchObject({ surface: "#000000", text: "#ffffff" });
  });

  it("falls back for colours a theme leaves out", () => {
    const theme = themeFromVsCodeColors(
      reader({
        "--vscode-editor-background": "#ffffff",
        "--vscode-foreground": "#000000",
        "--vscode-focusBorder": "#0090f1"
      })
    );

    expect(theme?.base).toMatchObject({ text: "#000000", accent: "#0090f1" });
    expect(theme?.base.muted).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("returns null without an editor background or text colour", () => {
    expect(themeFromVsCodeColors(reader({}))).toBeNull();
    expect(themeFromVsCodeColors(reader({ "--vscode-editor-background": "#ffffff" }))).toBeNull();
    expect(themeFromVsCodeColors(reader({ "--vscode-editor-background": "not a colour" }))).toBeNull();
  });

  it("gives a theme every token resolves from", () => {
    for (const colors of [DARK_MODERN, LIGHT_MODERN]) {
      const theme = themeFromVsCodeColors(reader(colors));

      expect(theme).not.toBeNull();
      expect(Object.keys(resolveTheme(theme!).root).length).toBeGreaterThan(20);
    }
  });
});

describe("isThemeSetting", () => {
  it("accepts the setting values only", () => {
    expect(isThemeSetting("vscode")).toBe(true);
    expect(isThemeSetting("midnight")).toBe(true);
    expect(isThemeSetting("custom:x")).toBe(false);
    expect(isThemeSetting(undefined)).toBe(false);
  });

  it("names a shipped template for every value but vscode and scribedog", () => {
    const templates = THEME_SETTINGS.filter((setting) => setting !== "vscode" && setting !== "scribedog");

    expect(templates.map((id) => findPresetTheme(id)?.id)).toEqual(templates);
  });
});
