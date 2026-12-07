import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

import {
  DEFAULT_THEME_SETTING,
  isThemeSetting,
  VAULT_ROOT,
  type HostToWebview,
  type ThemeKind,
  type ThemeSetting,
  type WebviewToHost
} from "../../src/vscode/protocol";
import { sendToCodeAgent } from "./codeAgent";
import type { RoundtripStore } from "./roundtrip";
import {
  conventionsOf,
  fromDocumentText,
  minimalReplacement,
  toDocumentText,
  type TextReplacement
} from "./textEdits";
import { VaultBridge, vaultPathOf } from "./vaultBridge";

export const VIEW_TYPE = "scribedog.markdownEditor";

/** How close together the two sides of a diff are resolved. */
const DIFF_PAIR_WINDOW_MS = 1000;

/** How long a save waits for the webview to hand over its pending edit. */
const FLUSH_TIMEOUT_MS = 1200;

export function themeKindOf(kind: vscode.ColorThemeKind): ThemeKind {
  return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight ? "light" : "dark";
}

/** `scribedog.theme`; an unknown value (a hand-edited settings.json) is the default. */
export function themeSetting(): ThemeSetting {
  const value = vscode.workspace.getConfiguration("scribedog").get<unknown>("theme");
  return isThemeSetting(value) ? value : DEFAULT_THEME_SETTING;
}

/**
 * `scribedog.renderHtml`, on by default: a README opened here is expected to
 * look like VS Code's Markdown preview and GitHub show it. A value that is not
 * a boolean (a hand-edited settings.json) is the default.
 */
export function renderHtmlSetting(): boolean {
  const value = vscode.workspace.getConfiguration("scribedog").get<unknown>("renderHtml");
  return typeof value === "boolean" ? value : true;
}

/** `scribedog.shortcuts` as it is; the webview checks every entry. */
export function shortcutSetting(): unknown {
  return vscode.workspace.getConfiguration("scribedog").get<unknown>("shortcuts") ?? {};
}

function nonce(): string {
  return randomBytes(24).toString("base64");
}

function rangeOf(document: vscode.TextDocument, replacement: TextReplacement): vscode.Range {
  return new vscode.Range(document.positionAt(replacement.start), document.positionAt(replacement.end));
}

/** The page every ScribeDog webview loads: the editor and the rendered diff are one bundle. */
export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const dist = vscode.Uri.joinPath(extensionUri, "dist", "webview");
  const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.js"));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.css"));
  const scriptNonce = nonce();
  const source = webview.cspSource;
  const csp = [
    "default-src 'none'",
    `img-src ${source} blob: data: https:`,
    `media-src ${source} blob:`,
    `font-src ${source} data:`,
    // React and ProseMirror set inline styles (widths, positions).
    `style-src ${source} 'unsafe-inline'`,
    // The entry by nonce, its lazily loaded chunks from the dist folder.
    `script-src 'nonce-${scriptNonce}' ${source}`,
    `connect-src ${source} blob: data:`,
    "worker-src blob:"
  ].join("; ");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${style.toString()}" />
    <title>ScribeDog</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${scriptNonce}" src="${script.toString()}"></script>
  </body>
</html>`;
}

/**
 * One open ScribeDog tab. The VS Code TextDocument is the source of truth:
 * the webview edits it through small WorkspaceEdits, and every change that
 * does not come from the webview (undo from the menu, git, the same file in
 * the text editor) is sent back into it.
 */
class EditorSession implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly vault: VaultBridge;
  private readonly folderPath = VAULT_ROOT;
  private readonly filePath: string;
  /** The document text the session's own last edit produces; its change event is an echo. */
  private expectedText: string | null = null;
  private applyQueue: Promise<void> = Promise.resolve();
  private flushSequence = 0;
  private readonly pendingFlushes = new Map<number, (text: string | null) => void>();
  private ready = false;
  private disposed = false;

  constructor(
    private readonly provider: ScribeDogEditorProvider,
    readonly document: vscode.TextDocument,
    readonly panel: vscode.WebviewPanel
  ) {
    const root =
      vscode.workspace.getWorkspaceFolder(document.uri)?.uri ?? vscode.Uri.joinPath(document.uri, "..");
    this.vault = new VaultBridge(root);
    this.filePath =
      vaultPathOf(root, document.uri) ?? `${VAULT_ROOT}/${document.uri.path.split("/").pop() ?? "note.md"}`;

    const webview = panel.webview;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(provider.extensionUri, "dist", "webview")]
    };
    webview.html = webviewHtml(webview, provider.extensionUri);

    this.disposables.push(
      webview.onDidReceiveMessage((message: WebviewToHost) => {
        void this.onMessage(message);
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === document && event.contentChanges.length > 0) {
          this.onDocumentChanged();
        }
      }),
      vscode.workspace.onWillSaveTextDocument((event) => {
        if (event.document === document) {
          event.waitUntil(this.editsBeforeSave());
        }
      }),
      vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved === document) {
          this.post({ type: "dirty", isDirty: false });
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

        if (event.affectsConfiguration("scribedog.shortcuts")) {
          this.post({ type: "shortcuts", shortcuts: shortcutSetting() });
        }
      }),
      panel.onDidChangeViewState(() => {
        if (panel.active) {
          provider.setActiveSession(this);
        } else {
          provider.refreshStatus();
        }
      })
    );

    // Links resolve against the list of notes, so it has to follow the
    // workspace: a new, deleted or renamed note changes what a link finds.
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, "**/*.md"), false, true, false);
    const notify = () => this.post({ type: "filesChanged" });
    this.disposables.push(watcher, watcher.onDidCreate(notify), watcher.onDidDelete(notify));

    panel.onDidDispose(() => this.dispose());
  }

  post(message: HostToWebview): void {
    // A closed panel's webview throws on access; a reply to a message can
    // still arrive after the tab was closed.
    if (this.disposed) {
      return;
    }

    if (this.ready || message.type === "init") {
      void this.panel.webview.postMessage(message);
    }
  }

  dispose(): void {
    this.disposed = true;

    for (const resolve of this.pendingFlushes.values()) {
      resolve(null);
    }

    this.pendingFlushes.clear();
    vscode.Disposable.from(...this.disposables).dispose();
    this.provider.forgetSession(this);
  }

  private async onMessage(message: WebviewToHost): Promise<void> {
    switch (message.type) {
      case "ready":
        this.ready = true;
        this.post({
          type: "init",
          text: fromDocumentText(this.document.getText()),
          folderPath: this.folderPath,
          filePath: this.filePath,
          language: vscode.env.language,
          theme: themeKindOf(vscode.window.activeColorTheme.kind),
          themeSetting: themeSetting(),
          renderHtml: renderHtmlSetting(),
          shortcuts: shortcutSetting(),
          isDirty: this.document.isDirty
        });
        if (this.panel.active) {
          this.provider.setActiveSession(this);
        }
        return;
      case "edit":
        this.enqueueEditorText(message.text);
        return;
      case "flushed": {
        const resolve = this.pendingFlushes.get(message.requestId);
        this.pendingFlushes.delete(message.requestId);
        resolve?.(message.text);
        return;
      }
      case "roundtrip": {
        const conventions = conventionsOf(this.document.getText(), this.document.eol === vscode.EndOfLine.CRLF);
        this.provider.roundtrip.record(this.document.uri, {
          original: toDocumentText(message.source, conventions),
          canonical: toDocumentText(message.canonical, conventions)
        });
        this.provider.refreshStatus();
        return;
      }
      case "rpc":
        try {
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
      case "zen":
        await this.provider.setZen(message.active);
        return;
      case "openExternal": {
        const uri = vscode.Uri.parse(message.url, true);

        if (["http", "https", "mailto"].includes(uri.scheme)) {
          await vscode.env.openExternal(uri);
        }
        return;
      }
      case "searchInVsCode":
        // VS Code's own search view replaces ScribeDog's "search in all
        // files": it knows which files are open and unsaved, and its replace
        // goes through the documents instead of past them.
        await vscode.commands.executeCommand("workbench.action.findInFiles", {
          query: message.query,
          ...(message.replace ? { replace: message.replace } : {}),
          isRegex: false,
          isCaseSensitive: message.caseSensitive,
          matchWholeWord: message.wholeWord,
          filesToInclude: "*.md",
          showIncludesExcludes: true,
          triggerSearch: true
        });
        return;
      case "sendToCodeAgent":
        // The edits before this message are queued; the agent reads the
        // document once they are in.
        await this.applyQueue;
        try {
          await sendToCodeAgent(this.document, message.startLine, message.endLine);
        } catch (error) {
          this.provider.log.appendLine(`Sending to the code agent failed: ${String(error)}`);
          void vscode.window.showWarningMessage(
            vscode.l10n.t("ScribeDog: {0}", error instanceof Error ? error.message : String(error))
          );
        }
        return;
      case "shortcutProblems":
        this.provider.reportShortcutProblems(message.lines);
        return;
      case "log":
        this.provider.log.appendLine(`[${this.document.uri.path.split("/").pop()}] ${message.message}`);
        return;
      case "openFile":
        try {
          await vscode.commands.executeCommand("vscode.openWith", this.vault.uriOf(message.path), VIEW_TYPE);
        } catch (error) {
          void vscode.window.showWarningMessage(
            vscode.l10n.t("ScribeDog: {0}", error instanceof Error ? error.message : String(error))
          );
        }
        return;
    }
  }

  private onDocumentChanged(): void {
    const text = this.document.getText();
    this.post({ type: "dirty", isDirty: this.document.isDirty });

    if (text === this.expectedText) {
      return;
    }

    this.expectedText = null;
    this.post({ type: "update", text: fromDocumentText(text) });
  }

  private enqueueEditorText(editorText: string): void {
    this.applyQueue = this.applyQueue
      .then(() => this.applyEditorText(editorText))
      .catch((error: unknown) => {
        this.provider.log.appendLine(`Applying an edit failed: ${String(error)}`);
      });
  }

  private targetText(editorText: string): string {
    const current = this.document.getText();
    return toDocumentText(editorText, conventionsOf(current, this.document.eol === vscode.EndOfLine.CRLF));
  }

  private async applyEditorText(editorText: string): Promise<void> {
    const target = this.targetText(editorText);
    const replacement = minimalReplacement(this.document.getText(), target);

    if (!replacement) {
      return;
    }

    this.expectedText = target;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(this.document.uri, rangeOf(this.document, replacement), replacement.text);
    await vscode.workspace.applyEdit(edit);
  }

  /** Asks the webview for the edit its debounce still holds. */
  private flush(): Promise<string | null> {
    if (!this.ready) {
      return Promise.resolve(null);
    }

    const requestId = ++this.flushSequence;

    return new Promise((resolve) => {
      this.pendingFlushes.set(requestId, resolve);
      this.post({ type: "flush", requestId });
      setTimeout(() => {
        if (this.pendingFlushes.delete(requestId)) {
          resolve(null);
        }
      }, FLUSH_TIMEOUT_MS);
    });
  }

  // Ctrl+S reaches VS Code while the last keystrokes may still sit in the
  // webview's debounce. The save waits for them and writes them as part of
  // the save itself, so what lands on disk is what is on screen.
  private async editsBeforeSave(): Promise<vscode.TextEdit[]> {
    const pending = await this.flush();
    await this.applyQueue;

    if (pending === null) {
      return [];
    }

    const target = this.targetText(pending);
    const replacement = minimalReplacement(this.document.getText(), target);

    if (!replacement) {
      return [];
    }

    this.expectedText = target;
    return [vscode.TextEdit.replace(rangeOf(this.document, replacement), replacement.text)];
  }
}

export class ScribeDogEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly sessions = new Set<EditorSession>();
  private activeSession: EditorSession | null = null;
  readonly log = vscode.window.createOutputChannel("ScribeDog");
  private zenActive = false;

  constructor(
    readonly extensionUri: vscode.Uri,
    readonly roundtrip: RoundtripStore,
    private readonly statusItem: vscode.StatusBarItem
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const session = new EditorSession(this, document, panel);
    this.sessions.add(session);
    this.detectDiffSide(session);
  }

  /** The last session resolved, while it may still be the first side of a diff. */
  private lastResolved: { session: EditorSession; at: number } | null = null;

  /** Called when ScribeDog was picked as the editor of a diff, with both sides in the order they resolved. */
  onDiffOpened: ((first: vscode.Uri, second: vscode.Uri, tab: vscode.Tab) => void) | null = null;

  /**
   * Picked in a diff's editor menu, ScribeDog would show two plain editors
   * side by side, each unaware of the other, the old side even editable.
   * VS Code tells an extension neither that a panel is one side of a diff
   * nor what the other side is, but how it opens one is recognizable: both
   * sides resolve right after each other (in no fixed order), in the same
   * group, whose active tab is a diff the API cannot describe (no input).
   * Such a pair is handed on and replaced by the rendered diff, which sorts
   * out which side is the old one.
   */
  private detectDiffSide(session: EditorSession): void {
    const now = Date.now();
    const previous = this.lastResolved;
    this.lastResolved = { session, at: now };

    // A session whose panel is gone is not checked any further: clicking
    // through notes in preview mode closes the previous one just before the
    // next resolves, and reading a disposed panel's viewColumn throws, which
    // made the open fail ("Unable to open ...: Assertion Failed").
    if (
      !previous ||
      now - previous.at > DIFF_PAIR_WINDOW_MS ||
      !this.sessions.has(previous.session) ||
      previous.session.panel.viewColumn !== session.panel.viewColumn
    ) {
      return;
    }

    const tab = vscode.window.tabGroups.all.find((group) => group.viewColumn === session.panel.viewColumn)?.activeTab;

    if (!tab || tab.input !== undefined) {
      return;
    }

    this.lastResolved = null;
    this.onDiffOpened?.(previous.session.document.uri, session.document.uri, tab);
  }

  get active(): EditorSession | null {
    return this.activeSession?.panel.active ? this.activeSession : null;
  }

  /** The ScribeDog tab used last, also while the explorer has the focus. */
  get lastUsed(): EditorSession | null {
    return this.activeSession;
  }

  setActiveSession(session: EditorSession): void {
    this.activeSession = session;
    this.refreshStatus();
  }

  /** The problems last reported, so every open tab does not repeat the same warning. */
  private reportedShortcutProblems = "";

  /** Entries of `scribedog.shortcuts` a webview dropped: logged, and one warning per new set. */
  reportShortcutProblems(lines: string[]): void {
    const signature = lines.join("\n");

    if (signature === this.reportedShortcutProblems) {
      return;
    }

    this.reportedShortcutProblems = signature;

    for (const line of lines) {
      this.log.appendLine(`scribedog.shortcuts ${line}`);
    }

    const show = vscode.l10n.t("Show Details");
    void vscode.window
      .showWarningMessage(
        lines.length === 1
          ? vscode.l10n.t("ScribeDog: 1 entry of scribedog.shortcuts was ignored.")
          : vscode.l10n.t("ScribeDog: {0} entries of scribedog.shortcuts were ignored.", lines.length),
        show
      )
      .then((choice) => {
        if (choice === show) {
          this.log.show(true);
        }
      });
  }

  forgetSession(session: EditorSession): void {
    this.sessions.delete(session);

    if (this.activeSession === session) {
      this.activeSession = null;
    }

    this.refreshStatus();
  }

  /**
   * ScribeDog's Zen mode asks its platform for full screen; here that is VS
   * Code's own Zen mode (full screen, no side bar, no panel, no tabs). VS
   * Code does not tell an extension whether Zen mode is on, so the state is
   * the one this extension last set.
   */
  async setZen(active: boolean): Promise<void> {
    if (active === this.zenActive) {
      return;
    }

    this.zenActive = active;
    await vscode.commands.executeCommand("workbench.action.toggleZenMode");
  }

  refreshStatus(): void {
    const session = this.active;

    if (!session) {
      this.statusItem.hide();
      return;
    }

    const result = this.roundtrip.get(session.document.uri);

    if (!result) {
      this.statusItem.hide();
      return;
    }

    if (result.changedLines === 0) {
      this.statusItem.text = `$(check) ${vscode.l10n.t("Round trip lossless")}`;
      this.statusItem.backgroundColor = undefined;
    } else {
      this.statusItem.text =
        result.changedLines === 1
          ? `$(warning) ${vscode.l10n.t("Round trip changes 1 line")}`
          : `$(warning) ${vscode.l10n.t("Round trip changes {0} lines", result.changedLines)}`;
      this.statusItem.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    }

    this.statusItem.tooltip = vscode.l10n.t(
      "Compares the file with what ScribeDog would write on the next save. Click to see the diff."
    );
    this.statusItem.command = "scribedog.showRoundtripDiff";
    this.statusItem.show();
  }
}
