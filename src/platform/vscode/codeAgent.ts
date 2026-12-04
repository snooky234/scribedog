import type { CodeAgentApi, NoteLineRange } from "@/platform/types";

// The VS Code shell (src/vscode/VsCodeEditorShell.tsx) knows what the host's
// document holds and maps the editor's lines onto it, so it takes the
// request; until it is mounted there is nobody to send to.
let handler: ((lines: NoteLineRange) => void) | null = null;

export function setCodeAgentHandler(next: (lines: NoteLineRange) => void): () => void {
  handler = next;

  return () => {
    if (handler === next) {
      handler = null;
    }
  };
}

export const codeAgent: CodeAgentApi = {
  send: (lines) => handler?.(lines)
};
