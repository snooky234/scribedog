import * as vscode from "vscode";

import { countChangedLines } from "./textEdits";

// Does ScribeDog write back exactly what it read? The webview measures it
// right after loading a file (and after every outside change); this store
// keeps the last result per document and serves both texts as read-only
// documents for VS Code's diff. The status bar shows the result, so the
// editor's normalization (a "*" bullet becomes "-", ...) is never a surprise
// in a git diff.

export const ROUNDTRIP_SCHEME = "scribedog-roundtrip";

export type RoundtripResult = {
  original: string;
  canonical: string;
  changedLines: number;
};

export class RoundtripStore implements vscode.TextDocumentContentProvider {
  private readonly results = new Map<string, RoundtripResult>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  record(document: vscode.Uri, result: Omit<RoundtripResult, "changedLines">): void {
    this.results.set(document.toString(), {
      ...result,
      changedLines: countChangedLines(result.original, result.canonical)
    });
    this.changed.fire(this.diffUri(document, "original"));
    this.changed.fire(this.diffUri(document, "canonical"));
  }

  get(document: vscode.Uri): RoundtripResult | undefined {
    return this.results.get(document.toString());
  }

  diffUri(document: vscode.Uri, side: "original" | "canonical"): vscode.Uri {
    const name = document.path.split("/").pop() ?? "note.md";

    return vscode.Uri.from({
      scheme: ROUNDTRIP_SCHEME,
      path: `/${side}/${name}`,
      query: encodeURIComponent(document.toString())
    });
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    const result = this.results.get(decodeURIComponent(uri.query));

    if (!result) {
      return "";
    }

    return uri.path.startsWith("/original/") ? result.original : result.canonical;
  }

  dispose(): void {
    this.changed.dispose();
  }
}
