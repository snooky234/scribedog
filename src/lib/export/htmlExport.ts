import {
  DEFAULT_DOCUMENT_STYLE,
  getDocumentFontStack,
  getFontScale,
  type DocumentStyle,
  type TableWidth
} from "@/lib/fonts";

import { AI_CONTENT_KEYWORD, AI_DIGITAL_SOURCE_TYPE, DIGITAL_SOURCE_TYPE_NAME } from "./aiMarker";
import { expandDetails, type BlockAlign, type ExportBlock, type InlineRun } from "./markdownModel";
import type { ExportImageMap } from "./imageAssets";
import { computePagedImageSize } from "./imageSize";
import { captionAfter, isImageOnlyParagraph, isShortBlock } from "./keepTogether";
import { PDF_IMAGE_MARGIN } from "./pdfTypography";
import { computeColumnShares, rowsFitWhole } from "./tableColumns";

/**
 * For the direct print (lib/print.ts), which lays the body out on pages like
 * the PDF: images get the size the PDF gives them, a full-width table the
 * PDF's column split, and what the PDF keeps on one page is marked so.
 */
export type PagedHtmlOptions = {
  contentWidthPt: number;
  contentHeightPt: number;
  fontSizePt: number;
  /** Height of a line of body text, as the PDF sets it. */
  lineHeightPt: number;
  tableWidth: TableWidth;
};

// Standalone HTML export: one self-contained file, styles inlined, local
// images embedded as data URIs (the exported file must work without the
// vault next to it).

const documentCss = (fontStack: string, baseSizePx: number, tableWidth: TableWidth) => `
  :root { color-scheme: light; }
  body {
    margin: 0 auto;
    padding: 3rem 2.5rem 4rem;
    max-width: 46rem;
    font-family: ${fontStack};
    font-size: ${baseSizePx}px;
    line-height: 1.65;
    color: #1f2328;
    background: #ffffff;
  }
  /* Manuscript chapter breaks: invisible on screen, a real page break in
     print/PDF — an HTML file has no pages of its own. */
  .page-break { break-before: page; page-break-before: always; height: 0; }
  h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.6em 0 0.4em; }
  h1 { font-size: 2em; border-bottom: 1px solid #d1d9e0; padding-bottom: 0.3em; }
  h2 { font-size: 1.5em; border-bottom: 1px solid #d1d9e0; padding-bottom: 0.3em; }
  h3 { font-size: 1.25em; }
  /* h4-h6 stay at body size (the browser default below it is a UA-stylesheet
     leftover, not a deliberate choice) and step down through weight/color
     instead, matching the in-app editor (editor-content.css). */
  h4, h5, h6 { font-size: 1em; font-weight: 600; }
  h6 { color: #57606a; }
  p { margin: 0.75em 0; }
  a { color: #0969da; }
  img { max-width: 100%; height: auto; }
  code {
    font-family: ui-monospace, SFMono-Regular, "Cascadia Mono", Consolas, monospace;
    font-size: 0.9em;
    background: #f0f2f5;
    border-radius: 4px;
    padding: 0.15em 0.35em;
  }
  pre {
    background: #f6f8fa;
    border: 1px solid #d1d9e0;
    border-radius: 6px;
    padding: 0.9em 1.1em;
    overflow-x: auto;
  }
  pre code { background: none; padding: 0; font-size: 0.875em; }
  mark {
    background: #fde68a;
    color: inherit;
    border-radius: 2px;
    padding: 0 0.1em;
  }
  blockquote {
    margin: 0.75em 0;
    padding: 0.1em 1em;
    border-left: 0.25em solid #d1d9e0;
    color: #59636e;
  }
  details { margin: 0.75em 0; }
  summary { cursor: pointer; font-weight: 600; }
  details > :not(summary) { margin-left: 1.25em; }
  /* Mirrors the editor's table width setting; the columns size to their
     content either way, this only decides the table's own width. */
  table { border-collapse: collapse; margin: 1em 0; width: ${tableWidth === "content" ? "auto" : "100%"}; }
  /* Lets a wide table break inside a word rather than run past the page
     edge, as the editor does. */
  th, td { border: 1px solid #d1d9e0; padding: 0.4em 0.8em; overflow-wrap: anywhere; }
  th { background: #f6f8fa; }
  hr { border: none; border-top: 1px solid #d1d9e0; margin: 2em 0; }
  ul.task-list { list-style: none; padding-left: 1.2em; }
  ul.task-list input { margin-right: 0.45em; }
`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderRuns(runs: InlineRun[], images: ExportImageMap, paged?: PagedHtmlOptions): string {
  let html = "";

  for (const run of runs) {
    if (run.kind === "break") {
      html += "<br />";
      continue;
    }

    if (run.kind === "image") {
      const asset = images.get(run.src);

      if (asset && paged) {
        // The PDF reads the image's pixel width as points (pdfExport.ts).
        const { width } = computePagedImageSize(
          asset,
          run.width,
          paged.contentWidthPt,
          paged.contentHeightPt - 2 * PDF_IMAGE_MARGIN
        );
        html += `<img src="${asset.originalDataUrl}" alt="${escapeHtml(run.alt)}" style="width:${Math.round(width * 100) / 100}pt" />`;
      } else if (asset) {
        const widthAttr = run.width ? ` width="${run.width}"` : "";
        html += `<img src="${asset.originalDataUrl}" alt="${escapeHtml(run.alt)}"${widthAttr} />`;
      } else if (run.alt) {
        html += `<em>${escapeHtml(run.alt)}</em>`;
      }

      continue;
    }

    let text = escapeHtml(run.text);

    if (run.code) {
      text = `<code>${text}</code>`;
    }
    if (run.bold) {
      text = `<strong>${text}</strong>`;
    }
    if (run.italic) {
      text = `<em>${text}</em>`;
    }
    if (run.underline) {
      text = `<u>${text}</u>`;
    }
    if (run.highlight) {
      text = `<mark>${text}</mark>`;
    }
    if (run.strike) {
      text = `<s>${text}</s>`;
    }
    if (run.link) {
      text = `<a href="${escapeHtml(run.link)}">${text}</a>`;
    }

    html += text;
  }

  return html;
}

function alignAttribute(align: BlockAlign | undefined): string {
  return align && align !== "left" ? ` style="text-align:${align}"` : "";
}

function tableOpenTag(block: Extract<ExportBlock, { kind: "table" }>, paged?: PagedHtmlOptions): string {
  const classes = paged
    ? [
        isShortBlock(block) ? "print-keep" : "",
        rowsFitWhole(block.rows, paged.contentWidthPt, paged.fontSizePt, paged.lineHeightPt, paged.contentHeightPt)
          ? "print-rows-whole"
          : ""
      ].filter(Boolean)
    : [];

  // A part of a table split across pages keeps the whole table's columns,
  // whatever the table width, as it does in the PDF.
  if (!paged || (paged.tableWidth === "content" && !block.columnSource)) {
    return classes.length > 0 ? `<table class="${classes.join(" ")}">\n` : "<table>\n";
  }

  const columns = computeColumnShares(block.columnSource ?? block.rows, paged.contentWidthPt, paged.fontSizePt)
    .map((share) => `<col style="width:${Math.round(share * 100000) / 1000}%" />`)
    .join("");

  return `<table class="${["print-table--full", ...classes].join(" ")}"><colgroup>${columns}</colgroup>\n`;
}

function renderBlocks(blocks: ExportBlock[], images: ExportImageMap, paged?: PagedHtmlOptions): string {
  let html = "";

  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const caption = paged ? captionAfter(blocks, index, images) : null;

    // The PDF moves an image and its caption to the next page together.
    if (caption) {
      html += `<div class="print-keep">\n${renderBlocks([block], images, paged)}${renderBlocks([caption], images, paged)}</div>\n`;
      index += 1;
      continue;
    }

    switch (block.kind) {
      case "heading": {
        const level = Math.min(Math.max(block.level, 1), 6);
        const align = alignAttribute(block.align);
        html += `<h${level}${align}>${renderRuns(block.runs, images, paged)}</h${level}>\n`;
        break;
      }
      case "paragraph":
        html += `<p${alignAttribute(block.align)}${paged && isImageOnlyParagraph(block.runs, images) ? ' class="print-image"' : ""}>${renderRuns(block.runs, images, paged)}</p>\n`;
        break;
      case "codeBlock":
        html += `<pre${paged && isShortBlock(block) ? ' class="print-keep"' : ""}><code>${escapeHtml(block.text)}</code></pre>\n`;
        break;
      case "blockquote":
        html += `<blockquote>\n${renderBlocks(block.children, images, paged)}</blockquote>\n`;
        break;
      case "details":
        // Collapsible in the HTML file, expanded on paper like every paged
        // format.
        if (paged) {
          html += renderBlocks(expandDetails(block), images, paged);
        } else {
          const summary = block.summary ? `<summary>${escapeHtml(block.summary)}</summary>\n` : "";
          html += `<details${block.open ? " open" : ""}>\n${summary}${renderBlocks(block.children, images, paged)}</details>\n`;
        }
        break;
      case "list": {
        const isTaskList = block.items.some((item) => item.checked !== null);
        const tag = block.ordered ? "ol" : "ul";
        const attrs = [
          block.ordered && block.start !== 1 ? ` start="${block.start}"` : "",
          !block.ordered && isTaskList ? ' class="task-list"' : ""
        ].join("");

        html += `<${tag}${attrs}>\n`;

        for (const item of block.items) {
          const checkbox =
            item.checked === null || item.continued
              ? ""
              : `<input type="checkbox" disabled${item.checked ? " checked" : ""} /> `;

          // Render a leading paragraph inline (no <p>), otherwise the block
          // element forces a line break right after the checkbox/bullet.
          const [first, ...rest] = item.children;
          const inlineFirst =
            first?.kind === "paragraph" ? renderRuns(first.runs, images, paged) : "";
          const remaining = first?.kind === "paragraph" ? rest : item.children;

          // The rest of an item cut across pages (pagePlan.ts) draws no
          // marker; as a list item it still counts, so the numbers go on.
          const open = item.continued ? '<li class="list-continued">' : "<li>";

          html += `${open}${checkbox}${inlineFirst}${renderBlocks(remaining, images, paged)}</li>\n`;
        }

        html += `</${tag}>\n`;
        break;
      }
      case "table": {
        html += tableOpenTag(block, paged);

        // On paper the header row repeats on every page the table runs
        // onto, as pdfmake's headerRows does; the browser only repeats a
        // <thead>.
        const headInPrint = Boolean(paged && block.rows[0]?.[0]?.header);

        for (const [index, row] of block.rows.entries()) {
          if (headInPrint && index === 0) {
            html += "<thead>";
          }

          html += "<tr>";

          for (const cell of row) {
            const tag = cell.header ? "th" : "td";
            const alignAttr = cell.align !== "left" ? ` style="text-align:${cell.align}"` : "";
            html += `<${tag}${alignAttr}>${renderRuns(cell.runs, images, paged)}</${tag}>`;
          }

          html += "</tr>\n";

          if (headInPrint && index === 0) {
            html += "</thead>\n";
          }
        }

        html += "</table>\n";
        break;
      }
      case "hr":
        html += "<hr />\n";
        break;
      case "pageBreak":
        html += '<div class="page-break"></div>\n';
        break;
    }
  }

  return html;
}

// Body-only variant for consumers that place the rendered blocks inside an
// existing document (the in-app print flow) instead of a standalone file.
export function renderHtmlBody(blocks: ExportBlock[], images: ExportImageMap, paged?: PagedHtmlOptions): string {
  return renderBlocks(blocks, images, paged);
}

export function renderHtmlDocument(
  title: string,
  blocks: ExportBlock[],
  images: ExportImageMap,
  style: DocumentStyle = DEFAULT_DOCUMENT_STYLE,
  containsAi = false
): string {
  return [
    "<!doctype html>",
    '<html lang="">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeHtml(title)}</title>`,
    ...(containsAi
      ? [
          `<meta name="keywords" content="${AI_CONTENT_KEYWORD}" />`,
          `<meta name="${DIGITAL_SOURCE_TYPE_NAME}" content="${AI_DIGITAL_SOURCE_TYPE}" />`
        ]
      : []),
    `<style>${documentCss(
      getDocumentFontStack(style.fontId),
      Math.round(16 * getFontScale(style.fontSizePt) * 100) / 100,
      style.tableWidth ?? "full"
    )}</style>`,
    "</head>",
    "<body>",
    renderBlocks(blocks, images),
    "</body>",
    "</html>",
    ""
  ].join("\n");
}
