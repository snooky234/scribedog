import * as vscode from "vscode";

import { RenderedDiffs } from "./diffPanel";
import { ScribeDogEditorProvider, VIEW_TYPE } from "./editorProvider";
import { ROUNDTRIP_SCHEME, RoundtripStore } from "./roundtrip";

export function activate(context: vscode.ExtensionContext): void {
  const roundtrip = new RoundtripStore();
  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const provider = new ScribeDogEditorProvider(context.extensionUri, roundtrip, statusItem);
  const renderedDiffs = new RenderedDiffs(provider);
  provider.onDiffOpened = (first, second, tab) => renderedDiffs.replaceDiffTab(first, second, tab);

  context.subscriptions.push(
    roundtrip,
    statusItem,
    renderedDiffs,
    vscode.workspace.registerTextDocumentContentProvider(ROUNDTRIP_SCHEME, roundtrip),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      // Keeps the editor (and with it ProseMirror's undo history and the
      // scroll position) alive while its tab is in the background. Costs
      // memory per open tab, which is the price for not losing the undo
      // history on every tab switch.
      webviewOptions: { retainContextWhenHidden: true, enableFindWidget: false },
      supportsMultipleEditorsPerDocument: false
    }),
    vscode.window.tabGroups.onDidChangeTabs(() => provider.refreshStatus()),

    vscode.commands.registerCommand("scribedog.openInScribeDog", async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;

      if (target) {
        await vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE);
      }
    }),
    vscode.commands.registerCommand("scribedog.openAsText", async () => {
      const session = provider.active;

      if (session) {
        await vscode.commands.executeCommand("vscode.openWith", session.document.uri, "default");
      }
    }),
    vscode.commands.registerCommand("scribedog.showRoundtripDiff", async () => {
      const session = provider.active;

      if (!session) {
        return;
      }

      const uri = session.document.uri;

      if (!roundtrip.get(uri)) {
        void vscode.window.showInformationMessage(vscode.l10n.t("ScribeDog: This file has not been measured yet."));
        return;
      }

      const name = uri.path.split("/").pop() ?? "";
      await vscode.commands.executeCommand(
        "vscode.diff",
        roundtrip.diffUri(uri, "original"),
        roundtrip.diffUri(uri, "canonical"),
        vscode.l10n.t("{0}: file ↔ ScribeDog output", name),
        { preview: true }
      );
    }),
    // From a text diff's title bar, a change in Source Control, or for the
    // open note against its last commit.
    vscode.commands.registerCommand("scribedog.showRenderedDiff", (argument?: unknown) => renderedDiffs.show(argument)),
    vscode.commands.registerCommand("scribedog.showTextDiff", () => renderedDiffs.showTextDiff()),
    // The reliable way in from the explorer, independent of whether VS Code
    // lets a drag reach the webview: right click, "Insert into ScribeDog
    // note", inserted at the caret of the ScribeDog tab used last.
    vscode.commands.registerCommand(
      "scribedog.insertIntoNote",
      async (uri?: vscode.Uri, selected?: vscode.Uri[]) => {
        const uris = selected && selected.length > 0 ? selected : uri ? [uri] : [];
        await insertInto(provider, uris);
      }
    ),
    vscode.commands.registerCommand("scribedog.insertImage", async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: true,
        filters: { [vscode.l10n.t("Images")]: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"] },
        openLabel: vscode.l10n.t("Insert")
      });

      await insertInto(provider, picked ?? []);
    }),
    provider.log,
    vscode.commands.registerCommand("scribedog.toggleZen", () => {
      provider.active?.post({ type: "command", name: "toggleZen" });
    }),
    vscode.commands.registerCommand("scribedog.sendToCodeAgent", () => {
      provider.active?.post({ type: "command", name: "sendToCodeAgent" });
    }),
    vscode.commands.registerCommand("scribedog.toggleDetails", () => {
      provider.active?.post({ type: "command", name: "toggleDetails" });
    })
  );
}

async function insertInto(provider: ScribeDogEditorProvider, uris: vscode.Uri[]): Promise<void> {
  const session = provider.lastUsed;

  if (uris.length === 0) {
    return;
  }

  if (!session) {
    void vscode.window.showInformationMessage(vscode.l10n.t("ScribeDog: Open a note in the ScribeDog editor first."));
    return;
  }

  session.panel.reveal(session.panel.viewColumn, false);
  session.post({ type: "insertFiles", entries: uris.map((uri) => uri.toString()) });
}

export function deactivate(): void {}
