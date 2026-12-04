import { platform } from "@/platform";
import { useSearchStore } from "@/store/useSearchStore";

/** The query of the find panel, or the selected text when the panel is empty. */
function currentQuery(): string {
  const { query } = useSearchStore.getState();

  if (query) {
    return query;
  }

  return window.getSelection()?.toString().split("\n")[0]?.trim() ?? "";
}

/**
 * Ctrl+Shift+F in the editor: VS Code's search view with the find panel's
 * query and options, or with the selection when nothing was searched yet.
 * The button in the find panel goes the same way (platform.externalSearch).
 */
export function searchInVsCode(): void {
  const { replaceText, caseSensitive, wholeWord } = useSearchStore.getState();

  platform.externalSearch?.search({
    query: currentQuery(),
    replace: replaceText,
    caseSensitive,
    wholeWord
  });
}
