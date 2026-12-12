import { create } from "zustand";

import {
  applyAssistantChange,
  createDefaultAssistant,
  DEFAULT_ASSISTANT_ID,
  normalizeAssistants,
  type Assistant,
  type AssistantChange
} from "@/lib/chat/assistantModel";
import { commitAssistantChange, loadVaultAssistants } from "@/lib/chat/assistantsFile";

export { DEFAULT_ASSISTANT_ID } from "@/lib/chat/assistantModel";
export type { Assistant, AssistantToolAccess } from "@/lib/chat/assistantModel";

/**
 * Assistants belong to the open vault (src/lib/chat/assistantsFile.ts), so
 * every device that opens it has the same ones. This device's own list, the
 * one all assistants lived in before, is kept in localStorage and never
 * cleared: it is what a vault without assistants starts with, what is shown
 * while no vault is open, and what an older version still reads.
 *
 * Which assistant is selected stays per device and per vault: the phone and
 * the desktop may well be talking to different ones.
 */
const DEVICE_ASSISTANTS_KEY = "scribedog-assistants";
const VAULT_SELECTION_KEY = "scribedog-assistant-selection";

type AssistantsState = {
  /** The vault the list belongs to; null while no vault is open (the device list). */
  vaultPath: string | null;
  assistants: Assistant[];
  selectedAssistantId: string;
  /** Switches to the assistants of a vault (null: none open). */
  load: (folderPath: string | null) => Promise<void>;
  /** Reads the open vault's assistants again, for changes made on another device. */
  refresh: () => Promise<void>;
  addAssistant: (assistant: Omit<Assistant, "id">) => Assistant;
  /** Adds assistants that already carry their final id and name (see assistantImport.ts). */
  importAssistants: (assistants: Assistant[]) => void;
  updateAssistant: (id: string, patch: Partial<Omit<Assistant, "id">>) => void;
  removeAssistant: (id: string) => void;
  selectAssistant: (id: string) => void;
};

type DeviceState = {
  assistants: Assistant[];
  selectedAssistantId: string;
};

function resolveSelection(assistants: Assistant[], wanted: unknown): string {
  return typeof wanted === "string" && assistants.some((assistant) => assistant.id === wanted)
    ? wanted
    : DEFAULT_ASSISTANT_ID;
}

function readDeviceState(): DeviceState {
  const fallback: DeviceState = {
    assistants: [createDefaultAssistant()],
    selectedAssistantId: DEFAULT_ASSISTANT_ID
  };

  if (typeof window === "undefined") {
    return fallback;
  }

  const storedValue = window.localStorage.getItem(DEVICE_ASSISTANTS_KEY);

  if (!storedValue) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(storedValue) as Partial<DeviceState>;
    const assistants = normalizeAssistants(parsed.assistants);

    return { assistants, selectedAssistantId: resolveSelection(assistants, parsed.selectedAssistantId) };
  } catch {
    return fallback;
  }
}

function persistDeviceState(state: DeviceState) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(DEVICE_ASSISTANTS_KEY, JSON.stringify(state));
}

// Keyed by the vault root as the store spells it, trailing separators aside.
function vaultKey(folderPath: string): string {
  return folderPath.replace(/[\\/]+$/, "");
}

function readVaultSelections(): Record<string, string> {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(VAULT_SELECTION_KEY) ?? "{}");

    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === "string"))
      : {};
  } catch {
    return {};
  }
}

function readVaultSelection(folderPath: string): string | undefined {
  return readVaultSelections()[vaultKey(folderPath)];
}

function persistVaultSelection(folderPath: string, id: string) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(
    VAULT_SELECTION_KEY,
    JSON.stringify({ ...readVaultSelections(), [vaultKey(folderPath)]: id })
  );
}

/**
 * The list this device kept before assistants moved into the vault, for the
 * import dialog: the way to bring them into a vault that already had others.
 */
export function readDeviceAssistants(): Assistant[] {
  return readDeviceState().assistants;
}

export function createAssistantId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `assistant-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const initialState = readDeviceState();

export const useAssistantsStore = create<AssistantsState>((set, get) => {
  // Every load bumps this, so the answer of a vault that is no longer open
  // (or of an older read of the same one) is dropped.
  let loadGeneration = 0;
  // Writes go out one after the other, and a refresh waits for them: it would
  // otherwise read the file before the change it is supposed to show is in.
  let writes: Promise<void> = Promise.resolve();
  let pendingWrites = 0;

  const readVault = async (folderPath: string) => {
    const generation = ++loadGeneration;

    let assistants: Assistant[];

    try {
      assistants = await loadVaultAssistants(folderPath, readDeviceState().assistants);
    } catch (error) {
      console.warn("Could not read the vault's assistants.", error);
      return;
    }

    if (generation !== loadGeneration || get().vaultPath !== folderPath || pendingWrites > 0) {
      return;
    }

    set({ assistants, selectedAssistantId: resolveSelection(assistants, readVaultSelection(folderPath)) });
  };

  const change = (assistantChange: AssistantChange) => {
    const previousSelection = get().selectedAssistantId;
    const assistants = applyAssistantChange(get().assistants, assistantChange);
    const selectedAssistantId = resolveSelection(assistants, previousSelection);
    const folderPath = get().vaultPath;

    set({ assistants, selectedAssistantId });

    if (folderPath === null) {
      persistDeviceState({ assistants, selectedAssistantId });
      return;
    }

    if (selectedAssistantId !== previousSelection) {
      persistVaultSelection(folderPath, selectedAssistantId);
    }

    pendingWrites += 1;
    writes = writes
      .then(async () => {
        const fallback = get().vaultPath === folderPath ? get().assistants : assistants;
        const stored = await commitAssistantChange(folderPath, assistantChange, fallback);

        // Another device's changes come in with the stored list. Only taken
        // when no later edit of this device is still on its way, which would
        // otherwise flicker back out until its own write lands.
        if (pendingWrites === 1 && get().vaultPath === folderPath) {
          set({ assistants: stored, selectedAssistantId: resolveSelection(stored, get().selectedAssistantId) });
        }
      })
      .catch((error: unknown) => {
        console.warn("Could not save the assistants in the vault.", error);
      })
      .finally(() => {
        pendingWrites -= 1;
      });
  };

  return {
    vaultPath: null,
    assistants: initialState.assistants,
    selectedAssistantId: initialState.selectedAssistantId,
    load: async (folderPath) => {
      const device = readDeviceState();

      if (folderPath === null) {
        loadGeneration += 1;
        set({ vaultPath: null, ...device });
        return;
      }

      // Until the vault answers, the device's list stands in: it is what a
      // vault without assistants gets anyway, and never another vault's.
      set({
        vaultPath: folderPath,
        assistants: device.assistants,
        selectedAssistantId: resolveSelection(device.assistants, readVaultSelection(folderPath))
      });

      await writes;
      await readVault(folderPath);
    },
    refresh: async () => {
      const folderPath = get().vaultPath;

      if (folderPath === null) {
        return;
      }

      await writes;
      await readVault(folderPath);
    },
    addAssistant: (assistant) => {
      const newAssistant: Assistant = { ...assistant, id: createAssistantId() };

      change({ kind: "upsert", assistant: newAssistant });

      return newAssistant;
    },
    importAssistants: (assistants) => {
      if (assistants.length > 0) {
        change({ kind: "upsertMany", assistants });
      }
    },
    updateAssistant: (id, patch) => {
      const current = get().assistants.find((assistant) => assistant.id === id);

      if (!current) {
        return;
      }

      change({ kind: "upsert", assistant: { ...current, ...patch, id } });
    },
    removeAssistant: (id) => {
      if (id === DEFAULT_ASSISTANT_ID) {
        return;
      }

      change({ kind: "remove", id });
    },
    selectAssistant: (id) => {
      if (!get().assistants.some((assistant) => assistant.id === id)) {
        return;
      }

      const folderPath = get().vaultPath;

      if (folderPath === null) {
        persistDeviceState({ assistants: get().assistants, selectedAssistantId: id });
      } else {
        persistVaultSelection(folderPath, id);
      }

      set({ selectedAssistantId: id });
    }
  };
});

export function getSelectedAssistant(state: Pick<AssistantsState, "assistants" | "selectedAssistantId">): Assistant {
  return (
    state.assistants.find((assistant) => assistant.id === state.selectedAssistantId) ??
    state.assistants[0]
  );
}

// The default assistant stores an empty name and is rendered with a localized
// label instead, so it follows the UI language. Prefixes the emoji when set.
export function assistantDisplayName(assistant: Assistant, defaultName: string): string {
  const name = assistant.id === DEFAULT_ASSISTANT_ID && !assistant.name ? defaultName : assistant.name;

  return assistant.emoji ? `${assistant.emoji} ${name}` : name;
}
