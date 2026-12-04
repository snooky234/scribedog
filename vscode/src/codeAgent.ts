import * as vscode from "vscode";

import { agentFor, isCodeAgentSetting, mentionOf, type CodeAgent } from "./codeAgentChoice";

// "Send to code agent": lines of the note go to the code agent the setting
// `scribedog.codeAgent` picks, as context the user then writes an
// instruction for in the agent's own chat. Each agent offers something
// different, and two of them only through commands that are not a
// documented interface, so every way in checks that the command exists and
// falls back to the clipboard rather than failing silently.
//
// - Copilot: VS Code's chat takes a file with a line range as an attachment
//   (workbench.action.chat.open, attachFiles) and an unsent prompt.
// - Claude Code and Codex read the selection of the active *text* editor
//   (claude-vscode.insertAtMention, chatgpt.addToThread) and take no
//   arguments. The note is a webview here, so the file is shown in a text
//   editor with the lines selected for the moment of the command, and that
//   tab is closed again unless it was open before.
// - Claude Code without that command: its link /open?prompt= starts a new
//   session with "@file#lines" in the input.

const AGENT_EXTENSIONS: Record<Exclude<CodeAgent, "clipboard">, string> = {
  copilot: "github.copilot-chat",
  "claude-code": "anthropic.claude-code",
  codex: "openai.chatgpt"
};

const AGENT_NAMES: Record<CodeAgent, string> = {
  copilot: "GitHub Copilot",
  "claude-code": "Claude Code",
  codex: "Codex",
  clipboard: ""
};

const COPILOT_CHAT_COMMAND = "workbench.action.chat.open";
const CLAUDE_MENTION_COMMAND = "claude-vscode.insertAtMention";
const CODEX_ADD_COMMAND = "chatgpt.addToThread";

export function configuredCodeAgent(): CodeAgent {
  const value = vscode.workspace.getConfiguration("scribedog").get<unknown>("codeAgent");
  const setting = isCodeAgentSetting(value) ? value : "auto";
  return agentFor(setting, (id) => vscode.extensions.getExtension(id) !== undefined);
}

async function hasCommand(command: string): Promise<boolean> {
  return (await vscode.commands.getCommands(true)).includes(command);
}

function rangeOf(document: vscode.TextDocument, startLine: number, endLine: number): vscode.Range {
  const last = document.lineAt(Math.min(endLine, document.lineCount) - 1);
  return new vscode.Range(Math.max(startLine, 1) - 1, 0, last.lineNumber, last.text.length);
}

function textTabOf(uri: vscode.Uri): vscode.Tab | undefined {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString()) {
        return tab;
      }
    }
  }

  return undefined;
}

/** Runs `command` with the lines selected in a text editor, then puts the tabs back as they were. */
async function runOnTextSelection(document: vscode.TextDocument, range: vscode.Range, command: string): Promise<void> {
  const wasOpen = textTabOf(document.uri) !== undefined;

  // Not as a preview: a preview tab replaces the group's current preview tab,
  // and a note opened with a single click in the explorer is one. The note
  // would be gone once the text tab is closed again.
  await vscode.window.showTextDocument(document, { selection: range, preview: false, preserveFocus: false });
  await vscode.commands.executeCommand(command);

  if (!wasOpen) {
    const tab = textTabOf(document.uri);

    if (tab) {
      // preserveFocus: the agent's chat has the focus now, and should keep it.
      await vscode.window.tabGroups.close(tab, true);
    }
  }
}

async function copyToClipboard(document: vscode.TextDocument, range: vscode.Range, reason: string | null): Promise<void> {
  const path = vscode.workspace.asRelativePath(document.uri, false);
  const lines = `${range.start.line + 1}-${range.end.line + 1}`;
  const fence = document.getText(range).includes("```") ? "~~~~" : "```";
  await vscode.env.clipboard.writeText(`${path}:${lines}\n\n${fence}markdown\n${document.getText(range)}\n${fence}\n`);

  const copied = vscode.l10n.t("ScribeDog: {0}, lines {1}, is on the clipboard. Paste it into the chat and add your instruction.", path, lines);
  void (reason ? vscode.window.showWarningMessage(`${reason} ${copied}`) : vscode.window.showInformationMessage(copied));
}

/** The agent's extension is missing or no longer offers the command: say so and use the clipboard. */
async function fallBack(agent: CodeAgent, document: vscode.TextDocument, range: vscode.Range): Promise<void> {
  const reason = vscode.l10n.t("{0} is not installed or cannot take the lines.", AGENT_NAMES[agent]);
  await copyToClipboard(document, range, reason);
}

/**
 * Sends lines (1-based, inclusive) of `document` to the configured agent.
 * Claude Code and Codex read the file from disk, so a document with
 * unsaved changes is saved first; otherwise they would see other lines.
 */
export async function sendToCodeAgent(document: vscode.TextDocument, startLine: number, endLine: number): Promise<void> {
  const agent = configuredCodeAgent();
  const range = rangeOf(document, startLine, endLine);

  switch (agent) {
    case "copilot":
      if (!(await hasCommand(COPILOT_CHAT_COMMAND))) {
        await fallBack(agent, document, range);
        return;
      }

      await vscode.commands.executeCommand(COPILOT_CHAT_COMMAND, {
        mode: "agent",
        query: "",
        isPartialQuery: true,
        // The chat takes the editor's own range shape (1-based lines and columns).
        attachFiles: [
          {
            uri: document.uri,
            range: {
              startLineNumber: range.start.line + 1,
              startColumn: 1,
              endLineNumber: range.end.line + 1,
              endColumn: range.end.character + 1
            }
          }
        ]
      });
      return;
    case "claude-code": {
      if (document.isDirty) {
        await document.save();
      }

      if (await hasCommand(CLAUDE_MENTION_COMMAND)) {
        await runOnTextSelection(document, range, CLAUDE_MENTION_COMMAND);
        return;
      }

      const mention = mentionOf(vscode.workspace.asRelativePath(document.uri, false), range.start.line + 1, range.end.line + 1);

      if (mention && vscode.extensions.getExtension(AGENT_EXTENSIONS["claude-code"])) {
        await vscode.env.openExternal(
          vscode.Uri.from({
            scheme: vscode.env.uriScheme,
            authority: AGENT_EXTENSIONS["claude-code"],
            path: "/open",
            query: `prompt=${encodeURIComponent(`${mention} `)}`
          })
        );
        return;
      }

      await fallBack(agent, document, range);
      return;
    }
    case "codex":
      if (document.isDirty) {
        await document.save();
      }

      if (await hasCommand(CODEX_ADD_COMMAND)) {
        await runOnTextSelection(document, range, CODEX_ADD_COMMAND);
        return;
      }

      await fallBack(agent, document, range);
      return;
    case "clipboard":
      await copyToClipboard(document, range, null);
      return;
  }
}
