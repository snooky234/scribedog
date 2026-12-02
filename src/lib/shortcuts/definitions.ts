import type { ShortcutBinding } from "@/lib/shortcuts/binding";

/**
 * Where a shortcut is evaluated. "global" handlers listen on the window and
 * fire regardless of focus; "editor" handlers run inside ProseMirror's
 * keydown handling and only fire while the editor has focus.
 */
export type ShortcutScope = "global" | "editor";

/** Grouping in the shortcuts dialog only. */
export type ShortcutCategory = "app" | "ai" | "format";

export type ShortcutActionId =
  | "openFolder"
  | "newFile"
  | "saveFile"
  | "printFile"
  | "findReplace"
  | "zenMode"
  | "toggleSpellcheck"
  | "togglePageLines"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "shortcutsOverview"
  | "navigateBack"
  | "navigateForward"
  | "closeWorkingSetEntry"
  | "toggleChat"
  | "newChat"
  | "toggleDetailsPanel"
  | "aiEditDialog"
  | "aiVoiceDialog"
  | "dictation"
  | "aiCheckDialog"
  | "bold"
  | "italic"
  | "underline"
  | "highlight"
  | "strikethrough"
  | "insertLink"
  | "insertEmoji"
  | "bulletList"
  | "orderedList"
  | "checkbox"
  | "checkboxToggle"
  | "blockquote"
  | "inlineCode"
  | "codeBlock"
  | "insertPageBreak"
  | "insertDetails"
  | "reminder"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "moveListItemUp"
  | "moveListItemDown"
  | "moveTableColumnLeft"
  | "moveTableColumnRight"
  | "togglePlacemark"
  | "nextPlacemark"
  | "previousPlacemark"
  | "toggleFold"
  | "foldAllHeadings"
  | "unfoldAllHeadings";

export type ShortcutDefinition = {
  id: ShortcutActionId;
  scope: ShortcutScope;
  category: ShortcutCategory;
  descriptionKey: string;
  /** null: no combo out of the box; the user can assign one. */
  defaultBinding: ShortcutBinding | null;
  /**
   * Extra combos accepted *only* while the action still uses its default —
   * they exist so the stock bindings keep working across keyboard layouts
   * (e.g. Ctrl+Shift+= for zoom in on US layouts). Once the user assigns
   * their own combo, only that combo counts.
   */
  defaultAlternates?: ShortcutBinding[];
};

type Modifiers = { ctrl?: boolean; alt?: boolean; shift?: boolean };

function combo(modifiers: Modifiers, code: string, key: string, label: string): ShortcutBinding {
  return {
    ctrl: modifiers.ctrl === true,
    alt: modifiers.alt === true,
    shift: modifiers.shift === true,
    code,
    key,
    label
  };
}

function letter(modifiers: Modifiers, character: string): ShortcutBinding {
  return combo(modifiers, `Key${character.toUpperCase()}`, character.toLowerCase(), character.toUpperCase());
}

function digit(modifiers: Modifiers, character: string): ShortcutBinding {
  return combo(modifiers, `Digit${character}`, character, character);
}

const CTRL: Modifiers = { ctrl: true };
const CTRL_SHIFT: Modifiers = { ctrl: true, shift: true };

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: "openFolder",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.openFolder",
    defaultBinding: letter(CTRL, "O")
  },
  {
    id: "newFile",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.newFile",
    defaultBinding: letter(CTRL, "N")
  },
  {
    id: "saveFile",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.saveFile",
    defaultBinding: letter(CTRL, "S")
  },
  {
    id: "printFile",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.printFile",
    defaultBinding: letter(CTRL, "P")
  },
  {
    id: "findReplace",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.findReplace",
    defaultBinding: letter(CTRL, "F")
  },
  {
    id: "zenMode",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.zenMode",
    defaultBinding: letter(CTRL_SHIFT, "Y")
  },
  {
    id: "toggleSpellcheck",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.toggleSpellcheck",
    defaultBinding: letter({ ctrl: true, alt: true, shift: true }, "X")
  },
  {
    id: "togglePageLines",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.togglePageLines",
    defaultBinding: null
  },
  {
    id: "zoomIn",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.zoomIn",
    defaultBinding: combo(CTRL, "Equal", "+", "+"),
    // US layouts put "+" behind Shift on the same physical key.
    defaultAlternates: [combo(CTRL_SHIFT, "Equal", "+", "+")]
  },
  {
    id: "zoomOut",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.zoomOut",
    defaultBinding: combo(CTRL, "Minus", "-", "-")
  },
  {
    id: "zoomReset",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.zoomReset",
    defaultBinding: digit(CTRL, "0")
  },
  {
    id: "shortcutsOverview",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.shortcutsOverview",
    // German layouts have "#" on the physical Backslash key.
    defaultBinding: combo(CTRL, "Backslash", "#", "#"),
    defaultAlternates: [combo(CTRL_SHIFT, "Backslash", "#", "#")]
  },
  {
    id: "navigateBack",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.navigateBack",
    defaultBinding: combo({ alt: true }, "ArrowLeft", "", "←")
  },
  {
    id: "navigateForward",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.navigateForward",
    defaultBinding: combo({ alt: true }, "ArrowRight", "", "→")
  },
  {
    id: "closeWorkingSetEntry",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.closeWorkingSetEntry",
    defaultBinding: letter(CTRL, "W")
  },
  {
    id: "toggleChat",
    scope: "global",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.toggleChat",
    defaultBinding: letter(CTRL_SHIFT, "A")
  },
  {
    id: "newChat",
    scope: "global",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.newChat",
    defaultBinding: letter(CTRL_SHIFT, "N")
  },
  {
    id: "toggleDetailsPanel",
    scope: "global",
    category: "app",
    descriptionKey: "shortcutsDialog.items.toggleDetailsPanel",
    defaultBinding: letter(CTRL_SHIFT, "D")
  },
  {
    id: "aiEditDialog",
    scope: "editor",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.aiEditDialog",
    defaultBinding: letter(CTRL, "E")
  },
  {
    id: "aiVoiceDialog",
    scope: "editor",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.aiVoiceDialog",
    defaultBinding: letter(CTRL_SHIFT, "E")
  },
  {
    id: "dictation",
    scope: "editor",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.dictation",
    defaultBinding: letter(CTRL_SHIFT, "W")
  },
  {
    id: "aiCheckDialog",
    scope: "editor",
    category: "ai",
    descriptionKey: "shortcutsDialog.items.aiCheckDialog",
    defaultBinding: letter(CTRL_SHIFT, "X")
  },
  {
    id: "bold",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.bold",
    defaultBinding: letter(CTRL, "B")
  },
  {
    id: "italic",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.italic",
    defaultBinding: letter(CTRL, "I")
  },
  {
    id: "underline",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.underline",
    defaultBinding: letter(CTRL, "U")
  },
  {
    id: "highlight",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.highlight",
    defaultBinding: letter(CTRL_SHIFT, "H")
  },
  {
    id: "strikethrough",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.strikethrough",
    defaultBinding: letter(CTRL, "D")
  },
  {
    id: "insertLink",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.insertLink",
    defaultBinding: letter(CTRL, "L")
  },
  {
    id: "insertEmoji",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.insertEmoji",
    // Not Ctrl+Alt+E: on a German or French keyboard that is AltGr+E, the euro sign.
    defaultBinding: letter(CTRL_SHIFT, "M")
  },
  {
    id: "bulletList",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.bulletList",
    defaultBinding: combo(CTRL, "Period", ".", ".")
  },
  {
    id: "orderedList",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.orderedList",
    defaultBinding: letter(CTRL_SHIFT, "O")
  },
  {
    id: "checkbox",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.checkbox",
    defaultBinding: combo(CTRL, "Comma", ",", ",")
  },
  {
    id: "checkboxToggle",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.checkboxToggle",
    // Shift turns "," into "<" on many layouts, so only the code can match.
    defaultBinding: combo(CTRL_SHIFT, "Comma", "", ",")
  },
  {
    id: "blockquote",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.blockquote",
    defaultBinding: letter(CTRL, "Q")
  },
  {
    id: "inlineCode",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.inlineCode",
    defaultBinding: letter(CTRL, "G")
  },
  {
    id: "codeBlock",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.codeBlock",
    defaultBinding: letter(CTRL, "K")
  },
  {
    id: "insertPageBreak",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.insertPageBreak",
    // The page break key of Word, LibreOffice and Google Docs. TipTap's own
    // Mod-Enter (a hard line break) gives way; Shift+Enter still makes one.
    // The key "enter" also matches the numpad's Enter.
    defaultBinding: combo(CTRL, "Enter", "enter", "Enter")
  },
  {
    id: "insertDetails",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.insertDetails",
    // Next to the page break, the other block that is inserted rather than
    // formatted. Free on every platform the app or the server edition's
    // browser runs on (Ctrl+Alt+D would hide the Dock on a Mac).
    defaultBinding: combo(CTRL_SHIFT, "Enter", "enter", "Enter")
  },
  {
    id: "reminder",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.reminder",
    defaultBinding: letter({ ctrl: true, alt: true }, "R")
  },
  {
    id: "heading1",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading1",
    defaultBinding: digit(CTRL, "1")
  },
  {
    id: "heading2",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading2",
    defaultBinding: digit(CTRL, "2")
  },
  {
    id: "heading3",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading3",
    defaultBinding: digit(CTRL, "3")
  },
  {
    id: "heading4",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading4",
    defaultBinding: digit(CTRL, "4")
  },
  {
    id: "heading5",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading5",
    defaultBinding: digit(CTRL, "5")
  },
  {
    id: "heading6",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.heading6",
    defaultBinding: digit(CTRL, "6")
  },
  {
    id: "moveListItemUp",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.moveListItemUp",
    defaultBinding: combo({ alt: true, shift: true }, "ArrowUp", "", "↑")
  },
  {
    id: "moveListItemDown",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.moveListItemDown",
    defaultBinding: combo({ alt: true, shift: true }, "ArrowDown", "", "↓")
  },
  {
    id: "moveTableColumnLeft",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.moveTableColumnLeft",
    defaultBinding: combo({ alt: true, shift: true }, "ArrowLeft", "", "←")
  },
  {
    id: "moveTableColumnRight",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.moveTableColumnRight",
    defaultBinding: combo({ alt: true, shift: true }, "ArrowRight", "", "→")
  },
  // Placemarks (lib/editor/placemarkPlugin.ts). Not Ctrl+Alt: on German and
  // other European layouts that is AltGr and types a character.
  {
    id: "togglePlacemark",
    scope: "editor",
    category: "app",
    descriptionKey: "shortcutsDialog.items.togglePlacemark",
    defaultBinding: letter(CTRL_SHIFT, "B")
  },
  {
    id: "nextPlacemark",
    scope: "editor",
    category: "app",
    descriptionKey: "shortcutsDialog.items.nextPlacemark",
    defaultBinding: combo({ alt: true }, "PageDown", "", "PgDn")
  },
  {
    id: "previousPlacemark",
    scope: "editor",
    category: "app",
    descriptionKey: "shortcutsDialog.items.previousPlacemark",
    defaultBinding: combo({ alt: true }, "PageUp", "", "PgUp")
  },
  {
    id: "toggleFold",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.toggleFold",
    // Next to Ctrl+, and Ctrl+Shift+, (checkbox, tick it off) and Ctrl+.
    // (bullet list). Free in the app and in the browsers the server edition
    // runs in.
    defaultBinding: combo(CTRL_SHIFT, "Period", "", ".")
  },
  {
    id: "foldAllHeadings",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.foldAllHeadings",
    defaultBinding: null
  },
  {
    id: "unfoldAllHeadings",
    scope: "editor",
    category: "format",
    descriptionKey: "shortcutsDialog.items.unfoldAllHeadings",
    defaultBinding: null
  }
];

export const SHORTCUT_DEFINITIONS_BY_ID = new Map<ShortcutActionId, ShortcutDefinition>(
  SHORTCUT_DEFINITIONS.map((definition) => [definition.id, definition])
);

export const SHORTCUT_CATEGORY_ORDER: ShortcutCategory[] = ["app", "ai", "format"];

/**
 * The actions that talk to a language model, and so go away with the "show
 * AI features" switch. Not the whole "ai" category: dictation runs on the
 * local speech model and works without any AI endpoint.
 */
const AI_FEATURE_ACTIONS = new Set<ShortcutActionId>([
  "toggleChat",
  "newChat",
  "aiEditDialog",
  "aiVoiceDialog",
  "aiCheckDialog"
]);

export function requiresAiFeatures(id: ShortcutActionId): boolean {
  return AI_FEATURE_ACTIONS.has(id);
}

export function isShortcutActionId(value: string): value is ShortcutActionId {
  return SHORTCUT_DEFINITIONS_BY_ID.has(value as ShortcutActionId);
}
