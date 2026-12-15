import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The reported bug lives in the turn, not in a pure helper: the store used to
// mark every plan step done the moment its loop came back, so a model that
// skipped a step still produced a list of ticks and a closing "all done".
// Everything the turn touches outside itself is faked here — the model, the
// tools, the other stores — so what is left under test is the store's own
// bookkeeping.
const { streamAiChatStep, probeModelLoadState, executeTool } = vi.hoisted(() => ({
  streamAiChatStep: vi.fn(),
  probeModelLoadState: vi.fn(),
  executeTool: vi.fn()
}));

vi.mock("@/lib/aiClient", async () => {
  const actual = await vi.importActual<typeof import("@/lib/aiClient")>("@/lib/aiClient");

  return { ...actual, streamAiChatStep, probeModelLoadState };
});

vi.mock("@/lib/chat/agentTools", () => ({
  beginChatTurn: vi.fn(),
  executeTool,
  pendingProposalTurnNote: () => "",
  proposeComposedText: () => false
}));

vi.mock("@/lib/chat/vaultFileTools", () => ({
  setAgentCapabilities: vi.fn(),
  setAgentTurnContext: vi.fn()
}));

vi.mock("@/lib/chat/checkpoints", () => ({
  deleteCheckpointsForSessions: async () => undefined,
  pruneCheckpointsToSessions: async () => undefined
}));

vi.mock("@/lib/chatSessions", () => ({
  MAX_SESSIONS: 100,
  orderAndCapSessions: (sessions: unknown[]) => sessions,
  readSessions: async () => [],
  writeSessions: async () => undefined
}));

vi.mock("@/lib/fileSystem", () => ({ getRelativeDisplayPath: (_root: string, path: string) => path }));
vi.mock("@/lib/ragSearch", () => ({ isKnowledgeBaseReady: () => false }));
vi.mock("@/lib/chat/pendingSuggestion", () => ({
  resolveUnflaggedReply: async () => ({ kind: "none" })
}));
vi.mock("@/lib/chat/imageAttachments", async () => ({
  ...(await vi.importActual<typeof import("@/lib/chat/imageAttachments")>("@/lib/chat/imageAttachments")),
  attachImageData: async (messages: unknown) => messages
}));

// No note is open, so the turn never reaches the editor-proposal bookkeeping.
vi.mock("@/store/useAppStore", () => ({
  useAppStore: { getState: () => ({ folderPath: "/vault", selectedFilePath: null }) }
}));
vi.mock("@/store/useStagedChangesStore", () => ({
  useStagedChangesStore: {
    getState: () => ({ markEditorProposal: vi.fn(), refreshCheckpoints: vi.fn() })
  }
}));

const settings = {
  provider: "ollama",
  apiUrl: "http://127.0.0.1:11434",
  model: "qwen3.5:4b",
  contextLength: 8192,
  agentFileAccess: true,
  agentAllowDelete: false,
  agentPlanning: "auto",
  agentCompactContext: false,
  agentMultiEdit: false,
  agentMaxIterations: 25,
  agentMaxPlanSteps: 15
};

vi.mock("@/store/useAiSettingsStore", () => ({
  useAiSettingsStore: { getState: () => ({ settings }) }
}));

vi.mock("@/store/useAssistantsStore", () => ({
  useAssistantsStore: { getState: () => ({}) },
  getSelectedAssistant: () => ({ id: "default", name: "Standard", instruction: "" })
}));

const {
  MODEL_LOADING_ACTIVITY,
  MODEL_WAITING_ACTIVITY,
  PLAN_CHECK_ACTIVITY,
  PLAN_REVIEW_ACTIVITY,
  PLANNING_ACTIVITY,
  useChatStore
} = await import("./useChatStore");

/** One answer from the model: plain text, or text plus tool calls. */
function step(text: string, toolCalls: { id: string; name: string; arguments: object }[] = []) {
  return { text, toolCalls, imagesDropped: false };
}

const TWO_STEP_PLAN = JSON.stringify({
  steps: [
    { title: "Notizen anlegen", instruction: "Pro Listenpunkt eine Notiz anlegen", changes: true },
    { title: "Links einsetzen", instruction: "Die Liste durch Links ersetzen", changes: true }
  ]
});

function activePlan() {
  const state = useChatStore.getState();

  return state.sessions.find((session) => session.id === state.activeSessionId)?.plan ?? [];
}

function lastReply(): string {
  const replies = transcript();

  return replies[replies.length - 1] ?? "";
}

function transcript() {
  const state = useChatStore.getState();

  return (state.sessions.find((session) => session.id === state.activeSessionId)?.messages ?? [])
    .filter((message) => message.role === "assistant")
    .map((message) => message.content);
}

describe("sendMessage with a plan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ sessions: [], activeSessionId: null, loadedFolderPath: null });
    executeTool.mockResolvedValue({ content: "OK: Notiz geschrieben." });
    probeModelLoadState.mockResolvedValue("unknown");
    streamAiChatStep.mockResolvedValueOnce(step(TWO_STEP_PLAN));
  });

  // The reported case: the model answers the first step with prose and never
  // calls a tool, then does the second step for real.
  it("marks a step that wrote nothing as failed and says so", async () => {
    streamAiChatStep
      .mockResolvedValueOnce(step("Die Notizen sind angelegt."))
      .mockResolvedValueOnce(step('{"keep":true}'))
      .mockResolvedValueOnce(
        step("", [{ id: "1", name: "write_file", arguments: { path: "Liste.md", content: "…" } }])
      )
      .mockResolvedValueOnce(step("Die Links sind gesetzt."));

    await useChatStore.getState().sendMessage("Lege Notizen an und verlinke sie");

    expect(activePlan().map((entry) => entry.status)).toEqual(["failed", "done"]);
    expect(lastReply()).toContain("Notizen anlegen");
  });

  // The negative control: both steps do their work, and the turn must stay
  // silent. A notice that also appears on a good run is worth nothing.
  it("stays quiet when every step did its work", async () => {
    streamAiChatStep
      .mockResolvedValueOnce(
        step("", [{ id: "1", name: "write_file", arguments: { path: "A.md", content: "…" } }])
      )
      .mockResolvedValueOnce(step("Notizen angelegt."))
      .mockResolvedValueOnce(step('{"keep":true}'))
      .mockResolvedValueOnce(
        step("", [{ id: "2", name: "edit_file", arguments: { path: "Liste.md" } }])
      )
      .mockResolvedValueOnce(step("Links gesetzt."));

    await useChatStore.getState().sendMessage("Lege Notizen an und verlinke sie");

    expect(activePlan().map((entry) => entry.status)).toEqual(["done", "done"]);
    expect(lastReply()).toBe("Links gesetzt.");
  });

  // A tool that refused did not do the work, however confidently the model
  // reports back. This is the half of toolEffect the store has to honour.
  it("marks a step whose only write was refused as failed", async () => {
    executeTool.mockResolvedValue({ content: "Error: file access is off." });
    streamAiChatStep
      .mockResolvedValueOnce(
        step("", [{ id: "1", name: "write_file", arguments: { path: "A.md", content: "…" } }])
      )
      .mockResolvedValueOnce(step("Alles erledigt."))
      .mockResolvedValueOnce(step('{"keep":true}'))
      .mockResolvedValueOnce(
        step("", [{ id: "2", name: "edit_file", arguments: { path: "Liste.md" } }])
      )
      .mockResolvedValueOnce(step("Auch das erledigt."));

    await useChatStore.getState().sendMessage("Lege Notizen an und verlinke sie");

    expect(activePlan().map((entry) => entry.status)).toEqual(["failed", "failed"]);
    expect(lastReply()).toContain("Links einsetzen");
  });
});

describe("sendMessage with an image", () => {
  const picture = { id: "p1", name: "a.png", base64: "AAA", mimeType: "image/png" };
  const requestImages = (call: number) =>
    streamAiChatStep.mock.calls[call][1].messages.map(
      (message: { images?: { path: string }[] }) => message.images?.map((entry) => entry.path) ?? []
    );

  beforeEach(() => {
    vi.clearAllMocks();
    streamAiChatStep.mockReset();
    streamAiChatStep.mockResolvedValue(step("Eine Puppe."));
    probeModelLoadState.mockResolvedValue("unknown");
    settings.agentPlanning = "off";
    useChatStore.setState({
      sessions: [],
      activeSessionId: null,
      loadedFolderPath: null,
      attachedImages: [picture],
      sentImages: {}
    });
  });

  afterEach(() => {
    settings.agentPlanning = "auto";
    streamAiChatStep.mockReset();
  });

  it("empties the composer and still sends the picture with a follow-up", async () => {
    await useChatStore.getState().sendMessage("Was ist das?");
    expect(useChatStore.getState().attachedImages).toEqual([]);

    await useChatStore.getState().sendMessage("Welche Farbe?");
    expect(requestImages(0)).toEqual([["a.png"]]);
    expect(requestImages(1)).toEqual([["a.png"], [], []]);
  });

  it("leaves the composer alone when a button sends the turn", async () => {
    await useChatStore.getState().sendMessage("Übernimm das", "applyToDocument");

    expect(useChatStore.getState().attachedImages).toEqual([picture]);
    expect(requestImages(0)).toEqual([[]]);
  });

  it("forgets the picture together with its chat", async () => {
    await useChatStore.getState().sendMessage("Was ist das?");
    expect(Object.keys(useChatStore.getState().sentImages)).toEqual(["p1"]);

    useChatStore.getState().deleteSession(useChatStore.getState().activeSessionId ?? "");
    expect(useChatStore.getState().sentImages).toEqual({});
  });
});

describe("sendMessage activity line", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ sessions: [], activeSessionId: null, loadedFolderPath: null });
  });

  // The reported case: a local model that still has to be loaded. The line
  // used to say "planning" the moment the request went out; it has to say
  // "loading" until the planner's first chunk, and the step after it is only
  // waiting, since the model is in memory by then.
  it("says loading, then checking, then waiting until reasoning is on screen", async () => {
    probeModelLoadState.mockResolvedValue("not-loaded");
    const seen: (string | null)[] = [];
    const record = () => seen.push(useChatStore.getState().streamingActivity);

    streamAiChatStep
      .mockImplementationOnce(async (_settings, _request, handlers) => {
        record();
        handlers.onText('{"steps":[]}');
        record();
        return step('{"steps":[]}');
      })
      .mockImplementationOnce(async (_settings, _request, handlers) => {
        record();
        handlers.onThinking("Hm …");
        // Reaches the store with the next flush.
        await vi.waitFor(() => expect(useChatStore.getState().streamingThinking).toBe("Hm …"));
        record();
        return step("Erledigt.");
      });

    await useChatStore.getState().sendMessage("Mach etwas");

    expect(seen).toEqual([MODEL_LOADING_ACTIVITY, PLAN_CHECK_ACTIVITY, MODEL_WAITING_ACTIVITY, null]);
    expect(lastReply()).toBe("Erledigt.");
  });

  it("waits from the moment the message is sent, also while the server is being asked", async () => {
    const seen: (string | null)[] = [];
    probeModelLoadState.mockImplementation(async () => {
      seen.push(useChatStore.getState().streamingActivity);
      return "unknown";
    });
    streamAiChatStep.mockResolvedValueOnce(step('{"steps":[]}')).mockResolvedValueOnce(step("Erledigt."));

    await useChatStore.getState().sendMessage("Mach etwas");

    expect(seen).toEqual([MODEL_WAITING_ACTIVITY]);
  });

  it("stops at once when nothing answers at the endpoint", async () => {
    const { EndpointUnreachableError } = await import("@/lib/aiClient");
    probeModelLoadState.mockResolvedValue("unknown");
    streamAiChatStep.mockRejectedValueOnce(new EndpointUnreachableError("connection refused"));

    await useChatStore.getState().sendMessage("Mach etwas");

    expect(streamAiChatStep).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().error).toContain(settings.apiUrl);
  });

  it("shows the planner's reasoning and takes it away before the answer", async () => {
    probeModelLoadState.mockResolvedValue("unknown");
    let thinkingInAnswer: string | null = null;

    streamAiChatStep
      .mockImplementationOnce(async (_settings, _request, handlers) => {
        handlers.onThinking("Ein Schritt reicht.");
        await vi.waitFor(() =>
          expect(useChatStore.getState().streamingThinking).toBe("Ein Schritt reicht.")
        );
        expect(useChatStore.getState().streamingActivity).toBe(PLAN_CHECK_ACTIVITY);
        return step('{"steps":[]}');
      })
      .mockImplementationOnce(async () => {
        thinkingInAnswer = useChatStore.getState().streamingThinking;
        return step("Erledigt.");
      });

    await useChatStore.getState().sendMessage("Mach etwas");

    expect(thinkingInAnswer).toBe("");
    expect(lastReply()).toBe("Erledigt.");
  });

  it("names planning and reviewing only while the model does them", async () => {
    probeModelLoadState.mockResolvedValue("unknown");
    const seen: (string | null)[] = [];
    const record = () => seen.push(useChatStore.getState().streamingActivity);

    streamAiChatStep
      .mockImplementationOnce(async (_settings, _request, handlers) => {
        handlers.onText(TWO_STEP_PLAN);
        record();
        return step(TWO_STEP_PLAN);
      })
      .mockResolvedValueOnce(step("Eins."))
      .mockImplementationOnce(async (_settings, _request, handlers) => {
        record();
        handlers.onText('{"keep":true}');
        record();
        return step('{"keep":true}');
      })
      .mockResolvedValueOnce(step("Zwei."));

    await useChatStore.getState().sendMessage("Mach zwei Dinge");

    expect(seen).toEqual([PLANNING_ACTIVITY, MODEL_WAITING_ACTIVITY, PLAN_REVIEW_ACTIVITY]);
  });

  it("only waits when the server does not report the model as unloaded", async () => {
    probeModelLoadState.mockResolvedValue("unknown");
    const seen: (string | null)[] = [];

    streamAiChatStep
      .mockImplementationOnce(async () => {
        seen.push(useChatStore.getState().streamingActivity);
        return step('{"steps":[]}');
      })
      .mockResolvedValueOnce(step("Erledigt."));

    await useChatStore.getState().sendMessage("Mach etwas");

    expect(seen).toEqual([MODEL_WAITING_ACTIVITY]);
  });
});
