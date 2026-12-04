import Image from "@tiptap/extension-image";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type MarkdownIt from "markdown-it";

import { ImageView } from "@/components/ImageView";

import { LIST_ITEM_LEAD_GROUP } from "./listItem";

// Images are referenced in markdown relative to the file (e.g. "images/foto.png"
// or "../images/foto.png"), but the browser can't load that path directly — the
// NodeView resolves it at runtime via the filesystem into a blob URL, without
// changing the stored markdown path.
// CommonMark has no image-width syntax. To keep a width changed via drag across
// save/reload, it's encoded in the title part of the standard image syntax
// (e.g. `![alt](src "width=300")`). The "title" attribute isn't used anywhere
// else in the app, so this trick is lossless and stays valid CommonMark.
const IMAGE_WIDTH_TITLE_PATTERN = /^width=(\d+)$/;

type MarkdownSerializerState = {
  esc: (str: string) => string;
  write: (content: string) => void;
  closeBlock: (node: ProseMirrorNode) => void;
  ensureNewLine: () => void;
};

// TipTap's default attribute parser (fromString in @tiptap/core) turns a value
// that looks like a number into a Number and "true"/"false" into booleans. A
// photo from a phone camera is called "1000078813.jpg", so its alt text (the
// file name without extension) came back from the DOM as a Number and
// state.esc(alt) below crashed the whole serializer, and with it every save
// and reload of that note. Parsing these attributes as the raw strings they
// are keeps the markdown round-trip lossless for such names.
const rawStringAttribute = (name: string) => ({
  default: null,
  parseHTML: (element: HTMLElement) => element.getAttribute(name)
});

const attributeAsString = (value: unknown): string =>
  value === null || value === undefined ? "" : String(value);

// With `breaks: true` every newline inside a paragraph becomes a <br>, so
// "![a](a.png)" + newline + "![b](b.png)" arrives as one paragraph holding
// image, softbreak, image. The image node is a block node, so ProseMirror
// splits that paragraph around each image when it parses the HTML — and the softbreak that sat
// between two images is left over as a paragraph containing nothing but a hard
// break. That is the empty line users see between images they never typed.
// A line break directly before or after a block-level image has no visible
// effect anyway (the image already starts its own block), so it is dropped
// here, at the point where the information about its neighbours still exists.
export function imageLineBreakMarkdownItPlugin(markdownit: MarkdownIt): void {
  markdownit.core.ruler.push("scribedog_image_line_break", (state) => {
    for (const token of state.tokens) {
      if (token.type !== "inline" || !token.children) {
        continue;
      }

      token.children = token.children.filter((child, index, children) => {
        if (child.type !== "softbreak" && child.type !== "hardbreak") {
          return true;
        }

        const before = children[index - 1];
        const after = children[index + 1];

        // Two images on consecutive lines: the second one remembers it, so
        // saving keeps them on consecutive lines (GitHub shows a row of
        // badges written that way side by side, a blank line between them
        // would stack them).
        if (before?.type === "image" && after?.type === "image") {
          after.attrSet(LINE_BEFORE_ATTRIBUTE, child.type === "softbreak" ? "soft" : "hard");
        }

        return before?.type !== "image" && after?.type !== "image";
      });
    }
  });
}

const LINE_BEFORE_ATTRIBUTE = "data-line-before";
const LINK_HREF_ATTRIBUTE = "data-link-href";
const LINK_TITLE_ATTRIBUTE = "data-link-title";

// A linked image, "[![badge](badge.svg)](https://...)", is how READMEs write
// their badges. The image node is a block and a link is a mark on inline
// text, so ProseMirror had nothing to put the link on: it was dropped on the
// first save, and the link tokens around the image also kept the line break
// next to it alive as an empty paragraph (imageLineBreakMarkdownItPlugin only
// looks at direct neighbours). A link that holds nothing but one image is
// moved onto the image instead, as attributes the serializer writes back.
// Runs before imageLineBreakMarkdownItPlugin, which then sees the image as
// the neighbour of the break.
export function linkedImageMarkdownItPlugin(markdownit: MarkdownIt): void {
  markdownit.core.ruler.push("scribedog_linked_image", (state) => {
    for (const token of state.tokens) {
      if (token.type !== "inline" || !token.children) {
        continue;
      }

      const children = token.children;

      for (let index = children.length - 3; index >= 0; index -= 1) {
        const [open, image, close] = [children[index], children[index + 1], children[index + 2]];

        if (open.type !== "link_open" || image.type !== "image" || close.type !== "link_close") {
          continue;
        }

        const href = open.attrGet("href");

        if (!href) {
          continue;
        }

        image.attrSet(LINK_HREF_ATTRIBUTE, href);

        const title = open.attrGet("title");

        if (title) {
          image.attrSet(LINK_TITLE_ATTRIBUTE, title);
        }

        children.splice(index + 2, 1);
        children.splice(index, 1);
      }
    }
  });
}

/** `(destination "title")` of a Markdown link or image. */
function markdownTarget(destination: string, title: string): string {
  return `(${destination.replace(/[()]/g, "\\$&")}${title ? ` "${title.replace(/"/g, '\\"')}"` : ""})`;
}

export const EditorImage = Image.extend({
  // May open a list item on the marker's line (listItem.ts).
  group: `block ${LIST_ITEM_LEAD_GROUP}`,

  addAttributes() {
    return {
      ...this.parent?.(),
      src: rawStringAttribute("src"),
      alt: rawStringAttribute("alt"),
      width: {
        default: null,
        parseHTML: (element) => {
          const attrWidth = element.getAttribute("width");

          if (attrWidth) {
            return Number.parseInt(attrWidth, 10);
          }

          const match = element.getAttribute("title")?.match(IMAGE_WIDTH_TITLE_PATTERN);
          return match ? Number.parseInt(match[1], 10) : null;
        },
        renderHTML: (attributes) => (attributes.width ? { width: attributes.width } : {})
      },
      title: {
        ...(this.parent?.() as { title?: object } | undefined)?.title,
        parseHTML: (element) => {
          const title = element.getAttribute("title");
          return title && IMAGE_WIDTH_TITLE_PATTERN.test(title) ? null : title;
        }
      },
      // "soft" or "hard" when the file put this image on the line right below
      // another one, with a plain or a backslash line break; null when a
      // blank line separated them (imageLineBreakMarkdownItPlugin).
      lineBefore: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute(LINE_BEFORE_ATTRIBUTE);
          return value === "soft" || value === "hard" ? value : null;
        },
        renderHTML: (attributes) => (attributes.lineBefore ? { [LINE_BEFORE_ATTRIBUTE]: attributes.lineBefore } : {})
      },
      // The link around the image (linkedImageMarkdownItPlugin), null without one.
      linkHref: {
        default: null,
        parseHTML: (element) => element.getAttribute(LINK_HREF_ATTRIBUTE),
        renderHTML: (attributes) => (attributes.linkHref ? { [LINK_HREF_ATTRIBUTE]: attributes.linkHref } : {})
      },
      linkTitle: {
        default: null,
        parseHTML: (element) => element.getAttribute(LINK_TITLE_ATTRIBUTE),
        renderHTML: (attributes) => (attributes.linkTitle ? { [LINK_TITLE_ATTRIBUTE]: attributes.linkTitle } : {})
      }
    };
  },
  addNodeView() {
    // trackNodeViewPosition keeps the NodeView's cached position in sync when
    // the document shifts around it. Without it the cache is only refreshed
    // when the node view itself updates, so typing in a paragraph *above* an
    // image left every image below it holding the position it had before the
    // edit. Selection is decided against that cached value, so a click on such
    // an image no longer marked it selected: no outline, no resize handles,
    // and Backspace hit the wrong place. It also feeds the getPos() that
    // ImageView's own touch handler builds its NodeSelection from.
    return ReactNodeViewRenderer(ImageView, { trackNodeViewPosition: true });
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: ProseMirrorNode, parent?: ProseMirrorNode, index?: number) {
          const alt = attributeAsString(node.attrs.alt);
          const src = attributeAsString(node.attrs.src);
          const width = node.attrs.width as number | null;
          const title = width ? `width=${width}` : attributeAsString(node.attrs.title);

          const image = `![${state.esc(alt)}]${markdownTarget(src, title)}`;
          const linkHref = attributeAsString(node.attrs.linkHref);

          state.write(linkHref ? `[${image}]${markdownTarget(linkHref, attributeAsString(node.attrs.linkTitle))}` : image);

          // The next image sat on the line right below this one in the file.
          const next = parent && index !== undefined && index + 1 < parent.childCount ? parent.child(index + 1) : null;

          if (next?.type === node.type && next.attrs.lineBefore) {
            if (next.attrs.lineBefore === "hard") {
              state.write("\\");
            }

            state.ensureNewLine();
            return;
          }

          // Without this, the serializer never marks the block as closed, so
          // a following block (e.g. a heading) gets written directly onto
          // the same line with no separating newline — see closeBlock/
          // flushClose in prosemirror-markdown's to_markdown.ts.
          state.closeBlock(node);
        },
        parse: {
          setup(markdownit: MarkdownIt) {
            markdownit.use(linkedImageMarkdownItPlugin);
            markdownit.use(imageLineBreakMarkdownItPlugin);
          }
        }
      }
    };
  }
});
