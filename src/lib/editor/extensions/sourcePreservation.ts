import { createDocument, Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ReplaceStep } from "@tiptap/pm/transform";

import { captureSource, serializePreserving, type SourceDeps, type SourceRecord } from "@/lib/editor/sourcePreservation";

// Hooks the source preservation (lib/editor/sourcePreservation.ts) into
// tiptap-markdown: whenever a whole note is parsed into the editor, its
// blocks' source text is remembered, and `getMarkdown` writes the blocks
// nobody touched back in that text. Everything that reads the note's
// Markdown (saving, the store, VS Code's document, the serialization guard)
// goes through `getMarkdown`, so none of them needs to know about it.
//
// The priority puts this after tiptap-markdown (50), whose onBeforeCreate
// sets up the parser and serializer this one wraps.

type Token = { level: number; nesting: number; map: [number, number] | null };

type MarkdownStorage = {
  markdown?: {
    getMarkdown?: () => string;
    parser?: {
      parse: (content: unknown, options?: { inline?: boolean }) => unknown;
      md?: { parse: (source: string, env: object) => Token[] };
    };
    serializer?: { serialize: (content: unknown) => string };
  };
  sourcePreservation?: SourcePreservationStorage;
};

type SourcePreservationStorage = {
  record: SourceRecord | null;
  /** Markdown of a whole note that was just parsed and may be about to land. */
  pending: string | null;
  /**
   * The note the editor was created with, until it is remembered: TipTap
   * fires onCreate only after a timeout, and the first transaction or the
   * first serialization may come before it.
   */
  initial: string | null;
  /** What a capture needs, made fresh for each one (see onBeforeCreate). */
  deps: (() => SourceDeps) | null;
  /** The Markdown of any document of this editor, kept blocks in their source text. */
  serialize: (doc: ProseMirrorNode) => string;
  captureInitial: (doc: ProseMirrorNode) => void;
};

function storageOf(editor: Editor): MarkdownStorage {
  return editor.storage as unknown as MarkdownStorage;
}

/**
 * Remembers `markdown` as the source of the editor's current document. For
 * code that puts a note into the editor without replacing the whole document
 * (replaceDocument.ts): a formatting-only change from outside leaves the
 * nodes as they were, and without this the old formatting would be written
 * back on the next edit.
 */
export function captureEditorSource(editor: Editor, markdown: string): void {
  const storage = storageOf(editor).sourcePreservation;

  if (!storage?.deps) {
    return;
  }

  storage.pending = null;
  storage.initial = null;
  storage.record = captureSource(editor.state.doc, markdown, storage.deps());
}

/**
 * Serializes `doc` with the editor's source preservation, or with the plain
 * serializer when the editor has none.
 */
export function serializeEditorDocument(editor: Editor, doc: ProseMirrorNode): string | null {
  const storage = storageOf(editor);

  if (storage.sourcePreservation) {
    return storage.sourcePreservation.serialize(doc);
  }

  return storage.markdown?.serializer?.serialize(doc) ?? null;
}

/** The source text a top-level node is written with, or null when it is written in the editor's form. */
export function sourceTextOf(editor: Editor, node: ProseMirrorNode): string | null {
  const record = storageOf(editor).sourcePreservation?.record;
  const index = record?.entries.get(node);

  return record && index !== undefined ? record.segments[index] : null;
}

/** Whether a transaction swapped the whole document, as setContent does. */
function replacesWholeDocument(transaction: { steps: readonly unknown[]; before: ProseMirrorNode }): boolean {
  const [step] = transaction.steps;

  return (
    transaction.steps.length === 1 &&
    step instanceof ReplaceStep &&
    step.from === 0 &&
    step.to === transaction.before.content.size
  );
}

export const SourcePreservation = Extension.create({
  name: "sourcePreservation",
  priority: 40,

  addStorage(): SourcePreservationStorage {
    return { record: null, pending: null, initial: null, deps: null, serialize: () => "", captureInitial: () => undefined };
  },

  onBeforeCreate() {
    const editor = this.editor;
    const markdown = storageOf(editor).markdown;
    const storage = this.storage as SourcePreservationStorage;
    const parser = markdown?.parser;
    const serializer = markdown?.serializer;

    if (!markdown || !parser?.md || !serializer) {
      return;
    }

    const md = parser.md;
    const parse = parser.parse.bind(parser);
    const serializeNodes = (nodes: ProseMirrorNode[]) =>
      serializer.serialize(editor.schema.topNodeType.create(null, nodes));

    // tiptap-markdown rebuilds its node and mark tables from every extension
    // on each serialize call (two getters), which a capture would repeat for
    // every block of the note: a 600-line changelog took five times as long
    // to open. A capture writes nothing, so it serializes through a copy
    // that reads both tables once; the serialization guard's wrapper on the
    // real serializer stays in place for everything that is saved.
    const snapshotSerializeNodes = () => {
      const tables = serializer as unknown as { nodes: unknown; marks: unknown };
      const snapshot = Object.create(serializer, {
        nodes: { value: tables.nodes },
        marks: { value: tables.marks }
      }) as typeof serializer;

      return (nodes: ProseMirrorNode[]) => snapshot.serialize(editor.schema.topNodeType.create(null, nodes));
    };

    storage.deps = () => ({
      blockRanges: (source) => {
        const ranges: Array<[number, number]> = [];

        for (const token of md.parse(source, {})) {
          if (token.level !== 0 || token.nesting === -1) {
            continue;
          }

          if (!token.map) {
            return null;
          }

          ranges.push([token.map[0], token.map[1]]);
        }

        return ranges;
      },
      parse: (source) =>
        createDocument(parse(source) as string, editor.schema, editor.options.parseOptions),
      serializeNodes: snapshotSerializeNodes()
    });

    // The document the editor was created from: captured against the first
    // document state, before any transaction could have replaced a node.
    const captureInitial = (doc: ProseMirrorNode) => {
      if (storage.initial !== null && storage.deps) {
        storage.record = captureSource(doc, storage.initial, storage.deps());
        storage.initial = null;
      }
    };

    storage.captureInitial = captureInitial;
    // tiptap-markdown parked the Markdown there while it parsed the content.
    const initialContent = (editor.options as { initialContent?: unknown }).initialContent;
    storage.initial = typeof initialContent === "string" ? initialContent : null;

    storage.serialize = (doc) => {
      captureInitial(editor.state.doc);
      return storage.record ? serializePreserving(doc, storage.record, serializeNodes) : serializer.serialize(doc);
    };

    // A whole note being parsed is about to become the document; the
    // transaction that puts it there (onTransaction) picks it up. Inline
    // parses are pastes and inserts, never a whole note.
    parser.parse = (content, options) => {
      if (typeof content === "string" && !options?.inline) {
        storage.pending = content;
        queueMicrotask(() => {
          storage.pending = null;
        });
      }

      return parse(content, options);
    };

    markdown.getMarkdown = () => storage.serialize(editor.state.doc);
  },

  onCreate() {
    const storage = this.storage as SourcePreservationStorage;
    storage.captureInitial(this.editor.state.doc);
  },

  onTransaction({ transaction }) {
    const storage = this.storage as SourcePreservationStorage;

    storage.captureInitial(transaction.before);

    if (storage.pending !== null && transaction.docChanged && replacesWholeDocument(transaction)) {
      captureEditorSource(this.editor, storage.pending);
    }
  }
});
