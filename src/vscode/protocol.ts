// The messages between the extension host (vscode/src/) and the webview
// (src/vscode/, src/platform/vscode/).
// One file for both sides, so a renamed field is a type error on both ends.

// The extension host bundles this file, so it imports nothing from the app.

/** Root of the virtual vault the webview sees; the host maps it to the workspace folder. */
export const VAULT_ROOT = "/vault";

export type ThemeKind = "light" | "dark";

/**
 * Values of the setting `scribedog.theme` (vscode/package.json lists the
 * same): "vscode" builds the colours from the active VS Code theme,
 * "scribedog" is the built-in light or dark theme following VS Code's kind,
 * the rest are ScribeDog's shipped templates (lib/theme/presets.ts).
 */
export const THEME_SETTINGS = ["vscode", "scribedog", "sepia", "fjord", "fireside", "midnight"] as const;
export type ThemeSetting = (typeof THEME_SETTINGS)[number];
export const DEFAULT_THEME_SETTING: ThemeSetting = "vscode";

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return typeof value === "string" && (THEME_SETTINGS as readonly string[]).includes(value);
}

export type VaultRpcMethod =
  | "exists"
  | "stat"
  | "readDir"
  | "mkdir"
  | "readTextFile"
  | "writeTextFile"
  | "readFile"
  | "writeFile"
  | "rename"
  | "remove"
  | "listMarkdownFiles"
  | "resolveDropped";

/**
 * A file dragged in from VS Code's explorer or sent through "Insert into
 * ScribeDog note". Inside the workspace it is referenced where it is; an
 * image from outside has already been copied into the vault's images/ by
 * the host, so every entry the webview sees has a vault path.
 */
export type DroppedFile = {
  name: string;
  /** Virtual path (/vault/...), null for a file that cannot be used. */
  vaultPath: string | null;
  kind: "image" | "markdown" | "other";
};

/**
 * The two versions a rendered diff shows (LF line endings), and what to call
 * them. The webview opened for it shows the diff instead of the editor.
 */
export type RenderedDiffTexts = {
  original: string;
  modified: string;
  originalLabel: string;
  modifiedLabel: string;
};

export type WebviewToHost =
  | { type: "ready" }
  /** The whole document as the editor serializes it (LF line endings). */
  | { type: "edit"; text: string }
  /** Answer to "flush": the pending edit, or null when there was none. */
  | { type: "flushed"; requestId: number; text: string | null }
  /**
   * What the editor writes for the text it was given, measured right after
   * loading it. Equal to the input when the round trip is lossless.
   */
  | { type: "roundtrip"; source: string; canonical: string }
  | { type: "rpc"; id: number; method: VaultRpcMethod; args: unknown[] }
  | { type: "zen"; active: boolean }
  | { type: "openExternal"; url: string }
  /** A note of the vault, by its virtual path (/vault/...). */
  | { type: "openFile"; path: string }
  /** Hands a search over to VS Code's search view (all files of the workspace). */
  | { type: "searchInVsCode"; query: string; replace: string; caseSensitive: boolean; wholeWord: boolean }
  /**
   * Hands lines of the document to the code agent the setting picks. The
   * lines are the document's own (1-based, inclusive); every edit before
   * them has already been sent.
   */
  | { type: "sendToCodeAgent"; startLine: number; endLine: number }
  /** Entries of `scribedog.shortcuts` the webview dropped, one line each. */
  | { type: "shortcutProblems"; lines: string[] }
  /** Diagnostics for the output channel "ScribeDog". */
  | { type: "log"; message: string };

export type HostToWebview =
  | {
      type: "init";
      text: string;
      folderPath: string;
      filePath: string;
      language: string;
      theme: ThemeKind;
      themeSetting: ThemeSetting;
      /** The setting `scribedog.renderHtml`: raw HTML sections shown rendered. */
      renderHtml: boolean;
      /** The setting `scribedog.shortcuts` as VS Code returns it; the webview validates it. */
      shortcuts: unknown;
      isDirty: boolean;
      /** Set for a rendered diff (read-only, two versions); `text` is then the modified one. */
      diff?: RenderedDiffTexts;
    }
  /** A side of the rendered diff changed (an edit in the open file). */
  | { type: "diffUpdate"; diff: RenderedDiffTexts }
  /** The document changed outside the webview (undo from the menu, git, the text editor). */
  | { type: "update"; text: string }
  | { type: "flush"; requestId: number }
  | { type: "rpcResult"; id: number; ok: true; value: unknown }
  | { type: "rpcResult"; id: number; ok: false; error: string; code?: "NotFound" }
  | { type: "dirty"; isDirty: boolean }
  | { type: "theme"; theme: ThemeKind }
  | { type: "themeSetting"; setting: ThemeSetting }
  | { type: "renderHtml"; enabled: boolean }
  | { type: "shortcuts"; shortcuts: unknown }
  | { type: "command"; name: "toggleZen" | "toggleDetails" | "find" | "sendToCodeAgent" }
  /** A note was created, deleted or renamed in the workspace. */
  | { type: "filesChanged" }
  /** Files to insert at the caret: URIs or paths, resolved like a drop. */
  | { type: "insertFiles"; entries: string[] };
