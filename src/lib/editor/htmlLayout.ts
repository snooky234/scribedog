import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

// How a README is laid out on GitHub, as a view of the document only. Nothing
// here changes the document or the file. All of it belongs to the setting
// "Show HTML rendered": off, a note looks as it does without this file.
//
// Alignment. CommonMark reads
//
//   <div align="center">
//
//   # Title
//
//   </div>
//
// as two HTML blocks with Markdown between them, and the editor holds them
// the same way (htmlBlock.ts). A browser still centres the Markdown, because
// the opening tag stays open until the closing one. The blocks between a
// lone opening tag that aligns (align="...", text-align, <center>) and its
// closing tag on the same level get that alignment as a class.
//
// Image rows. Images on consecutive lines without a blank line between them
// are one paragraph in Markdown, and GitHub shows them side by side: a row
// of badges. The editor keeps every image a block of its own and remembers
// the line break (image.ts, lineBefore); a plain line break joins the images
// into a row here, a hard one ("\" or two spaces) keeps them on lines of
// their own, as a <br> would.

export const ALIGN_CLASS_PREFIX = "html-align-";
export const IMAGE_ROW_ITEM_CLASS = "image-row-item";
export const IMAGE_ROW_START_CLASS = "image-row-start";

export type HtmlAlignment = "left" | "center" | "right" | "justify";

const ALIGNMENTS = new Set<HtmlAlignment>(["left", "center", "right", "justify"]);
const OPEN_TAG_PATTERN = /^<([A-Za-z][A-Za-z0-9-]*)(\s[^<>]*)?>$/;
const CLOSE_TAG_PATTERN = /^<\/([A-Za-z][A-Za-z0-9-]*)\s*>$/;
const ALIGN_ATTRIBUTE_PATTERN = /\balign\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const TEXT_ALIGN_PATTERN = /text-align\s*:\s*([a-z]+)/i;
// Elements that never have a closing tag.
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

type OpeningTag = { name: string; align: HtmlAlignment | null };

function toAlignment(value: string | undefined): HtmlAlignment | null {
  const lower = value?.trim().toLowerCase() as HtmlAlignment | undefined;
  return lower && ALIGNMENTS.has(lower) ? lower : null;
}

/** A block's source when it is nothing but one opening tag, else null. */
export function parseOpeningTag(source: string): OpeningTag | null {
  const match = OPEN_TAG_PATTERN.exec(source.trim());

  if (!match || match[2]?.trim().endsWith("/")) {
    return null;
  }

  const name = match[1].toLowerCase();

  if (VOID_TAGS.has(name)) {
    return null;
  }

  const attributes = match[2] ?? "";
  const align = ALIGN_ATTRIBUTE_PATTERN.exec(attributes);
  const style = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
  const textAlign = style ? TEXT_ALIGN_PATTERN.exec(style[1] ?? style[2] ?? "") : null;

  return {
    name,
    align: name === "center" ? "center" : toAlignment(textAlign?.[1]) ?? toAlignment(align?.[1] ?? align?.[2] ?? align?.[3])
  };
}

/** The tag name when a block's source is nothing but one closing tag, else null. */
export function parseClosingTag(source: string): string | null {
  return CLOSE_TAG_PATTERN.exec(source.trim())?.[1].toLowerCase() ?? null;
}

/**
 * The alignment of every child of a container, by index: the innermost pair
 * of a lone opening and closing tag around it that aligns. A tag that is
 * never closed on the same level aligns nothing; the opening and closing
 * blocks themselves are not aligned.
 */
export function alignmentsOfChildren(sources: Array<string | null>): Array<HtmlAlignment | null> {
  const result: Array<HtmlAlignment | null> = sources.map(() => null);
  const open: Array<{ index: number; tag: OpeningTag }> = [];
  const pairs: Array<{ from: number; to: number; align: HtmlAlignment }> = [];

  sources.forEach((source, index) => {
    if (source === null) {
      return;
    }

    const opening = parseOpeningTag(source);

    if (opening) {
      open.push({ index, tag: opening });
      return;
    }

    const closing = parseClosingTag(source);

    if (!closing) {
      return;
    }

    for (let depth = open.length - 1; depth >= 0; depth--) {
      if (open[depth].tag.name === closing) {
        const { index: from, tag } = open[depth];
        open.length = depth;

        if (tag.align) {
          pairs.push({ from, to: index, align: tag.align });
        }
        return;
      }
    }
  });

  // Outer pairs first, so an inner pair overrides them.
  pairs
    .sort((a, b) => a.from - b.from || b.to - a.to)
    .forEach(({ from, to, align }) => {
      for (let index = from + 1; index < to; index++) {
        result[index] = align;
      }
    });

  return result;
}

function htmlSourceOf(node: ProseMirrorNode): string | null {
  return node.type.name === "htmlBlock" ? String(node.attrs.source ?? "") : null;
}

function isRowImage(node: ProseMirrorNode | null): boolean {
  return node?.type.name === "image";
}

export function buildHtmlLayoutDecorations(doc: ProseMirrorNode): DecorationSet {
  if (!useEditorSettingsStore.getState().renderHtml) {
    return DecorationSet.empty;
  }

  const decorations: Decoration[] = [];

  const visit = (parent: ProseMirrorNode, contentStart: number) => {
    const children: Array<{ node: ProseMirrorNode; pos: number }> = [];
    parent.forEach((child, offset) => children.push({ node: child, pos: contentStart + offset }));

    const alignments = alignmentsOfChildren(children.map(({ node }) => htmlSourceOf(node)));

    children.forEach(({ node, pos }, index) => {
      const classes: string[] = [];
      const align = alignments[index];

      if (align) {
        classes.push(`${ALIGN_CLASS_PREFIX}${align}`);
      }

      if (isRowImage(node)) {
        const next = children[index + 1]?.node ?? null;
        const joinsPrevious = node.attrs.lineBefore === "soft" && isRowImage(children[index - 1]?.node ?? null);
        const joinsNext = isRowImage(next) && next?.attrs.lineBefore === "soft";

        if (joinsPrevious || joinsNext) {
          classes.push(IMAGE_ROW_ITEM_CLASS);
        }

        if (!joinsPrevious && joinsNext) {
          classes.push(IMAGE_ROW_START_CLASS);
        }
      }

      if (classes.length > 0) {
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: classes.join(" ") }));
      }

      if (!node.isTextblock && !node.isAtom && node.childCount > 0) {
        visit(node, pos + 1);
      }
    });
  };

  visit(doc, 0);

  return DecorationSet.create(doc, decorations);
}

// A row of images is a run of inline blocks in the editor's own line box,
// and a line box only aligns as its container does. A centred row is moved
// into place by a left margin on its first image, measured after layout.
// `moved` holds the images that carry such a margin: one that no longer
// starts a row has to lose it again.
function alignImageRows(view: EditorView, moved: Set<HTMLElement>): void {
  const root = view.dom as HTMLElement;
  const starts = root.querySelectorAll<HTMLElement>(`.${IMAGE_ROW_START_CLASS}`);

  moved.forEach((element) => {
    element.style.marginLeft = "";
  });
  moved.clear();

  starts.forEach((start) => {
    // Only the editor's own blocks; markup inside a rendered section is not
    // the plugin's to move.
    if (start.closest(".html-block__rendered")) {
      return;
    }

    const align = [...start.classList].find((name) => name.startsWith(ALIGN_CLASS_PREFIX))?.slice(ALIGN_CLASS_PREFIX.length);

    if (align !== "center" && align !== "right") {
      return;
    }

    const row: HTMLElement[] = [];

    for (let element: Element | null = start; element?.classList.contains(IMAGE_ROW_ITEM_CLASS); element = element.nextElementSibling) {
      row.push(element as HTMLElement);

      if (element !== start && element.classList.contains(IMAGE_ROW_START_CLASS)) {
        row.pop();
        break;
      }
    }

    const parent = start.parentElement;

    if (!parent || row.length === 0) {
      return;
    }

    const first = row[0].getBoundingClientRect();
    const last = row[row.length - 1].getBoundingClientRect();

    // A row that wraps onto a second line stays at the left edge.
    if (Math.abs(first.top - last.top) > 1) {
      return;
    }

    const style = getComputedStyle(parent);
    const available = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const free = available - (last.right - first.left);

    if (free > 0) {
      start.style.marginLeft = `${align === "center" ? free / 2 : free}px`;
      moved.add(start);
    }
  });
}

export const htmlLayoutKey = new PluginKey<DecorationSet>("htmlLayout");

export const HtmlLayout = Extension.create({
  name: "htmlLayout",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: htmlLayoutKey,
        state: {
          init: (_config, state) => buildHtmlLayoutDecorations(state.doc),
          apply: (tr, previous) =>
            tr.docChanged || tr.getMeta(htmlLayoutKey) ? buildHtmlLayoutDecorations(tr.doc) : previous
        },
        props: {
          decorations: (state) => htmlLayoutKey.getState(state)
        },
        view: (view) => {
          let frame = 0;
          const moved = new Set<HTMLElement>();
          const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => alignImageRows(view, moved));
          };
          // Switching the setting changes no document, so it has to say so.
          const unsubscribe = useEditorSettingsStore.subscribe((state, previous) => {
            if (state.renderHtml === previous.renderHtml) {
              return;
            }

            queueMicrotask(() => {
              if (!view.isDestroyed) {
                view.dispatch(view.state.tr.setMeta(htmlLayoutKey, true).setMeta("addToHistory", false));
              }
            });
          });
          // Images load and the window resizes after the document is laid out.
          const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
          observer?.observe(view.dom);
          view.dom.addEventListener("load", schedule, true);
          schedule();

          return {
            // A selection change moves nothing on the page.
            update: (updatedView, previousState) => {
              if (htmlLayoutKey.getState(updatedView.state) !== htmlLayoutKey.getState(previousState)) {
                schedule();
              }
            },
            destroy: () => {
              unsubscribe();
              cancelAnimationFrame(frame);
              observer?.disconnect();
              view.dom.removeEventListener("load", schedule, true);
            }
          };
        }
      })
    ];
  }
});
