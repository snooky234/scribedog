import * as vscode from "vscode";

import { VAULT_ROOT, type HostToWebview, type RenderedDiffTexts, type VaultRpcMethod, type WebviewToHost } from "../../src/vscode/protocol";
import {
  renderHtmlSetting,
  shortcutSetting,
  themeKindOf,
  themeSetting,
  webviewHtml,
  type ScribeDogEditorProvider
} from "./editorProvider";
import { fromDocumentText } from "./textEdits";
import { VaultBridge, vaultPathOf } from "./vaultBridge";

// "Show Changes Rendered": two versions of a Markdown file side by side,
// rendered by the same bundle as the editor, old left with its losses in red,
// new right with its gains in green. VS Code's own diff editor shows only
// text and cannot host a webview, so this is a tab of its own, opened from a
// text diff (any: git, a code agent's proposal, "Compare Selected"), from a
// change in Source Control, for an open note against its last commit, or in
// place of a diff that ScribeDog was picked as the editor for.

const PANEL_TYPE = "scribedog.renderedDiff";

/** The webview reads images through the vault bridge; nothing in a diff writes. */
const READ_METHODS: ReadonlySet<VaultRpcMethod> = new Set(["exists", "stat", "readDir", "readTextFile", "readFile", "listMarkdownFiles"]);

type DiffSource = {
  /** Null: the side does not exist (a new or a deleted file). */
  original: vscode.Uri | null;
  modified: vscode.Uri | null;
  originalLabel: string;
  modifiedLabel: string;
  /** The note on disk the diff is about: images resolve next to it. */
  file: vscode.Uri;
};

/** The few members of the built-in Git extension's API used here. */
type GitApi = { getRepository(uri: vscode.Uri): GitRepository | null };
type GitRepository = { show(ref: string, path: string): Promise<string> };
type GitExtension = { getAPI(version: 1): GitApi };

/** What Source Control hands a menu command: Git's resource, which knows both sides. */
type ScmResource = { resourceUri: vscode.Uri; leftUri?: vscode.Uri; rightUri?: vscode.Uri };

function isScmResource(value: unknown): value is ScmResource {
  return typeof value === "object" && value !== null && (value as ScmResource).resourceUri instanceof vscode.Uri;
}

function isMarkdown(uri: vscode.Uri): boolean {
  return /\.(md|markdown)$/i.test(uri.path);
}

function nameOf(uri: vscode.Uri): string {
  return uri.path.split("/").pop() ?? "";
}

/** A git: URI's revision, as the Git extension writes it into the query. */
function gitRef(uri: vscode.Uri): string | null {
  if (uri.scheme !== "git") {
    return null;
  }

  try {
    const query = JSON.parse(uri.query) as { ref?: unknown };
    return typeof query.ref === "string" ? query.ref : null;
  } catch {
    return null;
  }
}

/** Git's own names for its revisions, so the labels match its diff tabs. */
function labelOf(uri: vscode.Uri, fallback: string): string {
  const ref = gitRef(uri);

  if (ref === null) {
    return uri.scheme === "file" ? vscode.l10n.t("Working Tree") : fallback;
  }

  if (ref === "" || ref === "~") {
    return vscode.l10n.t("Index");
  }

  return ref.length === 40 && /^[0-9a-f]+$/.test(ref) ? ref.slice(0, 8) : ref;
}

/** The file on disk a URI of any scheme is about (git: and most diff schemes keep the path). */
function fileOf(uri: vscode.Uri): vscode.Uri {
  return uri.scheme === "file" ? uri : vscode.Uri.file(uri.fsPath);
}

async function gitApi(): Promise<GitApi | null> {
  const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");

  if (!extension) {
    return null;
  }

  try {
    const exports = extension.isActive ? extension.exports : await extension.activate();
    return exports.getAPI(1);
  } catch {
    return null;
  }
}

async function readSide(uri: vscode.Uri | null): Promise<string> {
  if (!uri) {
    return "";
  }

  // Through the documents, not the disk: an open file's unsaved edits are
  // what its tab shows, and git: URIs are served by the Git extension.
  const document = await vscode.workspace.openTextDocument(uri);
  return fromDocumentText(document.getText());
}

/**
 * How recent a side is: a commit, the index, the working tree. Null for a
 * scheme this does not know (a code agent's proposal, a compare of two files).
 */
function recency(uri: vscode.Uri): number | null {
  if (uri.scheme === "file") {
    return 2;
  }

  const ref = gitRef(uri);

  if (ref === null) {
    return null;
  }

  return ref === "" || ref === "~" ? 1 : 0;
}

/**
 * The two sides of a diff that ScribeDog was picked for, old first. VS Code
 * resolves them in no fixed order, so what they are decides where it can
 * (git's revisions and the working tree), the order they came in elsewhere.
 */
function inDiffOrder(first: vscode.Uri, second: vscode.Uri): [vscode.Uri, vscode.Uri] {
  const a = recency(first);
  const b = recency(second);

  return a !== null && b !== null && a > b ? [second, first] : [first, second];
}

/** The two sides of a diff as they are. */
function pairSource(original: vscode.Uri, modified: vscode.Uri): DiffSource {
  return {
    original,
    modified,
    originalLabel: labelOf(original, vscode.l10n.t("Original")),
    modifiedLabel: labelOf(modified, vscode.l10n.t("Modified")),
    file: fileOf(modified.scheme === "file" ? modified : original)
  };
}

/** What the command was called for: an argument, the active diff tab, or the active note. */
async function resolveSource(argument: unknown): Promise<DiffSource | "notMarkdown" | "noGit" | "nothing"> {
  if (isScmResource(argument)) {
    const file = argument.resourceUri;

    if (!isMarkdown(file)) {
      return "notMarkdown";
    }

    if (argument.leftUri || argument.rightUri) {
      return {
        original: argument.leftUri ?? null,
        modified: argument.rightUri ?? null,
        originalLabel: argument.leftUri ? labelOf(argument.leftUri, vscode.l10n.t("Original")) : vscode.l10n.t("Original"),
        modifiedLabel: argument.rightUri ? labelOf(argument.rightUri, vscode.l10n.t("Modified")) : vscode.l10n.t("Modified"),
        file
      };
    }

    return headSource(file);
  }

  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

  if (input instanceof vscode.TabInputTextDiff) {
    if (!isMarkdown(input.modified) && !isMarkdown(input.original)) {
      return "notMarkdown";
    }

    return pairSource(input.original, input.modified);
  }

  const uri =
    argument instanceof vscode.Uri
      ? argument
      : input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom
        ? input.uri
        : null;

  if (!uri) {
    return "nothing";
  }

  return isMarkdown(uri) ? headSource(uri) : "notMarkdown";
}

/** The note against its last commit. A file the commit does not have is all new. */
async function headSource(file: vscode.Uri): Promise<DiffSource | "noGit"> {
  const repository = (await gitApi())?.getRepository(file) ?? null;

  if (!repository) {
    return "noGit";
  }

  return {
    original: vscode.Uri.from({ scheme: "git", path: file.path, query: JSON.stringify({ path: file.fsPath, ref: "HEAD" }) }),
    modified: file,
    originalLabel: "HEAD",
    modifiedLabel: vscode.l10n.t("Working Tree"),
    file
  };
}

class DiffPanel implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly vault: VaultBridge;
  private readonly filePath: string;
  private texts: RenderedDiffTexts | null = null;

  constructor(
    private readonly provider: ScribeDogEditorProvider,
    readonly key: string,
    readonly source: DiffSource,
    readonly panel: vscode.WebviewPanel,
    private readonly onDispose: () => void
  ) {
    const root = vscode.workspace.getWorkspaceFolder(source.file)?.uri ?? vscode.Uri.joinPath(source.file, "..");
    this.vault = new VaultBridge(root);
    this.filePath = vaultPathOf(root, source.file) ?? `${VAULT_ROOT}/${nameOf(source.file)}`;

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(provider.extensionUri, "dist", "webview")]
    };
    panel.webview.html = webviewHtml(panel.webview, provider.extensionUri);

    const sides = [source.original, source.modified].filter((uri): uri is vscode.Uri => uri !== null).map(String);

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: WebviewToHost) => {
        void this.onMessage(message);
      }),
      // An edit in the open note (in ScribeDog or the text editor) shows at once.
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length > 0 && sides.includes(event.document.uri.toString())) {
          void this.refresh();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme((theme) => {
        this.post({ type: "theme", theme: themeKindOf(theme.kind) });
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("scribedog.theme")) {
          this.post({ type: "themeSetting", setting: themeSetting() });
        }

        if (event.affectsConfiguration("scribedog.renderHtml")) {
          this.post({ type: "renderHtml", enabled: renderHtmlSetting() });
        }
      })
    );

    panel.onDidDispose(() => this.dispose());
  }

  async load(): Promise<void> {
    // A side that cannot be read is empty: a file the commit does not have
    // yet, or one deleted in the working tree.
    const read = (uri: vscode.Uri | null) =>
      readSide(uri).catch((error: unknown) => {
        this.provider.log.appendLine(`Rendered diff: ${uri?.toString() ?? ""}: ${String(error)}`);
        return "";
      });
    const [original, modified] = await Promise.all([read(this.source.original), read(this.source.modified)]);

    this.texts = {
      original,
      modified,
      originalLabel: this.source.originalLabel,
      modifiedLabel: this.source.modifiedLabel
    };
  }

  private async refresh(): Promise<void> {
    await this.load();

    if (this.texts) {
      this.post({ type: "diffUpdate", diff: this.texts });
    }
  }

  private post(message: HostToWebview): void {
    void this.panel.webview.postMessage(message);
  }

  private async onMessage(message: WebviewToHost): Promise<void> {
    switch (message.type) {
      case "ready":
        // Also after the tab was hidden and shown again: the page reloads.
        if (!this.texts) {
          await this.load();
        }

        this.post({
          type: "init",
          text: this.texts?.modified ?? "",
          folderPath: VAULT_ROOT,
          filePath: this.filePath,
          language: vscode.env.language,
          theme: themeKindOf(vscode.window.activeColorTheme.kind),
          themeSetting: themeSetting(),
          renderHtml: renderHtmlSetting(),
          shortcuts: shortcutSetting(),
          isDirty: false,
          diff: this.texts ?? { original: "", modified: "", originalLabel: "", modifiedLabel: "" }
        });
        return;
      case "rpc":
        try {
          if (!READ_METHODS.has(message.method)) {
            throw new Error(`Not available in a diff: ${message.method}`);
          }

          const value = await this.vault.call(message.method, message.args);
          this.post({ type: "rpcResult", id: message.id, ok: true, value });
        } catch (error) {
          const notFound = error instanceof vscode.FileSystemError && error.code === "FileNotFound";
          this.post({
            type: "rpcResult",
            id: message.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            ...(notFound ? { code: "NotFound" as const } : {})
          });
        }
        return;
      case "openExternal": {
        const uri = vscode.Uri.parse(message.url, true);

        if (["http", "https", "mailto"].includes(uri.scheme)) {
          await vscode.env.openExternal(uri);
        }
        return;
      }
      case "log":
        this.provider.log.appendLine(`[${nameOf(this.source.file)} diff] ${message.message}`);
        return;
      default:
        return;
    }
  }

  dispose(): void {
    vscode.Disposable.from(...this.disposables).dispose();
    this.onDispose();
  }
}

export class RenderedDiffs {
  private readonly panels = new Map<string, DiffPanel>();

  /**
   * Back from the rendered diff to VS Code's text diff of the same two
   * versions, in its place: the counterpart of the eye icon in a text diff,
   * for a change that only shows in the source (spacing, markdown spelling).
   */
  async showTextDiff(): Promise<void> {
    const diffPanel = [...this.panels.values()].find((candidate) => candidate.panel.active);

    if (!diffPanel) {
      return;
    }

    const { source, panel } = diffPanel;
    const viewColumn = panel.viewColumn ?? vscode.ViewColumn.Active;

    if (source.original && source.modified) {
      const title = `${nameOf(source.file)} (${source.originalLabel} ↔ ${source.modifiedLabel})`;

      try {
        // With ScribeDog as the diff editor for Markdown
        // (workbench.diffEditorAssociations), vscode.diff would open the
        // rendered diff again. The command behind it accepts the editor
        // override that vscode.diff does not pass on: "default" is VS Code's
        // own text diff. It counts the panel's column from 0, as the
        // workbench does internally.
        await vscode.commands.executeCommand("_workbench.diff", source.original, source.modified, title, [
          viewColumn > 0 ? viewColumn - 1 : viewColumn,
          { override: "default" }
        ]);
      } catch {
        await vscode.commands.executeCommand("vscode.diff", source.original, source.modified, title, { viewColumn });
      }
    } else {
      // A new or a deleted file has one side only: that side as text.
      const uri = source.modified ?? source.original;

      if (uri) {
        await vscode.window.showTextDocument(uri, { viewColumn });
      }
    }

    panel.dispose();
  }

  constructor(private readonly provider: ScribeDogEditorProvider) {}

  async show(argument: unknown): Promise<void> {
    // Read before anything opens: the diff the eye icon was clicked in.
    const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const source = await resolveSource(argument);

    if (source === "notMarkdown") {
      void vscode.window.showInformationMessage(vscode.l10n.t("ScribeDog: Only Markdown files can be shown rendered."));
      return;
    }

    if (source === "noGit") {
      void vscode.window.showInformationMessage(vscode.l10n.t("ScribeDog: This file is not in a Git repository."));
      return;
    }

    if (source === "nothing") {
      void vscode.window.showInformationMessage(vscode.l10n.t("ScribeDog: Open a Markdown file or a diff of one first."));
      return;
    }

    // From a text diff the rendered one takes its place, as the way back
    // (showTextDiff) does, so switching between the two does not pile up tabs.
    if (!isScmResource(argument) && activeTab?.input instanceof vscode.TabInputTextDiff) {
      this.open(source, activeTab.group.viewColumn);
      void vscode.window.tabGroups.close(activeTab, true);
      return;
    }

    this.open(source, vscode.ViewColumn.Active);
  }

  /**
   * ScribeDog was picked as the editor of a diff (editorProvider.ts): the
   * rendered diff takes the diff's place in its group.
   */
  replaceDiffTab(first: vscode.Uri, second: vscode.Uri, tab: vscode.Tab): void {
    const [original, modified] = inDiffOrder(first, second);
    this.open(pairSource(original, modified), tab.group.viewColumn);
    void vscode.window.tabGroups.close(tab, true);
  }

  private open(source: DiffSource, viewColumn: vscode.ViewColumn): void {
    const key = `${source.original?.toString() ?? ""}|${source.modified?.toString() ?? ""}`;
    const existing = this.panels.get(key);

    if (existing) {
      existing.panel.reveal(viewColumn);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      PANEL_TYPE,
      vscode.l10n.t("{0} (changes)", nameOf(source.file)),
      viewColumn,
      { enableFindWidget: true }
    );
    panel.iconPath = vscode.Uri.joinPath(this.provider.extensionUri, "icon.png");

    const diffPanel = new DiffPanel(this.provider, key, source, panel, () => this.panels.delete(key));
    this.panels.set(key, diffPanel);
  }

  dispose(): void {
    for (const panel of [...this.panels.values()]) {
      panel.panel.dispose();
    }
  }
}
