import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import i18n from "@/i18n";
import { toggleDetailsView } from "@/lib/editor/extensions/details";

// Folding a heading's section in the editor: everything below a heading up to
// the next heading of the same or a higher level disappears behind the
// heading. A pure view state, like expanding and collapsing an expandable
// section (details.ts): the note stays unchanged, nothing becomes an undo
// step, and every other Markdown tool still shows the section open. Headings
// keep their meaning (outline, numbering, links, export), which a <details>
// around them would have taken away.
//
// The state is the set of folded headings, as document positions mapped
// through every change. Which blocks a fold hides is worked out from the
// document each time, so a section grows and shrinks with its content. The
// selection never stays in hidden text: when search, the outline or the arrow
// keys move it into a folded section, the section opens.
//
// A heading folds the blocks that follow it in its own parent, so a heading
// inside a quote or an expandable section folds within that block. Headings
// in a list item or a table cell do not fold: there they are the look of one
// item or cell, not the start of a section.

const NO_FOLD_PARENTS = new Set(["listItem", "taskItem", "tableCell", "tableHeader"]);

type FoldMeta = { set: number[] };

export const headingFoldKey = new PluginKey<number[]>("headingFold");

/** The hidden range of a foldable heading: the following siblings up to the next heading at its level or above. */
export type FoldRange = { from: number; to: number };

function isFoldParent(parent: ProseMirrorNode): boolean {
  return !NO_FOLD_PARENTS.has(parent.type.name);
}

/**
 * The blocks the heading at `pos` would hide, or null when it cannot fold:
 * not a heading, a heading in a list item or cell, or nothing below it.
 */
export function headingFoldRange(doc: ProseMirrorNode, pos: number): FoldRange | null {
  const node = doc.nodeAt(pos);

  if (!node || node.type.name !== "heading") {
    return null;
  }

  const $pos = doc.resolve(pos);
  const parent = $pos.parent;

  if (!isFoldParent(parent)) {
    return null;
  }

  const level = Number(node.attrs.level) || 1;
  const from = pos + node.nodeSize;
  let to = from;

  for (let index = $pos.index() + 1; index < parent.childCount; index++) {
    const sibling = parent.child(index);

    if (sibling.type.name === "heading" && (Number(sibling.attrs.level) || 1) <= level) {
      break;
    }

    to += sibling.nodeSize;
  }

  return to > from ? { from, to } : null;
}

/**
 * Every heading that can fold, in document order. Decided by the block right
 * after it, so a note with many headings is not walked once per heading.
 */
export function foldableHeadings(doc: ProseMirrorNode): { pos: number; node: ProseMirrorNode }[] {
  const found: { pos: number; node: ProseMirrorNode }[] = [];

  const visit = (parent: ProseMirrorNode, start: number) => {
    parent.forEach((child, offset, index) => {
      const pos = start + offset;

      if (child.type.name === "heading") {
        const next = index + 1 < parent.childCount ? parent.child(index + 1) : null;
        const closesAtOnce =
          !next ||
          (next.type.name === "heading" && (Number(next.attrs.level) || 1) <= (Number(child.attrs.level) || 1));

        if (isFoldParent(parent) && !closesAtOnce) {
          found.push({ pos, node: child });
        }
      } else if (child.isBlock && !child.isTextblock && !child.isAtom) {
        visit(child, pos + 1);
      }
    });
  };

  visit(doc, 0);
  return found;
}

function validFolds(doc: ProseMirrorNode, folds: readonly number[]): number[] {
  return [...new Set(folds)].filter((pos) => headingFoldRange(doc, pos) !== null).sort((a, b) => a - b);
}

/** The folded headings whose hidden range holds `pos`. */
function foldsAround(doc: ProseMirrorNode, folds: readonly number[], pos: number): number[] {
  return folds.filter((fold) => {
    const range = headingFoldRange(doc, fold);
    return range !== null && pos > range.from && pos < range.to;
  });
}

// ---------------------------------------------------------------------------
// Commands.

function dispatchFolds(view: EditorView, folds: number[], tr: Transaction = view.state.tr): void {
  view.dispatch(tr.setMeta(headingFoldKey, { set: folds } satisfies FoldMeta).setMeta("addToHistory", false));
}

/**
 * Folds or opens the heading at `pos`. A selection that would end up hidden
 * moves to the end of the heading first.
 */
export function toggleHeadingFold(view: EditorView, pos: number): boolean {
  const { state } = view;
  const folds = headingFoldKey.getState(state) ?? [];
  const range = headingFoldRange(state.doc, pos);

  if (!range) {
    return false;
  }

  if (folds.includes(pos)) {
    dispatchFolds(
      view,
      folds.filter((fold) => fold !== pos)
    );
    return true;
  }

  const tr = state.tr;
  const { anchor, head } = state.selection;
  const inside = (at: number) => at > range.from && at < range.to;

  if (inside(anchor) || inside(head)) {
    tr.setSelection(TextSelection.create(tr.doc, range.from - 1));
  }

  dispatchFolds(view, [...folds, pos], tr);
  return true;
}

/** Folds every heading that can fold, or opens them all. */
export function setAllHeadingsFolded(view: EditorView, folded: boolean): void {
  const { state } = view;

  if (!folded) {
    dispatchFolds(view, []);
    return;
  }

  const all = foldableHeadings(state.doc);
  const tr = state.tr;
  const { head } = state.selection;
  // The caret goes to the end of the outermost heading whose section holds it.
  for (const { pos } of all) {
    const range = headingFoldRange(state.doc, pos);

    if (range && head > range.from && head < range.to) {
      tr.setSelection(TextSelection.create(tr.doc, range.from - 1));
      break;
    }
  }

  dispatchFolds(
    view,
    all.map(({ pos }) => pos),
    tr
  );
}

/**
 * The shortcut: folds or opens the innermost section around the caret. That
 * is either an expandable section (details.ts) or the section of the nearest
 * heading above the caret in the same block, whichever sits deeper.
 */
export function toggleFoldAtSelection(view: EditorView): boolean {
  const { $head } = view.state.selection;

  for (let depth = $head.depth; depth > 0; depth--) {
    const container = $head.node(depth - 1);
    const heading = headingAtOrAbove(view.state.doc, $head, depth);

    if (heading !== null) {
      return toggleHeadingFold(view, heading);
    }

    if (container.type.name === "details") {
      toggleDetailsView(view, $head.before(depth - 1));
      return true;
    }
  }

  return false;
}

/**
 * The foldable heading whose section holds the block at `depth` around $pos:
 * that block itself or the nearest heading before it in the same parent.
 */
function headingAtOrAbove(doc: ProseMirrorNode, $pos: ResolvedPos, depth: number): number | null {
  const parent = $pos.node(depth - 1);

  if (!isFoldParent(parent)) {
    return null;
  }

  const blockPos = $pos.before(depth);
  let pos = blockPos;

  // The nearest heading first; one that folds nothing (a heading straight
  // above a deeper one) hands over to the next heading further up.
  for (let index = $pos.index(depth - 1); index >= 0; index--) {
    const child = parent.child(index);

    if (index < $pos.index(depth - 1)) {
      pos -= child.nodeSize;
    }

    if (child.type.name === "heading") {
      const range = headingFoldRange(doc, pos);

      if (range && (pos === blockPos || (blockPos >= range.from && blockPos < range.to))) {
        return pos;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Remembering folds across sessions (viewMemory.ts). Positions do not survive
// an edit made outside the editor, so a fold is stored as its heading: level,
// title and how many headings with that same level and title come before it.

export function foldKeys(state: EditorState): string[] {
  const folds = new Set(headingFoldKey.getState(state) ?? []);
  const seen = new Map<string, number>();
  const keys: string[] = [];

  state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const base = `${Number(node.attrs.level) || 1}:${node.textContent.trim()}`;
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);

      if (folds.has(pos)) {
        keys.push(`${base}#${occurrence}`);
      }

      return false;
    }

    return node.isBlock && !node.isTextblock;
  });

  return keys;
}

/** Folds the headings the keys name; keys without a matching heading are dropped. */
export function applyFoldKeys(view: EditorView, keys: readonly string[]): void {
  if (keys.length === 0) {
    return;
  }

  const wanted = new Set(keys);
  const seen = new Map<string, number>();
  const folds: number[] = [];

  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const base = `${Number(node.attrs.level) || 1}:${node.textContent.trim()}`;
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);

      if (wanted.has(`${base}#${occurrence}`)) {
        folds.push(pos);
      }

      return false;
    }

    return node.isBlock && !node.isTextblock;
  });

  const valid = validFolds(view.state.doc, folds);

  if (valid.length > 0) {
    dispatchFolds(view, valid);
  }
}

// ---------------------------------------------------------------------------
// Plugin.

const CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

function toggleWidget(pos: number, folded: boolean) {
  return (view: EditorView) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "heading-fold-toggle";
    button.contentEditable = "false";
    button.innerHTML = CHEVRON_SVG;
    const label = i18n.t(folded ? "editor.headingUnfold" : "editor.headingFold");
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-expanded", String(!folded));
    button.title = label;
    button.addEventListener("mousedown", (event) => {
      // Keeps the caret (and the focus) where it was.
      event.preventDefault();
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      toggleHeadingFold(view, pos);
    });

    return button;
  };
}

function ellipsisWidget(pos: number) {
  return (view: EditorView) => {
    const marker = document.createElement("span");
    marker.className = "heading-fold-ellipsis";
    marker.contentEditable = "false";
    marker.textContent = "…";
    marker.title = i18n.t("editor.headingUnfold");
    marker.addEventListener("mousedown", (event) => {
      event.preventDefault();
      toggleHeadingFold(view, pos);
    });

    return marker;
  };
}

function buildDecorations(doc: ProseMirrorNode, folds: readonly number[]): DecorationSet {
  const folded = new Set(folds);
  const decorations: Decoration[] = [];
  const language = i18n.language;

  for (const { pos, node } of foldableHeadings(doc)) {
    const isFolded = folded.has(pos);
    const range = isFolded ? headingFoldRange(doc, pos) : null;

    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: isFolded ? "heading-foldable heading-folded" : "heading-foldable"
      }),
      Decoration.widget(pos + 1, toggleWidget(pos, isFolded), {
        side: -1,
        ignoreSelection: true,
        key: `fold-toggle:${pos}:${isFolded}:${language}`
      })
    );

    if (range) {
      decorations.push(
        Decoration.widget(pos + node.nodeSize - 1, ellipsisWidget(pos), {
          side: 1,
          ignoreSelection: true,
          key: `fold-ellipsis:${pos}:${language}`
        })
      );

      doc.nodesBetween(range.from, range.to, (child, childPos) => {
        if (childPos >= range.from && childPos + child.nodeSize <= range.to) {
          decorations.push(Decoration.node(childPos, childPos + child.nodeSize, { class: "heading-fold-hidden" }));
        }

        return false;
      });
    }
  }

  return DecorationSet.create(doc, decorations);
}

type FoldPluginState = { folds: number[]; decorations: DecorationSet; language: string };

const foldViewKey = new PluginKey<FoldPluginState>("headingFoldView");

function headingFoldPlugins(): Plugin[] {
  // The fold list itself, read by the commands and the view memory.
  const folds = new Plugin<number[]>({
    key: headingFoldKey,
    state: {
      init: () => [],
      apply(tr, value, _old, newState) {
        const meta = tr.getMeta(headingFoldKey) as FoldMeta | undefined;
        let next = value;

        if (tr.docChanged && next.length > 0) {
          next = next.flatMap((pos) => {
            const result = tr.mapping.mapResult(pos, 1);
            return result.deleted ? [] : [result.pos];
          });
        }

        if (meta) {
          next = meta.set;
        }

        if (next !== value || tr.docChanged) {
          next = validFolds(newState.doc, next);
        }

        // A selection moved into a folded section opens it. Not when the
        // same transaction folds: that one moved the caret out on purpose.
        if (tr.selectionSet && !meta && next.length > 0) {
          const opened = foldsAround(newState.doc, next, newState.selection.head);

          if (opened.length > 0) {
            next = next.filter((pos) => !opened.includes(pos));
          }
        }

        return sameFolds(next, value) ? value : next;
      }
    }
  });

  const view = new Plugin<FoldPluginState>({
    key: foldViewKey,
    state: {
      init: (_config, state) => ({ folds: [], decorations: buildDecorations(state.doc, []), language: i18n.language }),
      apply(tr, value, _old, newState) {
        const current = headingFoldKey.getState(newState) ?? [];

        if (!tr.docChanged && current === value.folds && value.language === i18n.language) {
          return value;
        }

        return { folds: current, decorations: buildDecorations(newState.doc, current), language: i18n.language };
      }
    },
    props: {
      decorations: (state) => foldViewKey.getState(state)?.decorations ?? null
    },
    view: (editorView) => {
      // The toggle's label follows the app language.
      const onLanguage = () => {
        if (!editorView.isDestroyed) {
          editorView.dispatch(editorView.state.tr.setMeta("addToHistory", false));
        }
      };
      i18n.on("languageChanged", onLanguage);

      return {
        destroy: () => {
          i18n.off("languageChanged", onLanguage);
        }
      };
    }
  });

  return [folds, view];
}

function sameFolds(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((pos, index) => pos === b[index]);
}

export const HeadingFold = Extension.create({
  name: "headingFold",

  addProseMirrorPlugins() {
    return headingFoldPlugins();
  }
});
