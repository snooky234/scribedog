import type { ShortcutBinding } from "./binding";

// Reads a key combination written as text, the way VS Code's keybindings.json
// writes them ("ctrl+shift+b", "alt+up", "ctrl+."), into a ShortcutBinding.
// Case does not matter, "cmd" and "meta" count as Ctrl (the app never tells
// the two apart), "option" as Alt. Used where a user types shortcuts into a
// settings file instead of recording them in the shortcuts dialog.

const MODIFIERS: Record<string, "ctrl" | "alt" | "shift"> = {
  ctrl: "ctrl",
  control: "ctrl",
  cmd: "ctrl",
  meta: "ctrl",
  win: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift"
};

/** Keys with a fixed character: code, the character, its label. */
const PUNCTUATION: Record<string, [string, string]> = {
  ",": ["Comma", ","],
  ".": ["Period", "."],
  "/": ["Slash", "/"],
  ";": ["Semicolon", ";"],
  "'": ["Quote", "'"],
  "[": ["BracketLeft", "["],
  "]": ["BracketRight", "]"],
  "-": ["Minus", "-"],
  "=": ["Equal", "="],
  "`": ["Backquote", "`"],
  "\\": ["Backslash", "\\"]
};

/** Named keys: code, KeyboardEvent.key (lowercased, "" when it carries no signal), label. */
const NAMED: Record<string, [string, string, string]> = {
  up: ["ArrowUp", "", "↑"],
  down: ["ArrowDown", "", "↓"],
  left: ["ArrowLeft", "", "←"],
  right: ["ArrowRight", "", "→"],
  enter: ["Enter", "enter", "Enter"],
  space: ["Space", "", "Space"],
  tab: ["Tab", "", "Tab"],
  backspace: ["Backspace", "", "Backspace"],
  delete: ["Delete", "", "Delete"],
  insert: ["Insert", "", "Insert"],
  home: ["Home", "", "Home"],
  end: ["End", "", "End"],
  pageup: ["PageUp", "", "PgUp"],
  pagedown: ["PageDown", "", "PgDn"]
};

/** The binding for `text`, or null when it is not a key combination this reads. */
export function parseShortcutString(text: string): ShortcutBinding | null {
  const trimmed = text.trim().toLowerCase();

  if (trimmed === "") {
    return null;
  }

  // "ctrl++" and "ctrl+-": the last part is the key even when it is a "+".
  const parts = trimmed.endsWith("++") ? [...trimmed.slice(0, -2).split("+"), "+"] : trimmed.split("+");
  const keyPart = parts.pop()?.trim() ?? "";
  const modifiers = { ctrl: false, alt: false, shift: false };

  for (const part of parts) {
    const modifier = MODIFIERS[part.trim()];

    if (!modifier || modifiers[modifier]) {
      return null;
    }

    modifiers[modifier] = true;
  }

  const base = { ...modifiers };

  if (/^[a-z]$/.test(keyPart)) {
    return { ...base, code: `Key${keyPart.toUpperCase()}`, key: keyPart, label: keyPart.toUpperCase() };
  }

  if (/^[0-9]$/.test(keyPart)) {
    return { ...base, code: `Digit${keyPart}`, key: keyPart, label: keyPart };
  }

  const functionKey = /^f([1-9]|1[0-2])$/.exec(keyPart);

  if (functionKey) {
    return { ...base, code: `F${functionKey[1]}`, key: keyPart, label: `F${functionKey[1]}` };
  }

  if (keyPart === "+") {
    // Like the app's own zoom shortcut: "+" by what the layout types, on the "=" key.
    return { ...base, code: "Equal", key: "+", label: "+" };
  }

  const punctuation = PUNCTUATION[keyPart];

  if (punctuation) {
    // With Shift the key types another character, so only the physical key counts.
    return { ...base, code: punctuation[0], key: modifiers.shift ? "" : punctuation[1], label: punctuation[1] };
  }

  const named = NAMED[keyPart];

  if (named) {
    return { ...base, code: named[0], key: named[1], label: named[2] };
  }

  return null;
}
