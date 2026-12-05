import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { ZenMode } from "@/components/app/ZenMode";
import { Editor, type EditorHandle } from "@/components/Editor";
import { useZenMode } from "@/hooks/useZenMode";
import { cn } from "@/lib/utils";
import { getZenFontScale } from "@/lib/zenFontZoom";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";
import { useAppStore } from "@/store/useAppStore";
import { useSearchStore } from "@/store/useSearchStore";

import type { MarkdownFileRecord, NoteLineRange } from "@/platform/types";
import { callVault, onHostMessage, postToHost } from "@/platform/vscode/bridge";
import { setCodeAgentHandler } from "@/platform/vscode/codeAgent";

import { insertFiles, installDropBridge } from "./drop";
import { mapLineRange } from "./lineMap";
import { installKeyboardBridge } from "./keyboard";
import type { HostToWebview } from "./protocol";
import { searchInVsCode } from "./search";
import { applyShortcutSetting } from "./shortcutBridge";
import { setThemeKind, setThemeSetting } from "./themeBridge";

type InitMessage = Extract<HostToWebview, { type: "init" }>;

/**
 * The editor resolves note links (click, details panel, [[ suggestions)
 * against the app store's list of notes, which the file tree fills in the
 * app. Here the workspace fills it. Only plain state is set, no store action:
 * those would open, save or watch a vault.
 */
async function loadVaultFiles(folderPath: string, filePath: string): Promise<void> {
  try {
    const records = await callVault<MarkdownFileRecord[]>("listMarkdownFiles", folderPath);
    useAppStore.setState({
      folderPath,
      selectedFilePath: filePath,
      filePaths: records.map((record) => record.filePath)
    });
  } catch (error) {
    postToHost({ type: "log", message: `listMarkdownFiles: ${String(error)}` });
  }
}

/**
 * How long typing may run before the document in VS Code catches up. Each
 * flush is one WorkspaceEdit; batching keeps a sentence from becoming fifty
 * of them. Ctrl+S, leaving the webview and an outside change all flush
 * immediately, so nothing typed is ever left behind.
 */
const EDIT_DEBOUNCE_MS = 250;

/**
 * The document column of ScribeDog's DocumentPanel, reduced to what a single
 * file needs: the real Editor (toolbar, details panel, find, images, tables,
 * everything the app's editor does), Zen mode, and the sync with VS Code's
 * TextDocument. No title row (VS Code's tab shows the name), no file tree, no
 * AI (switched off through the app's own setting in main.tsx).
 */
export function VsCodeEditorShell({ init }: { init: InitMessage }) {
  const [markdown, setMarkdown] = useState(init.text);
  const [isDirty, setIsDirty] = useState(init.isDirty);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const editorRef = useRef<EditorHandle>(null);
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  // The text VS Code last handed over, what the editor serializes it to
  // without any edit, and what the document holds now as far as this side
  // knows. Together they tell a real edit apart from the editor's own
  // reformatting (see toDocumentEdit).
  const sourceRef = useRef(init.text);
  const canonicalRef = useRef(init.text);
  const documentRef = useRef(init.text);

  const zenWidth = useEditorSettingsStore((state) => state.zenWidth);
  const zenFontSizePt = useEditorSettingsStore((state) => state.zenFontSizePt);
  const viewFontSizePt = useEditorSettingsStore((state) => state.viewFontSizePt);
  const { isZenMode, enterZenMode, exitZenMode, toggleZenMode } = useZenMode({ canEnter: () => true });

  // The editor reports its canonical form of a freshly loaded file as a
  // change (StarterKit's trailing node, "*" bullets written as "-", ...). In
  // the app the store compares it against the file's baseline; here there is
  // no store, so the comparison happens on the way out: editor content equal
  // to the canonical form of what VS Code handed over *is* that text, and the
  // document gets the original bytes back, not the reformatted ones. That
  // keeps a file untouched by merely opening it, and also after typing and
  // undoing back to the start.
  const toDocumentEdit = useCallback((text: string | null): string | null => {
    if (text === null) {
      return null;
    }

    const out = text === canonicalRef.current ? sourceRef.current : text;

    if (out === documentRef.current) {
      return null;
    }

    documentRef.current = out;
    return out;
  }, []);

  const takePending = useCallback((): string | null => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const text = pendingRef.current;
    pendingRef.current = null;
    return toDocumentEdit(text);
  }, [toDocumentEdit]);

  const onCanonicalMarkdown = useCallback((_filePath: string, canonical: string) => {
    // Only a report about the untouched text counts. After a real edit the
    // editor's content is no longer "the file in canonical form".
    if (pendingRef.current === null && documentRef.current === sourceRef.current) {
      canonicalRef.current = canonical;
    }
  }, []);

  const flushToHost = useCallback(() => {
    const text = takePending();

    if (text !== null) {
      postToHost({ type: "edit", text });
    }
  }, [takePending]);

  const onMarkdownChange = useCallback(
    (next: string) => {
      setMarkdown(next);
      pendingRef.current = next;

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      timerRef.current = window.setTimeout(flushToHost, EDIT_DEBOUNCE_MS);
    },
    [flushToHost]
  );

  // Measures the round trip: what would the editor write for the text it was
  // just given? Runs after the editor's own mount effects have settled.
  const measureRoundtrip = useCallback((source: string) => {
    window.setTimeout(() => {
      const canonical = editorRef.current?.getMarkdown();

      if (canonical !== undefined) {
        postToHost({ type: "roundtrip", source, canonical });
      }
    }, 150);
  }, []);

  useEffect(() => {
    measureRoundtrip(init.text);
  }, [init.text, measureRoundtrip]);

  // The editor counts lines in what it writes; the host's document is what
  // was last sent (documentRef), which is the file's own text as long as the
  // note is unchanged. Everything pending goes first, so the agent reads
  // the text on screen.
  const sendToCodeAgent = useCallback(
    (lines: NoteLineRange) => {
      flushToHost();
      const written = editorRef.current?.getMarkdown();
      const mapped = written === undefined ? lines : mapLineRange(lines, written, documentRef.current);
      postToHost({ type: "sendToCodeAgent", startLine: mapped.start, endLine: mapped.end });
    },
    [flushToHost]
  );

  useEffect(() => setCodeAgentHandler(sendToCodeAgent), [sendToCodeAgent]);

  useEffect(
    () =>
      onHostMessage((message) => {
        switch (message.type) {
          case "update":
            // An outside change wins over an unsent keystroke: it is what
            // VS Code shows everywhere else, and the user just caused it
            // (undo from the menu, a checkout, the text editor beside this one).
            if (timerRef.current !== null) {
              window.clearTimeout(timerRef.current);
              timerRef.current = null;
            }

            pendingRef.current = null;
            sourceRef.current = message.text;
            canonicalRef.current = message.text;
            documentRef.current = message.text;
            setMarkdown(message.text);
            measureRoundtrip(message.text);
            return;
          case "flush":
            postToHost({ type: "flushed", requestId: message.requestId, text: takePending() });
            return;
          case "dirty":
            setIsDirty(message.isDirty);
            return;
          case "theme":
            setThemeKind(message.theme);
            return;
          case "themeSetting":
            setThemeSetting(message.setting);
            return;
          case "renderHtml":
            // The editor parses the open note again (Editor.tsx).
            useEditorSettingsStore.getState().setRenderHtml(message.enabled);
            return;
          case "shortcuts":
            applyShortcutSetting(message.shortcuts);
            return;
          case "filesChanged":
            void loadVaultFiles(init.folderPath, init.filePath);
            return;
          case "insertFiles":
            void insertFiles(init.filePath, message.entries);
            return;
          case "command":
            if (message.name === "toggleZen") {
              toggleZenMode();
            } else if (message.name === "sendToCodeAgent") {
              const lines = editorRef.current?.getSelectionLines();

              if (lines) {
                sendToCodeAgent(lines);
              }
            } else if (message.name === "toggleDetails") {
              const settings = useEditorSettingsStore.getState();
              settings.setDetailsPanelVisible(!settings.detailsPanelVisible);
            } else {
              useSearchStore.getState().openPanel();
            }
            return;
          default:
            return;
        }
      }),
    [init.filePath, measureRoundtrip, sendToCodeAgent, takePending, toggleZenMode]
  );

  useEffect(
    () =>
      installKeyboardBridge({
        onFind: () => useSearchStore.getState().openPanel(),
        onSearchAllFiles: searchInVsCode
      }),
    []
  );

  useEffect(() => installDropBridge(init.filePath), [init.filePath]);

  useEffect(() => {
    void loadVaultFiles(init.folderPath, init.filePath);
  }, [init.folderPath, init.filePath]);

  // Leaving the webview (another tab, the explorer, the close button) sends
  // what is still waiting, so VS Code's document is complete whenever the
  // user is somewhere else.
  useEffect(() => {
    window.addEventListener("blur", flushToHost);
    window.addEventListener("pagehide", flushToHost);

    return () => {
      window.removeEventListener("blur", flushToHost);
      window.removeEventListener("pagehide", flushToHost);
    };
  }, [flushToHost]);

  const shellStyle = {
    "--zen-width": `${zenWidth}px`,
    ...(isZenMode && zenFontSizePt !== null ? { "--document-font-scale": getZenFontScale(zenFontSizePt) } : {}),
    ...(!isZenMode && viewFontSizePt !== null ? { "--document-font-scale": getZenFontScale(viewFontSizePt) } : {})
  } as CSSProperties;

  return (
    <main className={cn("app-shell vscode-shell", isZenMode && "app-shell--zen")} style={shellStyle}>
      <div className="workspace">
        <section className={cn("workspace-grid vscode-grid", isZenMode && "workspace-grid--zen")}>
          <section className="detail-panel">
            <div className="detail-panel__card detail-panel__card--document vscode-card">
              <div className="detail-panel__toolbar" ref={setToolbarSlot} />
              <div className="detail-panel__body">
                <Editor
                  ref={editorRef}
                  markdown={markdown}
                  onMarkdownChange={onMarkdownChange}
                  onCanonicalMarkdown={onCanonicalMarkdown}
                  folderPath={init.folderPath}
                  filePath={init.filePath}
                  onRequestFileOpen={(path) => postToHost({ type: "openFile", path })}
                  onAiSettingsRequest={() => undefined}
                  onZenModeRequest={enterZenMode}
                  isZenMode={isZenMode}
                  toolbarContainer={toolbarSlot}
                />
              </div>
            </div>
          </section>
        </section>
      </div>
      {isZenMode ? <ZenMode onExit={exitZenMode} isDirty={isDirty} /> : null}
    </main>
  );
}
