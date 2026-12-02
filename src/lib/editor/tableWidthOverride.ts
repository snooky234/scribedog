import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import type { TableWidth } from "@/lib/fonts";

// A table's own width, overriding the app-wide "table width" setting
// (useEditorSettingsStore.tableWidth) for that one table. A pure view state,
// like a folded heading (headingFold.ts): the note stays unchanged, nothing
// becomes an undo step, and the exports keep following the app-wide setting,
// so an exported file does not depend on which machine it was made on.
//
// The state is a list of table positions with their width, mapped through
// every change. Across sessions it is kept by viewMemory.ts, keyed by the
// table's header row (see tableWidthKeys).

export type TableWidthOverride = { pos: number; width: TableWidth };

type OverrideMeta = { set: TableWidthOverride[] };

export const tableWidthKey = new PluginKey<TableWidthOverride[]>("tableWidthOverride");

/** CSS classes on the table's DOM (editor-content.css). */
export const TABLE_WIDTH_OVERRIDE_CLASS: Record<TableWidth, string> = {
  full: "table-width--full",
  content: "table-width--content"
};

function isTableAt(doc: ProseMirrorNode, pos: number): boolean {
  return doc.nodeAt(pos)?.type.name === "table";
}

/** The position of the table the selection is in (or that is selected as a whole), or null. */
export function currentTablePos(state: EditorState): number | null {
  const { selection } = state;

  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    return selection.from;
  }

  const { $from } = selection;

  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === "table") {
      return $from.before(depth);
    }
  }

  return null;
}

/** The override of the table at `pos`, or null when it follows the app-wide setting. */
export function tableWidthAt(state: EditorState, pos: number): TableWidth | null {
  return tableWidthKey.getState(state)?.find((entry) => entry.pos === pos)?.width ?? null;
}

function normalize(doc: ProseMirrorNode, overrides: readonly TableWidthOverride[]): TableWidthOverride[] {
  const byPos = new Map<number, TableWidth>();

  for (const entry of overrides) {
    if (isTableAt(doc, entry.pos)) {
      byPos.set(entry.pos, entry.width);
    }
  }

  return [...byPos].map(([pos, width]) => ({ pos, width })).sort((a, b) => a.pos - b.pos);
}

function sameOverrides(a: readonly TableWidthOverride[], b: readonly TableWidthOverride[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.pos === b[index].pos && entry.width === b[index].width);
}

function dispatchOverrides(view: EditorView, overrides: TableWidthOverride[]): void {
  view.dispatch(
    view.state.tr.setMeta(tableWidthKey, { set: overrides } satisfies OverrideMeta).setMeta("addToHistory", false)
  );
}

/** Sets the table at `pos` to a width of its own, or back to the app-wide setting with `null`. */
export function setTableWidthOverride(view: EditorView, pos: number, width: TableWidth | null): boolean {
  if (!isTableAt(view.state.doc, pos)) {
    return false;
  }

  const rest = (tableWidthKey.getState(view.state) ?? []).filter((entry) => entry.pos !== pos);
  dispatchOverrides(view, width ? [...rest, { pos, width }] : rest);

  return true;
}

// ---------------------------------------------------------------------------
// Remembering overrides across sessions (viewMemory.ts). Positions do not
// survive an edit made outside the editor, so a table is named by its header
// row's text and how many tables with that same header row come before it.
// Renaming a header cell drops the override, like renaming a folded heading.

function forEachTableKey(doc: ProseMirrorNode, visit: (key: string, pos: number) => void): void {
  const seen = new Map<string, number>();

  doc.descendants((node, pos) => {
    if (node.type.name === "table") {
      const header: string[] = [];
      node.firstChild?.forEach((cell) => header.push(cell.textContent.trim()));
      const base = header.join("|");
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);
      visit(`${base}#${occurrence}`, pos);

      return false;
    }

    return node.isBlock && !node.isTextblock;
  });
}

/** The overrides as `[key, width]` pairs, in document order. */
export function tableWidthKeys(state: EditorState): [string, TableWidth][] {
  const overrides = tableWidthKey.getState(state) ?? [];

  if (overrides.length === 0) {
    return [];
  }

  const byPos = new Map(overrides.map((entry) => [entry.pos, entry.width]));
  const keys: [string, TableWidth][] = [];

  forEachTableKey(state.doc, (key, pos) => {
    const width = byPos.get(pos);

    if (width) {
      keys.push([key, width]);
    }
  });

  return keys;
}

/** Restores overrides by key; keys without a matching table are dropped. */
export function applyTableWidthKeys(view: EditorView, keys: readonly (readonly [string, TableWidth])[]): void {
  if (keys.length === 0) {
    return;
  }

  const wanted = new Map(keys);
  const overrides: TableWidthOverride[] = [];

  forEachTableKey(view.state.doc, (key, pos) => {
    const width = wanted.get(key);

    if (width) {
      overrides.push({ pos, width });
    }
  });

  if (overrides.length > 0) {
    dispatchOverrides(view, normalize(view.state.doc, overrides));
  }
}

// ---------------------------------------------------------------------------
// Plugin.

function buildDecorations(doc: ProseMirrorNode, overrides: readonly TableWidthOverride[]): DecorationSet {
  if (overrides.length === 0) {
    return DecorationSet.empty;
  }

  return DecorationSet.create(
    doc,
    overrides.map(({ pos, width }) =>
      Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { class: TABLE_WIDTH_OVERRIDE_CLASS[width] })
    )
  );
}

export const TableWidthOverrides = Extension.create({
  name: "tableWidthOverride",

  addProseMirrorPlugins() {
    return [
      new Plugin<TableWidthOverride[]>({
        key: tableWidthKey,
        state: {
          init: () => [],
          apply(tr, value, _old, newState) {
            const meta = tr.getMeta(tableWidthKey) as OverrideMeta | undefined;
            let next = value;

            if (tr.docChanged && next.length > 0) {
              next = next.flatMap((entry) => {
                const result = tr.mapping.mapResult(entry.pos, 1);
                return result.deleted ? [] : [{ pos: result.pos, width: entry.width }];
              });
            }

            if (meta) {
              next = meta.set;
            }

            if (next !== value) {
              next = normalize(newState.doc, next);
            }

            return sameOverrides(next, value) ? value : next;
          }
        },
        props: {
          decorations(state) {
            return buildDecorations(state.doc, tableWidthKey.getState(state) ?? []);
          }
        }
      })
    ];
  }
});
