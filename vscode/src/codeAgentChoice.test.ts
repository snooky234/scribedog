import { describe, expect, it } from "vitest";

import { agentFor, isCodeAgentSetting, mentionOf } from "./codeAgentChoice";

describe("agentFor", () => {
  it("takes an explicit setting as it is", () => {
    expect(agentFor("codex", () => false)).toBe("codex");
  });

  it("picks the first installed agent for auto", () => {
    expect(agentFor("auto", (id) => id === "openai.chatgpt" || id === "anthropic.claude-code")).toBe("claude-code");
    expect(agentFor("auto", (id) => id === "github.copilot-chat")).toBe("copilot");
  });

  it("falls back to the clipboard without any agent", () => {
    expect(agentFor("auto", () => false)).toBe("clipboard");
  });
});

describe("isCodeAgentSetting", () => {
  it("accepts the setting values only", () => {
    expect(isCodeAgentSetting("claude-code")).toBe(true);
    expect(isCodeAgentSetting("claude")).toBe(false);
    expect(isCodeAgentSetting(null)).toBe(false);
  });
});

describe("mentionOf", () => {
  it("writes a line range and a single line", () => {
    expect(mentionOf("docs/setup.md", 12, 18)).toBe("@docs/setup.md#12-18");
    expect(mentionOf("README.md", 3, 3)).toBe("@README.md#3");
  });

  it("uses forward slashes", () => {
    expect(mentionOf("docs\\setup.md", 1, 2)).toBe("@docs/setup.md#1-2");
  });

  it("refuses a path Claude Code cannot mention", () => {
    expect(mentionOf("notes/c#.md", 1, 1)).toBeNull();
    expect(mentionOf("my notes/a.md", 1, 1)).toBeNull();
  });
});
