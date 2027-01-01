import { strToU8, zipSync, type Zippable } from "fflate";

import {
  DEFAULT_DOCUMENT_STYLE,
  getFontDefinition,
  getFontScale,
  getReferencedFontName,
  type AppFontId,
  type DocumentStyle,
  type TableWidth
} from "@/lib/fonts";
import { formatCm, getPageLayout, ptToPx, type PageLayout } from "@/lib/pageSetup";

import { AI_CONTENT_KEYWORD, AI_DIGITAL_SOURCE_TYPE, DIGITAL_SOURCE_TYPE_NAME } from "./aiMarker";
import { expandDetails, type ExportBlock, type InlineRun } from "./markdownModel";
import { computeExportImageSize, type ExportImageMap } from "./imageAssets";

// Hand-written OpenDocument Text writer: an .odt is a zip whose first entry
// must be an uncompressed "mimetype", plus manifest, styles and content XML.
// No maintained JS library produces ODT, so the (small) subset of ODF needed
// for the editor's markdown features is generated here directly.

const ODT_MIMETYPE = "application/vnd.oasis.opendocument.text";

// ODT references a font by name rather than embedding it, so the reader
// substitutes when the family is missing. The system default resolves to
// Arial — the safest sans-serif across Windows, macOS and most Linux setups.

// Shared by the regular heading styles in styles.xml and their centred
// counterparts among the automatic styles in content.xml.
const HEADING_SIZES_PT = [20, 16, 13.5, 12, 11, 10.5];

// Body and code sizes the document text size scales along with the headings.
const BODY_SIZE_PT = 11;
const CODE_SIZE_PT = 9;

function formatPt(sizePt: number, scale: number): string {
  return `${Math.round(sizePt * scale * 100) / 100}pt`;
}

function odfGenericFamily(fontId: AppFontId): string {
  const { category } = getFontDefinition(fontId);
  return category === "serif" ? "roman" : category === "mono" ? "modern" : "swiss";
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ODF collapses consecutive spaces; runs of spaces and tabs must be encoded
// as <text:s/> and <text:tab/> to survive (relevant mainly for code).
function encodeOdtText(text: string): string {
  let xml = "";
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (char === "\t") {
      xml += "<text:tab/>";
      index += 1;
      continue;
    }

    if (char === " ") {
      let count = 0;

      while (text[index + count] === " ") {
        count += 1;
      }

      if (count === 1) {
        xml += " ";
      } else {
        xml += ` <text:s text:c="${count - 1}"/>`;
      }

      index += count;
      continue;
    }

    xml += escapeXml(char);
    index += 1;
  }

  return xml;
}

function pxToCm(px: number): string {
  return `${((px / 96) * 2.54).toFixed(3)}cm`;
}

type OdtWriterState = {
  images: ExportImageMap;
  // Raw markdown src → picture path inside the archive.
  picturePaths: Map<string, string>;
  // Running counter for unique draw:name values on image frames.
  frameIndex: number;
  // Mirrors the editor's table width setting; carried on the state because
  // the table branch sits several levels down in blocksToOdtXml.
  tableWidth: TableWidth;
  // Width between the page margins in px at 96dpi; images are scaled down to it.
  contentWidthPx: number;
};

// Every text run gets a style, plain text too ("T_n"), and every style says
// its weight and slant outright. ONLYOFFICE carries the bold of a span that
// opens a paragraph over into the paragraph style and from there into every
// later paragraph of that style; a run that states "normal" itself is immune.
function textStyleName(run: Extract<InlineRun, { kind: "text" }>): string {
  const parts = [
    run.bold ? "b" : "",
    run.italic ? "i" : "",
    run.underline ? "u" : "",
    run.highlight ? "h" : "",
    run.strike ? "s" : "",
    run.code ? "c" : ""
  ].join("");

  return `T_${parts || "n"}`;
}

// Every used flag combination becomes one automatic text style.
function collectTextStyles(blocks: ExportBlock[]): string[] {
  const names = new Set<string>();

  const visitRuns = (runs: InlineRun[]) => {
    for (const run of runs) {
      if (run.kind === "text") {
        names.add(textStyleName(run));
      }
    }
  };

  const visit = (list: ExportBlock[]) => {
    for (const block of list) {
      switch (block.kind) {
        case "heading":
        case "paragraph":
          visitRuns(block.runs);
          break;
        case "details":
        case "blockquote":
          visit(block.children);
          break;
        case "list":
          block.items.forEach((item) => visit(item.children));
          break;
        case "table":
          block.rows.forEach((row) => row.forEach((cell) => visitRuns(cell.runs)));
          break;
        default:
          break;
      }
    }
  };

  visit(blocks);

  return [...names];
}

function textStyleXml(name: string): string {
  const flags = name.slice(2);
  const properties = [
    `fo:font-weight="${flags.includes("b") ? "bold" : "normal"}"`,
    `fo:font-style="${flags.includes("i") ? "italic" : "normal"}"`,
    flags.includes("u") ? 'style:text-underline-style="solid" style:text-underline-width="auto"' : "",
    flags.includes("s") ? 'style:text-line-through-style="solid"' : "",
    flags.includes("h") ? 'fo:background-color="#fde68a"' : "",
    flags.includes("c")
      ? 'style:font-name="Courier New" fo:background-color="#f4f4f4"'
      : ""
  ]
    .filter(Boolean)
    .join(" ");

  return `<style:style style:name="${name}" style:family="text"><style:text-properties ${properties}/></style:style>`;
}

function runsToOdtXml(runs: InlineRun[], state: OdtWriterState): string {
  let xml = "";

  for (const run of runs) {
    if (run.kind === "break") {
      xml += "<text:line-break/>";
      continue;
    }

    if (run.kind === "image") {
      const picturePath = state.picturePaths.get(run.src);
      const asset = state.images.get(run.src);

      if (picturePath && asset) {
        const size = computeExportImageSize(asset, run.width, state.contentWidthPx);
        // draw:style-name + draw:name matter: without a graphic style Word's
        // ODT import treats the frame as page-anchored and floats it to the
        // top of the page instead of keeping it at its position in the text.
        state.frameIndex += 1;
        xml +=
          `<draw:frame draw:style-name="G_inline" draw:name="Image${state.frameIndex}" text:anchor-type="as-char" draw:z-index="0" svg:width="${pxToCm(size.width)}" svg:height="${pxToCm(size.height)}">` +
          `<draw:image xlink:href="${escapeXml(picturePath)}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>` +
          `</draw:frame>`;
      } else if (run.alt) {
        xml += `<text:span text:style-name="T_i">${encodeOdtText(run.alt)}</text:span>`;
      }

      continue;
    }

    let content = encodeOdtText(run.text);
    content = `<text:span text:style-name="${textStyleName(run)}">${content}</text:span>`;

    if (run.link) {
      content = `<text:a xlink:type="simple" xlink:href="${escapeXml(run.link)}">${content}</text:a>`;
    }

    xml += content;
  }

  return xml;
}

function blocksToOdtXml(blocks: ExportBlock[], state: OdtWriterState, paragraphStyle = "P_default"): string {
  let xml = "";

  for (const block of blocks) {
    switch (block.kind) {
      case "heading": {
        const level = Math.min(Math.max(block.level, 1), 6);
        // Centred headings need their own automatic style: Word ignores a
        // fo:text-align inherited through style:parent-style-name.
        const headingStyle =
          block.align === "center" ? `H_center_${level}` : `Heading_20_${level}`;
        xml += `<text:h text:style-name="${headingStyle}" text:outline-level="${level}">${runsToOdtXml(block.runs, state)}</text:h>`;
        break;
      }
      case "paragraph": {
        const style =
          block.align === "center"
            ? "P_center"
            : block.align === "right"
              ? "P_right"
              : paragraphStyle;
        xml += `<text:p text:style-name="${style}">${runsToOdtXml(block.runs, state)}</text:p>`;
        break;
      }
      case "codeBlock":
        for (const line of block.text.split("\n")) {
          xml += `<text:p text:style-name="P_code">${encodeOdtText(line)}</text:p>`;
        }
        break;
      case "blockquote":
        xml += blocksToOdtXml(block.children, state, "P_quote");
        break;
      case "details":
        xml += blocksToOdtXml(expandDetails(block), state, paragraphStyle);
        break;
      case "list": {
        // Task lists get indented checkbox paragraphs instead of a bulleted
        // list — a bullet plus a checkbox glyph would double the marker
        // (matches how the PDF/DOCX exporters render tasks).
        const hasTaskItems = block.items.some((item) => item.checked !== null);

        if (hasTaskItems) {
          for (const item of block.items) {
            const [first, ...rest] = item.children;
            const firstRuns = first?.kind === "paragraph" ? first.runs : [];
            const restBlocks = first?.kind === "paragraph" ? rest : item.children;
            const checkbox = item.checked === null ? "" : item.checked ? "☑ " : "☐ ";
            xml += `<text:p text:style-name="P_task">${checkbox}${runsToOdtXml(firstRuns, state)}</text:p>`;
            xml += blocksToOdtXml(restBlocks, state, paragraphStyle);
          }
          break;
        }

        const listStyle = block.ordered ? "L_num" : "L_bul";
        xml += `<text:list text:style-name="${listStyle}">`;

        for (const item of block.items) {
          xml += "<text:list-item>";
          xml += blocksToOdtXml(item.children, state, paragraphStyle);
          xml += "</text:list-item>";
        }

        xml += "</text:list>";
        break;
      }
      case "table": {
        if (block.rows.length === 0) {
          break;
        }

        const columnCount = Math.max(...block.rows.map((row) => row.length));
        // TA_full spans the text width, TA_content leaves the table at the
        // width its cells need (see buildContentXml's automatic styles).
        const tableStyle = state.tableWidth === "content" ? "TA_content" : "TA_full";
        xml += `<table:table table:style-name="${tableStyle}">`;
        xml += `<table:table-column table:number-columns-repeated="${columnCount}"/>`;

        for (const row of block.rows) {
          xml += "<table:table-row>";

          for (let column = 0; column < columnCount; column += 1) {
            const cell = row[column];

            if (!cell) {
              xml += '<table:table-cell table:style-name="TC_body"><text:p text:style-name="P_default"/></table:table-cell>';
              continue;
            }

            const cellStyle = cell.header ? "TC_header" : "TC_body";
            const paragraphAlignStyle =
              cell.align === "center" ? "P_center" : cell.align === "right" ? "P_right" : "P_default";
            const runsXml = cell.header
              ? `<text:span text:style-name="T_b">${runsToOdtXml(cell.runs, state)}</text:span>`
              : runsToOdtXml(cell.runs, state);

            xml += `<table:table-cell table:style-name="${cellStyle}"><text:p text:style-name="${paragraphAlignStyle}">${runsXml}</text:p></table:table-cell>`;
          }

          xml += "</table:table-row>";
        }

        xml += "</table:table>";
        break;
      }
      case "hr":
        xml += '<text:p text:style-name="P_hr"/>';
        break;
      case "pageBreak":
        xml += '<text:p text:style-name="P_pagebreak"/>';
        break;
    }
  }

  return xml;
}

const CONTENT_XML_NAMESPACES =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink"';

function buildListStyleXml(name: string, ordered: boolean): string {
  let levels = "";

  for (let level = 1; level <= 10; level += 1) {
    const indent = `${(level * 0.635).toFixed(3)}cm`;
    const common =
      `<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">` +
      `<style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${indent}" fo:text-indent="-0.635cm" fo:margin-left="${indent}"/>` +
      `</style:list-level-properties>`;

    levels += ordered
      ? `<text:list-level-style-number text:level="${level}" style:num-format="1" style:num-suffix=".">${common}</text:list-level-style-number>`
      : `<text:list-level-style-bullet text:level="${level}" text:bullet-char="${level % 2 === 1 ? "•" : "◦"}">${common}</text:list-level-style-bullet>`;
  }

  return `<text:list-style style:name="${name}">${levels}</text:list-style>`;
}

function buildContentXml(
  blocks: ExportBlock[],
  state: OdtWriterState,
  bodyFont: string,
  genericFamily: string,
  scale: number
): string {
  // T_b / T_i are also used standalone (table headers, image alt fallback).
  const usedTextStyles = new Set([...collectTextStyles(blocks), "T_b", "T_i"]);

  // Word does not resolve parent-style-name chains between automatic styles,
  // so every paragraph style carries the body font explicitly instead of
  // inheriting it from P_default/Standard.
  const bodyFontProps = `<style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}" fo:font-size="${formatPt(BODY_SIZE_PT, scale)}"/>`;

  const automaticStyles = [
    ...[...usedTextStyles].map(textStyleXml),
    `<style:style style:name="P_default" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-top="0.05cm" fo:margin-bottom="0.15cm"/>${bodyFontProps}</style:style>`,
    `<style:style style:name="P_center" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/>${bodyFontProps}</style:style>`,
    `<style:style style:name="P_right" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="end"/>${bodyFontProps}</style:style>`,
    `<style:style style:name="P_code" style:family="paragraph"><style:paragraph-properties fo:background-color="#f4f4f4" fo:margin-left="0.2cm" fo:margin-top="0cm" fo:margin-bottom="0cm"/><style:text-properties style:font-name="Consolas" fo:font-family="Consolas" fo:font-size="${formatPt(CODE_SIZE_PT, scale)}"/></style:style>`,
    `<style:style style:name="P_quote" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="0.5cm" fo:border-left="0.06cm solid #c8c8c8" fo:padding="0.15cm" fo:margin-top="0.05cm" fo:margin-bottom="0.15cm"/><style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}" fo:font-size="${formatPt(BODY_SIZE_PT, scale)}" fo:color="#666666"/></style:style>`,
    '<style:style style:name="P_hr" style:family="paragraph"><style:paragraph-properties fo:border-bottom="0.02cm solid #c8c8c8" fo:margin-top="0.3cm" fo:margin-bottom="0.3cm"/></style:style>',
    '<style:style style:name="P_pagebreak" style:family="paragraph"><style:paragraph-properties fo:break-before="page" fo:margin-top="0cm" fo:margin-bottom="0cm"/></style:style>',
    ...HEADING_SIZES_PT.map(
      (size, index) =>
        `<style:style style:name="H_center_${index + 1}" style:family="paragraph">` +
        `<style:paragraph-properties fo:text-align="center" fo:margin-top="0.4cm" fo:margin-bottom="0.2cm" fo:keep-with-next="always"/>` +
        `<style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}" fo:font-size="${formatPt(size, scale)}" fo:font-weight="bold" fo:color="#1f2328"/>` +
        `</style:style>`
    ),
    `<style:style style:name="P_task" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="0.635cm" fo:margin-top="0.05cm" fo:margin-bottom="0.15cm"/>${bodyFontProps}</style:style>`,
    // Table width, mirroring the editor setting. rel-width is what the
    // office suites honour for "as wide as the text"; align="margins"
    // stretches it between them. Without a style a table defaults to the
    // full width, so TA_content is the one that actually has to say
    // something: auto width, left aligned.
    '<style:style style:name="TA_full" style:family="table"><style:table-properties style:rel-width="100%" table:align="margins"/></style:style>',
    '<style:style style:name="TA_content" style:family="table"><style:table-properties style:width="0cm" table:align="left"/></style:style>',
    '<style:style style:name="TC_body" style:family="table-cell"><style:table-cell-properties fo:border="0.018cm solid #c8c8c8" fo:padding="0.1cm"/></style:style>',
    '<style:style style:name="TC_header" style:family="table-cell"><style:table-cell-properties fo:border="0.018cm solid #c8c8c8" fo:padding="0.1cm" fo:background-color="#f0f0f0"/></style:style>',
    // Inline anchoring for image frames — see the draw:frame comment above.
    '<style:style style:name="G_inline" style:family="graphic"><style:graphic-properties style:vertical-pos="middle" style:vertical-rel="text" style:wrap="none" fo:margin="0cm"/></style:style>',
    buildListStyleXml("L_num", true),
    buildListStyleXml("L_bul", false)
  ]
    .filter(Boolean)
    .join("");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<office:document-content ${CONTENT_XML_NAMESPACES} office:version="1.2">` +
    fontFaceDecls(bodyFont, genericFamily) +
    `<office:automatic-styles>${automaticStyles}</office:automatic-styles>` +
    `<office:body><office:text>${blocksToOdtXml(blocks, state)}</office:text></office:body>` +
    "</office:document-content>"
  );
}

// Font-face declarations must exist in BOTH styles.xml and content.xml —
// style:font-name references only resolve against the decls of the file they
// appear in; Word falls back to its serif default otherwise. fo:font-family is
// set alongside as a second channel Word reads reliably.
const fontFaceDecls = (bodyFont: string, genericFamily: string) =>
  "<office:font-face-decls>" +
  `<style:font-face style:name="${bodyFont}" svg:font-family="${bodyFont}" style:font-family-generic="${genericFamily}" style:font-pitch="variable"/>` +
  '<style:font-face style:name="Consolas" svg:font-family="Consolas" style:font-family-generic="modern" style:font-pitch="fixed"/>' +
  "</office:font-face-decls>";

// Without a page layout of its own, the document opens in whatever page the
// office suite on the reading machine defaults to (Letter in the US, A4 with
// 2cm margins elsewhere), not the one the user set up.
function pageLayoutXml(page: PageLayout): string {
  const { top, right, bottom, left } = page.margins;

  return (
    "<office:automatic-styles>" +
    '<style:page-layout style:name="PL_page">' +
    `<style:page-layout-properties fo:page-width="${formatCm(page.widthPt)}" fo:page-height="${formatCm(page.heightPt)}" style:print-orientation="portrait" fo:margin-top="${formatCm(top)}" fo:margin-right="${formatCm(right)}" fo:margin-bottom="${formatCm(bottom)}" fo:margin-left="${formatCm(left)}"/>` +
    "</style:page-layout>" +
    "</office:automatic-styles>" +
    '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="PL_page"/></office:master-styles>'
  );
}

function buildStylesXml(bodyFont: string, genericFamily: string, scale: number, page: PageLayout): string {
  const headingStyles = HEADING_SIZES_PT
    .map(
      (size, index) =>
        `<style:style style:name="Heading_20_${index + 1}" style:display-name="Heading ${index + 1}" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard">` +
        `<style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.2cm" fo:keep-with-next="always"/>` +
        `<style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}" fo:font-size="${formatPt(size, scale)}" fo:font-weight="bold" fo:color="#1f2328"/>` +
        `</style:style>`
    )
    .join("");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<office:document-styles ${CONTENT_XML_NAMESPACES} office:version="1.2">` +
    fontFaceDecls(bodyFont, genericFamily) +
    "<office:styles>" +
    `<style:default-style style:family="paragraph"><style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}"/></style:default-style>` +
    `<style:style style:name="Standard" style:family="paragraph"><style:text-properties style:font-name="${bodyFont}" fo:font-family="${bodyFont}"/></style:style>` +
    headingStyles +
    "</office:styles>" +
    pageLayoutXml(page) +
    "</office:document-styles>"
  );
}

// Only written when there is something to say: the file is optional in ODF.
function buildAiMetaXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2"><office:meta>' +
    `<meta:keyword>${AI_CONTENT_KEYWORD}</meta:keyword>` +
    `<meta:user-defined meta:name="${DIGITAL_SOURCE_TYPE_NAME}" meta:value-type="string">` +
    `${AI_DIGITAL_SOURCE_TYPE}</meta:user-defined>` +
    "</office:meta></office:document-meta>"
  );
}

function buildManifestXml(picturePaths: Iterable<string>, hasMeta: boolean): string {
  const pictureEntries = [...picturePaths]
    .map(
      (path) =>
        `<manifest:file-entry manifest:full-path="${escapeXml(path)}" manifest:media-type="image/png"/>`
    )
    .join("");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
    `<manifest:file-entry manifest:full-path="/" manifest:media-type="${ODT_MIMETYPE}"/>` +
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>' +
    (hasMeta ? '<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>' : "") +
    pictureEntries +
    "</manifest:manifest>"
  );
}

export function renderOdtDocument(
  blocks: ExportBlock[],
  images: ExportImageMap,
  style: DocumentStyle = DEFAULT_DOCUMENT_STYLE,
  containsAi = false
): Uint8Array {
  const bodyFont = getReferencedFontName(style.fontId);
  const genericFamily = odfGenericFamily(style.fontId);
  const scale = getFontScale(style.fontSizePt);
  const page = getPageLayout(style.pageSize, style.pageMargins);
  const picturePaths = new Map<string, string>();
  const pictureFiles: Record<string, Uint8Array> = {};
  let pictureIndex = 0;

  for (const [src, asset] of images) {
    const path = `Pictures/image${pictureIndex}.png`;
    pictureIndex += 1;
    picturePaths.set(src, path);
    pictureFiles[path] = asset.pngBytes;
  }

  const state: OdtWriterState = {
    images,
    picturePaths,
    frameIndex: 0,
    tableWidth: style.tableWidth ?? "full",
    contentWidthPx: Math.floor(ptToPx(page.contentWidthPt))
  };

  const archive: Zippable = {
    // Per ODF spec the mimetype entry must come first and stay uncompressed.
    mimetype: [strToU8(ODT_MIMETYPE), { level: 0 }],
    "META-INF/manifest.xml": strToU8(buildManifestXml(picturePaths.values(), containsAi)),
    "content.xml": strToU8(buildContentXml(blocks, state, bodyFont, genericFamily, scale)),
    "styles.xml": strToU8(buildStylesXml(bodyFont, genericFamily, scale, page)),
    ...(containsAi ? { "meta.xml": strToU8(buildAiMetaXml()) } : {}),
    ...pictureFiles
  };

  return zipSync(archive);
}
