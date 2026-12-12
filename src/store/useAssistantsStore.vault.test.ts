// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// Assistants live in the open vault. These tests run the store against an
// in-memory vault whose conditional writes behave like the real ones (the
// version is the content itself), with a hook that lets "another device"
// write between this device's read and its write.

const vault = vi.hoisted(() => ({
  files: new Map<string, string>(),
  beforeConditionalWrite: null as null | ((path: string) => void)
}));

vi.mock("@/platform/paths", () => ({
  join: async (...parts: string[]) => parts.join("/").replace(/\/+/g, "/")
}));

vi.mock("@/platform/vaultFs", () => ({
  exists: async (path: string) => vault.files.has(path),
  mkdir: async () => undefined,
  writeTextFile: async (path: string, content: string) => {
    vault.files.set(path, content);
  },
  readTextFileVersioned: async (path: string) => {
    const content = vault.files.get(path);

    if (content === undefined) {
      throw new Error(`missing: ${path}`);
    }

    return { content, version: content };
  },
  writeTextFileIfMatch: async (path: string, content: string, expectedVersion: string | null) => {
    const hook = vault.beforeConditionalWrite;
    vault.beforeConditionalWrite = null;
    hook?.(path);

    const current = vault.files.get(path) ?? null;

    if (current !== expectedVersion) {
      return { ok: false, current: current === null ? null : { content: current, version: current } };
    }

    vault.files.set(path, content);
    return { ok: true, version: content };
  }
}));

const DEVICE_KEY = "scribedog-assistants";
const FILE = "/v/.scribedog/assistants.json";

type Entry = { id: string; name: string };

function entry(id: string, name = id) {
  return { id, emoji: "", name, description: "", instruction: "", toolAccess: "full", noteScope: "vault" };
}

function fileWith(...entries: ReturnType<typeof entry>[]) {
  return JSON.stringify({ version: 1, assistants: [entry("default", ""), ...entries] });
}

function storeOnDevice(entries: ReturnType<typeof entry>[], selectedAssistantId = "default") {
  window.localStorage.setItem(
    DEVICE_KEY,
    JSON.stringify({ assistants: [entry("default", ""), ...entries], selectedAssistantId })
  );
}

function names(list: Entry[]) {
  return list.map((item) => item.name);
}

function fileNames(path = FILE) {
  return names(JSON.parse(vault.files.get(path) ?? "{}").assistants ?? []);
}

async function loadStore() {
  vi.resetModules();
  const module = await import("./useAssistantsStore");
  const userMeta = await import("@/lib/userMeta");

  return { ...module, setVaultUser: userMeta.setVaultUser };
}

async function settle() {
  // Lets the queued write and its follow-ups run.
  for (let round = 0; round < 10; round += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

beforeEach(() => {
  window.localStorage.clear();
  vault.files.clear();
  vault.beforeConditionalWrite = null;
});

describe("useAssistantsStore — moving into the vault", () => {
  it("brings this device's assistants into a vault that has none, and keeps the device list", async () => {
    storeOnDevice([entry("a", "Editor")]);
    const deviceBefore = window.localStorage.getItem(DEVICE_KEY);
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");

    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "Editor"]);
    expect(fileNames()).toEqual(["", "Editor"]);
    expect(window.localStorage.getItem(DEVICE_KEY)).toBe(deviceBefore);
  });

  it("writes no file for nothing but the untouched default", async () => {
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");

    expect(useAssistantsStore.getState().assistants.map((item) => item.id)).toEqual(["default"]);
    expect(vault.files.has(FILE)).toBe(false);
  });

  it("takes the vault's file over this device's list", async () => {
    storeOnDevice([entry("a", "Mine")]);
    vault.files.set(FILE, fileWith(entry("b", "From the other device")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");

    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "From the other device"]);
    expect(fileNames()).toEqual(["", "From the other device"]);
  });

  it("lets a device that moved its assistants in first win", async () => {
    storeOnDevice([entry("a", "Mine")]);
    const { useAssistantsStore } = await loadStore();

    vault.beforeConditionalWrite = (path) => vault.files.set(path, fileWith(entry("b", "Theirs")));
    await useAssistantsStore.getState().load("/v");

    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "Theirs"]);
  });

  it("keeps them in the person's own folder of a shared vault", async () => {
    storeOnDevice([entry("a", "Private")]);
    const { useAssistantsStore, setVaultUser } = await loadStore();

    setVaultUser("/v", "anna");
    await useAssistantsStore.getState().load("/v");

    expect(vault.files.has(FILE)).toBe(false);
    expect(fileNames("/v/.scribedog/users/anna/assistants.json")).toEqual(["", "Private"]);
  });

  it("goes back to the device list when the vault is closed", async () => {
    storeOnDevice([entry("a", "Mine")]);
    vault.files.set(FILE, fileWith(entry("b", "Vault")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    await useAssistantsStore.getState().load(null);

    expect(useAssistantsStore.getState().vaultPath).toBeNull();
    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "Mine"]);
  });
});

describe("useAssistantsStore — editing in a vault", () => {
  it("writes into the vault and leaves the device list alone", async () => {
    storeOnDevice([entry("a", "Mine")]);
    const deviceBefore = window.localStorage.getItem(DEVICE_KEY);
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    useAssistantsStore.getState().addAssistant({
      emoji: "",
      name: "New",
      description: "",
      instruction: "",
      toolAccess: "read",
      noteScope: "vault"
    });
    useAssistantsStore.getState().updateAssistant("a", { name: "Renamed" });
    await settle();

    expect(fileNames()).toEqual(["", "Renamed", "New"]);
    expect(window.localStorage.getItem(DEVICE_KEY)).toBe(deviceBefore);
  });

  it("imports several assistants in one write", async () => {
    vault.files.set(FILE, fileWith(entry("a", "A")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");

    const writes = vi.fn();
    vault.beforeConditionalWrite = writes;
    useAssistantsStore.getState().importAssistants([
      { ...entry("b", "B"), toolAccess: "read" as const, noteScope: "vault" as const },
      { ...entry("c", "C"), toolAccess: "none" as const, noteScope: "vault" as const }
    ]);
    await settle();

    expect(writes).toHaveBeenCalledTimes(1);
    expect(fileNames()).toEqual(["", "A", "B", "C"]);
  });

  it("keeps what another device saved in the meantime", async () => {
    vault.files.set(FILE, fileWith(entry("a", "Shared")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    vault.beforeConditionalWrite = (path) => vault.files.set(path, fileWith(entry("a", "Shared"), entry("b", "Theirs")));
    useAssistantsStore.getState().updateAssistant("a", { name: "Mine now" });
    await settle();

    expect(fileNames()).toEqual(["", "Mine now", "Theirs"]);
    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "Mine now", "Theirs"]);
  });

  it("shows another device's changes on refresh", async () => {
    vault.files.set(FILE, fileWith(entry("a", "Old")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    vault.files.set(FILE, fileWith(entry("a", "New")));
    await useAssistantsStore.getState().refresh();

    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "New"]);
  });

  it("does not overwrite a damaged file unseen, and sets it aside when an edit replaces it", async () => {
    storeOnDevice([entry("a", "Mine")]);
    vault.files.set(FILE, "{ not json");
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");

    expect(names(useAssistantsStore.getState().assistants)).toEqual(["", "Mine"]);
    expect(vault.files.get(FILE)).toBe("{ not json");

    useAssistantsStore.getState().updateAssistant("a", { name: "Edited" });
    await settle();

    expect(vault.files.get("/v/.scribedog/assistants.damaged.json")).toBe("{ not json");
    expect(fileNames()).toEqual(["", "Edited"]);
  });
});

describe("useAssistantsStore — selection", () => {
  it("is kept per vault on this device and never written into the vault", async () => {
    vault.files.set(FILE, fileWith(entry("a", "A")));
    vault.files.set("/w/.scribedog/assistants.json", fileWith(entry("b", "B")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    useAssistantsStore.getState().selectAssistant("a");
    await useAssistantsStore.getState().load("/w");

    expect(useAssistantsStore.getState().selectedAssistantId).toBe("default");

    await useAssistantsStore.getState().load("/v");

    expect(useAssistantsStore.getState().selectedAssistantId).toBe("a");
    expect(vault.files.get(FILE)).not.toContain("selected");
  });

  it("falls back to the default when the selected one was deleted on another device", async () => {
    vault.files.set(FILE, fileWith(entry("a", "A")));
    const { useAssistantsStore } = await loadStore();

    await useAssistantsStore.getState().load("/v");
    useAssistantsStore.getState().selectAssistant("a");
    vault.files.set(FILE, fileWith());
    await useAssistantsStore.getState().refresh();

    expect(useAssistantsStore.getState().selectedAssistantId).toBe("default");
  });
});
