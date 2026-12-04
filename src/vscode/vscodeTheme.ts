// The "vscode" theme setting: ScribeDog's palette built from the colours of
// the active VS Code theme. VS Code hands every webview its theme as CSS
// variables (--vscode-editor-background and so on) and updates them the
// moment the user switches themes. ScribeDog's themes are made of six base
// colours that lib/theme/derive.ts turns into every token, so mapping those
// six is enough for the editor to sit in any VS Code theme without a seam.
//
// Pure: the caller reads the variables, this file only maps them.

import { rgbToHex } from "@/lib/color";
import { isDarkColor, type ThemeBaseColors } from "@/lib/theme/derive";
import { parseCssColor } from "@/lib/theme/oklab";
import type { CustomTheme } from "@/lib/theme/themeFormat";

/** Id of the theme this file builds; a `custom:` theme of the webview's own store. */
export const VSCODE_THEME_ID = "vscode";

/** The VS Code colours read, each with the ones to try when a theme leaves it out. */
export const VSCODE_COLOR_VARIABLES = {
  surface: ["--vscode-editor-background"],
  text: ["--vscode-editor-foreground", "--vscode-foreground"],
  muted: ["--vscode-descriptionForeground", "--vscode-disabledForeground"],
  accent: ["--vscode-textLink-foreground", "--vscode-focusBorder", "--vscode-button-background"]
} as const;

type Rgb = { r: number; g: number; b: number };

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return {
    r: Math.round(from.r + (to.r - from.r) * amount),
    g: Math.round(from.g + (to.g - from.g) * amount),
    b: Math.round(from.b + (to.b - from.b) * amount)
  };
}

/** The colour as it shows on `backdrop`: VS Code gives many colours with
 *  transparency (#rrggbbaa), and a theme stores opaque `#rrggbb`. */
function opaqueOn(value: string, backdrop: Rgb | null): Rgb | null {
  // A theme file may spell a colour "#fff" or "#fff8"; the parser reads the long forms.
  const short = /^#([0-9a-f]{3,4})$/i.exec(value);
  const color = parseCssColor(short ? `#${[...short[1]].map((digit) => digit + digit).join("")}` : value);

  if (!color) {
    return null;
  }

  const rgb = { r: color.r, g: color.g, b: color.b };

  if (color.alpha >= 1) {
    return rgb;
  }

  return backdrop ? mix(backdrop, rgb, color.alpha) : null;
}

function firstColor(read: (name: string) => string, names: readonly string[], backdrop: Rgb | null): Rgb | null {
  for (const name of names) {
    const value = read(name).trim();
    const rgb = value ? opaqueOn(value, backdrop) : null;

    if (rgb) {
      return rgb;
    }
  }

  return null;
}

// How far from the page towards the text the built-in themes put their
// "chrome" colour (scrollbars, the tint of hover and selection), measured on
// tokens.css: #767a7f between #ffffff and #0f172a, #a0a0a4 between #18181a
// and #e2e8f0. VS Code's own scrollbar colour is no substitute: it is a faint
// overlay, and derive.ts would scale every hover off it.
const CHROME_AMOUNT = { light: 0.57, dark: 0.67 };
// Fallback for a theme without a description colour.
const MUTED_AMOUNT = 0.6;

/**
 * The ScribeDog theme for the VS Code colours `read` returns, or null when
 * the editor background or text colour is missing (outside VS Code, or a
 * theme that cannot be read): the caller then keeps the built-in theme.
 */
export function themeFromVsCodeColors(read: (name: string) => string): CustomTheme | null {
  const surface = firstColor(read, VSCODE_COLOR_VARIABLES.surface, null);
  const text = surface && firstColor(read, VSCODE_COLOR_VARIABLES.text, surface);

  if (!surface || !text) {
    return null;
  }

  const surfaceHex = rgbToHex(surface);
  const mode = isDarkColor(surfaceHex) ? "dark" : "light";
  const muted = firstColor(read, VSCODE_COLOR_VARIABLES.muted, surface) ?? mix(surface, text, MUTED_AMOUNT);
  const accent = firstColor(read, VSCODE_COLOR_VARIABLES.accent, surface) ?? text;

  const base: ThemeBaseColors = {
    // The window behind the document card is the editor background too: in
    // VS Code the tab is the frame, a second tone around it would be a seam.
    background: surfaceHex,
    surface: surfaceHex,
    text: rgbToHex(text),
    muted: rgbToHex(muted),
    chrome: rgbToHex(mix(surface, text, CHROME_AMOUNT[mode])),
    accent: rgbToHex(accent)
  };

  return { id: VSCODE_THEME_ID, name: "VS Code", mode, base };
}
