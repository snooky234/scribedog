// The pure half of codeAgent.ts: which agent the setting means, and the
// reference Claude Code reads. No vscode import, so it is testable.

export const CODE_AGENT_SETTINGS = ["auto", "copilot", "claude-code", "codex", "clipboard"] as const;
export type CodeAgentSetting = (typeof CODE_AGENT_SETTINGS)[number];
export type CodeAgent = Exclude<CodeAgentSetting, "auto">;

export function isCodeAgentSetting(value: unknown): value is CodeAgentSetting {
  return typeof value === "string" && (CODE_AGENT_SETTINGS as readonly string[]).includes(value);
}

/** Extension ids, in the order "auto" tries them. */
const AUTO_ORDER: ReadonlyArray<[CodeAgent, string]> = [
  ["copilot", "github.copilot-chat"],
  ["claude-code", "anthropic.claude-code"],
  ["codex", "openai.chatgpt"]
];

/** "auto" is the first agent whose extension is installed, else the clipboard. */
export function agentFor(setting: CodeAgentSetting, isInstalled: (extensionId: string) => boolean): CodeAgent {
  if (setting !== "auto") {
    return setting;
  }

  return AUTO_ORDER.find(([, id]) => isInstalled(id))?.[0] ?? "clipboard";
}

/**
 * Claude Code's reference to lines of a file, "@docs/a.md#3-7" ("#3" for a
 * single line). Null for a path it cannot mention: one with "#" or a double
 * quote, or with white space, which ends a mention.
 */
export function mentionOf(relativePath: string, startLine: number, endLine: number): string | null {
  if (/[#"\s]/.test(relativePath)) {
    return null;
  }

  const path = relativePath.replace(/\\/g, "/");
  return startLine === endLine ? `@${path}#${startLine}` : `@${path}#${startLine}-${endLine}`;
}
