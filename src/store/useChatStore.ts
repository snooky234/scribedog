import { create } from "zustand";

import i18n from "@/i18n";
import {
  DEFAULT_CHAT_ASSISTANT_INSTRUCTION,
  EDITING_TOOL_NAMES,
  FLAG_SUGGESTION_TOOL_NAME,
  IMAGE_UNSUPPORTED_TOOL_RESULT,
  PLAN_TOOL_NAMES,
  probeModelLoadState,
  REMINDER_WRITE_TOOL_NAMES,
  STAGING_TOOL_NAMES,
  streamAiChatStep,
  stripChatImages,
  withFirstSignOfLife,
  type AiChatMessage,
  type ChatUserAction,
  type VaultSourceRef
} from "@/lib/aiClient";
import {
  beginChatTurn,
  executeTool,
  pendingProposalTurnNote,
  proposeComposedText,
  type ToolResult
} from "@/lib/chat/agentTools";
import {
  parsePlanToolSteps,
  planTask,
  reviewPlan,
  stepContext,
  stepOutcome,
  toolEffect,
  type PlanStep,
  type StepEffect
} from "@/lib/chat/agentPlan";
import { resolveAgentScope } from "@/lib/chat/agentScope";
import { setAgentCapabilities, setAgentTurnContext } from "@/lib/chat/vaultFileTools";
import { deleteCheckpointsForSessions, pruneCheckpointsToSessions } from "@/lib/chat/checkpoints";
import { getRelativeDisplayPath } from "@/lib/fileSystem";
import { normalizeVaultPath } from "@/lib/chat/vaultStaging";
import { useAppStore } from "@/store/useAppStore";
import { useStagedChangesStore } from "@/store/useStagedChangesStore";
import {
  inlineAttachedFiles,
  MAX_ATTACHED_FILES,
  type AttachedChatFile
} from "@/lib/chat/attachedFiles";
import { isKnowledgeBaseReady } from "@/lib/ragSearch";
import { resolveUnflaggedReply } from "@/lib/chat/pendingSuggestion";
import { selectMessagesForModel } from "@/lib/chat/contextWindow";
import {
  attachImageData,
  inlineAttachedImages,
  MAX_ATTACHED_IMAGES_PER_MESSAGE,
  sliceKeepingImages,
  type AttachedChatImage
} from "@/lib/chat/imageAttachments";
import { nextQueuedMessage, type QueuedMessage } from "@/lib/chat/messageQueue";
import { clampSelection, inlineSelectionContext } from "@/lib/chat/selectionContext";
import {
  MAX_SESSIONS,
  orderAndCapSessions,
  readSessions,
  writeSessions,
  type ChatSession
} from "@/lib/chatSessions";
import { describeAiError } from "@/lib/localEndpointHint";
import { useAiSettingsStore, type AiSettings } from "@/store/useAiSettingsStore";
import { getSelectedAssistant, useAssistantsStore } from "@/store/useAssistantsStore";

type ChatView = "chat" | "overview";

type ChatState = {
  isOpen: boolean;
  view: ChatView;
  activeSessionId: string | null;
  sessions: ChatSession[];
  // The vault whose sessions are currently loaded; null when no folder is open
  // (chat still works, just without persistence).
  loadedFolderPath: string | null;
  // Live view of the in-flight assistant turn (never persisted).
  isStreaming: boolean;
  // Which session the in-flight turn belongs to — *not* necessarily the active
  // one: the user can go back to the overview and open an older chat while an
  // answer is still coming in. Everything that renders "working…" has to
  // compare against this rather than against isStreaming alone, or the
  // indicator follows the navigation instead of staying with its turn.
  streamingSessionId: string | null;
  streamingText: string;
  streamingThinking: string;
  // What the agent is busy with right now, as the wire name of the tool it is
  // calling (see TOOL_ACTIVITY_KEYS in ChatPanel for the wording each maps to),
  // one of the app's own names below, or null once reasoning or text is on
  // screen and says it itself. Every value stands for something that has
  // happened; while nothing has, it is one of the two waiting ones.
  streamingActivity: string | null;
  // When the current wait for the model began, for the seconds shown with it.
  waitingSince: number | null;
  // The session whose reply is still being judged (see resolveUnflaggedReply),
  // null when nothing is. On a local model that second request takes tens of
  // seconds, and without a sign of it the proposal appears out of nowhere long
  // after the turn looked done — or the user retries, thinking it failed. Keyed
  // by session rather than a plain flag, so the line shows up in the chat it
  // belongs to and not in whichever one the user navigated to meanwhile.
  checkingReplySessionId: string | null;
  error: string | null;
  // The passage currently selected in the editor, mirrored here by the editor on
  // every selection change: the composer shows it as a chip, and the next turn
  // carries it as context. Empty when nothing is selected, when the user
  // detached it from the chip, or when no document is open.
  editorSelection: string;
  // Whether the agent may look things up in the knowledge base *in this chat*.
  // Deliberately session state rather than a stored setting: the durable
  // consent gate is the "Wissensbasis aktivieren" checkbox plus the folder
  // selection, and this only lets the user keep a single conversation out of
  // their notes without having to go and revoke that consent.
  useKnowledgeBase: boolean;
  // Files the user dragged onto the panel. They belong to the current chat, not
  // to the vault, and outrank the knowledge base — see
  // src/lib/chat/attachedFiles.ts. Never persisted: the content would be
  // written into chat-sessions.json once per turn, and the turn itself already
  // records which files it was asked with.
  attachedFiles: AttachedChatFile[];
  // Images waiting in the composer for the next message. Unlike attachedFiles
  // they leave with it: a picture belongs to the question it was sent with, and
  // the next one may be about another picture or none.
  attachedImages: AttachedChatImage[];
  // The images of every message sent since the app started, by id. Never
  // persisted: a picture is megabytes of base64 that would end up in
  // chat-sessions.json — see src/lib/chat/imageAttachments.ts.
  sentImages: Record<string, AttachedChatImage>;
  // Messages written while a turn was running, oldest first, across all chats:
  // only one turn runs at a time. Never persisted (see messageQueue.ts).
  queuedMessages: QueuedMessage[];
  // Set when the user stops a turn or one fails: carrying on with the next
  // message would make "stop" look broken, and run the whole queue into an
  // endpoint that does not answer. Never set on an empty queue.
  isQueuePaused: boolean;
  // The message the user is rewriting in the queue; it must not be sent
  // underneath them.
  editingQueuedId: string | null;
  // The message picked to be answered now, while the turn it replaces is still
  // winding down.
  forcedQueuedId: string | null;

  setUseKnowledgeBase: (value: boolean) => void;
  // Answers with how many of the offered files were actually taken on, so the
  // panel can tell the user when the limit swallowed the rest.
  attachFiles: (files: AttachedChatFile[]) => number;
  removeAttachedFile: (id: string) => void;
  // Same contract as attachFiles: the count is what lets the panel distinguish
  // "already attached" from "the limit is full".
  attachImages: (images: AttachedChatImage[]) => number;
  removeAttachedImage: (id: string) => void;
  setEditorSelection: (text: string) => void;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  showOverview: () => void;
  openSession: (id: string) => void;
  newSession: () => void;
  deleteSession: (id: string) => void;
  setFolder: (folderPath: string | null) => Promise<void>;
  // `action` marks a turn a chat button generated (its content is a long
  // instruction the user never typed) so the transcript can show the action
  // instead of that text.
  // `queued` is the queue's own way in: such a turn goes to the chat it was
  // written in, with the context it was written with, and leaves the composer
  // and the view alone.
  sendMessage: (text: string, action?: ChatUserAction, queued?: QueuedMessage) => Promise<void>;
  cancel: () => void;
  // Answers whether the message was taken on. It is not when there is no chat
  // on screen it could belong to.
  queueMessage: (text: string) => boolean;
  // Stops the running turn, if there is one, and answers this message next.
  sendQueuedNow: (id: string) => void;
  updateQueuedMessage: (id: string, text: string) => void;
  removeQueuedMessage: (id: string) => void;
  setEditingQueuedMessage: (id: string | null) => void;
  resumeQueue: () => void;
};

// A single in-flight request at a time (guarded by isStreaming). Kept out of
// the store so the non-serializable controller never triggers a re-render.
let activeAbortController: AbortController | null = null;

// The "nothing is being answered" half of the state, reset as one wherever a
// turn ends or the panel moves to another chat: spread over half a dozen call
// sites, a field forgotten in one of them is a live indicator left on screen
// for a turn that finished.
const IDLE_STREAM_VIEW: {
  streamingSessionId: string | null;
  streamingText: string;
  streamingThinking: string;
  streamingActivity: string | null;
  waitingSince: number | null;
} = {
  streamingSessionId: null,
  streamingText: "",
  streamingThinking: "",
  streamingActivity: null,
  waitingSince: null
};

const EMPTY_QUEUE: Pick<
  ChatState,
  "queuedMessages" | "isQueuePaused" | "editingQueuedId" | "forcedQueuedId"
> = {
  queuedMessages: [],
  isQueuePaused: false,
  editingQueuedId: null,
  forcedQueuedId: null
};

// Files the user has detached since the app started. A queued message keeps its
// own copy of the attachments, and detaching one has to reach that copy too.
const detachedFileIds = new Set<string>();

/** Takes messages out of the queue, along with any state that refers to them. */
function withoutQueued(
  state: ChatState,
  isRemoved: (message: QueuedMessage) => boolean
): typeof EMPTY_QUEUE {
  const queuedMessages = state.queuedMessages.filter((message) => !isRemoved(message));
  const keepId = (id: string | null) =>
    queuedMessages.some((message) => message.id === id) ? id : null;

  return {
    queuedMessages,
    isQueuePaused: state.isQueuePaused && queuedMessages.length > 0,
    editingQueuedId: keepId(state.editingQueuedId),
    forcedQueuedId: keepId(state.forcedQueuedId)
  };
}

function hasOpenProposal(): boolean {
  return useStagedChangesStore.getState().changes.some((change) => change.editorProposal);
}

/**
 * Sends the next queued message if nothing speaks against it. Called wherever
 * one of the reasons to wait may have gone away; calling it too often is
 * harmless.
 */
function pumpQueue(): void {
  const state = useChatStore.getState();

  if (state.queuedMessages.length === 0) {
    return;
  }

  const next = nextQueuedMessage(state.queuedMessages, {
    isStreaming: state.isStreaming,
    isCheckingReply: state.checkingReplySessionId !== null,
    isPaused: state.isQueuePaused,
    hasOpenProposal: hasOpenProposal(),
    editingId: state.editingQueuedId,
    forcedId: state.forcedQueuedId
  });

  if (!next) {
    return;
  }

  // Its chat can be gone without having been deleted: the oldest ones drop out
  // once there are too many.
  if (!state.sessions.some((session) => session.id === next.sessionId)) {
    useChatStore.setState(withoutQueued(state, (message) => message.sessionId === next.sessionId));
    pumpQueue();
    return;
  }

  void state.sendMessage(next.text, undefined, next);
}

// Tokens arrive faster than a panel needs to repaint, and every store write
// re-renders the whole transcript and re-runs its scroll effect. Collecting
// them into one write per interval reads as continuous typing all the same.
const STREAM_FLUSH_MS = 60;

// How many characters of a step's closing reply become the one-sentence result
// carried into the next step (see agentCompactContext).
const STEP_RESULT_CHARS = 240;

// The activity line is keyed by tool name; the app's own planning calls are not
// tools, so they get names of their own (see TOOL_ACTIVITY_KEYS in ChatPanel).
// The planning call is sent for every request and mostly finds that no plan is
// needed, so "planning" is only said once steps are actually being written.
export const PLAN_CHECK_ACTIVITY = "__plan-check__";
export const PLANNING_ACTIVITY = "__planning__";
export const PLAN_REVIEW_ACTIVITY = "__plan-review__";

/** Whether the reasoning on screen belongs to one of those planning calls. */
export function isPlanCallActivity(activity: string | null): boolean {
  return activity === PLAN_CHECK_ACTIVITY || activity === PLANNING_ACTIVITY || activity === PLAN_REVIEW_ACTIVITY;
}

// The stretch between sending a request and its first chunk, named apart from
// everything after it: until a token arrives the model is not demonstrably
// working, and a local one may still be loading. "Loading" only when the
// server said so before the turn (probeModelLoadState), "waiting" otherwise.
export const MODEL_WAITING_ACTIVITY = "__waiting__";
export const MODEL_LOADING_ACTIVITY = "__loading__";

export function isModelWaitActivity(activity: string | null): boolean {
  return activity === MODEL_WAITING_ACTIVITY || activity === MODEL_LOADING_ACTIVITY;
}

// Endpoint/model combinations whose planning call came back unusable twice.
// Same mechanism as noVisionModels below: a model that cannot produce a plan
// will not start being able to mid-session, and paying for that extra call on
// every multi-step request is waste the user notices. Keyed by endpoint *and*
// model, so switching models is a fresh verdict.
const noPlanModels = new Set<string>();
const planFailureCounts = new Map<string, number>();

// Chats that have already been told the planning was switched off for their
// model — said once, not on every turn afterwards.
const planNoticeShown = new Set<string>();

// Endpoint/model combinations that have already rejected a request for carrying
// an image (see streamAiChatStep's retry). Remembered for the app's lifetime so
// the rejection is paid once, not once per turn: every later send skips the
// images outright and tells the model up front that it cannot see any. Keyed by
// endpoint *and* model — switching to a vision model is a different key, and
// pulling an mmproj into the same model only costs a restart to take effect.
const noVisionModels = new Set<string>();

function visionKey(settings: AiSettings): string {
  return `${settings.provider}|${settings.apiUrl}|${settings.model}`;
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// The auto-generated session title: the first line of the first prompt,
// collapsed and truncated. No extra LLM call in v1.
function deriveTitle(firstPrompt: string): string {
  const firstLine = firstPrompt.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  const collapsed = firstLine.replace(/\s+/g, " ");

  if (collapsed.length <= 60) {
    return collapsed;
  }

  return `${collapsed.slice(0, 57).trimEnd()}…`;
}

/**
 * Puts the open-review note on the newest user turn of the outgoing payload.
 *
 * Not stored in the session: it describes what the editor looks like right now,
 * not something the user said, and a note frozen into the history would still
 * claim a review is open long after it was settled. Appended after trimming so
 * it cannot be cut, and rebuilt on every iteration — once this turn accepts or
 * discards the proposals, the note is simply gone from the next request.
 */
function withPendingProposalNote(messages: AiChatMessage[]): AiChatMessage[] {
  const note = pendingProposalTurnNote();

  if (!note) {
    return messages;
  }

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];

    if (message.role !== "user") {
      continue;
    }

    const withNote = [...messages];
    withNote[i] = { ...message, content: `${message.content}\n\n${note}` };

    return withNote;
  }

  return messages;
}

/**
 * "image.png" → "image 2.png", counting up until the name is free. Only ever
 * used on an attachment whose name already clashes, so an ordinary file keeps
 * the name it was dropped with.
 */
function nextFreeName(name: string, existing: readonly { name: string }[]): string {
  const taken = new Set(existing.map((entry) => entry.name.toLowerCase()));
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";

  for (let index = 2; index < 100; index += 1) {
    const candidate = `${stem} ${index}${extension}`;

    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return name;
}

/** Drops the payloads no remaining session refers to. */
function keepReferencedImages(
  images: Record<string, AttachedChatImage>,
  sessions: ChatSession[]
): Record<string, AttachedChatImage> {
  const referenced = new Set(
    sessions.flatMap((session) =>
      session.messages.flatMap((message) =>
        message.role === "user" ? message.attachedImageIds ?? [] : []
      )
    )
  );

  return Object.fromEntries(Object.entries(images).filter(([id]) => referenced.has(id)));
}

function persist(state: ChatState): void {
  if (!state.loadedFolderPath) {
    return;
  }

  void writeSessions(state.loadedFolderPath, state.sessions).catch(() => undefined);

  // Only once the FIFO cap can actually be biting: orderAndCapSessions drops
  // the oldest sessions on write, and their checkpoint blobs would otherwise
  // stay behind as orphans nothing can ever reach again.
  if (state.sessions.length >= MAX_SESSIONS) {
    void pruneCheckpointsToSessions(
      state.loadedFolderPath,
      orderAndCapSessions(state.sessions).map((session) => session.id)
    )
      .then(() => useStagedChangesStore.getState().refreshCheckpoints())
      .catch(() => undefined);
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  isOpen: false,
  view: "chat",
  activeSessionId: null,
  sessions: [],
  loadedFolderPath: null,
  isStreaming: false,
  ...IDLE_STREAM_VIEW,
  checkingReplySessionId: null,
  error: null,
  editorSelection: "",
  useKnowledgeBase: true,
  attachedFiles: [],
  attachedImages: [],
  sentImages: {},
  ...EMPTY_QUEUE,

  setUseKnowledgeBase: (value) => set({ useKnowledgeBase: value }),

  attachFiles: (files) => {
    const current = get().attachedFiles;
    // The same note dropped twice is one attachment, not two copies of the same
    // text in the context. A file from the OS has no path to compare, so its
    // name has to do — two same-named files from different folders are rarer
    // than the same file dropped again.
    const seen = new Set(current.map((file) => (file.path || file.name).toLowerCase()));
    const added: AttachedChatFile[] = [];

    for (const file of files) {
      const key = (file.path || file.name).toLowerCase();

      if (seen.has(key) || current.length + added.length >= MAX_ATTACHED_FILES) {
        continue;
      }

      seen.add(key);
      added.push(file);
    }

    if (added.length > 0) {
      set({ attachedFiles: [...current, ...added] });
    }

    return added.length;
  },

  removeAttachedFile: (id) => {
    detachedFileIds.add(id);
    set((state) => ({ attachedFiles: state.attachedFiles.filter((file) => file.id !== id) }));
  },

  attachImages: (images) => {
    const current = get().attachedImages;
    // Compared by content, not by name: every screenshot pasted from the
    // clipboard is called "image.png", so a name comparison would take the
    // second one for a duplicate of the first and silently swallow it — which
    // made the whole feature look like it allowed a single picture. The encoded
    // payload is already in hand here, so it costs nothing to be exact.
    const seen = new Set(current.map((image) => image.base64));
    const added: AttachedChatImage[] = [];
    // Pictures already sent or queued in this chat count for the name as well,
    // since a follow-up may ask about both. Not the same picture sent again.
    const sent = [
      ...(getActiveSession(get())?.messages ?? [])
        .flatMap((message) => (message.role === "user" ? message.attachedImageIds ?? [] : []))
        .map((id) => get().sentImages[id])
        .filter((image): image is AttachedChatImage => Boolean(image)),
      ...get()
        .queuedMessages.filter((message) => message.sessionId === get().activeSessionId)
        .flatMap((message) => message.images)
    ];

    for (const image of images) {
      if (seen.has(image.base64) || current.length + added.length >= MAX_ATTACHED_IMAGES_PER_MESSAGE) {
        continue;
      }

      seen.add(image.base64);
      // Clipboard screenshots all arrive as "image.png", and the name is what
      // the chip shows AND what the model is told the picture is called (see
      // buildImageAttachmentNote). Two attachments the user cannot tell apart —
      // and cannot refer to in a question — are worse than a numbered name.
      const others = [...sent.filter((entry) => entry.base64 !== image.base64), ...current, ...added];
      const clashes = others.some(
        (existing) => existing.name.toLowerCase() === image.name.toLowerCase()
      );

      added.push(clashes ? { ...image, name: nextFreeName(image.name, others) } : image);
    }

    if (added.length > 0) {
      set({ attachedImages: [...current, ...added] });
    }

    return added.length;
  },

  removeAttachedImage: (id) =>
    set((state) => ({ attachedImages: state.attachedImages.filter((image) => image.id !== id) })),

  // Pushed on every editor selection change, so the no-op case (typing, with
  // nothing selected before or after) must not re-render the panel.
  setEditorSelection: (text) => {
    if (get().editorSelection !== text) {
      set({ editorSelection: text });
    }
  },
  openPanel: () => {
    // Always open onto a fresh chat (VS Code style) — the past sessions show up
    // as a list inside the empty chat and disappear once the user starts
    // typing. Exception: an in-flight answer keeps its session open, otherwise
    // the running turn would stream into a chat nobody can see. So does a
    // queue that is waiting for the user, for the same reason.
    if (get().isStreaming || get().queuedMessages.length > 0) {
      set({ isOpen: true, view: "chat", error: null });
      return;
    }

    set({
      isOpen: true,
      view: "chat",
      activeSessionId: null,
      ...IDLE_STREAM_VIEW,
      error: null,
      // The attachments belong to the chat they were dropped into; a fresh one
      // starts without them (same reasoning everywhere the session changes
      // below).
      attachedFiles: [],
      attachedImages: []
    });
  },
  closePanel: () => set({ isOpen: false }),
  togglePanel: () => {
    if (get().isOpen) {
      set({ isOpen: false });
    } else {
      get().openPanel();
    }
  },
  showOverview: () => set({ view: "overview", error: null }),
  openSession: (id) =>
    set({
      activeSessionId: id,
      view: "chat",
      error: null,
      attachedFiles: [],
      attachedImages: []
    }),
  newSession: () => {
    get().cancel();
    set({
      activeSessionId: null,
      view: "chat",
      ...IDLE_STREAM_VIEW,
      error: null,
      attachedFiles: [],
      attachedImages: []
    });
  },
  deleteSession: (id) => {
    set((state) => {
      const sessions = state.sessions.filter((session) => session.id !== id);
      const activeSessionId = state.activeSessionId === id ? null : state.activeSessionId;

      return {
        sessions,
        activeSessionId,
        sentImages: keepReferencedImages(state.sentImages, sessions),
        ...withoutQueued(state, (message) => message.sessionId === id)
      };
    });
    persist(get());

    // The undo checkpoints belong to the conversation that produced them —
    // otherwise their full-text blobs pile up in `.scribedog/` for a chat that
    // no longer exists, with nothing left to hang an undo button on.
    const folderPath = get().loadedFolderPath;

    if (folderPath) {
      void deleteCheckpointsForSessions(folderPath, [id])
        .then(() => useStagedChangesStore.getState().refreshCheckpoints())
        .catch(() => undefined);
    }
  },
  setFolder: async (folderPath) => {
    if (folderPath === get().loadedFolderPath) {
      return;
    }

    get().cancel();

    if (!folderPath) {
      set({
        loadedFolderPath: null,
        sessions: [],
        activeSessionId: null,
        view: "chat",
        ...IDLE_STREAM_VIEW,
        error: null,
        attachedFiles: [],
        attachedImages: [],
        sentImages: {},
        ...EMPTY_QUEUE
      });
      return;
    }

    const sessions = await readSessions(folderPath);

    set({
      loadedFolderPath: folderPath,
      sessions,
      activeSessionId: null,
      view: "chat",
      ...IDLE_STREAM_VIEW,
      error: null,
      attachedFiles: [],
      attachedImages: [],
      sentImages: {},
      ...EMPTY_QUEUE
    });
  },
  sendMessage: async (text, action, queued) => {
    const content = text.trim();

    if (!content || get().isStreaming) {
      return;
    }

    // Snapshot the review the user is answering into: this message may accept
    // it, reject it, or ignore it, and the agent has to react differently to
    // each (see beginChatTurn).
    beginChatTurn();

    const aiSettings = useAiSettingsStore.getState().settings;
    const assistant = getSelectedAssistant(useAssistantsStore.getState());

    const now = Date.now();

    // Only a turn the user actually typed picks up the selection: an action
    // turn's content is a generated instruction about an answer, not about the
    // passage that happens to be selected.
    const selection = queued
      ? queued.selection
      : action
        ? ""
        : clampSelection(get().editorSelection);

    // Only the names of the files travel with the turn: what the model gets to
    // read is assembled per request from the live attachment list, so detaching
    // a file takes effect immediately instead of being frozen into the history.
    const currentQueuedFiles = () =>
      (queued?.files ?? []).filter((file) => !detachedFileIds.has(file.id));
    const attachedAtSend = queued ? currentQueuedFiles() : get().attachedFiles;
    const attachedFileNames = attachedAtSend.map((file) => file.path || file.name);
    // Images move out of the composer and onto the message. An action turn was
    // not written by the user, so it leaves what is waiting there alone.
    const images = queued ? queued.images : action ? [] : get().attachedImages;

    const userMessage: AiChatMessage = {
      role: "user",
      content,
      ...(action ? { action } : {}),
      ...(selection ? { selection } : {}),
      ...(attachedFileNames.length > 0 ? { attachedFileNames } : {}),
      ...(images.length > 0
        ? {
            attachedImageNames: images.map((image) => image.name),
            attachedImageIds: images.map((image) => image.id)
          }
        : {})
    };

    // Resolve the target session, creating one on the first message.
    const targetSessionId = queued ? queued.sessionId : get().activeSessionId;
    const existing = targetSessionId
      ? get().sessions.find((session) => session.id === targetSessionId) ?? null
      : null;

    // A new turn starts without the previous turn's task list: leaving it would
    // show a finished (or half-run) plan above an answer it has nothing to do
    // with, and the outer loop below would have to guess which of the two it is.
    const session: ChatSession = existing
      ? { ...existing, messages: [...existing.messages, userMessage], plan: undefined, updatedAt: now }
      : {
          id: createId(),
          title: deriveTitle(content),
          createdAt: now,
          updatedAt: now,
          assistantId: assistant.id,
          messages: [userMessage]
        };

    set((state) => {
      const sessions = existing
        ? state.sessions.map((entry) => (entry.id === session.id ? session : entry))
        : orderAndCapSessions([session, ...state.sessions]);

      return {
        sessions,
        // A queued turn starts by itself, so it must not pull the user out of
        // the chat they have moved on to.
        ...(queued
          ? withoutQueued(state, (message) => message.id === queued.id)
          : { activeSessionId: session.id, view: "chat" as const }),
        isStreaming: true,
        ...IDLE_STREAM_VIEW,
        streamingSessionId: session.id,
        streamingActivity: MODEL_WAITING_ACTIVITY,
        waitingSince: now,
        error: null,
        ...(images.length > 0 && !queued ? { attachedImages: [] } : {}),
        sentImages: keepReferencedImages(
          { ...state.sentImages, ...Object.fromEntries(images.map((image) => [image.id, image])) },
          sessions
        )
      };
    });

    // The attached files and the knowledge-base switch are re-read on every
    // step below, so detaching a file or switching the lookup off takes effect
    // from the next step on. That only makes sense while this turn's chat is
    // the one on screen: opening another session clears the attachments (they
    // belong to the chat they were dropped into) and carries its own lookup
    // preference, which would silently strip the running request. Once the user
    // has navigated away, the turn keeps what it was sent with.
    // A queued turn always goes by the files it was queued with, less the ones
    // detached since.
    const useKnowledgeBaseAtSend = queued ? queued.useKnowledgeBase : get().useKnowledgeBase;
    const isOnScreen = () => get().activeSessionId === session.id;
    const currentAttachedFiles = () =>
      queued ? currentQueuedFiles() : isOnScreen() ? get().attachedFiles : attachedAtSend;
    const currentUseKnowledgeBase = () =>
      isOnScreen() ? get().useKnowledgeBase : useKnowledgeBaseAtSend;

    // Budget estimate: the real system prompt adds boilerplate, but chars/4 is
    // already heuristic — the assistant instruction is the part that actually
    // moves the budget. No document context in the system prompt: the agent
    // reads the document itself via get_document (see buildChatSystemPrompt's
    // toolsEnabled branch). The selected passage is the one exception, and it
    // rides on the user turn where the window accounts for it like any other
    // content.
    const systemEstimate = assistant.instruction || DEFAULT_CHAT_ASSISTANT_INSTRUCTION;

    const abortController = new AbortController();
    activeAbortController = abortController;

    // Tokens land here first and reach the store in batches (see
    // STREAM_FLUSH_MS). Plain locals rather than store fields: what is on
    // screen and what has arrived since the last repaint are two different
    // things, and only the first belongs in a re-rendering state.
    let pendingText = "";
    let pendingThinking = "";
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushStream = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }

      if (!pendingText && !pendingThinking) {
        return;
      }

      const text = pendingText;
      const thinking = pendingThinking;
      pendingText = "";
      pendingThinking = "";

      set((state) => ({
        streamingText: state.streamingText + text,
        streamingThinking: state.streamingThinking + thinking,
        // What arrives is what ends the activity line: from here on the text,
        // or the reasoning, itself says what is happening.
        ...(text || isModelWaitActivity(state.streamingActivity) ? { streamingActivity: null } : {})
      }));
    };

    const scheduleFlush = () => {
      if (!flushTimer) {
        flushTimer = setTimeout(flushStream, STREAM_FLUSH_MS);
      }
    };

    // Between two steps the live view has to go: the text just streamed is
    // about to be appended as a message, and leaving it would show it twice —
    // once as the finished bubble and once as the tail of a stream that ended.
    const clearStreamView = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
      }

      flushTimer = null;
      pendingText = "";
      pendingThinking = "";
      set({ streamingText: "", streamingThinking: "" });
    };

    const showThinking = (chunk: string) => {
      pendingThinking += chunk;
      scheduleFlush();
    };

    // Answers with the position the message landed at, so a later step can go
    // back and amend it (see markSuggestsEdit).
    const appendMessage = (message: AiChatMessage): number => {
      let index = -1;

      set((state) => ({
        sessions: state.sessions.map((entry) => {
          if (entry.id !== session.id) {
            return entry;
          }

          index = entry.messages.length;
          return { ...entry, messages: [...entry.messages, message], updatedAt: Date.now() };
        })
      }));

      return index;
    };

    // Records on an assistant message, after the fact, what became of its text:
    // the "apply to document" button, or the note that it was proposed into the
    // document. Addressed by position rather than "the last message": the
    // follow-up question runs with the turn already finished, so the user may
    // have sent the next one meanwhile.
    const markReplyOutcome = (index: number, outcome: { suggestsEdit: true } | { proposedEdit: true }) => {
      set((state) => ({
        sessions: state.sessions.map((entry) =>
          entry.id === session.id
            ? {
                ...entry,
                messages: entry.messages.map((message, at) =>
                  at === index && message.role === "assistant" ? { ...message, ...outcome } : message
                )
              }
            : entry
        )
      }));
    };

    // The turn's task list, kept on the session: the chat renders it live, and
    // it survives a reload the way the transcript does.
    const setPlan = (plan: PlanStep[] | undefined) => {
      set((state) => ({
        sessions: state.sessions.map((entry) =>
          entry.id === session.id ? { ...entry, plan, updatedAt: Date.now() } : entry
        )
      }));
    };

    const readPlan = (): PlanStep[] =>
      get().sessions.find((entry) => entry.id === session.id)?.plan ?? [];

    // The agent's capabilities for this turn. Read once, unlike the knowledge
    // base toggle: these are settings in a dialog, not something the user flips
    // while an answer is coming in.
    //
    // A chat-only assistant (Assistant.toolAccess "none") narrows them to
    // nothing, a read-only one ("read") to the tools that change nothing. Both
    // only ever subtract: agentFileAccess stays the user's consent gate for the
    // vault, and an assistant cannot hand itself an access the settings
    // withhold — which is what keeps an imported or shared persona from being
    // a way around that gate.
    const toolsDisabled = assistant.toolAccess === "none";
    const readOnly = assistant.toolAccess === "read";
    // The assistant's reach, resolved once against the note open now: "folder"
    // becomes that folder note's subtree, or just the note itself when it is an
    // ordinary note. Fixed for the turn, so opening another note while the
    // answer comes in does not move the boundary (see agentScope.ts).
    const turnStart = useAppStore.getState();
    const scope = resolveAgentScope(
      assistant.noteScope,
      turnStart.folderPath && turnStart.selectedFilePath
        ? getRelativeDisplayPath(turnStart.folderPath, turnStart.selectedFilePath)
        : null
    );
    // Limited to the open note, the assistant gets no file tool at all: the open
    // note has its own tools, and the file tools refuse exactly that one.
    const openNoteOnly = scope.kind === "open";
    const fileAccessConsented = aiSettings.agentFileAccess && !toolsDisabled;
    const fileAccessEnabled = fileAccessConsented && !openNoteOnly;
    // The same switches, enforced a second time where the tools run: a tool
    // name resolved through an alias must not slip past the consent gate that
    // "the model was never offered this tool" normally provides.
    const remindersEnabled = aiSettings.agentReminders && !toolsDisabled;
    setAgentCapabilities({
      fileAccess: fileAccessConsented,
      allowDelete: aiSettings.agentAllowDelete,
      reminders: remindersEnabled,
      write: !toolsDisabled && !readOnly,
      scope
    });
    // A plan is a list of work to carry out, and a read-only turn carries out
    // nothing: it reads and answers. The planner would also plan steps that
    // change notes, each of which then ends as a failed step.
    const planToolsEnabled = aiSettings.agentPlanning === "model" && !toolsDisabled && !readOnly;
    const maxIterations = aiSettings.agentMaxIterations;
    const maxPlanSteps = aiSettings.agentMaxPlanSteps;
    const modelKey = visionKey(aiSettings);

    // A proposal for the OPEN document is a widget in the editor, not a staged
    // entry — this registers the marker that makes the paw in the tree and the
    // chat's pending-changes card aware of it (see markEditorProposal).
    const markOpenDocumentProposal = (messageIndex: number) => {
      const { folderPath, selectedFilePath } = useAppStore.getState();

      if (folderPath && selectedFilePath) {
        useStagedChangesStore
          .getState()
          .markEditorProposal(
            normalizeVaultPath(getRelativeDisplayPath(folderPath, selectedFilePath)),
            session.id,
            messageIndex
          );
      }
    };

    try {
      // Whether this turn has already given the user something to accept —
      // either in the editor or as a staged file change. If it has, the reply
      // needs no "apply" button: the review widget (or the paw) is the
      // affordance.
      let turnProposedEdit = false;
      // Set when the turn ended on a plain text reply that the model did not
      // flag: the one case where it never got the chance to (see
      // detectPendingSuggestion). Resolved once the turn is otherwise finished.
      // A holder rather than a plain `let`: it is assigned inside runToolLoop,
      // and TypeScript does not track assignments across a closure boundary —
      // read back directly it would narrow to `null` at every use site.
      const unflaggedReply: { value: { index: number; text: string } | null } = { value: null };
      // Notes the knowledge base tools surfaced during this turn, deduplicated.
      // Collected across all steps: the model typically searches in one step
      // and reads in the next, and both are sources of the eventual answer.
      const turnSources: VaultSourceRef[] = [];
      // Whether this model has been found to reject requests carrying an image.
      // Starts true when an earlier turn already ran into it, and is set the
      // moment a step only came back after its images were dropped.
      let noVision = noVisionModels.has(modelKey);
      // Said after the turn rather than in the middle of it: an assistant
      // bubble about a setting, appended between two working steps, is a turn
      // the model then has to read back as part of its own history.
      let planDisabledNotice = false;
      // Whether the server reported the model as not loaded and no request has
      // got an answer since. Set from the probe below, before the first request.
      let modelLoading = false;
      // Marks a request as sent. A wait that is already running keeps its
      // start, so the seconds count from when the user began to wait.
      const beginWait = () =>
        set((state) => ({
          streamingActivity: modelLoading ? MODEL_LOADING_ACTIVITY : MODEL_WAITING_ACTIVITY,
          waitingSince: isModelWaitActivity(state.streamingActivity) ? state.waitingSince : Date.now()
        }));
      // The model has answered: whatever comes next is a new wait, even when
      // the answer came without a single chunk to show for it.
      const endWait = () => {
        modelLoading = false;
        set({ waitingSince: Date.now() });
      };

      /**
       * The plan tools of the "model" mode. Handled here rather than in
       * executeTool because the list lives on the session: the model writes it,
       * the store owns it — which is also where agentMaxPlanSteps is enforced,
       * with the tool result saying so instead of silently swallowing steps.
       */
      const executePlanTool = (name: string, args: Record<string, unknown>): ToolResult => {
        if (name === "create_plan" || name === "update_plan") {
          const proposed = parsePlanToolSteps(args, maxPlanSteps);

          if (proposed.length === 0) {
            return {
              content: "Error: no usable steps given. Pass steps as [{title, instruction}, …]."
            };
          }

          // update_plan replaces only what is outstanding; anything already
          // settled stays exactly as it is.
          const settled =
            name === "update_plan" ? readPlan().filter((entry) => entry.status !== "pending") : [];
          const room = Math.max(1, maxPlanSteps - settled.length);
          const capped = proposed.slice(0, room);
          const next = [...settled.map((entry) => ({ ...entry })), ...capped];

          // The first outstanding step is the one being worked on from here.
          const running = next.findIndex((entry) => entry.status === "pending");

          if (running !== -1) {
            next[running] = { ...next[running], status: "running" };
          }

          setPlan(next);

          const cut =
            capped.length < proposed.length ? ` (cut to the limit of ${maxPlanSteps} steps in total)` : "";

          return {
            content:
              `OK: ${capped.length} step(s) recorded${cut}. The plan is not the work — start the first ` +
              "outstanding step now."
          };
        }

        const plan = readPlan();
        const index = plan.findIndex((entry) => entry.status === "running" || entry.status === "pending");

        if (index === -1) {
          return {
            content: "Error: no step is open. Call create_plan first if this request needs several steps."
          };
        }

        const result = typeof args.result === "string" ? args.result.trim() : "";
        const next = plan.map((entry, at) =>
          at === index
            ? { ...entry, status: "done" as const, ...(result ? { result } : {}) }
            : { ...entry }
        );
        const following = next.findIndex((entry) => entry.status === "pending");

        if (following !== -1) {
          next[following] = { ...next[following], status: "running" };
        }

        setPlan(next);

        return {
          content:
            following === -1
              ? `OK: step ${index + 1} closed. That was the last one — tell the user what you did.`
              : `OK: step ${index + 1} closed. ${
                  next.filter((entry) => entry.status === "pending").length + 1
                } step(s) left; start the next one now.`
        };
      };

      /**
       * One run of the tool loop: the model works until it answers without
       * calling a tool, or until the iteration cap stops it.
       *
       * `historyFrom` is where the request's history starts. 0 means the whole
       * conversation (the v2 behaviour, and what agentCompactContext: false
       * keeps). For a plan step with compact context it is that step's own
       * instruction message — which already carries the goal, the plan and one
       * sentence per finished step, so the window stays constant over ten steps
       * instead of growing with each one.
       *
       * Answers with the step's closing text, which becomes the plan step's
       * one-line result, and with what the run actually did — the second half is
       * what lets the caller tell a step that happened from one the model only
       * said had happened (see stepOutcome).
       */
      const runToolLoop = async (
        historyFrom: number
      ): Promise<{ text: string; effect: StepEffect }> => {
        let iterations = 0;
        let finalText = "";
        // Filled from tool results below, never from the model's own account of
        // the step: the whole point is that the two can disagree.
        const effect: StepEffect = { wrote: false, usedTool: false };

        while (iterations < maxIterations) {
          iterations += 1;

          // Re-read from the store each iteration rather than reusing an array
          // captured before the loop started: after each tool result the
          // session's message history has grown, and re-trimming against the
          // current history is what keeps the trimmed window valid (see
          // selectMessagesForModel's user-turn-start guarantee).
          const current = get().sessions.find((entry) => entry.id === session.id);

          if (!current) {
            break;
          }

          const { sentImages } = get();
          const history = sliceKeepingImages(current.messages, historyFrom, sentImages);

          const modelMessages = withPendingProposalNote(
            selectMessagesForModel(
              // Expanded before trimming: the selection and attachment notes
              // become part of the content and are charged against the budget
              // along with it. Re-read per iteration like the history itself, so
              // a file detached mid-turn is gone from the next step's request
              // (see currentAttachedFiles for the one case that does not hold).
              inlineAttachedImages(
                inlineAttachedFiles(
                  inlineSelectionContext(history),
                  currentAttachedFiles(),
                  aiSettings.contextLength
                ),
                sentImages
              ),
              systemEstimate,
              aiSettings.contextLength
            )
          );

          // A fresh step is a new request: until its first chunk the panel says
          // it is waiting for the model (or that the model is still loading).
          beginWait();

          const step = await streamAiChatStep(
            aiSettings,
            // The history only stores image paths; the payloads are read from
            // disk here, for this request only (see attachImageData).
            {
              // A model already known to have no vision gets the note in place of
              // the image right away — reading and encoding a payload it would
              // only reject again is wasted work on both sides.
              messages: noVision ? stripChatImages(modelMessages) : await attachImageData(modelMessages),
              assistantInstruction: assistant.instruction,
              // Re-read per step rather than captured before the loop: the user
              // can switch the knowledge base off mid-turn, and the next step
              // must not still be offered tools that read their notes (again
              // with the caveat in currentUseKnowledgeBase).
              // An assistant limited to the open note does not search the
              // others either; a folder-limited one searches its folder only,
              // which the tools enforce (see scopeFilter in agentTools.ts).
              vaultSearchEnabled:
                !toolsDisabled && !openNoteOnly && isKnowledgeBaseReady() && currentUseKnowledgeBase(),
              // Re-read per step like the knowledge base toggle: the user can
              // open or close a note while the turn is running, and the rules
              // about the passage tools have to describe the editor as it is
              // for THIS step (see NO_DOCUMENT_INSTRUCTION).
              documentOpen: Boolean(useAppStore.getState().selectedFilePath),
              fileAccessEnabled,
              scopeFolder: scope.kind === "folder" ? scope.folder : undefined,
              openNoteOnly: openNoteOnly && fileAccessConsented,
              deleteEnabled: aiSettings.agentAllowDelete,
              multiEditEnabled: aiSettings.agentMultiEdit,
              planToolsEnabled,
              remindersEnabled,
              toolsDisabled,
              readOnly
            },
            withFirstSignOfLife(
              {
                onText: (chunk) => {
                  pendingText += chunk;
                  scheduleFlush();
                },
                onThinking: showThinking,
                // Announced while the model is still writing the call's arguments,
                // which is the part of a tool step that takes the longest.
                onToolCall: (name) => {
                  flushStream();
                  set({ streamingActivity: name });
                }
              },
              // The line itself changes with the flush that brings the chunk
              // on screen, so there is no gap in which neither is there.
              () => {
                modelLoading = false;
              }
            ),
            abortController.signal
          );

          // An answer, even one that came through the non-streaming fallback
          // without a single chunk, means the model is in memory now.
          endWait();

          // Everything below appends the step's own text as a message; the live
          // copy has to be gone before it does.
          clearStreamView();

          // The step got through without its images: from here on the model is
          // told it has no vision rather than being handed one again.
          if (step.imagesDropped) {
            noVision = true;
            noVisionModels.add(modelKey);
          }

          if (step.toolCalls.length === 0) {
            const index = appendMessage({
              role: "assistant",
              content: step.text,
              ...(step.speed ? { speed: step.speed } : {}),
              ...(step.context ? { context: step.context } : {}),
              // The notes this turn actually looked at, listed under the answer.
              ...(turnSources.length > 0 ? { sources: turnSources } : {})
            });

            if (!turnProposedEdit && step.text.trim()) {
              unflaggedReply.value = { index, text: step.text };
            }

            return { text: step.text, effect };
          }

          const assistantIndex = appendMessage({
            role: "assistant",
            content: step.text,
            toolCalls: step.toolCalls,
            ...(step.context ? { context: step.context } : {}),
            ...(step.speed ? { speed: step.speed } : {}),
            // The model's own call is the signal; the button appears on the very
            // message whose text it flagged. Redundant next to a proposal it made
            // in the same turn, which rule 9 tells it not to do — but a model that
            // does both anyway must not produce two ways to apply one change.
            // Never for a read-only assistant: the tool refuses there, and the
            // button would ask that same assistant to change the note.
            ...(step.toolCalls.some((call) => call.name === FLAG_SUGGESTION_TOOL_NAME) &&
            !readOnly &&
            !turnProposedEdit &&
            !step.toolCalls.some(
              (call) =>
                EDITING_TOOL_NAMES.includes(call.name) ||
                STAGING_TOOL_NAMES.includes(call.name) ||
                REMINDER_WRITE_TOOL_NAMES.includes(call.name)
            )
              ? { suggestsEdit: true }
              : {})
          });

          if (step.text.trim()) {
            finalText = step.text;
          }

          if (
            step.toolCalls.some(
              (call) =>
                EDITING_TOOL_NAMES.includes(call.name) ||
                STAGING_TOOL_NAMES.includes(call.name) ||
                REMINDER_WRITE_TOOL_NAMES.includes(call.name)
            )
          ) {
            turnProposedEdit = true;
          }

          // Staged entries record which message proposed them, so the undo
          // button ends up on the turn that did the work.
          setAgentTurnContext(session.id, assistantIndex);

          const imagePaths: string[] = [];

          for (const call of step.toolCalls) {
            // Several calls in one step run one after the other, so the line
            // follows along rather than staying on the first of them.
            set({ streamingActivity: call.name });

            const result = PLAN_TOOL_NAMES.includes(call.name)
              ? executePlanTool(call.name, call.arguments)
              : await executeTool(call.name, call.arguments);
            // get_image resolved a picture the model cannot be shown: it is told
            // so where it asked, instead of being promised an image that the next
            // request would only be rejected for. The panel renders this as the
            // failed-tool line, which is what actually happened.
            const missingVision = Boolean(result.imagePath) && noVision;

            appendMessage({
              role: "tool",
              toolCallId: call.id,
              toolName: call.name,
              content: missingVision ? IMAGE_UNSUPPORTED_TOOL_RESULT : result.content,
              // A missing vision model is not something the model can retry its
              // way out of, whatever the tool itself reported.
              ...(result.retryable && !missingVision ? { retryable: true } : {})
            });

            // What the step is judged by afterwards, accumulated over its calls.
            const added = toolEffect(call.name, result.content);

            effect.wrote ||= added.wrote;
            effect.usedTool ||= added.usedTool;

            // A proposal that was actually opened, not one the editor refused.
            if (EDITING_TOOL_NAMES.includes(call.name) && !result.content.startsWith("Error:")) {
              markOpenDocumentProposal(assistantIndex);
            }

            if (result.imagePath && !missingVision && !imagePaths.includes(result.imagePath)) {
              imagePaths.push(result.imagePath);
            }

            for (const source of result.sources ?? []) {
              // A note read after being found appears in both tool results; the
              // more precise entry (the one naming a section) wins, so the source
              // list points at the passage rather than at the whole file.
              const existing = turnSources.findIndex((entry) => entry.path === source.path);

              if (existing === -1) {
                turnSources.push(source);
              } else if (source.headingPath && !turnSources[existing].headingPath) {
                turnSources[existing] = source;
              }
            }
          }

          // A tool result is plain text on every provider bar Anthropic, so an
          // image get_image resolved cannot travel back inside it. It becomes one
          // user turn after all tool results instead — the shape every provider
          // family accepts images in. Collected across the turn's calls so two
          // get_image calls stay a single turn (Anthropic rejects two
          // consecutive user turns). Model-facing text, like the tool results
          // themselves; the chat UI does not render this turn.
          if (imagePaths.length > 0) {
            const isSingle = imagePaths.length === 1;

            appendMessage({
              role: "user",
              content:
                `Here ${isSingle ? "is the image" : "are the images"} you requested ` +
                `(${imagePaths.join(", ")}). Look at ${isSingle ? "it" : "them"} and answer my question.`,
              imagePaths
            });
          }

          // Flagging a suggestion ends the turn: the flag says the reply the model
          // just wrote is what the user acts on, so another step would only append
          // a second bubble restating it — and the "apply" button hangs on the
          // flagged message, not on that restatement. The tool result is still
          // appended above (a tool_calls turn without one is an invalid history on
          // OpenAI and Anthropic alike), the loop just stops here.
          if (step.toolCalls.every((call) => call.name === FLAG_SUGGESTION_TOOL_NAME)) {
            break;
          }

          if (iterations >= maxIterations) {
            appendMessage({ role: "assistant", content: i18n.t("chat.agentStopped") });
          }
        }

        return { text: finalText, effect };
      };

      // Asked once, before the turn's first request: only a local server can
      // say whether the model is still on disk, and after the first answer it
      // no longer is. Cloud providers and Jan answer "unknown" without a call.
      modelLoading = (await probeModelLoadState(aiSettings, abortController.signal)) === "not-loaded";

      // --- Planning ---------------------------------------------------------
      //
      // Only in "auto" mode, and never for an action turn: those carry a
      // generated instruction about one answer, which is a single piece of work
      // by construction.
      let plan: PlanStep[] | null = null;

      // A chat-only assistant plans nothing either: a plan is a list of work to
      // be carried out with tools, and this turn has none. Nor does a read-only
      // one (see planToolsEnabled).
      if (
        aiSettings.agentPlanning === "auto" &&
        !toolsDisabled &&
        !readOnly &&
        !action &&
        !noPlanModels.has(modelKey)
      ) {
        beginWait();

        const outcome = await planTask(
          aiSettings,
          content,
          {
            maxSteps: maxPlanSteps,
            fileAccess: fileAccessEnabled,
            allowDelete: aiSettings.agentAllowDelete
          },
          abortController.signal,
          {
            onAlive: () => {
              modelLoading = false;
              set({ streamingActivity: PLAN_CHECK_ACTIVITY });
            },
            onThinking: showThinking,
            onPlanning: () => set({ streamingActivity: PLANNING_ACTIVITY })
          }
        );

        // The reasoning was about the plan, not about the answer that follows.
        clearStreamView();

        if (outcome.kind === "unreachable") {
          throw outcome.error;
        }

        endWait();

        if (outcome.kind === "steps") {
          plan = outcome.steps;
          planFailureCounts.delete(modelKey);
        } else if (outcome.kind === "unusable") {
          // Same shape as the vision fallback: a model that cannot produce a
          // plan twice will not start being able to, and every further
          // multi-step request would pay for a call whose answer is thrown away.
          const failures = (planFailureCounts.get(modelKey) ?? 0) + 1;
          planFailureCounts.set(modelKey, failures);

          if (failures >= 2 && !noPlanModels.has(modelKey)) {
            noPlanModels.add(modelKey);
            planDisabledNotice = !planNoticeShown.has(modelKey);
            planNoticeShown.add(modelKey);
          }
        } else {
          planFailureCounts.delete(modelKey);
        }
      }

      if (plan && plan.length > 0) {
        setPlan(plan);

        for (let index = 0; index < readPlan().length; index += 1) {
          if (abortController.signal.aborted) {
            break;
          }

          setPlan(
            readPlan().map((entry, at) => (at === index ? { ...entry, status: "running" } : entry))
          );

          // The step's instruction goes into the history as a hidden user turn:
          // it is model-facing text nobody wrote, so the transcript renders
          // nothing for it (see the "planStep" action) — the step list above the
          // answer is what shows the user where the agent is.
          const stepStart = appendMessage({
            role: "user",
            action: "planStep",
            content: stepContext(content, readPlan(), index)
          });

          const run = await runToolLoop(aiSettings.agentCompactContext ? stepStart : 0);
          const result = run.text.trim().replace(/\s+/g, " ").slice(0, STEP_RESULT_CHARS);

          // The step's status is read off what the loop actually did, not off
          // the fact that it came back. Marking every step done here is what let
          // a model skip half a request and still produce a list of ticks.
          setPlan(
            readPlan().map((entry, at) =>
              at === index
                ? { ...entry, status: stepOutcome(entry, run.effect), ...(result ? { result } : {}) }
                : entry
            )
          );

          if (abortController.signal.aborted) {
            break;
          }

          // The between-steps check: with what is known now, do the remaining
          // steps still fit? Skipped after the last one, where there is nothing
          // left to revise.
          if (readPlan().some((entry) => entry.status === "pending")) {
            beginWait();

            const review = await reviewPlan(
              aiSettings,
              content,
              readPlan(),
              maxPlanSteps,
              abortController.signal,
              {
                onAlive: () => set({ streamingActivity: PLAN_REVIEW_ACTIVITY }),
                onThinking: showThinking
              }
            );

            clearStreamView();
            endWait();

            if (!review.keep) {
              const settled = readPlan().filter((entry) => entry.status !== "pending");

              setPlan([...settled, ...review.steps].slice(0, maxPlanSteps));
              appendMessage({ role: "assistant", content: i18n.t("chat.planAdjusted") });
            }
          }
        }
      } else {
        await runToolLoop(0);
      }

      // What the turn is worth, said by the app rather than by the model. A
      // model that skipped a step routinely closes with "all done" anyway, and
      // the user only finds out that the notes were never written when they go
      // looking for them.
      //
      // The steps are named, not counted: "the notes were not created" is
      // something the user can act on, "1 of 3 steps failed" is not. The advice
      // is the one that demonstrably works on the models this happens to, one
      // piece of work per message.
      const unfinished = readPlan().filter((step) => step.status === "failed");

      if (unfinished.length > 0 && !abortController.signal.aborted) {
        appendMessage({
          role: "assistant",
          content: i18n.t("chat.planStepsUnfinished", {
            count: unfinished.length,
            titles: unfinished.map((step) => step.title).join(", ")
          })
        });
      }

      if (planDisabledNotice) {
        appendMessage({ role: "assistant", content: i18n.t("chat.planUnavailable") });
      }

      set({ isStreaming: false, ...IDLE_STREAM_VIEW, error: null });

      // Deliberately after the turn is marked finished: this asks the model one
      // more question, and the reply it judges is already on screen. Leaving the
      // turn "running" for it would hold the composer for a request the user is
      // not waiting for — the button simply appears a moment later.
      // …and only while a note is open: with none, the extra request could only
      // ever end in a button that has no document to write into.
      // …and never for a chat-only assistant: the whole point of that switch is
      // that this assistant does not reach into the open note, and this branch
      // ends in exactly that — either a proposal written into the document or a
      // button offering one. A read-only assistant is set not to change the
      // note, and the button would ask it to do exactly that.
      if (
        unflaggedReply.value &&
        !toolsDisabled &&
        !readOnly &&
        !abortController.signal.aborted &&
        useAppStore.getState().selectedFilePath
      ) {
        const pending = unflaggedReply.value;

        // Said out loud for as long as it runs: on a local model this is a full
        // second request, and a proposal that appears half a minute after the
        // turn looked finished reads as the app doing something behind the
        // user's back. The composer stays free — they are not waiting for it.
        set({ checkingReplySessionId: session.id });

        let verdict;

        try {
          verdict = await resolveUnflaggedReply(
            aiSettings,
            content,
            pending.text,
            abortController.signal
          );
        } finally {
          set({ checkingReplySessionId: null });
        }

        // Text the user asked to have written goes into the document, not onto
        // a button that asks them to ask again. The proposal can still be
        // refused — an unsettled review from an earlier turn blocks it — and
        // then the button is the fallback, which is what it always was.
        if (verdict.kind === "insert" && proposeComposedText(verdict.text)) {
          markReplyOutcome(pending.index, { proposedEdit: true });
          markOpenDocumentProposal(pending.index);
        } else if (verdict.kind !== "none") {
          markReplyOutcome(pending.index, { suggestsEdit: true });
        }
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        // What the user could already read stays in the chat. Without
        // streaming there was nothing on screen to keep, but an answer that
        // visibly wrote three paragraphs and then vanished on "stop" looks
        // like the button discarded it rather than ended it.
        flushStream();

        const partialAnswer = get().streamingText.trim();

        if (partialAnswer) {
          appendMessage({ role: "assistant", content: partialAnswer });
        }

        // Tool edits already applied are single undo steps and stay in the
        // document — only the loop itself needs to stop here.
        set({ isStreaming: false, ...IDLE_STREAM_VIEW, error: null });
      } else {
        const message = await describeAiError(error, aiSettings);

        set((state) => ({
          isStreaming: false,
          ...IDLE_STREAM_VIEW,
          isQueuePaused: state.queuedMessages.length > 0,
          // Shown in the panel, which may well be sitting on a different chat by
          // now — but an error the user never sees is worse than one that
          // arrives in the wrong place, and openSession clears it on the next
          // navigation.
          error: message
        }));
      }
    } finally {
      // A pending flush firing after the turn has ended would write tokens back
      // into the view that was just cleared — and an aborted turn always has
      // one in flight.
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }

      // Only our own: a turn that winds down late must not take the stop
      // button away from the one that started after it.
      if (activeAbortController === abortController) {
        activeAbortController = null;
      }

      persist(get());
      pumpQueue();
    }
  },
  cancel: () => {
    set((state) => ({ isQueuePaused: state.queuedMessages.length > 0, forcedQueuedId: null }));
    activeAbortController?.abort();
  },
  queueMessage: (text) => {
    const { activeSessionId, attachedFiles, attachedImages, editorSelection, useKnowledgeBase } = get();
    const content = text.trim();

    if (!content || !activeSessionId) {
      return false;
    }

    const message: QueuedMessage = {
      id: createId(),
      sessionId: activeSessionId,
      text: content,
      selection: clampSelection(editorSelection),
      images: attachedImages,
      files: attachedFiles,
      useKnowledgeBase
    };

    set((state) => ({ queuedMessages: [...state.queuedMessages, message], attachedImages: [] }));
    // The turn may have ended between the keystroke and here.
    pumpQueue();

    return true;
  },
  sendQueuedNow: (id) => {
    if (!get().queuedMessages.some((message) => message.id === id)) {
      return;
    }

    set({ forcedQueuedId: id });

    if (get().isStreaming) {
      // Not cancel(): that is the user's "stop" and holds the queue. The
      // message goes out once the turn has wound down (see sendMessage).
      activeAbortController?.abort();
    } else {
      pumpQueue();
    }
  },
  updateQueuedMessage: (id, text) => {
    const content = text.trim();

    if (content) {
      set((state) => ({
        queuedMessages: state.queuedMessages.map((message) =>
          message.id === id ? { ...message, text: content } : message
        )
      }));
    }
  },
  removeQueuedMessage: (id) => {
    set((state) => withoutQueued(state, (message) => message.id === id));
    pumpQueue();
  },
  setEditingQueuedMessage: (id) => {
    set({ editingQueuedId: id });
    pumpQueue();
  },
  resumeQueue: () => {
    set({ isQueuePaused: false });
    pumpQueue();
  }
}));

// Settling the proposal in the document is what a waiting queue waits for. Put
// off to the next task, because this fires from inside the editor's own update.
useStagedChangesStore.subscribe((state, previous) => {
  const isOpen = (changes: typeof state.changes) => changes.some((change) => change.editorProposal);

  if (isOpen(previous.changes) && !isOpen(state.changes)) {
    setTimeout(pumpQueue, 0);
  }
});

export function getActiveSession(state: ChatState): ChatSession | null {
  return state.activeSessionId
    ? state.sessions.find((session) => session.id === state.activeSessionId) ?? null
    : null;
}
