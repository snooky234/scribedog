import { TrailingNode as BaseTrailingNode } from "@tiptap/extensions";
import { Plugin, type Transaction } from "@tiptap/pm/state";

// StarterKit's trailing node, with one difference: the empty paragraph it adds
// after a closing code block, table or image is only an undo step when an
// edit is what made it necessary.
//
// A note that ends with such a block gets the paragraph on the first
// transaction after it opens, which some plugin fires right at mount without
// changing the document. Recorded in the history, it left Undo enabled in a
// note nobody had touched: Ctrl+Z took the paragraph away, the plugin put it
// back at once, and nothing visible happened. Added after transactions that
// change nothing, the paragraph is the editor settling the document it was
// given, not an edit.
//
// When an edit removes the last paragraph (a code block typed at the end),
// the paragraph stays part of that edit's undo step, as before: undoing the
// edit takes it away again.

/** Whether the appended paragraph settles the document rather than answering an edit. */
export function isSettlingTransaction(transactions: readonly Transaction[]): boolean {
  return transactions.every((transaction) => !transaction.docChanged);
}

export const TrailingNode = BaseTrailingNode.extend({
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => {
      const append = plugin.spec.appendTransaction;

      if (!append) {
        return plugin;
      }

      return new Plugin({
        ...plugin.spec,
        appendTransaction: (transactions, oldState, newState) => {
          const tr = append.call(plugin, transactions, oldState, newState);

          if (tr && isSettlingTransaction(transactions)) {
            tr.setMeta("addToHistory", false);
          }

          return tr;
        }
      });
    });
  }
});
