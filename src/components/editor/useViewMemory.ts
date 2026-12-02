import { useEffect } from "react";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Editor as TipTapEditor } from "@tiptap/react";

import { applyFoldKeys, foldKeys, headingFoldKey } from "@/lib/editor/headingFold";
import { applyTableWidthKeys, tableWidthKey, tableWidthKeys } from "@/lib/editor/tableWidthOverride";
import {
  clampSelection,
  recallView,
  rememberFolded,
  rememberScroll,
  rememberSelection,
  rememberTableWidths
} from "@/lib/editor/viewMemory";
import { useRemindersStore } from "@/store/useRemindersStore";
import { useSearchStore } from "@/store/useSearchStore";

// How long a restored offset is held against the layout settling. Images
// load after the text and push everything below them down; until they are in,
// the browser clamps the offset to the shorter document.
const SETTLE_MS = 2000;

/**
 * Brings a note back where the reader left it, also across restarts
 * (issue #94), and keeps track of where that is. The editor is remounted per
 * file, so this runs once per opened note.
 *
 * A jump that opened the note at a particular spot wins over the remembered
 * place: a hit of the all-files search and a reminder from the sidebar list.
 * Both are still pending in their stores when the note mounts.
 */
export function useViewMemory(editor: TipTapEditor | null, filePath: string | null): void {
  useEffect(() => {
    if (!editor || editor.isDestroyed || !filePath) {
      return;
    }

    let scroller: HTMLElement | null = null;
    let restoring = false;
    let target = 0;
    let settleTimer: number | undefined;
    let frame: number | undefined;
    let resizeObserver: ResizeObserver | null = null;

    const onScroll = () => {
      if (scroller && !restoring) {
        rememberScroll(filePath, scroller.scrollTop);
      }
    };

    const applyTarget = () => {
      if (restoring && scroller && scroller.scrollTop !== target) {
        scroller.scrollTop = target;
      }
    };

    const endRestore = () => {
      restoring = false;
      resizeObserver?.disconnect();
      resizeObserver = null;
      window.clearTimeout(settleTimer);
      window.removeEventListener("wheel", stopRestoring, true);
      window.removeEventListener("touchstart", stopRestoring, true);
      window.removeEventListener("pointerdown", stopRestoring, true);
      window.removeEventListener("keydown", stopRestoring, true);
    };

    // Any input of the reader's own ends the restore: from then on the place
    // is theirs, and holding it would fight their scrolling. So does the
    // settle time running out.
    function stopRestoring() {
      if (!restoring) {
        return;
      }

      endRestore();

      if (scroller) {
        rememberScroll(filePath!, scroller.scrollTop);
      }
    }

    const restore = () => {
      if (!scroller || editor.isDestroyed) {
        return;
      }

      const searchTarget = useSearchStore.getState().pendingTarget;
      const reminderTarget = useRemindersStore.getState().revealRequest;
      const state = recallView(filePath);

      // Folds first, also when a jump wins below: the place is measured in
      // the folded layout, and a jump into a folded section opens it.
      if (state?.folded) {
        applyFoldKeys(editor.view, state.folded);
      }

      // Also before the place is measured: a table's width changes its height.
      if (state?.tableWidths) {
        applyTableWidthKeys(editor.view, state.tableWidths);
      }

      if (!state || searchTarget?.filePath === filePath || reminderTarget?.filePath === filePath) {
        return;
      }

      const { doc } = editor.state;
      const { anchor, head } = clampSelection(state, doc.content.size);

      try {
        const selection = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
        // No scrollIntoView: the offset below is the place, not the caret.
        editor.view.dispatch(editor.state.tr.setSelection(selection).setMeta("addToHistory", false));
      } catch {
        // A selection that no longer fits the document is left at the start.
      }

      if (state.scrollTop <= 0) {
        return;
      }

      target = state.scrollTop;
      restoring = true;
      scroller.scrollTop = target;

      resizeObserver = new ResizeObserver(applyTarget);
      resizeObserver.observe(editor.view.dom);
      settleTimer = window.setTimeout(stopRestoring, SETTLE_MS);
      window.addEventListener("wheel", stopRestoring, true);
      window.addEventListener("touchstart", stopRestoring, true);
      window.addEventListener("pointerdown", stopRestoring, true);
      window.addEventListener("keydown", stopRestoring, true);
    };

    // The view is attached to the page by EditorContent's own effect, which
    // can run after this one; wait for it rather than measure a detached node.
    const attach = (attempt: number) => {
      if (editor.isDestroyed) {
        return;
      }

      const dom = editor.view.dom as HTMLElement;
      scroller = dom.isConnected ? dom.closest<HTMLElement>(".editor-view__scroll") : null;

      if (!scroller) {
        if (attempt < 10) {
          frame = window.requestAnimationFrame(() => attach(attempt + 1));
        }
        return;
      }

      scroller.addEventListener("scroll", onScroll, { passive: true });
      restore();
    };

    const onSelectionUpdate = () => {
      const { anchor, head } = editor.state.selection;
      rememberSelection(filePath, anchor, head);
    };

    // Folding is a view state of its own; it changes without a selection
    // change (the chevron keeps the caret where it is).
    // So is a table's own width (tableWidthOverride.ts). Its key is the
    // header row's text, which an edit can change without moving the table,
    // so the keys are compared after every change while any table has one.
    let folds = headingFoldKey.getState(editor.state);
    let tableWidths = tableWidthKey.getState(editor.state);
    let tableWidthsStored = JSON.stringify(tableWidthKeys(editor.state));
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      const next = headingFoldKey.getState(editor.state);

      if (next !== folds) {
        folds = next;
        rememberFolded(filePath, foldKeys(editor.state));
      }

      const nextTableWidths = tableWidthKey.getState(editor.state);

      if (nextTableWidths !== tableWidths || (transaction.docChanged && nextTableWidths?.length)) {
        tableWidths = nextTableWidths;
        const keys = tableWidthKeys(editor.state);
        const serialized = JSON.stringify(keys);

        if (serialized !== tableWidthsStored) {
          tableWidthsStored = serialized;
          rememberTableWidths(filePath, keys);
        }
      }
    };

    editor.on("selectionUpdate", onSelectionUpdate);
    editor.on("transaction", onTransaction);
    attach(0);

    return () => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
      }

      // Nothing is recorded here: on unmount the scroller may already be
      // out of the page, where it reads 0, and the place was written by the
      // last scroll event anyway.
      endRestore();
      scroller?.removeEventListener("scroll", onScroll);
      editor.off("selectionUpdate", onSelectionUpdate);
      editor.off("transaction", onTransaction);
    };
  }, [editor, filePath]);
}
