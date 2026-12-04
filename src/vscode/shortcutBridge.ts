// Applies `scribedog.shortcuts` to the app's shortcut store. Only in memory:
// the setting is the user's record of it, and the store's own persistence
// (shortcuts.json in the app) is never written from here.

import { useShortcutsStore } from "@/store/useShortcutsStore";

import { postToHost } from "@/platform/vscode/bridge";

import { describeShortcutProblem, overridesFromSetting } from "./shortcutSettings";

export function applyShortcutSetting(value: unknown): void {
  const { overrides, problems } = overridesFromSetting(value);
  useShortcutsStore.setState({ overrides, isLoaded: true });

  if (problems.length > 0) {
    const entries = value as Record<string, unknown>;
    postToHost({ type: "shortcutProblems", lines: problems.map((problem) => describeShortcutProblem(problem, entries[problem.id])) });
  }
}
