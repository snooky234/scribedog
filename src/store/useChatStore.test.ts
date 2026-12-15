import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The reported bug lives in the turn, not in a pure helper: the store used to
// mark every plan step done the moment its loop came back, so a model that
// skipped a step still produced a list of ticks and a closing "all done".
// Everything the turn touches outside itself is faked here — the model, the
// tools, the other stores — so what is left under test is the store's own
// bookkeeping.
const { streamAiChatStep, probeModelLoadState, executeTool, staged } = vi.hoisted(() => ({
  staged: {
    changes: [] as { editorProposal?: boolean }[],
    listener: null as ((state: object, previous: object) => void) | null
  },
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
    getState: () => ({
      changes: staged.changes,
      markEditorProposal: vi.fn(),
      refreshCheckpoints: vi.fn()
    }),
    subscribe: (listener: (state: object, previous: object) => void) => {
      staged.listener = listener;
    }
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

describe("message queue", () => {
  type Reply = ReturnType<typeof step>;
  type Call = { resolve: (reply: Reply) => void; reject: (error: Error) => void };

  let calls: Call[] = [];
  const chat = () => useChatStore.getState();
  const queue = () => chat().queuedMessages.map((message) => message.text);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const userTexts = (id: string | null = chat().activeSessionId) =>
    (chat().sessions.find((session) => session.id === id)?.messages ?? [])
      .filter((message) => message.role === "user")
      .map((message) => message.content);
  const answer = async (text: string) => {
    calls[calls.length - 1].resolve(step(text));
    await settle();
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    calls = [];
    staged.changes = [];
    settings.agentPlanning = "off";
    probeModelLoadState.mockResolvedValue("unknown");
    streamAiChatStep.mockReset();
    streamAiChatStep.mockImplementation(
      (_settings, _request, _handlers, signal: AbortSignal) =>
        new Promise((resolve, reject) => {
          calls.push({ resolve, reject });
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    useChatStore.setState({
      sessions: [],
      activeSessionId: null,
      loadedFolderPath: null,
      attachedImages: [],
      attachedFiles: [],
      sentImages: {},
      editorSelection: "",
      queuedMessages: [],
      isQueuePaused: false,
      editingQueuedId: null,
      forcedQueuedId: null
    });

    void chat().sendMessage("eins");
    await settle();
  });

  afterEach(async () => {
    // A turn left running would keep the next test's first message from going out.
    chat().cancel();
    await settle();
    settings.agentPlanning = "auto";
    streamAiChatStep.mockReset();
  });

  it("answers queued messages in order, one at a time", async () => {
    chat().queueMessage("zwei");
    chat().queueMessage("drei");
    expect(userTexts()).toEqual(["eins"]);

    await answer("A1");
    expect(userTexts()).toEqual(["eins", "zwei"]);
    expect(queue()).toEqual(["drei"]);

    await answer("A2");
    await answer("A3");
    expect(userTexts()).toEqual(["eins", "zwei", "drei"]);
    expect(transcript()).toEqual(["A1", "A2", "A3"]);
    expect(chat().isStreaming).toBe(false);
  });

  it("stops the running turn for a message picked to go next", async () => {
    chat().queueMessage("zwei");
    chat().queueMessage("drei");
    chat().sendQueuedNow(chat().queuedMessages[1].id);
    await settle();

    expect(userTexts()).toEqual(["eins", "drei"]);
    expect(queue()).toEqual(["zwei"]);
    expect(chat().isQueuePaused).toBe(false);

    await answer("A3");
    expect(userTexts()).toEqual(["eins", "drei", "zwei"]);
  });

  it("holds the queue after a stop until it is resumed", async () => {
    chat().queueMessage("zwei");
    chat().cancel();
    await settle();

    expect(chat().isStreaming).toBe(false);
    expect(queue()).toEqual(["zwei"]);

    chat().resumeQueue();
    await settle();
    expect(userTexts()).toEqual(["eins", "zwei"]);
  });

  it("holds the queue after an error", async () => {
    chat().queueMessage("zwei");
    calls[0].reject(new Error("kaputt"));
    await settle();

    expect(chat().error).toBeTruthy();
    expect(chat().isQueuePaused).toBe(true);
    expect(queue()).toEqual(["zwei"]);
  });

  it("waits for the open proposal and carries on once it is settled", async () => {
    chat().queueMessage("zwei");
    const open = [{ editorProposal: true }];
    staged.changes = open;
    await answer("A1");
    expect(queue()).toEqual(["zwei"]);

    staged.changes = [];
    staged.listener?.({ changes: [] }, { changes: open });
    await settle();
    expect(userTexts()).toEqual(["eins", "zwei"]);
  });

  it("stays with its chat and leaves the one on screen alone", async () => {
    const first = chat().activeSessionId;
    const other = { ...chat().sessions[0], id: "other", messages: [] };
    useChatStore.setState((state) => ({ sessions: [...state.sessions, other] }));
    chat().queueMessage("zwei");
    chat().openSession("other");
    await answer("A1");

    expect(userTexts(first)).toEqual(["eins", "zwei"]);
    expect(userTexts("other")).toEqual([]);
    expect(chat().activeSessionId).toBe("other");
  });

  it("keeps the selection and pictures from when it was queued", async () => {
    const picture = { id: "p1", name: "a.png", base64: "AAA", mimeType: "image/png" };
    useChatStore.setState({ attachedImages: [picture], editorSelection: "damals" });
    chat().queueMessage("zwei");
    expect(chat().attachedImages).toEqual([]);

    chat().setEditorSelection("jetzt");
    await answer("A1");

    const messages = chat().sessions[0].messages;
    expect(messages[messages.length - 1]).toMatchObject({
      selection: "damals",
      attachedImageIds: ["p1"]
    });
    expect(chat().sentImages.p1).toEqual(picture);
  });

  it("does not send a file that was detached while the message waited", async () => {
    const file = { id: "f1", name: "a.md", path: "", content: "geheim", truncated: false };
    useChatStore.setState({ attachedFiles: [file] });
    chat().queueMessage("zwei");
    chat().removeAttachedFile("f1");
    await answer("A1");

    expect(JSON.stringify(streamAiChatStep.mock.calls[1][1])).not.toContain("geheim");
  });

  it("waits while the next message is being edited", async () => {
    chat().queueMessage("zwei");
    const { id } = chat().queuedMessages[0];
    chat().setEditingQueuedMessage(id);
    await answer("A1");
    expect(queue()).toEqual(["zwei"]);

    chat().updateQueuedMessage(id, "zwei neu");
    chat().setEditingQueuedMessage(null);
    await settle();
    expect(userTexts()).toEqual(["eins", "zwei neu"]);
  });

  it("drops the queue of a deleted chat", async () => {
    chat().queueMessage("zwei");
    chat().deleteSession(chat().activeSessionId ?? "");
    await answer("A1");

    expect(queue()).toEqual([]);
    expect(streamAiChatStep).toHaveBeenCalledTimes(1);
  });
});
