import { createRequire } from "node:module";

import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_DOCUMENT_STYLE } from "@/lib/fonts";

import { AI_CONTENT_KEYWORD, AI_DIGITAL_SOURCE_TYPE } from "./aiMarker";
import { renderDocxDocument } from "./docxExport";
import { renderEpubDocument } from "./epubExport";
import { renderHtmlDocument } from "./htmlExport";
import { parseMarkdownToBlocks } from "./markdownModel";
import { renderOdtDocument } from "./odtExport";
import { buildPdfDocumentDefinition } from "./pdfExport";

// pdfmake's browser build, which the app uses, does not load under Vitest.
const require = createRequire(import.meta.url);
const pdfmake = require("pdfmake") as {
  addFonts: (fonts: unknown) => void;
  createPdf: (definition: unknown) => { getBuffer: () => Promise<Buffer> };
};
pdfmake.addFonts(require("pdfmake/fonts/Roboto.js"));

const AI_TEXT = "The cache keeps every parsed note in memory until the folder is closed by the user.";
const written = new Map<string, string>();

vi.mock("@/lib/aiTextStore", () => ({
  createAiTextCheck: async () => (markdown: string) => markdown.includes("The cache keeps")
}));
vi.mock("@tauri-apps/api/path", () => ({ join: async (...parts: string[]) => parts.join("/") }));
vi.mock("@/platform", async (original) => ({
  ...(await original<typeof import("@/platform")>()),
  platform: { vault: { allowFolderAccess: async () => undefined } },
  requireLocalFs: () => ({
    exists: async () => false,
    writeTextFile: async (path: string, text: string) => void written.set(path, text),
    writeFile: async (path: string, bytes: Uint8Array) =>
      void written.set(path, Object.values(unzipText(bytes)).join("\n"))
  })
}));
vi.mock("@/platform/paths", () => ({ join: async (...parts: string[]) => parts.join("/") }));

const { exportMergedNotes, exportSingleNote } = await import("./exporter");
const { MERGE_ONLY_OPTIONS } = await import("./manuscript");

const BLOCKS = parseMarkdownToBlocks(AI_TEXT);
const STYLE = DEFAULT_DOCUMENT_STYLE;

function unzipText(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)])
  );
}

function expectMark(text: string, marked: boolean): void {
  expect(text.includes(AI_CONTENT_KEYWORD)).toBe(marked);
  expect(text.includes(AI_DIGITAL_SOURCE_TYPE)).toBe(marked);
}

describe.each([true, false])("the AI mark in each format, containsAi = %s", (marked) => {
  it("HTML", () => {
    expectMark(renderHtmlDocument("T", BLOCKS, new Map(), STYLE, marked), marked);
  });

  it("DOCX", async () => {
    const parts = unzipText(await renderDocxDocument("T", BLOCKS, new Map(), STYLE, marked));

    expect(parts["docProps/core.xml"].includes(AI_CONTENT_KEYWORD)).toBe(marked);
    expect((parts["docProps/custom.xml"] ?? "").includes(AI_DIGITAL_SOURCE_TYPE)).toBe(marked);
  });

  it("ODT", () => {
    const parts = unzipText(renderOdtDocument(BLOCKS, new Map(), STYLE, marked));

    expectMark(parts["meta.xml"] ?? "", marked);
    expect(parts["META-INF/manifest.xml"].includes("meta.xml")).toBe(marked);
  });

  it("EPUB", () => {
    const bytes = renderEpubDocument(
      { frontMatter: [], chapters: [{ title: "T", blocks: BLOCKS }], blocks: BLOCKS, images: new Map() } as never,
      { title: "T", author: "", language: "en", containsAi: marked },
      STYLE
    );

    expectMark(unzipText(bytes)["OEBPS/content.opf"], marked);
  });

  it("PDF, as a PDF reader sees it", async () => {
    const definition = buildPdfDocumentDefinition("T", BLOCKS, new Map(), STYLE, "Roboto", [], marked);
    const bytes = new Uint8Array(await pdfmake.createPdf(definition).getBuffer());
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const raw = new TextDecoder("latin1").decode(bytes);
    const document = await pdfjs.getDocument({ data: bytes }).promise;
    const info = (await document.getMetadata()).info as { Keywords?: string };

    expectMark(info.Keywords ?? "", marked);
    expect(raw.includes("/DigitalSourceType")).toBe(marked);
  }, 30000);
});

describe("exports decide per file", () => {
  const notes: Record<string, string> = { "/v/own.md": "My own words.", "/v/ai.md": AI_TEXT };
  const common = {
    format: "html" as const,
    destination: { kind: "folder" as const, directory: "/out" },
    readMarkdown: async (path: string) => notes[path],
    onConflict: async () => ({ decision: "overwrite" as const, applyToAll: false })
  };

  it("marks only the note with AI text", async () => {
    await exportSingleNote({ ...common, markdownFilePath: "/v/own.md", baseName: "own" });
    await exportSingleNote({ ...common, markdownFilePath: "/v/ai.md", baseName: "ai" });

    expectMark(written.get("/out/own.html") ?? "", false);
    expectMark(written.get("/out/ai.html") ?? "", true);
  });

  it("marks a merged document when one of its notes has AI text", async () => {
    await exportMergedNotes({
      ...common,
      baseName: "book",
      records: ["own.md", "ai.md"].map((name) => ({ filePath: `/v/${name}`, relativePath: name, mtimeMs: 0 })),
      manuscriptOptions: MERGE_ONLY_OPTIONS
    });

    expectMark(written.get("/out/book.html") ?? "", true);
  });

  it("adds the visible note only when asked to, and only to a text with AI passages", async () => {
    const aiNotice = "This text contains passages created with AI.";
    await exportSingleNote({ ...common, markdownFilePath: "/v/ai.md", baseName: "silent" });
    await exportSingleNote({ ...common, aiNotice, markdownFilePath: "/v/ai.md", baseName: "ai" });
    await exportSingleNote({ ...common, aiNotice, markdownFilePath: "/v/own.md", baseName: "own" });

    expect(written.get("/out/silent.html")).not.toContain(aiNotice);
    expect(written.get("/out/ai.html")).toContain(aiNotice);
    expect(written.get("/out/own.html")).not.toContain(aiNotice);
  });

  it.each(["html", "epub"] as const)("puts one note at the end of a merged %s", async (format) => {
    const aiNotice = "This text contains passages created with AI.";
    await exportMergedNotes({
      ...common,
      format,
      aiNotice,
      baseName: "noted",
      records: ["ai.md", "own.md"].map((name) => ({ filePath: `/v/${name}`, relativePath: name, mtimeMs: 0 })),
      manuscriptOptions: MERGE_ONLY_OPTIONS
    });
    const text = written.get(`/out/noted.${format}`) ?? "";

    expect(text.split(aiNotice)).toHaveLength(2);
    expect(text.indexOf(aiNotice)).toBeGreaterThan(text.indexOf("My own words."));
  });
});
