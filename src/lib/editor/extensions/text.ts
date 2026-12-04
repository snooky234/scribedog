import BaseText from "@tiptap/extension-text";

// tiptap-markdown's own text node runs every string through escapeHTML(),
// turning "<" into "&lt;" and ">" into "&gt;" on the way back to markdown.
// That default belongs to `html: true`, where the serializer has to keep the
// document's own markup apart from text that merely looks like markup. With
// `html: false` (see index.ts) raw HTML is never parsed: it stays visible
// text, the editor shows it verbatim, and escaping it on save rewrites the
// user's document. It cost every note its raw HTML ("<a class=...>" came back
// as "&lt;a class=...&gt;") and hit ordinary prose just as hard, since a plain
// "a < b" was rewritten too.
//
// The loss was invisible: the escaped form is what the store then held as the
// canonical content, so the note never looked unsaved, and searching the vault
// for "<a class" stopped finding a file the moment it had been opened once.
//
// Markdown escaping is a separate concern and stays on: state.text() still
// backslash-escapes "*", "[" and friends by itself. Only the HTML pass goes.
//
// One exception survives, inside a table cell. There the serializer writes a
// hard break as "<br>" (table.ts) because a cell cannot hold a real newline,
// and the parse side turns every "<br>" in a cell back into one. A "<br>"
// the user typed as text would be indistinguishable from it, so in a cell
// that one tag keeps its entity form. Text is the only place this is
// decidable: here the tag is known to be typed, while by the time the cell
// is assembled both spellings look the same.
const CELL_LINE_BREAK_PATTERN = /<(br\s*\/?)>/gi;

// The text after a line break inside a paragraph starts a line in the file.
// There "# x" opens a heading, "- x" a list, "> x" a quote, so the
// serializer has to escape them like at the start of a block. It does not on
// its own: it resets its start-of-block flag after every inline node, the
// break included, and on the next save "\# x" came back as a heading.
// Two line starts its escaping leaves out: a line of "=" turns the line above
// into a heading, and "1)" opens an ordered list just like "1.".
const UNESCAPED_LINE_START_PATTERN = /^(=+\s*$|\d+\))/;

type TextSerializerState = {
  text: (value: string, escape?: boolean) => void;
  inTable?: boolean;
  atBlockStart: boolean;
};

type SiblingNode = { type: { name: string } };

function followsLineBreak(parent: { childCount: number; child: (index: number) => SiblingNode } | undefined, index: number | undefined): boolean {
  return Boolean(parent && index !== undefined && index > 0 && parent.child(index - 1).type.name === "hardBreak");
}

export const Text = BaseText.extend({
  addStorage() {
    return {
      markdown: {
        serialize(
          state: TextSerializerState,
          node: { text?: string },
          parent?: { childCount: number; child: (index: number) => SiblingNode },
          index?: number
        ) {
          const text = node.text ?? "";

          if (state.inTable) {
            state.text(text.replace(CELL_LINE_BREAK_PATTERN, "&lt;$1&gt;"));
            return;
          }

          if (!followsLineBreak(parent, index)) {
            state.text(text);
            return;
          }

          const unescaped = UNESCAPED_LINE_START_PATTERN.exec(text);

          if (unescaped) {
            // "1)" becomes "1\)" and "===" becomes "\===".
            const head = unescaped[0].startsWith("=") ? "\\=" : `${unescaped[0].slice(0, -1)}\\)`;
            const headLength = unescaped[0].startsWith("=") ? 1 : unescaped[0].length;

            state.text(head, false);
            state.text(text.slice(headLength));
            return;
          }

          state.atBlockStart = true;
          state.text(text);
        },
        parse: {
          // handled by markdown-it
        }
      }
    };
  }
});
