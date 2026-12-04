import { posixPaths } from "@/platform/remote/paths";
import type {
  ConditionalWriteResult,
  DirectoryEntry,
  FileInfo,
  MarkdownFileRecord,
  Platform,
  VaultStorage,
  VersionedText
} from "@/platform/types";

import { callVault, postToHost } from "./bridge";
import { codeAgent } from "./codeAgent";
import { externalSearch } from "./search";

// The third shell next to ../desktop and ../web: the webview of the VS Code
// extension. The Vite alias @platform-impl points here in `--mode vscode`.
// Storage goes to the extension host over postMessage; every native
// capability the editor can live without is null, and the UI hides what sits
// behind it through the feature flags.

type RawFileInfo = Omit<FileInfo, "mtime" | "birthtime"> & { mtimeMs: number; birthtimeMs: number };

/**
 * Binary data from the host. VS Code transfers a Uint8Array as such; the
 * other shapes are what older hosts, or a Node Buffer that went through
 * Buffer.toJSON() before VS Code's serializer saw it, deliver instead.
 */
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }

  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }

  // A Node Buffer that went through JSON: {type: "Buffer", data: [...]}.
  if (value && typeof value === "object" && (value as { type?: unknown }).type === "Buffer") {
    return Uint8Array.from((value as { data: number[] }).data);
  }

  return Uint8Array.from(Object.values((value ?? {}) as Record<string, number>));
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

async function versionOf(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const vaultStorage: VaultStorage = {
  // Images may be pasted into the workspace; everything that reorganizes
  // files belongs to VS Code's explorer, not to this editor.
  capabilities: { create: true, rename: false, move: false, delete: false, images: true },

  exists: (path) => callVault<boolean>("exists", path),
  stat: async (path) => {
    const raw = await callVault<RawFileInfo>("stat", path);

    return {
      isFile: raw.isFile,
      isDirectory: raw.isDirectory,
      isSymlink: raw.isSymlink,
      size: raw.size,
      mtime: raw.mtimeMs ? new Date(raw.mtimeMs) : null,
      birthtime: raw.birthtimeMs ? new Date(raw.birthtimeMs) : null
    };
  },
  readDir: (path) => callVault<DirectoryEntry[]>("readDir", path),
  mkdir: async (path) => {
    await callVault("mkdir", path);
  },
  readTextFile: (path) => callVault<string>("readTextFile", path),
  writeTextFile: async (path, contents) => {
    await callVault("writeTextFile", path, contents);
  },
  // Image sources are percent-encoded in Markdown ("my%20photo.png", and
  // markdown-it encodes every non-ASCII letter on its own), while the file is
  // called "my photo.png". The encoded spelling is tried first, since a file
  // name may contain a literal "%".
  readFile: async (path) => {
    try {
      return toBytes(await callVault("readFile", path));
    } catch (error) {
      const decoded = safeDecode(path);

      if (decoded === path) {
        throw error;
      }

      return toBytes(await callVault("readFile", decoded));
    }
  },
  writeFile: async (path, data) => {
    await callVault("writeFile", path, data);
  },
  rename: async (oldPath, newPath) => {
    await callVault("rename", oldPath, newPath);
  },
  remove: async (path, options) => {
    await callVault("remove", path, options ?? {});
  },
  listMarkdownFiles: (rootPath) => callVault<MarkdownFileRecord[]>("listMarkdownFiles", rootPath),
  readTextFileVersioned: async (path): Promise<VersionedText> => {
    const content = await callVault<string>("readTextFile", path);
    return { content, version: await versionOf(content) };
  },
  // Only for sidecar files here (the note itself is VS Code's document), so
  // compare-then-write without a lock is good enough.
  writeTextFileIfMatch: async (path, contents, expectedVersion): Promise<ConditionalWriteResult> => {
    let current: VersionedText | null = null;

    try {
      const content = await callVault<string>("readTextFile", path);
      current = { content, version: await versionOf(content) };
    } catch {
      current = null;
    }

    if ((current?.version ?? null) !== expectedVersion) {
      return { ok: false, current };
    }

    await callVault("writeTextFile", path, contents);
    return { ok: true, version: await versionOf(contents) };
  },
  packFolder: null
};

let zenRequested = false;

export const platform: Platform = {
  kind: "vscode",
  features: {
    localFolders: false,
    importFiles: false,
    exportFiles: false,
    downloads: false,
    updater: false,
    voiceInput: false,
    portableMode: false,
    knowledgeIndex: false,
    spellcheckDictionary: false,
    session: false,
    browserLocalModels: false,
    remoteVaults: false,
    sharedVaults: false,
    cameraCapture: false,
    systemNotifications: false,
    docLinks: false,
    // Print and page breaks need a print preview, reminders the app's list
    // and notifications, the zoom control the app window: none of that is
    // there in a webview. VS Code's own files.autoSave and zoom apply.
    printing: false,
    reminders: false,
    viewZoom: false,
    autoSave: false,
    spellcheck: false,
    // The vault search replaces through the app store, past documents VS
    // Code holds open and unsaved; its search view does the job instead.
    vaultSearch: false,
    externalSearch: true,
    codeAgent: true
  },

  vaultStorage,
  localFs: null,
  paths: posixPaths,

  vault: {
    allowFolderAccess: async () => undefined,
    allowFileAccess: async () => undefined,
    watchFolder: async () => undefined,
    folderExists: async () => true,
    readReminderNotes: null,
    getStartupFolderPath: async () => null,
    onFolderFilesChanged: async () => () => undefined,
    displayName: () => "VS Code"
  },

  app: {
    getVersion: async () => __SCRIBEDOG_VERSION__
  },
  shell: {
    openUrl: async (url) => {
      postToHost({ type: "openExternal", url });
    },
    openFolderInFileManager: null
  },
  // Nothing in this build talks to the network: the AI features are off.
  http: {
    fetch: () => Promise.reject(new Error("Network access is not available in the VS Code editor."))
  },
  window: {
    setZoom: async (factor) => {
      document.documentElement.style.setProperty("--app-zoom", String(factor));
    },
    reveal: async () => undefined,
    onCloseRequested: async () => () => undefined,
    setPrintPreviewOpen: async () => undefined,
    // ScribeDog's Zen mode asks for full screen; the host turns that into
    // VS Code's own Zen mode.
    isFullscreen: async () => zenRequested,
    setFullscreen: async (fullscreen) => {
      zenRequested = fullscreen;
      postToHost({ type: "zen", active: fullscreen });
    }
  },
  credentials: {
    storeApiKey: async () => undefined,
    getApiKey: async () => "",
    getStatus: async () => ({ state: "ready", discardedAt: null })
  },
  preferences: null,
  portable: {
    getStatus: async () => ({ mode: "off", configDir: "" })
  },
  spellcheck: {
    checkDictionary: async () => ({ available: true, installCommand: null })
  },

  dialogs: null,
  imagePicker: {
    pickImages: ({ extensions }) =>
      new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.accept = extensions.map((extension) => `.${extension}`).join(",");
        input.addEventListener("change", () => {
          resolve(
            Array.from(input.files ?? []).map((file) => ({
              fileName: file.name,
              read: async () => ({
                mimeType: file.type,
                data: new Uint8Array(await file.arrayBuffer())
              })
            }))
          );
        });
        input.addEventListener("cancel", () => resolve([]));
        input.click();
      })
  },
  downloads: null,
  voice: null,
  updater: null,
  knowledgeIndex: null,
  session: null,
  localModels: null,
  remoteVaults: null,
  sharedVaults: null,
  notifications: null,
  docLinks: null,
  externalSearch,
  codeAgent
};
