import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";

import { HEADING_NUMBER_ATTRIBUTE } from "@/lib/editor/headingNumbering";

// Marks the heading a details-panel outline jump landed on, so the reader can
// find it in the text before their eyes catch up with the scroll. Cleared the
// moment the editor gets real focus again (typing or clicking back in) — see
// updateOutlineHighlight's call sites — since by then the reader is looking
// at the caret, not hunting for the section.
//
// Rendered as ONE absolutely positioned box measured from the title's
// rendered text, not as an inline decoration on the text itself: an inline
// decoration is split by ProseMirror into one DOM span per mark run, and a
// title with inline code in it ("Planung (`agentPlanning`)") then shows a
// bracket, a step or a gap at the code chip — the chip renders at a smaller
// font-size, so its fragment can never line up with the ones around it. A
// single box laid over the union of the title's text rects has no such seams
// and can carry the same rounded corners and accent bar as the outline row
// in the details panel.
//
// The box is a widget decoration rather than a DOM node appended by hand:
// widget DOM is what ProseMirror's mutation observer knows to ignore, while
// a foreign child of view.dom would be read back into the document.
const outlineHighlightKey = new PluginKey<OutlineHighlightState>("outlineHighlight");

type OutlineHighlightState = {
  pos: number | null;
  decorations: DecorationSet;
};

const OVERLAY_CLASS = "outline-jump-highlight";
const TARGET_CLASS = "outline-jump-target";
// Breathing room around the title, in rem (0.75rem left and right, 0.2rem above and below).
const INFLATE_X_REM = 0.75;
const INFLATE_Y_REM = 0.2;

function rootFontSizePx(): number {
  const raw = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(raw) && raw > 0 ? raw : 16;
}

function isHeadingAt(doc: ProseMirrorNode, pos: number): boolean {
  const node = doc.nodeAt(pos);
  return Boolean(node && node.type.name === "heading" && node.content.size > 0);
}

type TextRect = { left: number; right: number; top: number; height: number };

/**
 * Union of the rects of the title's own content. Widgets inside the heading
 * (contentEditable false) are left out: the fold chevron (headingFold.ts) is
 * absolutely positioned in the page's left padding, and counting it stretched
 * the box out to the page edge, where the editor's card cut it off along with
 * its accent bar and rounded corners.
 */
function measureTitleText(heading: HTMLElement): TextRect | null {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  const range = document.createRange();

  for (const child of Array.from(heading.childNodes)) {
    if (child instanceof HTMLElement && child.contentEditable === "false") {
      continue;
    }

    range.selectNode(child);
    const rect = range.getBoundingClientRect();

    if (rect.width === 0 && rect.height === 0) {
      continue;
    }

    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }

  if (!(right > left) || !(bottom > top)) {
    return null;
  }

  return { left, right, top, height: bottom - top };
}

/**
 * Positions the overlay over the title's rendered text. The rect is measured
 * as the union of the text's client rects, so a title that mixes plain text
 * with a code chip still gets one box of one height; a title that wraps onto
 * a second line gets the bounding box of both lines, which is a rarer and far
 * softer imperfection than a seam on every title with a mark in it.
 */
function placeOverlay(view: EditorView, overlay: HTMLElement, pos: number | null): void {
  if (pos === null || !isHeadingAt(view.state.doc, pos)) {
    overlay.hidden = true;
    return;
  }

  const heading = view.nodeDOM(pos);

  if (!(heading instanceof HTMLElement) || heading.childNodes.length === 0) {
    overlay.hidden = true;
    return;
  }

  const text = measureTitleText(heading);

  if (!text) {
    overlay.hidden = true;
    return;
  }

  // The automatic number is a ::before (headingNumbering.ts), which no range
  // over the child nodes can measure — it starts at the heading's content
  // edge, so the box is stretched left to that edge and covers number and
  // title together, the way the outline row in the details panel does.
  let left = text.left;

  if (heading.hasAttribute(HEADING_NUMBER_ATTRIBUTE)) {
    const box = heading.getBoundingClientRect();
    const paddingLeft = Number.parseFloat(getComputedStyle(heading).paddingLeft) || 0;
    left = Math.min(left, box.left + heading.clientLeft + paddingLeft);
  }

  const width = text.right - left;

  // The widget sits inside the heading, so its containing block is whatever
  // positioned box is nearest: view.dom (position: relative in
  // editor-content.css), or the heading itself once heading folding makes it
  // relative. Viewport coordinates are translated into that box, border
  // excluded. offsetParent is only known while the overlay is displayed.
  overlay.hidden = false;
  const container = overlay.offsetParent instanceof HTMLElement ? overlay.offsetParent : view.dom;
  const origin = container.getBoundingClientRect();
  const rem = rootFontSizePx();
  const inflateX = INFLATE_X_REM * rem;
  const inflateY = INFLATE_Y_REM * rem;

  overlay.style.left = `${left - origin.left - container.clientLeft - inflateX}px`;
  overlay.style.top = `${text.top - origin.top - container.clientTop - inflateY}px`;
  overlay.style.width = `${width + inflateX * 2}px`;
  overlay.style.height = `${text.height + inflateY * 2}px`;
}

function buildDecorations(doc: ProseMirrorNode, pos: number | null, overlay: HTMLElement): DecorationSet {
  if (pos === null || !isHeadingAt(doc, pos)) {
    return DecorationSet.empty;
  }

  // Anchored at the start of the heading's own content, not before the block:
  // a sibling element there, absolute or not, takes the heading out of the
  // sibling selectors the prose styles key its top margin on (`:first-child`,
  // `h2 + *`, `hr + *`), so the first title of a note jumped down by a whole
  // margin the moment it was highlighted. Inside the heading it lives and
  // disappears with the title it marks; its own layout is absolute, so it
  // takes no space in the line.
  // The class on the heading itself hides the fold chevron while the box is
  // up (editor-content.css): the chevron sits in the page's left padding
  // right where the box and its accent bar start, and without the block
  // gutter that padding has no room for both side by side.
  const heading = doc.nodeAt(pos);

  return DecorationSet.create(doc, [
    Decoration.node(pos, pos + (heading?.nodeSize ?? 0), { class: TARGET_CLASS }),
    Decoration.widget(pos + 1, () => overlay, {
      key: OVERLAY_CLASS,
      side: -1,
      ignoreSelection: true
    })
  ]);
}

export const OutlineHighlight = Extension.create({
  name: "outlineHighlight",

  addProseMirrorPlugins() {
    // A span, since it sits inside a heading; non-editable so the caret
    // passes it and measureTitleText leaves it out.
    const overlay = document.createElement("span");
    overlay.className = OVERLAY_CLASS;
    overlay.contentEditable = "false";
    overlay.setAttribute("aria-hidden", "true");
    overlay.hidden = true;

    return [
      new Plugin<OutlineHighlightState>({
        key: outlineHighlightKey as PluginKey,
        state: {
          init: () => ({ pos: null, decorations: DecorationSet.empty }),
          apply(tr, value) {
            const meta = tr.getMeta(outlineHighlightKey) as { pos: number | null } | undefined;

            if (meta) {
              return { pos: meta.pos, decorations: buildDecorations(tr.doc, meta.pos, overlay) };
            }

            // An edit invalidates the highlighted position outright rather
            // than trying to map it — the reader can only have caused this by
            // typing, which already means the editor has focus and the
            // highlight is on its way out anyway.
            if (tr.docChanged && value.pos !== null) {
              return { pos: null, decorations: DecorationSet.empty };
            }

            return value;
          }
        },
        props: {
          decorations(state) {
            return outlineHighlightKey.getState(state)?.decorations ?? null;
          }
        },
        view(view) {
          // Layout that moves the title without a transaction: a resized
          // window or details panel, a zoom step, a font change.
          const observer = new ResizeObserver(() => {
            placeOverlay(view, overlay, outlineHighlightKey.getState(view.state)?.pos ?? null);
          });
          observer.observe(view.dom);

          return {
            update(updatedView) {
              placeOverlay(updatedView, overlay, outlineHighlightKey.getState(updatedView.state)?.pos ?? null);
            },
            destroy() {
              observer.disconnect();
              overlay.remove();
            }
          };
        }
      })
    ];
  }
});

export function updateOutlineHighlight(editor: Editor, pos: number | null): void {
  if (editor.isDestroyed) {
    return;
  }

  editor.view.dispatch(editor.state.tr.setMeta(outlineHighlightKey, { pos }));
}
