import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Map<string, string>();
const storage = {
  exists: async (path: string) => [...files.keys()].some((key) => key === path || key.startsWith(`${path}/`)),
  mkdir: async () => undefined,
  readTextFile: async (path: string) => files.get(path) ?? Promise.reject(new Error("missing")),
  writeTextFile: async (path: string, contents: string) => void files.set(path, contents),
  readDir: async (path: string) =>
    [...files.keys()]
      .filter((key) => key.startsWith(`${path}/`))
      .map((key) => ({ name: key.slice(path.length + 1), isFile: true, isDirectory: false, isSymlink: false }))
};

vi.mock("@/platform/paths", () => ({ join: async (...parts: string[]) => parts.join("/") }));
vi.mock("@/platform", () => ({ getVaultStorage: () => storage }));

const { createAiTextCheck, openAiTextVault, recordAiText } = await import("./aiTextStore");

const AI_TEXT = "The cache keeps every parsed note in memory until the folder is closed by the user.";
const OTHER_AI_TEXT = "Entries are replaced when a file changes on disk, and the oldest are dropped first.";

/** Closes the vault and opens it again, so only what reached the disk is left. */
async function reopen(folderPath: string): Promise<void> {
  await vi.waitFor(() => expect(files.size).toBeGreaterThan(0));
  openAiTextVault(null);
  openAiTextVault(folderPath);
}

beforeEach(() => {
  files.clear();
  openAiTextVault(null);
});

describe("aiTextStore", () => {
  it("knows accepted text at once and after the vault was opened again", async () => {
    openAiTextVault("/vault");
    recordAiText(AI_TEXT, "");
    expect((await createAiTextCheck())(AI_TEXT)).toBe(true);

    await reopen("/vault");
    const check = await createAiTextCheck();
    expect(check(`# Note\n\n${AI_TEXT}`)).toBe(true);
    expect(check(OTHER_AI_TEXT)).toBe(false);
  });

  it("keeps earlier fingerprints when more are added, and never the text", async () => {
    openAiTextVault("/vault");
    recordAiText(AI_TEXT, "");
    await reopen("/vault");
    const before = [...files.values()][0];
    recordAiText(OTHER_AI_TEXT, "");
    await vi.waitFor(() => expect([...files.values()][0]).not.toBe(before));
    openAiTextVault(null);
    openAiTextVault("/vault");

    const check = await createAiTextCheck();
    expect(check(AI_TEXT) && check(OTHER_AI_TEXT)).toBe(true);
    expect(files.size).toBe(1);
    expect([...files.values()][0]).not.toContain("cache");
  });

  it("reads other devices' files and survives a broken one", async () => {
    openAiTextVault("/vault");
    recordAiText(AI_TEXT, "");
    await vi.waitFor(() => expect(files.size).toBe(1));
    const [own] = files.keys();
    files.set("/vault/.scribedog/ai-text/otherdevice.json", files.get(own) as string);
    files.set(own, "{ broken");
    openAiTextVault(null);
    openAiTextVault("/vault");

    expect((await createAiTextCheck())(AI_TEXT)).toBe(true);
  });

  it("keeps vaults apart and does nothing without one", async () => {
    recordAiText(AI_TEXT, "");
    openAiTextVault("/a");
    recordAiText(AI_TEXT, "");
    openAiTextVault("/b");

    expect((await createAiTextCheck())(AI_TEXT)).toBe(false);
    await vi.waitFor(() => expect([...files.keys()].every((key) => key.startsWith("/a/"))).toBe(true));
  });
});
