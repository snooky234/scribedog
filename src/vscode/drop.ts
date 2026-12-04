import type { Editor } from "@tiptap/core";

import { buildFileLinkHref } from "@/lib/editor/fileLinks";

import { callVault, postToHost } from "@/platform/vscode/bridge";

import type { DroppedFile } from "./protocol";

// Files from VS Code's explorer, by drag or through "Insert into ScribeDog
// note". Both carry no File objects, only URIs or paths, so the editor's own
// drop handler (which embeds files dragged in from the desktop) sees
// nothing. This module turns them into what the editor understands:
//
// - an image inside the workspace is referenced where it is (relative path),
//   not copied, so a repo keeps one file;
// - an image outside the workspace has been copied into images/ by the host
//   and is referenced there, like the app does with dropped images;
// - a note inside the workspace becomes a link, like dragging a note out of
//   ScribeDog's file tree.
//
// Files dropped from the desktop arrive as File objects and go straight to
// the editor, untouched.

function droppedEntries(dataTransfer: DataTransfer): string[] {
  const entries: string[] = [];

  for (const type of ["application/vnd.code.uri-list", "text/uri-list"]) {
    for (const line of dataTransfer.getData(type).split(/\r?\n/)) {
      if (line && !line.startsWith("#")) {
        entries.push(line.trim());
      }
    }
  }

  // VS Code's explorer also lists the files as JSON (URIs and plain paths).
  for (const type of ["resourceurls", "codefiles"]) {
    try {
      const parsed: unknown = JSON.parse(dataTransfer.getData(type) || "[]");

      if (Array.isArray(parsed)) {
        entries.push(...parsed.filter((entry): entry is string => typeof entry === "string"));
      }
    } catch {
      // Not there, or not JSON.
    }
  }

  return entries;
}

function editorFromDom(): Editor | null {
  const dom = document.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
  return dom?.editor ?? null;
}

/** Inserts the given files at `pos` (default: the caret). */
export async function insertFiles(filePath: string, entries: string[], pos?: number): Promise<void> {
  const editor = editorFromDom();

  if (!editor || entries.length === 0) {
    return;
  }

  const dropped = await callVault<DroppedFile[]>("resolveDropped", entries);
  const at = pos ?? editor.state.selection.to;
  const usable = dropped.filter((file) => file.vaultPath !== null);
  const imageNodes = usable
    .filter((file) => file.kind === "image")
    .map((file) => ({
      type: "image",
      attrs: {
        src: buildFileLinkHref(filePath, file.vaultPath as string),
        alt: file.name.replace(/\.[^.]+$/, "")
      }
    }));
  const noteLinks = usable
    .filter((file) => file.kind === "markdown")
    .flatMap((file, index) => {
      const link = {
        type: "text",
        text: file.name.replace(/\.md$/i, ""),
        marks: [{ type: "link", attrs: { href: buildFileLinkHref(filePath, file.vaultPath as string) } }]
      };

      return index === 0 ? [link] : [{ type: "text", text: " " }, link];
    });

  postToHost({
    type: "log",
    message: `insert: ${dropped.map((file) => `${file.name} (${file.kind}, ${file.vaultPath ?? "not usable"})`).join(", ")}`
  });

  if (noteLinks.length > 0) {
    editor.chain().focus().insertContentAt(at, noteLinks).run();
  }

  if (imageNodes.length > 0) {
    editor.chain().focus().insertContentAt(noteLinks.length > 0 ? editor.state.selection.to : at, imageNodes).run();
  }
}

function describe(event: DragEvent): string {
  const transfer = event.dataTransfer;

  if (!transfer) {
    return `${event.type}: no dataTransfer`;
  }

  const types = Array.from(transfer.types);
  const samples = event.type === "drop" ? types.map((type) => `${type}=${transfer.getData(type).slice(0, 160)}`) : [];

  return `${event.type}: shift=${event.shiftKey} types=[${types.join(", ")}] files=${transfer.files.length}${
    samples.length > 0 ? ` | ${samples.join(" | ")}` : ""
  }`;
}

export function installDropBridge(filePath: string): () => void {
  // Diagnostics: whether VS Code lets a drag reach the webview at all, and
  // with which data. Written to the output channel "ScribeDog". Today
  // Electron refuses drags from VS Code's own explorer into the webview (a
  // cross-site iframe) before any script sees them, so only drops from the
  // desktop arrive; the handling stays for the day that changes.
  let loggedOver = false;
  const onDragEnter = (event: DragEvent) => {
    loggedOver = false;
    postToHost({ type: "log", message: describe(event) });
  };
  const onDragOver = (event: DragEvent) => {
    if (!loggedOver) {
      loggedOver = true;
      postToHost({ type: "log", message: describe(event) });
    }
  };

  const onDrop = (event: DragEvent) => {
    postToHost({ type: "log", message: describe(event) });
    const transfer = event.dataTransfer;
    const editor = editorFromDom();

    if (!transfer || transfer.files.length > 0 || !editor || !(event.target instanceof Node)) {
      return;
    }

    if (!editor.view.dom.contains(event.target)) {
      return;
    }

    const entries = droppedEntries(transfer);

    if (entries.length === 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const pos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    void insertFiles(filePath, entries, pos);
  };

  document.addEventListener("dragenter", onDragEnter, true);
  document.addEventListener("dragover", onDragOver, true);
  document.addEventListener("drop", onDrop, true);

  return () => {
    document.removeEventListener("dragenter", onDragEnter, true);
    document.removeEventListener("dragover", onDragOver, true);
    document.removeEventListener("drop", onDrop, true);
  };
}
