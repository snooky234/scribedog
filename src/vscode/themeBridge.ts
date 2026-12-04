// Applies the `scribedog.theme` setting in the webview. The theme store is
// the app's own, so every component reads its colours as it does in the app.
//
// For "vscode" the colours come from the CSS variables VS Code puts on
// <html> (and the theme class on <body>). They change in place when the user
// switches themes, which a MutationObserver sees; the host's "theme" message
// may arrive before or after that, so it is not what this waits for.

import { customThemeKey, presetThemeKey, useThemeStore } from "@/store/useThemeStore";

import type { ThemeKind, ThemeSetting } from "./protocol";
import { themeFromVsCodeColors, VSCODE_THEME_ID } from "./vscodeTheme";

let setting: ThemeSetting = "vscode";
let kind: ThemeKind = "light";
let observer: MutationObserver | null = null;
/** The colours last applied for "vscode", so a mutation that changed none
 *  (the store setting its own variables on <html>) does nothing. */
let appliedColors = "";

/** On <html> while the editor wears the VS Code theme's colours, for the few
 *  rules in styles.css that take a VS Code colour directly. */
const VSCODE_COLORS_CLASS = "scribedog-vscode-colors";

function markVsCodeColors(on: boolean): void {
  document.documentElement.classList.toggle(VSCODE_COLORS_CLASS, on);
}

function readVariable(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

function applyVsCodeColors(): void {
  const theme = themeFromVsCodeColors(readVariable);
  const store = useThemeStore.getState();

  if (!theme) {
    // Outside VS Code (the test harness) or an unreadable theme.
    appliedColors = "";
    markVsCodeColors(false);
    store.setTheme(kind);
    return;
  }

  markVsCodeColors(true);
  const colors = JSON.stringify(theme);
  const key = customThemeKey(VSCODE_THEME_ID);

  if (colors === appliedColors && store.theme === key) {
    return;
  }

  appliedColors = colors;
  store.saveCustomTheme(theme);

  if (store.theme !== key) {
    store.setTheme(key);
  }
}

function apply(): void {
  if (setting === "vscode") {
    applyVsCodeColors();
    return;
  }

  appliedColors = "";
  markVsCodeColors(false);
  useThemeStore.getState().setTheme(setting === "scribedog" ? kind : presetThemeKey(setting));
}

function watchVsCodeColors(): void {
  if (observer || typeof MutationObserver === "undefined") {
    return;
  }

  observer = new MutationObserver(() => {
    if (setting === "vscode") {
      applyVsCodeColors();
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
}

export function initTheme(initial: { setting: ThemeSetting; kind: ThemeKind }): void {
  setting = initial.setting;
  kind = initial.kind;
  apply();
  watchVsCodeColors();
}

export function setThemeSetting(next: ThemeSetting): void {
  setting = next;
  apply();
}

export function setThemeKind(next: ThemeKind): void {
  kind = next;
  apply();
}
