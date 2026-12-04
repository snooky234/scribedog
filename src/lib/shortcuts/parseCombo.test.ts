import { describe, expect, it } from "vitest";

import { bindingsEqual } from "./binding";
import { SHORTCUT_DEFINITIONS_BY_ID } from "./definitions";
import { parseShortcutString } from "./parseCombo";

function defaultOf(id: Parameters<typeof SHORTCUT_DEFINITIONS_BY_ID.get>[0]) {
  const binding = SHORTCUT_DEFINITIONS_BY_ID.get(id)?.defaultBinding;

  if (!binding) {
    throw new Error(`no default for ${id}`);
  }

  return binding;
}

describe("parseShortcutString", () => {
  it.each([
    ["ctrl+b", "bold"],
    ["Ctrl+Shift+H", "highlight"],
    ["ctrl+1", "heading1"],
    ["ctrl+.", "bulletList"],
    ["ctrl+shift+,", "checkboxToggle"],
    ["alt+shift+up", "moveListItemUp"],
    ["alt+pagedown", "nextPlacemark"],
    ["ctrl+shift+enter", "insertDetails"]
  ] as const)("reads %s like the default of %s", (text, id) => {
    const parsed = parseShortcutString(text);

    expect(parsed).not.toBeNull();
    expect(bindingsEqual(parsed!, defaultOf(id))).toBe(true);
  });

  it("takes cmd, meta and option as Ctrl and Alt", () => {
    expect(parseShortcutString("cmd+option+k")).toMatchObject({ ctrl: true, alt: true, shift: false, code: "KeyK" });
    expect(parseShortcutString("meta+b")).toMatchObject({ ctrl: true, code: "KeyB" });
  });

  it("reads a plus as the key", () => {
    expect(parseShortcutString("ctrl++")).toMatchObject({ ctrl: true, code: "Equal", key: "+" });
  });

  it("reads function keys", () => {
    expect(parseShortcutString("alt+f12")).toMatchObject({ alt: true, code: "F12", label: "F12" });
  });

  it.each(["", "ctrl+", "ctrl+ctrl+b", "hyper+b", "ctrl+bb", "ctrl+f13", "ctrl+b c"])("refuses %j", (text) => {
    expect(parseShortcutString(text)).toBeNull();
  });
});
