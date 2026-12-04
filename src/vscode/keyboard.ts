// VS Code reads every keydown inside a webview and runs its own keybinding
// for it (the webview's host script listens on `window`). For a rich text
// editor that means two reactions to one key: ProseMirror undoes the last
// edit, and VS Code undoes the document as well; ProseMirror indents a list
// item on Tab, and VS Code moves the focus. Two rules keep each key with
// exactly one owner:
//
// 1. A key the editor consumed (ProseMirror calls preventDefault when a
//    keymap entry handled it) stops at the document and never reaches
//    `window`, so VS Code does not see it.
// 2. Undo and redo always belong to the editor, also when its history is
//    empty: VS Code's undo would otherwise step back through the
//    WorkspaceEdits the editor made, behind the editor's back.
//
// Everything else (Ctrl+S, Ctrl+P, Ctrl+Shift+P, Ctrl+Tab, ...) goes through
// to VS Code untouched. That includes the app-level shortcuts for the
// details panel (Ctrl+Shift+D) and Zen mode (Ctrl+Shift+Y): they are VS Code
// keybindings of this extension (package.json), active only in a ScribeDog
// note, so outside of it the keys keep their VS Code meaning (Run and Debug,
// Debug Console) and users rebind them in VS Code's keyboard shortcuts.

type KeyboardHandlers = {
  onFind: () => void;
  onSearchAllFiles: () => void;
};

function isPrimary(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey;
}

function isUndoRedo(event: KeyboardEvent): boolean {
  if (!isPrimary(event) || event.altKey) {
    return false;
  }

  const key = event.key.toLowerCase();
  return key === "z" || (key === "y" && !event.shiftKey);
}

export function installKeyboardBridge(handlers: KeyboardHandlers): () => void {
  // The app-level shortcuts ScribeDog handles outside the editor (its
  // useGlobalShortcuts, which this shell does not mount). Capture phase, so
  // they win before VS Code and before anything inside the page.
  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (!isPrimary(event)) {
      return;
    }

    const key = event.key.toLowerCase();

    if (event.altKey) {
      return;
    }

    if (key === "f" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onFind();
    } else if (key === "f" && event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onSearchAllFiles();
    }
  };

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isUndoRedo(event)) {
      event.stopPropagation();
    }
  };

  window.addEventListener("keydown", onWindowKeyDown, true);
  document.addEventListener("keydown", onDocumentKeyDown);

  return () => {
    window.removeEventListener("keydown", onWindowKeyDown, true);
    document.removeEventListener("keydown", onDocumentKeyDown);
  };
}
