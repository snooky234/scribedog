import { Node } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import blockNames from "markdown-it/lib/common/html_blocks.mjs";
import { HTML_OPEN_CLOSE_TAG_RE } from "markdown-it/lib/common/html_re.mjs";
import type StateBlock from "markdown-it/lib/rules_block/state_block.mjs";

import { HtmlBlockView } from "@/components/HtmlBlockView";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

import { LIST_ITEM_LEAD_GROUP } from "./listItem";

// A section of raw HTML (a centred logo, an image with a width, a comment) as
// one block that keeps its source byte for byte and shows it rendered.
//
// The editor reads Markdown with `html: false` on purpose. A parser switch
// would hand <div align="center"> or width="160" to ProseMirror, which has no
// node for them: it unwraps what it does not know, and the first save writes
// the note back without the <div>, the align and the width. A block that only
// holds the source and writes it back unchanged shows the same thing without
// putting a single byte of the file at risk.
//
// markdown-it does not produce html_block tokens with `html: false`, so this
// is its own block rule, following CommonMark's seven start and end
// conditions for HTML blocks. Wherever a section cannot be taken over
// unchanged it stays what it was before: text.
//
//   - It must stand on its own, with a blank line (or the end of its list
//     item or quote) below it. CommonMark lets some HTML blocks interrupt a
//     paragraph or be followed directly by one, but the serializer writes a
//     blank line between blocks, which would change the file.
//   - A paragraph that holds nothing but tags counts as a section too. A
//     linked image (<a href="..."><img ...></a>) is inline HTML to
//     CommonMark, but with no text between the tags there is no Markdown
//     that rendering it as HTML could get wrong, and READMEs are full of
//     them (badges, sponsor logos). One character of text between the tags,
//     even an emoji, keeps the paragraph text until inline HTML is handled.
//   - It runs only while "Show HTML rendered" is on. Off, the note parses as it
//     always did, and the raw HTML stays editable text.
//
// Expandable sections and page breaks are HTML too; their own rules run first
// (they are registered before html_block, this one after it).

const HTML_SEQUENCES: Array<[RegExp, RegExp, boolean]> = [
  [/^<(script|pre|style|textarea)(?=(\s|>|$))/i, /<\/(script|pre|style|textarea)>/i, true],
  [/^<!--/, /-->/, true],
  [/^<\?/, /\?>/, true],
  [/^<![A-Za-z]/, />/, true],
  [/^<!\[CDATA\[/, /\]\]>/, true],
  [new RegExp("^</?(" + blockNames.join("|") + ")(?=(\\s|/?>|$))", "i"), /^$/, true],
  [new RegExp(HTML_OPEN_CLOSE_TAG_RE.source + "\\s*$"), /^$/, false]
];

// One line of nothing but complete opening and closing tags.
const TAGS_ONLY_LINE = new RegExp("^(?:(?:" + HTML_OPEN_CLOSE_TAG_RE.source.slice(1) + ")\\s*)+$");

export const HTML_BLOCK_TOKEN = "scribedog_html_block";

export type HtmlBlockPluginOptions = {
  /** Asked on every block that could start a section; false parses as text. */
  enabled: () => boolean;
};

/**
 * Where an HTML section that starts at `startLine` ends (exclusive), following
 * CommonMark, or -1 when the line does not start one.
 */
function htmlBlockEnd(state: StateBlock, startLine: number, endLine: number): number {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];

  if (state.src.charCodeAt(pos) !== 0x3c /* < */) {
    return -1;
  }

  let lineText = state.src.slice(pos, max);
  const sequence = HTML_SEQUENCES.find(([open]) => open.test(lineText));

  if (!sequence) {
    return -1;
  }

  const [, close] = sequence;
  const endsOnBlankLine = close.test("");
  let nextLine = startLine + 1;

  if (!close.test(lineText)) {
    for (; nextLine < endLine; nextLine++) {
      if (state.sCount[nextLine] < state.blkIndent) {
        if (endsOnBlankLine || !state.isEmpty(nextLine)) {
          break;
        }
      }

      pos = state.bMarks[nextLine] + state.tShift[nextLine];
      max = state.eMarks[nextLine];
      lineText = state.src.slice(pos, max);

      if (close.test(lineText)) {
        if (lineText.length !== 0) {
          nextLine++;
        }
        break;
      }
    }
  }

  return nextLine;
}

/**
 * Where a paragraph of nothing but tags that starts at `startLine` ends
 * (exclusive), or -1. Every line starts with "<", so no other block can
 * interrupt it: it ends at the first blank line, like the paragraph would.
 */
function tagsOnlyParagraphEnd(state: StateBlock, startLine: number, endLine: number): number {
  let line = startLine;

  for (; line < endLine && !state.isEmpty(line); line++) {
    // A lazy line of a list item or a quote: the paragraph would take it
    // along, the block cannot write it back the same way.
    if (state.sCount[line] < state.blkIndent || state.sCount[line] - state.blkIndent >= 4) {
      return -1;
    }

    const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim();

    if (!TAGS_ONLY_LINE.test(text)) {
      return -1;
    }
  }

  return line;
}

function createHtmlBlockRule(options: HtmlBlockPluginOptions) {
  return function htmlBlockRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
    // Indented four or more, the line is a code block.
    if (state.sCount[startLine] - state.blkIndent >= 4) {
      return false;
    }

    // Never as the end of a paragraph (see the top): the paragraph keeps the
    // lines, as it does with the rule off.
    if (silent || !options.enabled()) {
      return false;
    }

    let nextLine = htmlBlockEnd(state, startLine, endLine);

    if (nextLine === -1) {
      nextLine = tagsOnlyParagraphEnd(state, startLine, endLine);
    }

    if (nextLine === -1) {
      return false;
    }

    // A section that ends on its closing sequence (a comment, a <pre>) may
    // have text directly below it, which would be written back with a blank
    // line in between.
    if (nextLine < endLine && !state.isEmpty(nextLine) && state.sCount[nextLine] >= state.blkIndent) {
      return false;
    }

    const source = state.getLines(startLine, nextLine, state.blkIndent, true).replace(/\n+$/, "");

    if (!source.trim()) {
      return false;
    }

    state.line = nextLine;

    const token = state.push(HTML_BLOCK_TOKEN, "div", 0);
    token.block = true;
    token.map = [startLine, nextLine];
    token.content = source;

    return true;
  };
}

const registered = new WeakSet<MarkdownIt>();

// The editor calls the parse setup before every parse, on the same instance.
export function htmlBlockMarkdownItPlugin(md: MarkdownIt, options: HtmlBlockPluginOptions): void {
  if (registered.has(md)) {
    return;
  }

  registered.add(md);
  // After html_block, which never matches with `html: false`, and so after
  // the rules of details and page break, which sit before it.
  md.block.ruler.after("html_block", "scribedog_html_block", createHtmlBlockRule(options));
  md.renderer.rules[HTML_BLOCK_TOKEN] = (tokens, index) =>
    `<div data-html-block="" data-source="${md.utils.escapeHtml(tokens[index].content)}"></div>\n`;
}

/** The setting "Show HTML rendered", read at parse time. */
export function isHtmlRenderingEnabled(): boolean {
  return useEditorSettingsStore.getState().renderHtml;
}

/**
 * The source as it is kept after editing: leading and trailing blank lines
 * would be written as blank lines around the block and lost on the next read.
 */
export function normalizeHtmlSource(source: string): string {
  return source.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "");
}

type MarkdownSerializerState = {
  delim: string;
  out: string;
  write: (content?: string) => void;
  closeBlock: (node: ProseMirrorNode) => void;
};

/**
 * Writes the source line by line, so a block inside a list item or a quote
 * gets the container's prefix on every line. A blank line gets the prefix
 * without its trailing space, as the serializer writes blank lines elsewhere.
 */
export function writeHtmlSource(state: MarkdownSerializerState, source: string): void {
  const blankDelim = state.delim.replace(/\s+$/, "");

  source.split("\n").forEach((line, index) => {
    if (index > 0) {
      state.out += "\n";
    }

    if (index > 0 && line === "") {
      state.out += blankDelim;
      return;
    }

    state.write(line);
  });
}

/**
 * Which events of the rendered block ProseMirror must not see (true) or
 * should handle (false). TipTap's default keeps every click inside a node
 * view from ProseMirror, and with it from the editor's own link handler
 * (Editor.tsx): a link in a rendered section then fell through to the
 * browser, which navigated the whole app away. A click on a link goes to
 * ProseMirror here. Everything else is decided as TipTap does for a
 * selectable atom that cannot be dragged: the source's textarea keeps its
 * events, a mousedown selects the block, clipboard and drop events pass.
 */
export function htmlBlockStopEvent({ event }: { event: Event }): boolean {
  const target = event.target as HTMLElement | null;

  if (!target || typeof target.closest !== "function") {
    return false;
  }

  if (target.closest("textarea, input, button, select")) {
    return true;
  }

  if (event.type === "click" && target.closest("a[href]")) {
    return false;
  }

  return !["mousedown", "copy", "paste", "cut", "drop", "dragover", "dragenter"].includes(event.type);
}

export const HtmlBlock = Node.create({
  name: "htmlBlock",
  // A list item may start with one ("- <div>...").
  group: `block ${LIST_ITEM_LEAD_GROUP}`,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      source: {
        default: "",
        // The raw string: TipTap's default parsing turns "123" into a number.
        parseHTML: (element: HTMLElement) => element.getAttribute("data-source") ?? "",
        renderHTML: (attributes: { source?: unknown }) => ({ "data-source": String(attributes.source ?? "") })
      }
    };
  },

  parseHTML() {
    return [{ tag: "div[data-html-block]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-html-block": "" }];
  },

  // Plain-text copies and getText() carry the source.
  renderText({ node }) {
    return String(node.attrs.source ?? "");
  },

  addNodeView() {
    return ReactNodeViewRenderer(HtmlBlockView, { stopEvent: htmlBlockStopEvent });
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: ProseMirrorNode) {
          writeHtmlSource(state, String(node.attrs.source ?? ""));
          state.closeBlock(node);
        },
        parse: {
          setup(markdownit: MarkdownIt) {
            htmlBlockMarkdownItPlugin(markdownit, { enabled: isHtmlRenderingEnabled });
          }
        }
      }
    };
  }
});
