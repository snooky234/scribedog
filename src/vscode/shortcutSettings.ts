// The setting `scribedog.shortcuts`: the editor's own shortcuts (bold,
// headings, lists, ...) rebound in VS Code's settings.json, as an object of
// action id to key combination ("bold": "ctrl+alt+b"). The app records them
// in its shortcuts dialog and keeps them in shortcuts.json; the extension has
// no such dialog, and settings are where VS Code users change things.
//
// The result goes into the app's own shortcut store as its overrides, so
// every rule of that store applies unchanged (a moved default stops working,
// see isRetiredDefault). The rules the dialog enforces while recording are
// checked here instead, entry by entry: an entry that breaks one is dropped
// and reported, the rest still apply.

import { bindingsConflict, hasPrimaryModifier, type ShortcutBinding } from "@/lib/shortcuts/binding";
import { requiresAiFeatures, SHORTCUT_DEFINITIONS, type ShortcutActionId } from "@/lib/shortcuts/definitions";
import { findFixedConflict } from "@/lib/shortcuts/fixed";
import { parseShortcutString } from "@/lib/shortcuts/parseCombo";
import { resolveBinding } from "@/lib/shortcuts/resolve";
import type { ShortcutOverrides } from "@/lib/shortcuts/storage";

// Editor actions the extension does not offer: page breaks and reminders are
// behind the platform's printing and reminder flags, dictation needs the
// voice input, and all three are absent in VS Code.
const NOT_IN_VSCODE = new Set<ShortcutActionId>(["insertPageBreak", "reminder", "dictation"]);

/**
 * The actions `scribedog.shortcuts` can rebind: the ones the editor itself
 * handles. The app-level ones (open folder, zoom, the chat ...) do not exist
 * in VS Code or are VS Code keybindings of the extension (Zen mode, details
 * panel), which VS Code's own keyboard shortcuts editor changes.
 */
export const VSCODE_SHORTCUT_IDS: readonly ShortcutActionId[] = SHORTCUT_DEFINITIONS.filter(
  (definition) => definition.scope === "editor" && !requiresAiFeatures(definition.id) && !NOT_IN_VSCODE.has(definition.id)
).map((definition) => definition.id);

const ALLOWED = new Set<string>(VSCODE_SHORTCUT_IDS);

export type ShortcutProblem =
  | { id: string; reason: "unknownAction" | "invalidCombo" | "noModifier" | "reservedCombo" }
  | { id: string; reason: "conflict"; with: string };

/** One line for the output channel. */
export function describeShortcutProblem(problem: ShortcutProblem, value: unknown): string {
  const entry = `"${problem.id}": ${JSON.stringify(value)}`;

  switch (problem.reason) {
    case "unknownAction":
      return `${entry}: not an editor action that can be rebound here`;
    case "invalidCombo":
      return `${entry}: not a key combination (write it like "ctrl+alt+b")`;
    case "noModifier":
      return `${entry}: needs Ctrl, Cmd or Alt, or it would swallow typing`;
    case "reservedCombo":
      return `${entry}: the editor uses this combination for copying or pasting`;
    case "conflict":
      return `${entry}: the same combination as "${problem.with}"`;
  }
}

function conflictOf(overrides: ShortcutOverrides, id: ShortcutActionId, binding: ShortcutBinding): ShortcutActionId | null {
  for (const other of VSCODE_SHORTCUT_IDS) {
    const existing = other === id ? null : resolveBinding(overrides, other);

    if (existing && bindingsConflict(existing, binding)) {
      return other;
    }
  }

  return null;
}

/** The overrides the setting's value describes, and what was dropped from it. */
export function overridesFromSetting(value: unknown): { overrides: ShortcutOverrides; problems: ShortcutProblem[] } {
  const overrides: ShortcutOverrides = {};
  const problems: ShortcutProblem[] = [];

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { overrides, problems };
  }

  for (const [id, text] of Object.entries(value as Record<string, unknown>)) {
    if (!ALLOWED.has(id)) {
      problems.push({ id, reason: "unknownAction" });
      continue;
    }

    const binding = typeof text === "string" ? parseShortcutString(text) : null;

    if (!binding) {
      problems.push({ id, reason: "invalidCombo" });
    } else if (!hasPrimaryModifier(binding)) {
      problems.push({ id, reason: "noModifier" });
    } else if (findFixedConflict(binding)) {
      problems.push({ id, reason: "reservedCombo" });
    } else {
      overrides[id as ShortcutActionId] = binding;
    }
  }

  // Conflicts are judged on the final set, so swapping two shortcuts works.
  // Dropping an entry brings its default back, which may clash in turn, so
  // this runs until nothing changes.
  for (let changed = true; changed; ) {
    changed = false;

    for (const id of Object.keys(overrides) as ShortcutActionId[]) {
      const binding = overrides[id];
      const other = binding ? conflictOf(overrides, id, binding) : null;

      if (other) {
        delete overrides[id];
        problems.push({ id, reason: "conflict", with: other });
        changed = true;
      }
    }
  }

  return { overrides, problems };
}
