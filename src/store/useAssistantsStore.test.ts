// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// The store reads localStorage at import, so every test arranges the stored
// state first and then imports a fresh copy.

const STORAGE_KEY = "scribedog-assistants";

async function loadStore() {
  vi.resetModules();
  return await import("./useAssistantsStore");
}

function store(assistants: unknown[], selectedAssistantId = "default") {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ assistants, selectedAssistantId }));
}

beforeEach(() => {
  window.localStorage.clear();
});

// toolAccess is a capability, not a preference: it decides which tools the
// assistant is handed (see toolsDisabled and readOnly in src/lib/aiClient.ts).
// What matters here is that it never narrows or widens itself by accident.
describe("useAssistantsStore — toolAccess", () => {
  it("leaves an assistant stored before the setting existed with its tools", async () => {
    store([
      { id: "default", emoji: "🐾", name: "", description: "", instruction: "Be helpful." },
      { id: "a1", emoji: "😀", name: "Chattie", description: "", instruction: "Just chat." }
    ]);

    const { useAssistantsStore } = await loadStore();
    const assistants = useAssistantsStore.getState().assistants;

    expect(assistants.map((entry) => entry.toolAccess)).toEqual(["full", "full"]);
  });

  it("is full for the default and a newly created assistant", async () => {
    const { useAssistantsStore, DEFAULT_ASSISTANT_ID } = await loadStore();

    expect(
      useAssistantsStore.getState().assistants.find((entry) => entry.id === DEFAULT_ASSISTANT_ID)?.toolAccess
    ).toBe("full");

    const created = useAssistantsStore
      .getState()
      .addAssistant({ emoji: "", name: "Plain", description: "", instruction: "", toolAccess: "full", noteScope: "vault" });

    expect(created.toolAccess).toBe("full");
  });

  // The boolean this setting replaced: a chat-only assistant stays chat-only,
  // and only the exact value true counts, like agentFileAccess — a truthy
  // leftover from a hand-edited file must not take tools away.
  it("carries an old chatOnly switch over", async () => {
    store([
      { id: "default", emoji: "", name: "", description: "", instruction: "", chatOnly: true },
      { id: "a1", emoji: "", name: "Yes", description: "", instruction: "", chatOnly: "yes" },
      { id: "a2", emoji: "", name: "One", description: "", instruction: "", chatOnly: 1 },
      { id: "a3", emoji: "", name: "Off", description: "", instruction: "", chatOnly: false }
    ]);

    const { useAssistantsStore } = await loadStore();

    expect(useAssistantsStore.getState().assistants.map((entry) => entry.toolAccess)).toEqual([
      "none",
      "full",
      "full",
      "full"
    ]);
  });

  it("accepts only the known values and lets them win over chatOnly", async () => {
    store([
      { id: "default", emoji: "", name: "", description: "", instruction: "", toolAccess: "read" },
      { id: "a1", emoji: "", name: "Both", description: "", instruction: "", toolAccess: "read", chatOnly: true },
      { id: "a2", emoji: "", name: "Odd", description: "", instruction: "", toolAccess: "write" },
      { id: "a3", emoji: "", name: "None", description: "", instruction: "", toolAccess: "none" }
    ]);

    const { useAssistantsStore } = await loadStore();

    expect(useAssistantsStore.getState().assistants.map((entry) => entry.toolAccess)).toEqual([
      "read",
      "read",
      "full",
      "none"
    ]);
  });

  it("survives a round trip through storage", async () => {
    const { useAssistantsStore } = await loadStore();

    const created = useAssistantsStore
      .getState()
      .addAssistant({ emoji: "", name: "Reader", description: "", instruction: "", toolAccess: "read", noteScope: "vault" });

    expect(created.toolAccess).toBe("read");

    const reloaded = await loadStore();

    expect(
      reloaded.useAssistantsStore.getState().assistants.find((entry) => entry.id === created.id)?.toolAccess
    ).toBe("read");
  });

  it("can be changed again", async () => {
    store([
      { id: "default", emoji: "", name: "", description: "", instruction: "" },
      { id: "a1", emoji: "", name: "Chattie", description: "", instruction: "", chatOnly: true }
    ]);

    const { useAssistantsStore } = await loadStore();

    useAssistantsStore.getState().updateAssistant("a1", { toolAccess: "full", noteScope: "vault" });

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    const entry = stored.assistants.find((item: { id: string }) => item.id === "a1");

    expect(entry.toolAccess).toBe("full");
    // The old field is gone, so it cannot win over the new one on a reload.
    expect(entry.chatOnly).toBeUndefined();
  });
});

describe("useAssistantsStore — noteScope", () => {
  it("keeps the whole vault for an assistant stored before the setting existed", async () => {
    store([
      { id: "default", emoji: "", name: "", description: "", instruction: "", toolAccess: "full" },
      { id: "a1", emoji: "", name: "Old", description: "", instruction: "", toolAccess: "read" },
      { id: "a2", emoji: "", name: "Odd", description: "", instruction: "", noteScope: "subtree" }
    ]);

    const { useAssistantsStore } = await loadStore();

    expect(useAssistantsStore.getState().assistants.map((entry) => entry.noteScope)).toEqual([
      "vault",
      "vault",
      "vault"
    ]);
  });

  it("survives a round trip through storage", async () => {
    const { useAssistantsStore } = await loadStore();

    const created = useAssistantsStore
      .getState()
      .addAssistant({ emoji: "", name: "Folder", description: "", instruction: "", toolAccess: "read", noteScope: "folder" });

    const reloaded = await loadStore();

    expect(
      reloaded.useAssistantsStore.getState().assistants.find((entry) => entry.id === created.id)?.noteScope
    ).toBe("folder");
  });
});
