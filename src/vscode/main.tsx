import React from "react";
import ReactDOM from "react-dom/client";

import i18n, { SUPPORTED_LANGUAGES } from "@/i18n";
import { useEditorSettingsStore } from "@/store/useEditorSettingsStore";

import { onHostMessage, postToHost } from "@/platform/vscode/bridge";

import type { HostToWebview } from "./protocol";
import { applyShortcutSetting } from "./shortcutBridge";
import { initTheme } from "./themeBridge";
import { VsCodeDiffShell } from "./VsCodeDiffShell";
import { VsCodeEditorShell } from "./VsCodeEditorShell";

import "./styles.css";

function languageOf(vscodeLanguage: string): string {
  const base = vscodeLanguage.toLowerCase().split("-")[0];
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(base) ? base : "en";
}

let started = false;

const stopWaiting = onHostMessage((message: HostToWebview) => {
  if (message.type !== "init" || started) {
    return;
  }

  started = true;
  stopWaiting();

  // A plain editor, no AI: the app's own switch hides the AI buttons in the
  // toolbar and the selection menu, so no component had to change for it.
  useEditorSettingsStore.getState().setAiFeaturesVisible(false);
  // VS Code's setting decides, before the first note is parsed.
  useEditorSettingsStore.getState().setRenderHtml(message.renderHtml);
  initTheme({ setting: message.themeSetting, kind: message.theme });
  applyShortcutSetting(message.shortcuts);
  void i18n.changeLanguage(languageOf(message.language));

  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      {message.diff ? <VsCodeDiffShell init={message} diff={message.diff} /> : <VsCodeEditorShell init={message} />}
    </React.StrictMode>
  );
});

postToHost({ type: "ready" });
