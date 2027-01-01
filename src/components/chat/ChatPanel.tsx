import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Bell,
  Brain,
  Check,
  ChevronRight,
  Copy,
  Eye,
  FileText,
  Image as ImageIcon,
  Library,
  ListEnd,
  ListChecks,
  Loader2,
  Mic,
  Paperclip,
  PawPrint,
  PencilLine,
  Search,
  SendHorizontal,
  Square,
  TextCursorInput,
  TextQuote,
  Undo2,
  X
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { platform } from "@/platform";
import { join } from "@/platform/paths";

import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { ContextUsageRing } from "@/components/chat/ContextUsageRing";
import { QueuedMessages } from "@/components/chat/QueuedMessages";
import { ImagePreviewDialog } from "@/components/chat/ImagePreviewDialog";
import { VoiceModelDownloadDialog } from "@/components/VoiceModelDownloadDialog";
import { VoiceRecordingBanner } from "@/components/VoiceRecordingBanner";
import { useDismissOnOverlayClick } from "@/hooks/useDismissOnOverlayClick";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import i18n from "@/i18n";
import {
  EDITING_TOOL_NAMES,
  FLAG_SUGGESTION_TOOL_NAME,
  REMINDER_TOOL_NAMES,
  REMINDER_WRITE_TOOL_NAMES,
  STAGING_TOOL_NAMES,
  type AiChatMessage,
  type VaultSourceRef
} from "@/lib/aiClient";
import {
  fileNameFromPath,
  MAX_ATTACHED_FILES,
  readDroppedAttachment,
  readVaultAttachment,
  type AttachedChatFile
} from "@/lib/chat/attachedFiles";
import {
  imagePreviewUrl,
  isAttachableImageName,
  MAX_ATTACHED_IMAGES_PER_MESSAGE,
  readAttachedImageFile,
  type AttachedChatImage,
  type ImageAttachmentError
} from "@/lib/chat/imageAttachments";
import {
  carriesExternalFiles,
  readDropPayload,
  type DropPayload
} from "@/lib/dragDrop/droppedSources";
import { settleOpenDocumentProposals } from "@/lib/chat/agentTools";
import type { PlanStep } from "@/lib/chat/agentPlan";
import { anchorCheckpoints } from "@/lib/chat/checkpoints";
import {
  stagedChangeKind,
  vaultPathKey,
  type StagedChange
} from "@/lib/chat/vaultStaging";
import { formatTokensPerSecond, type GenerationSpeed } from "@/lib/chat/generationSpeed";
import { renderChatMarkdown } from "@/lib/chat/renderMarkdown";
import { recordAiText } from "@/lib/aiTextStore";
import { writeClipboardText } from "@/lib/editor/selectionClipboard";
import {
  FILE_LINK_DRAG_MIME,
  getDraggedVaultFilePaths,
  isFileLinkHref,
  resolveVaultRelativeFileLink
} from "@/lib/editor/fileLinks";
import { isKnowledgeBaseReady } from "@/lib/ragSearch";
import { formatBinding } from "@/lib/shortcuts/binding";
import { useAiSettingsStore } from "@/store/useAiSettingsStore";
import { assistantDisplayName, useAssistantsStore } from "@/store/useAssistantsStore";
import {
  getActiveSession,
  isModelWaitActivity,
  isPlanCallActivity,
  MODEL_LOADING_ACTIVITY,
  MODEL_WAITING_ACTIVITY,
  PLAN_CHECK_ACTIVITY,
  PLAN_REVIEW_ACTIVITY,
  PLANNING_ACTIVITY,
  useChatStore
} from "@/store/useChatStore";
import { useAppStore } from "@/store/useAppStore";
import { useStagedChangesStore } from "@/store/useStagedChangesStore";
import { useRagSettingsStore } from "@/store/useRagSettingsStore";

const OPEN_ASSISTANT_SETTINGS_VALUE = "__open-assistant-settings__";

// Matches the hardcoded Ctrl+Shift+W handler below — shown in the mic
// button's tooltip so the shortcut stays discoverable.
const DICTATION_BINDING = { ctrl: true, alt: false, shift: true, code: "KeyW", key: "w", label: "W" };

// How many past sessions the empty chat lists inline; the rest stay reachable
// through the full overview.
const RECENT_SESSION_LIMIT = 5;

// Localized label per agent tool, keyed by the tool's wire name (see
// AGENT_TOOL_SPECS in src/lib/aiClient.ts) — the tool result's own content
// string is model-facing English and not shown to the user directly.
const TOOL_LABEL_KEYS: Record<string, string> = {
  get_document: "chat.toolReadDocument",
  get_selection: "chat.toolReadSelection",
  get_image: "chat.toolReadImage",
  set_image_width: "chat.toolResizedImage",
  replace_selection: "chat.toolProposedSelection",
  insert_at_cursor: "chat.toolProposedInsert",
  replace_passage: "chat.toolProposedPassage",
  accept_proposals: "chat.toolAcceptedProposals",
  discard_proposals: "chat.toolDiscardedProposals",
  search_vault: "chat.toolSearchedVault",
  read_note: "chat.toolReadNote",
  list_files: "chat.toolListFiles",
  read_file: "chat.toolReadFile",
  write_file: "chat.toolWriteFile",
  edit_file: "chat.toolEditFile",
  multi_edit: "chat.toolMultiEdit",
  rename_file: "chat.toolRenameFile",
  delete_file: "chat.toolDeleteFile",
  create_folder: "chat.toolCreateFolder",
  search_files: "chat.toolSearchFiles",
  get_outline: "chat.toolGetOutline",
  create_plan: "chat.toolPlanCreated",
  update_plan: "chat.toolPlanUpdated",
  complete_step: "chat.toolPlanStepDone",
  set_reminder: "chat.toolSetReminder",
  remove_reminder: "chat.toolRemoveReminder",
  list_reminders: "chat.toolListReminders"
};

// Distinct wording for the failure case of each tool — reusing the success
// label with just a red color left it unclear *what* had gone wrong (see
// executeTool in src/lib/chat/agentTools.ts for when each of these fires).
// get_document/get_selection have no failure label: they never return an
// "Error:"-prefixed result.
const TOOL_ERROR_LABEL_KEYS: Record<string, string> = {
  get_image: "chat.toolReadImageFailed",
  set_image_width: "chat.toolResizeImageFailed",
  replace_selection: "chat.toolProposeSelectionFailed",
  insert_at_cursor: "chat.toolProposeInsertFailed",
  replace_passage: "chat.toolProposePassageFailed",
  accept_proposals: "chat.toolSettleProposalsFailed",
  discard_proposals: "chat.toolSettleProposalsFailed",
  read_note: "chat.toolReadNoteFailed",
  read_file: "chat.toolReadFileFailed",
  write_file: "chat.toolWriteFileFailed",
  edit_file: "chat.toolEditFileFailed",
  multi_edit: "chat.toolMultiEditFailed",
  rename_file: "chat.toolRenameFileFailed",
  delete_file: "chat.toolDeleteFileFailed",
  create_folder: "chat.toolCreateFolderFailed",
  search_files: "chat.toolSearchFilesFailed",
  get_outline: "chat.toolGetOutlineFailed",
  create_plan: "chat.toolPlanFailed",
  update_plan: "chat.toolPlanFailed",
  complete_step: "chat.toolPlanFailed",
  set_reminder: "chat.toolSetReminderFailed",
  remove_reminder: "chat.toolRemoveReminderFailed",
  list_reminders: "chat.toolListRemindersFailed"
};

// What the agent is doing right now, per tool — present tense, unlike the
// past-tense TOOL_LABEL_KEYS above, which record what it *did*. A tool with no
// entry here is only said to be "a tool" rather than given an invented
// sentence.
const TOOL_ACTIVITY_KEYS: Record<string, string> = {
  get_document: "chat.activityReadingDocument",
  get_selection: "chat.activityReadingDocument",
  get_image: "chat.activityViewingImage",
  set_image_width: "chat.activityEditing",
  replace_selection: "chat.activityEditing",
  insert_at_cursor: "chat.activityEditing",
  replace_passage: "chat.activityEditing",
  accept_proposals: "chat.activityEditing",
  discard_proposals: "chat.activityEditing",
  search_vault: "chat.activitySearchingVault",
  read_note: "chat.activityReadingNote",
  list_files: "chat.activityBrowsingVault",
  read_file: "chat.activityReadingNote",
  write_file: "chat.activityWritingFile",
  edit_file: "chat.activityWritingFile",
  multi_edit: "chat.activityWritingFile",
  rename_file: "chat.activityWritingFile",
  delete_file: "chat.activityWritingFile",
  create_folder: "chat.activityWritingFile",
  search_files: "chat.activitySearchingFiles",
  get_outline: "chat.activityReadingNote",
  create_plan: "chat.activityPlanning",
  update_plan: "chat.activityUpdatingPlan",
  complete_step: "chat.activityUpdatingPlan",
  set_reminder: "chat.activityEditing",
  remove_reminder: "chat.activityEditing",
  list_reminders: "chat.activityReadingReminders",
  [PLAN_CHECK_ACTIVITY]: "chat.activityCheckingPlan",
  [PLANNING_ACTIVITY]: "chat.activityPlanning",
  [PLAN_REVIEW_ACTIVITY]: "chat.activityReviewingPlan",
  // Not tools either: the request is out, the model has not answered yet.
  [MODEL_WAITING_ACTIVITY]: "chat.activityWaitingForModel",
  [MODEL_LOADING_ACTIVITY]: "chat.activityLoadingModel"
};

// Below this, a wait is short enough that a running clock would only be noise.
const WAIT_SECONDS_FROM = 10;

/** Seconds since `since`, counting up; null while there is nothing to show. */
function useWaitSeconds(since: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (since === null) {
      return;
    }

    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  }, [since]);

  const seconds = since === null ? 0 : Math.floor((now - since) / 1000);

  return seconds >= WAIT_SECONDS_FROM ? seconds : null;
}

/**
 * The line that replaces the answer while there is none yet.
 *
 * Says only what is known to be going on. While the model has not answered that
 * is the wait itself, with its seconds: those are true whatever the server is
 * doing, and they show that the app has not stopped.
 */
function AgentActivity({ activityTool }: { activityTool: string | null }) {
  const { t, i18n: translation } = useTranslation();
  const waitingSince = useChatStore((state) => state.waitingSince);
  const activity = activityTool ?? MODEL_WAITING_ACTIVITY;
  const seconds = useWaitSeconds(isModelWaitActivity(activity) ? waitingSince : null);

  return (
    <>
      <span className="chat-message__activity" role="status">
        {t(TOOL_ACTIVITY_KEYS[activity] ?? "chat.activityUsingTool")}
      </span>
      {/* Outside the status, or a screen reader would read out every second. */}
      {seconds !== null ? (
        <span className="chat-message__wait" aria-hidden="true">
          {new Intl.NumberFormat(translation.language, {
            style: "unit",
            unit: "second",
            unitDisplay: "narrow"
          }).format(seconds)}
        </span>
      ) : null}
    </>
  );
}

/**
 * The model's reasoning, folded behind one line that can be opened.
 *
 * Mounted for the whole turn, also while there is no reasoning to show: the
 * live text is cleared between two steps, and a block the user opened should
 * still be open when the next step starts thinking.
 */
function ThinkingDisclosure({
  text,
  isActive,
  activity
}: {
  text: string;
  isActive: boolean;
  // The planning call this reasoning belongs to, named in place of "thinking".
  activity: string | null;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const contentId = useId();

  if (!text) {
    return null;
  }

  return (
    <div className="chat-message__thinking">
      <button
        type="button"
        className="chat-message__thinking-toggle"
        aria-expanded={isOpen}
        aria-controls={isOpen ? contentId : undefined}
        onClick={() => setIsOpen((previous) => !previous)}
      >
        <ChevronRight className="chat-message__thinking-chevron size-3.5 shrink-0" aria-hidden="true" />
        <span className={isActive ? "chat-message__activity" : undefined}>
          {isActive
            ? t((activity && TOOL_ACTIVITY_KEYS[activity]) || "chat.activityThinking")
            : t("chat.thinking")}
        </span>
      </button>
      {isOpen ? (
        <div id={contentId} className="chat-message__thinking-text">
          {text}
        </div>
      ) : null}
    </div>
  );
}

function toolIcon(toolName: string, isError: boolean) {
  if (isError) {
    return AlertTriangle;
  }

  if (toolName === "get_image" || toolName === "set_image_width") {
    return ImageIcon;
  }

  if (toolName === "search_vault") {
    return Search;
  }

  if (toolName === "read_note") {
    return FileText;
  }

  if (toolName === "get_document" || toolName === "get_selection") {
    return Eye;
  }

  if (toolName === "insert_at_cursor") {
    return TextCursorInput;
  }

  if (toolName === "accept_proposals") {
    return Check;
  }

  if (toolName === "discard_proposals") {
    return X;
  }

  if (REMINDER_TOOL_NAMES.includes(toolName)) {
    return Bell;
  }

  return PencilLine;
}

/**
 * The indices of the tool status lines the transcript leaves out.
 *
 * Finding a passage by its wording is guesswork the model gets wrong now and
 * then and simply retries — and a red "Passage not found" for every attempt
 * turned a turn that ended in four proposed changes into a wall of errors,
 * which reads as if nothing had worked. So a retryable failure (see
 * ToolResult.retryable in src/lib/chat/agentTools.ts) is only worth a line when
 * the turn it belongs to proposed nothing at all: then it is the reason the
 * user got no change, rather than a step on the way to one — and even then only
 * the last of them is shown, because the earlier attempts failed for the same
 * reason.
 *
 * Hard failures — nothing selected, no editor, an unreadable image — are never
 * hidden: no retry fixes those, so the user has to see them.
 *
 * `answering` says the last turn is still running, where nothing is decided
 * yet: its retryable failures stay hidden until it is over, so a line does not
 * flash up in red and vanish again the moment the retry works.
 */
function hiddenToolStatuses(messages: AiChatMessage[], answering: boolean): Set<number> {
  const hidden = new Set<number>();
  let retryableInTurn: number[] = [];
  let turnProposed = false;
  let lastToolIndex = -1;

  const closeTurn = (running = false) => {
    const last = retryableInTurn[retryableInTurn.length - 1];
    // Kept only when it is the turn's *last* tool call: a failure the model
    // went on working after is a step on the way, whatever came of the turn in
    // the end — showing it in red says "this went wrong" about an attempt the
    // very next call corrected. What is left is the case the line exists for:
    // the turn stopped on this failure and gave the user nothing.
    const keepLast = !turnProposed && !running && last !== undefined && last === lastToolIndex;

    for (const index of keepLast ? retryableInTurn.slice(0, -1) : retryableInTurn) {
      hidden.add(index);
    }

    retryableInTurn = [];
    turnProposed = false;
    lastToolIndex = -1;
  };

  messages.forEach((message, index) => {
    if (message.role === "user") {
      closeTurn();
      return;
    }

    if (message.role !== "tool") {
      return;
    }

    lastToolIndex = index;

    if (message.retryable) {
      retryableInTurn.push(index);
    } else if (
      // A staged file change is a proposal in exactly the same sense as an
      // editor widget: once one succeeded, the turn's earlier stumbles are
      // steps on the way and not worth a line of their own.
      (EDITING_TOOL_NAMES.includes(message.toolName) ||
        STAGING_TOOL_NAMES.includes(message.toolName) ||
        REMINDER_WRITE_TOOL_NAMES.includes(message.toolName)) &&
      !message.content.startsWith("Error:")
    ) {
      turnProposed = true;
    }
  });

  closeTurn(answering);

  return hidden;
}

function ToolStatusLine({ toolName, isError }: { toolName: string; isError: boolean }) {
  const { t } = useTranslation();
  const Icon = toolIcon(toolName, isError);
  const labelKey = isError
    ? (TOOL_ERROR_LABEL_KEYS[toolName] ?? "chat.toolActionFailed")
    : TOOL_LABEL_KEYS[toolName];
  const label = labelKey ? t(labelKey) : toolName;

  return (
    <div className={`chat-tool-status${isError ? " chat-tool-status--error" : ""}`}>
      <Icon className="size-3.5" />
      <span>{label}</span>
    </div>
  );
}

type AssistantChatMessage = Extract<AiChatMessage, { role: "assistant" }>;

/**
 * The line under a bubble: the generation speed of a reply and a button that
 * copies the message. What it copies is the message as written, so for a
 * reply that is its markdown source, not the rendered HTML: pasted into a
 * note it turns back into the same headings and lists.
 */
/**
 * A copied reply usually ends up in a note, past every accept button. What the
 * chat was shown (messages, tool results with the user's notes) is the user's
 * own wording, so a reply quoting it does not claim it.
 */
function recordCopiedReply(content: string): void {
  const messages = getActiveSession(useChatStore.getState())?.messages ?? [];
  const shown = messages.filter((message) => message.role !== "assistant").map((message) => message.content);

  recordAiText(content, shown.join("\n\n"));
}

function MessageMeta({
  content,
  speed,
  onCopied
}: {
  content: string;
  speed?: GenerationSpeed;
  onCopied?: () => void;
}) {
  const { t, i18n: i18nInstance } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }

    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (await writeClipboardText(content)) {
      onCopied?.();
      setCopied(true);
    }
  };

  return (
    <div className="chat-message__meta">
      {speed ? (
        <span
          className="chat-message__speed"
          title={speed.estimated ? t("chat.tokensPerSecondEstimatedTitle") : undefined}
        >
          {t("chat.tokensPerSecond", {
            value: `${speed.estimated ? "≈ " : ""}${formatTokensPerSecond(speed.tokensPerSecond, i18nInstance.language)}`
          })}
        </span>
      ) : null}
      <button
        type="button"
        className="chat-message__copy"
        title={copied ? t("chat.copied") : t("chat.copyMessage")}
        aria-label={copied ? t("chat.copied") : t("chat.copyMessage")}
        onClick={() => void copy()}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  );
}

/**
 * The notes an answer was assembled from, listed under it and clickable.
 *
 * This is the counterpart to letting the agent read files the user never
 * opened: an answer drawn from them is only worth something if the user can go
 * and check where it came from. The heading trail is shown alongside the file
 * so the link points at a passage rather than at a whole note.
 */
function AnswerSources({ sources }: { sources: VaultSourceRef[] }) {
  const { t } = useTranslation();
  const folderPath = useAppStore((state) => state.folderPath);
  const selectFilePath = useAppStore((state) => state.selectFilePath);

  if (sources.length === 0) {
    return null;
  }

  const openSource = async (path: string) => {
    if (!folderPath) {
      return;
    }

    await selectFilePath(await join(folderPath, path));
  };

  return (
    <div className="chat-message__sources">
      <span className="chat-message__sources-label">{t("chat.sourcesLabel")}</span>
      <ul>
        {sources.map((source) => (
          <li key={`${source.path}#${source.headingPath}`}>
            <button type="button" onClick={() => void openSource(source.path)} title={source.path}>
              {source.path}
              {source.headingPath ? (
                <span className="chat-message__sources-section"> › {source.headingPath}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AssistantMessage({
  message,
  canApplyToDocument,
  onApplyToDocument,
  canUndo,
  onUndo
}: {
  message: AssistantChatMessage;
  canApplyToDocument: boolean;
  onApplyToDocument: (markdown: string) => void;
  canUndo: boolean;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  const folderPath = useAppStore((state) => state.folderPath);
  const vaultFilePaths = useAppStore((state) => state.filePaths);
  const selectFilePath = useAppStore((state) => state.selectFilePath);

  // Every link in an answer is model-generated text, so a click must never be
  // left to the webview: following it there would replace the whole app with
  // that page. A note named in the answer opens in the editor, an http(s) or
  // mailto link goes to the system browser, anything else is dropped.
  const handleAnswerClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;

    if (!anchor) {
      return;
    }

    event.preventDefault();

    // The raw attribute, not the DOM property: that one would already have
    // resolved a relative note path against the app's own base URL.
    const rawHref = anchor.getAttribute("href") ?? "";

    if (isFileLinkHref(rawHref)) {
      const targetFilePath = folderPath
        ? resolveVaultRelativeFileLink(rawHref, folderPath, vaultFilePaths)
        : null;

      if (targetFilePath) {
        void selectFilePath(targetFilePath);
      }

      return;
    }

    if (/^(?:https?|mailto):/i.test(rawHref)) {
      void platform.shell.openUrl(rawHref);
    }
  };

  // A turn that only carries tool calls has nothing to show: each call already
  // gets one status line from its tool-result message below, which is the only
  // one of the two that knows whether the call succeeded. Rendering the calls
  // here as well is what showed every action twice.
  if (!message.content) {
    return null;
  }

  return (
    <div className="chat-message chat-message--assistant">
      <div
        className="chat-message__bubble chat-message__bubble--markdown"
        onClick={handleAnswerClick}
        dangerouslySetInnerHTML={{ __html: renderChatMarkdown(message.content) }}
      />

      <MessageMeta
        content={message.content}
        speed={message.speed}
        onCopied={() => recordCopiedReply(message.content)}
      />

      {/* The reply was text the user had asked to have written, and it went
          into the document as a proposal once the turn had ended — without a
          word here the red/green block would appear in the editor with nothing
          in the chat accounting for it. */}
      {message.proposedEdit ? (
        <div className="chat-tool-status">
          <TextCursorInput className="size-3.5" />
          <span>{t("chat.proposedFromReply")}</span>
        </div>
      ) : null}

      {/* Not a raw paste of the answer at the caret: this asks the agent to
          work the suggestion into the existing text, which lands as reviewable
          red/green proposals in the document. */}
      {canApplyToDocument ? (
        <button
          type="button"
          className="chat-message__insert"
          title={t("chat.applyToDocumentTitle")}
          onClick={() => onApplyToDocument(message.content)}
        >
          <PencilLine className="size-3.5" />
          {t("chat.applyToDocument")}
        </button>
      ) : null}

      {/* The turn changed files on disk and can be taken back as a whole —
          which is what a checkpoint records (see src/lib/chat/checkpoints.ts).
          Not shown per file: a revert restores the batch, and offering it any
          finer would promise precision the mechanism does not have. */}
      {canUndo ? (
        <button
          type="button"
          className="chat-message__insert"
          title={t("chat.undoTurnTitle")}
          onClick={onUndo}
        >
          <Undo2 className="size-3.5" />
          {t("chat.undoTurn")}
        </button>
      ) : null}

      <AnswerSources sources={message.sources ?? []} />
    </div>
  );
}

/**
 * The agent's task list for a multi-step goal, in whichever mode wrote it (see
 * src/lib/chat/agentPlan.ts). One rendering for both modes on purpose: the user
 * should not be able to tell from the chat who is holding the pen.
 */
function PlanView({ plan }: { plan: PlanStep[] }) {
  const { t } = useTranslation();
  const done = plan.filter((step) => step.status === "done").length;

  return (
    <div className="chat-plan">
      <div className="chat-plan__header">
        <ListChecks className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("chat.planTitle", { done, total: plan.length })}</span>
      </div>

      <ol className="chat-plan__steps">
        {plan.map((step, index) => (
          <li
            key={index}
            className={`chat-plan__step chat-plan__step--${step.status}`}
            title={step.instruction}
          >
            <span className="chat-plan__marker" aria-hidden="true">
              {step.status === "done" ? (
                <Check className="size-3" />
              ) : step.status === "failed" ? (
                <X className="size-3" />
              ) : step.status === "running" ? (
                <Loader2 className="size-3 animate-spin" />
              ) : null}
            </span>
            <span className="chat-plan__title">{step.title}</span>
            {step.result ? <span className="chat-plan__result">{step.result}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Localized label per kind of staged change, for the list above the composer. */
function stagedChangeLabel(t: TFunction, change: StagedChange): string {
  switch (stagedChangeKind(change)) {
    case "create":
      return t("chat.stagedCreate");
    case "delete":
      return t("chat.stagedDelete");
    case "rename":
      return t("chat.stagedRename", { path: change.targetPath });
    case "rename-edit":
      return t("chat.stagedRenameEdit", { path: change.targetPath });
    case "editor":
      return t("chat.stagedEditorProposal");
    default:
      return t("chat.stagedEdit");
  }
}

/**
 * Everything the agent has proposed and nobody has settled yet, above the
 * composer.
 *
 * It sits here rather than in the transcript because the proposals are state,
 * not history: they outlive the turn that made them (and a restart), and the
 * question they pose — apply or throw away — is the same one however long ago
 * they were made.
 */
function StagedChangesCard({
  changes,
  isApplying,
  onOpen,
  onApplyAll,
  onDiscardAll
}: {
  changes: StagedChange[];
  isApplying: boolean;
  onOpen: (change: StagedChange) => void;
  onApplyAll: () => void;
  onDiscardAll: () => void;
}) {
  const { t } = useTranslation();

  if (changes.length === 0) {
    return null;
  }

  return (
    <div className="chat-staged" aria-label={t("chat.stagedChanges", { count: changes.length })}>
      <div className="chat-staged__header">
        <PawPrint className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("chat.stagedChanges", { count: changes.length })}</span>
      </div>

      <ul className="chat-staged__list">
        {changes.map((change) => (
          <li key={`${change.path}|${change.targetPath}`}>
            <button
              type="button"
              className="chat-staged__entry"
              title={t("chat.stagedOpen")}
              onClick={() => onOpen(change)}
            >
              <span className="chat-staged__path">{change.path || change.targetPath}</span>
              <span className="chat-staged__kind">{stagedChangeLabel(t, change)}</span>
            </button>
          </li>
        ))}
      </ul>

      <div className="chat-staged__actions">
        <Button type="button" size="sm" variant="outline" disabled={isApplying} onClick={onDiscardAll}>
          {t("chat.discardAll")}
        </Button>
        <Button type="button" size="sm" disabled={isApplying} onClick={onApplyAll}>
          {isApplying ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          {t("chat.acceptAll")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Confirms taking an applied agent revision back.
 *
 * Deliberately blunt about what it does: a revert undoes this batch *and*
 * everything applied after it, because each checkpoint only holds the files of
 * its own batch — see checkpointsToRevert. Cherry-picking is left out on
 * purpose, and a dialog that hid this would be promising precision the
 * mechanism does not have.
 */
function UndoTurnDialog({
  open,
  isReverting,
  onConfirm,
  onCancel
}: {
  open: boolean;
  isReverting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isReverting) {
        event.preventDefault();
        onCancel();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isReverting, onCancel]);

  const dismissProps = useDismissOnOverlayClick(isReverting ? null : onCancel);

  if (!open) {
    return null;
  }

  return (
    <div
      className="unsaved-dialog"
      role="presentation"
      {...dismissProps}
    >
      <div
        className="unsaved-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="undo-turn-title"
        aria-describedby="undo-turn-description"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="unsaved-dialog__eyebrow">{t("chat.undoConfirmEyebrow")}</p>
        <h3 id="undo-turn-title">{t("chat.undoConfirmTitle")}</h3>
        <p id="undo-turn-description" className="unsaved-dialog__description">
          {t("chat.undoConfirmDescription")}
        </p>

        <div className="unsaved-dialog__actions">
          <Button type="button" variant="outline" disabled={isReverting} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={isReverting} onClick={onConfirm}>
            {t("chat.undoConfirmAction")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// How much of the selected passage the composer chip and the transcript quote
// show; the full text is always available as the element's tooltip.
const SELECTION_PREVIEW_CHARS = 140;

function selectionPreview(selection: string): string {
  const collapsed = selection.replace(/\s+/g, " ").trim();

  return collapsed.length > SELECTION_PREVIEW_CHARS
    ? `${collapsed.slice(0, SELECTION_PREVIEW_CHARS - 1).trimEnd()}…`
    : collapsed;
}

function formatRelativeTime(timestamp: number): string {
  const formatter = new Intl.RelativeTimeFormat(i18n.language, { numeric: "auto" });
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const distance = Math.abs(seconds);

  if (distance < 60) {
    return formatter.format(seconds, "second");
  }
  if (distance < 3600) {
    return formatter.format(Math.round(seconds / 60), "minute");
  }
  if (distance < 86400) {
    return formatter.format(Math.round(seconds / 3600), "hour");
  }
  if (distance < 2592000) {
    return formatter.format(Math.round(seconds / 86400), "day");
  }
  if (distance < 31536000) {
    return formatter.format(Math.round(seconds / 2592000), "month");
  }

  return formatter.format(Math.round(seconds / 31536000), "year");
}

// The history strip a fresh chat opens onto (VS Code style): it occupies the
// otherwise empty message area and is replaced by the conversation as soon as
// the user starts typing.
function RecentSessions() {
  const { t } = useTranslation();
  const sessions = useChatStore((state) => state.sessions);
  const openSession = useChatStore((state) => state.openSession);
  const showOverview = useChatStore((state) => state.showOverview);

  return (
    <div className="chat-recent">
      <div className="chat-recent__header">
        <span className="chat-recent__label">{t("chat.recentTitle")}</span>
        {sessions.length > RECENT_SESSION_LIMIT ? (
          <button type="button" className="chat-recent__more" onClick={showOverview}>
            {t("chat.showAllSessions")}
          </button>
        ) : null}
      </div>

      <ul className="chat-recent__list">
        {sessions.slice(0, RECENT_SESSION_LIMIT).map((session) => (
          <li key={session.id}>
            <button
              type="button"
              className="chat-recent__item"
              onClick={() => openSession(session.id)}
            >
              <span className="chat-recent__title">
                {session.title || t("chat.untitledSession")}
              </span>
              <span className="chat-recent__meta">{formatRelativeTime(session.updatedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Whether a drag is one this panel takes: notes dragged out of the file tree
 * (the sidebar writes FILE_LINK_DRAG_MIME) or files dragged in from outside.
 *
 * Decided from `types` rather than from the data itself, which the browser only
 * hands out on drop — during a drag all a handler may know is what kinds of
 * payload are on offer.
 */
function carriesAttachableFiles(dataTransfer: DataTransfer | null): boolean {
  return (
    carriesExternalFiles(dataTransfer) ||
    Array.from(dataTransfer?.types ?? []).includes(FILE_LINK_DRAG_MIME)
  );
}

type ChatPanelProps = {
  canEditDocument: boolean;
  onAssistantSettingsRequest: () => void;
};

function AssistantSelect({
  onAssistantSettingsRequest
}: {
  onAssistantSettingsRequest: () => void;
}) {
  const { t } = useTranslation();
  const assistants = useAssistantsStore((state) => state.assistants);
  const selectedAssistantId = useAssistantsStore((state) => state.selectedAssistantId);
  const selectAssistant = useAssistantsStore((state) => state.selectAssistant);

  return (
    <select
      className="chat-panel__assistant-select"
      aria-label={t("chat.assistant")}
      title={t("chat.assistant")}
      value={selectedAssistantId}
      onChange={(event) => {
        const value = event.target.value;
        if (value === OPEN_ASSISTANT_SETTINGS_VALUE) {
          onAssistantSettingsRequest();
          return;
        }
        selectAssistant(value);
      }}
    >
      <optgroup label={t("chat.assistantsGroup")}>
        {assistants.map((assistant) => (
          <option key={assistant.id} value={assistant.id}>
            {assistantDisplayName(assistant, t("assistants.defaultName"))}
          </option>
        ))}
      </optgroup>
      <option value={OPEN_ASSISTANT_SETTINGS_VALUE}>{t("chat.manageAssistants")}</option>
    </select>
  );
}

export function ChatPanel({ canEditDocument, onAssistantSettingsRequest }: ChatPanelProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  // Highlights the panel while a droppable drag is over it, and reports the
  // files a drop could not take on.
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  // Converting a PDF takes seconds, so the drop hint stays up and says so
  // instead of leaving the panel looking like nothing happened.
  const [isAttaching, setIsAttaching] = useState(false);
  // The image picker: a plain file input rather than the native dialog, because
  // the bytes come with the pick and nothing has to be read off disk — so it
  // needs no fs capability and works identically in the browser build.
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  // The attachment being viewed full size, or null. Holds the attachment rather
  // than its id, so the dialog keeps showing the picture through the closing
  // animation even if it is detached while open.
  const [previewImage, setPreviewImage] = useState<AttachedChatImage | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  // Where the caret has to land once the transcript has been spliced into the
  // draft — applied after the textarea re-rendered with the new text.
  const pendingCaretRef = useRef<number | null>(null);

  // Ctrl+Shift+W dictates into this composer exactly the way it dictates into
  // the document — the focused area decides where the transcript lands. The
  // text is spliced in at the caret rather than appended, so it works the same
  // as in the editor.
  const voice = useVoiceInput({
    onTranscript: (text) => {
      const field = inputRef.current;

      setDraft((previous) => {
        const start = field?.selectionStart ?? previous.length;
        const end = field?.selectionEnd ?? start;
        const before = previous.slice(0, start);
        const after = previous.slice(end);
        // Keep the dictated sentence from running into the word before it.
        const separator = before && !/\s$/.test(before) ? " " : "";

        pendingCaretRef.current = before.length + separator.length + text.length;

        return `${before}${separator}${text}${after}`;
      });
    },
    onError: (message) => setVoiceError(t("voice.error", { error: message }))
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const isRecording = voice.status === "recording";
  const isTranscribing = voice.status === "transcribing";

  const activeSession = useChatStore(getActiveSession);
  // Two different questions, and mixing them up is what made the "working…"
  // bubble follow the user into older chats: `isStreaming` says a turn is in
  // flight *somewhere* (only one may be, so a message is queued), while
  // `isAnswering` says the turn belongs to the chat on screen (so it gets the
  // bubble and the stop button).
  const isStreaming = useChatStore((state) => state.isStreaming);
  const isAnswering = useChatStore(
    (state) => state.isStreaming && state.streamingSessionId === state.activeSessionId
  );
  const streamingText = useChatStore((state) => state.streamingText);
  const streamingThinking = useChatStore((state) => state.streamingThinking);
  // Set when the reasoning is all there is to report, as opposed to a tool
  // that is being used after it.
  const isThinkingLine = useChatStore(
    (state) => !state.streamingActivity || isPlanCallActivity(state.streamingActivity)
  );
  const streamingActivity = useChatStore((state) => state.streamingActivity);
  // Only for the chat on screen: the check belongs to the turn that started it.
  const isCheckingReply = useChatStore(
    (state) => state.checkingReplySessionId !== null && state.checkingReplySessionId === state.activeSessionId
  );
  const error = useChatStore((state) => state.error);
  const loadedFolderPath = useChatStore((state) => state.loadedFolderPath);
  const editorSelection = useChatStore((state) => state.editorSelection);
  const setEditorSelection = useChatStore((state) => state.setEditorSelection);
  const showOverview = useChatStore((state) => state.showOverview);
  const closePanel = useChatStore((state) => state.closePanel);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const queueMessage = useChatStore((state) => state.queueMessage);
  const cancel = useChatStore((state) => state.cancel);

  const settings = useAiSettingsStore((state) => state.settings);
  const updateSettings = useAiSettingsStore((state) => state.updateSettings);
  const thinkingEnabled = settings.thinkingMode !== "off";

  const useKnowledgeBase = useChatStore((state) => state.useKnowledgeBase);
  const setUseKnowledgeBase = useChatStore((state) => state.setUseKnowledgeBase);
  const attachedFiles = useChatStore((state) => state.attachedFiles);
  const attachFiles = useChatStore((state) => state.attachFiles);
  const removeAttachedFile = useChatStore((state) => state.removeAttachedFile);
  const attachedImages = useChatStore((state) => state.attachedImages);
  const sentImages = useChatStore((state) => state.sentImages);
  const attachImages = useChatStore((state) => state.attachImages);
  const removeAttachedImage = useChatStore((state) => state.removeAttachedImage);
  const vaultFolderPath = useAppStore((state) => state.folderPath);
  const vaultFilePaths = useAppStore((state) => state.filePaths);
  const ragConfig = useRagSettingsStore((state) => state.config);

  // isKnowledgeBaseReady() reads exactly these three straight from the stores;
  // they are listed as dependencies so the toggle follows them. The toggle only
  // exists once the knowledge base *could* answer something — offering it while
  // the feature is off in settings would promise a lookup that cannot happen.
  const knowledgeBaseReady = useMemo(
    () => isKnowledgeBaseReady(),
    [vaultFolderPath, vaultFilePaths, ragConfig]
  );

  const stagedChanges = useStagedChangesStore((state) => state.changes);
  const checkpoints = useStagedChangesStore((state) => state.checkpoints);
  const isApplyingStaged = useStagedChangesStore((state) => state.isApplying);
  const selectFilePathFromTree = useAppStore((state) => state.selectFilePath);
  // Which assistant message the confirmation dialog is about; null while it is
  // closed. Holding the checkpoint id rather than a boolean is what lets the
  // dialog stay correct if the transcript grows underneath it.
  const [undoTarget, setUndoTarget] = useState<string | null>(null);

  const messages = activeSession?.messages ?? [];

  // The checkpoint that belongs to a given assistant message, if the batch it
  // proposed was actually applied. Anchored on the next message that is
  // rendered, see anchorCheckpoints.
  const checkpointByMessage = useMemo(
    () => anchorCheckpoints(checkpoints, activeSession?.id, messages),
    [checkpoints, activeSession?.id, messages]
  );
  const isEmptyChat = messages.length === 0 && !isAnswering;
  const hiddenStatuses = useMemo(() => hiddenToolStatuses(messages, isAnswering), [messages, isAnswering]);
  const hasSessions = useChatStore((state) => state.sessions.length > 0);

  // Clicking an entry in the pending-changes card opens that file, which is
  // where the change can actually be looked at (the editor renders it as a
  // red/green preview and locks the document — see StagedChangeBar).
  const openStagedChange = (change: StagedChange) => {
    const store = useAppStore.getState();
    const relativePath = change.path || change.targetPath;

    if (!store.folderPath || !relativePath) {
      return;
    }

    const separator = store.folderPath.includes("\\") ? "\\" : "/";
    const absolutePath = `${store.folderPath}${separator}${relativePath.split("/").join(separator)}`;
    const known = store.filePaths.find((path) => vaultPathKey(path) === vaultPathKey(absolutePath));

    useStagedChangesStore.getState().seedCreatedDocument(known ?? absolutePath);
    void selectFilePathFromTree(known ?? absolutePath);
  };

  // Follow the conversation as it grows and as tokens stream in, until the
  // user scrolls up to read while the answer is still being written.
  const { isFollowing, scrollToBottom } = useStickToBottom(scrollRef, {
    resetKey: activeSession?.id,
    contentKeys: [messages.length, streamingText, streamingThinking, isAnswering]
  });

  // Opening the panel, starting a new chat and switching sessions all mount
  // this component fresh — so typing can begin right away without a click.
  useEffect(() => {
    inputRef.current?.focus();
  }, [activeSession?.id]);

  // Put the caret behind the freshly inserted transcript so dictating twice in
  // a row appends instead of overwriting.
  useEffect(() => {
    const caret = pendingCaretRef.current;

    if (caret === null) {
      return;
    }

    pendingCaretRef.current = null;

    const field = inputRef.current;
    field?.focus();
    field?.setSelectionRange(caret, caret);
  }, [draft]);

  // Ctrl+Shift+W toggles dictation whenever the focus sits inside this panel;
  // with the focus in the document, the editor's own handler takes the same
  // shortcut. While recording, Enter stops (and inserts) and Esc discards —
  // those two also work with the focus elsewhere, so a running recording can
  // always be ended.
  useEffect(() => {
    const handleDictationKeys = (event: KeyboardEvent) => {
      if (voiceRef.current.status === "recording") {
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          event.preventDefault();
          void voiceRef.current.stop();
          return;
        }

        if (event.key === "Escape") {
          event.preventDefault();
          voiceRef.current.cancel();
          return;
        }
      }

      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) {
        return;
      }

      // event.code covers layouts where Shift+W composes a different key.
      if (event.key.toLowerCase() !== "w" && event.code !== "KeyW") {
        return;
      }

      if (!panelRef.current?.contains(document.activeElement)) {
        return;
      }

      event.preventDefault();
      setVoiceError(null);
      voiceRef.current.toggle();
    };

    window.addEventListener("keydown", handleDictationKeys);

    return () => window.removeEventListener("keydown", handleDictationKeys);
  }, []);

  // Hands what a drop yielded to the store. Files that cannot serve as context
  // at all (a binary, an unreadable file) are named back to the user rather
  // than silently dropped — a dragged file that simply vanishes looks like the
  // whole feature did not work.
  const commitAttachments = (attachments: AttachedChatFile[], rejected: string[], notice?: string) => {
    const added = attachFiles(attachments);

    if (notice) {
      setAttachError(notice);
      return;
    }

    if (rejected.length > 0) {
      setAttachError(t("chat.attachmentRejected", { files: rejected.join(", ") }));
      return;
    }

    // Fewer taken on than offered also happens for a file that is already
    // attached, which needs no warning — only a full list does.
    setAttachError(
      added < attachments.length && useChatStore.getState().attachedFiles.length >= MAX_ATTACHED_FILES
        ? t("chat.attachmentLimit", { max: MAX_ATTACHED_FILES })
        : null
    );
  };

  // The image counterpart of commitAttachments. Kept apart rather than folded
  // in: the two lists have their own caps, and a rejected image needs its own
  // sentence — "not readable, attachable are text, PDF and Word files" is the
  // wrong advice for a 30 MB photo.
  const commitImages = (
    images: AttachedChatImage[],
    rejected: string[],
    reason: ImageAttachmentError | null
  ) => {
    const added = attachImages(images);

    if (rejected.length > 0) {
      setAttachError(
        reason === "tooLarge"
          ? t("chat.imageAttachmentTooLarge", { files: rejected.join(", ") })
          : t("chat.imageAttachmentRejected", { files: rejected.join(", ") })
      );
      return;
    }

    // Fewer taken on than offered also happens for a picture that is already
    // attached, which needs no warning — only a full list does.
    setAttachError(
      added < images.length &&
        useChatStore.getState().attachedImages.length >= MAX_ATTACHED_IMAGES_PER_MESSAGE
        ? t("chat.imageAttachmentLimit", { max: MAX_ATTACHED_IMAGES_PER_MESSAGE })
        : null
    );
  };

  // Images handed over by the webview: dropped from outside, pasted from the
  // clipboard or picked in the dialog. All three carry their bytes with them, so
  // they take the same path.
  const takeImageFiles = async (files: readonly File[]) => {
    const images: AttachedChatImage[] = [];
    const rejected: string[] = [];
    let reason: ImageAttachmentError | null = null;

    setIsAttaching(true);

    try {
      for (const file of files) {
        const result = await readAttachedImageFile(file);

        if (result.ok) {
          images.push(result.attachment);
        } else {
          rejected.push(file.name || t("chat.imageAttachmentUnnamed"));
          reason = result.reason;
        }
      }
    } finally {
      setIsAttaching(false);
    }

    commitImages(images, rejected, reason);
  };

  // Notes dragged out of the file tree. Files coming from the OS take the
  // native route below instead — they never reach a React drag event.
  // No image branch here on purpose: the file tree lists notes only, and
  // getDraggedVaultFilePaths filters the payload down to *.md on top of that, so
  // a picture can never arrive this way. Images from the vault are attached
  // through the picker or by dragging them out of the file manager.
  const takeVaultPaths = async (vaultPaths: string[]) => {
    const attachments: AttachedChatFile[] = [];
    const rejected: string[] = [];

    for (const path of vaultPaths) {
      const attachment = await readVaultAttachment(vaultFolderPath, path);

      if (attachment) {
        attachments.push(attachment);
      } else {
        rejected.push(fileNameFromPath(path));
      }
    }

    commitAttachments(attachments, rejected);
  };

  // Files dragged in from outside the app: converted to markdown first, so a
  // PDF or a Word document is as usable as context as a note is.
  const takeDroppedFiles = async (payload: DropPayload) => {
    const attachments: AttachedChatFile[] = [];
    const rejected: string[] = [];
    // A folder is worth its own sentence: it has a place to go.
    const folderNames = new Set(
      payload.entries.filter((entry) => entry.isDirectory).map((entry) => entry.name)
    );
    let notice = folderNames.size > 0 ? t("chat.attachmentFolder") : undefined;
    // Images take the vision path instead of the OCR converter: the point of
    // attaching one is to have the model *look* at it.
    const images: AttachedChatImage[] = [];
    const rejectedImages: string[] = [];
    let imageReason: ImageAttachmentError | null = null;

    setIsAttaching(true);

    try {
      for (const file of payload.files) {
        if (folderNames.has(file.name)) {
          continue;
        }

        if (isAttachableImageName(file.name) || file.type.startsWith("image/")) {
          const imageResult = await readAttachedImageFile(file);

          if (imageResult.ok) {
            images.push(imageResult.attachment);
          } else {
            rejectedImages.push(file.name);
            imageReason = imageResult.reason;
          }

          continue;
        }

        const result = await readDroppedAttachment(file);

        if (result.ok) {
          attachments.push(result.attachment);
        } else {
          rejected.push(file.name);
        }
      }
    } finally {
      setIsAttaching(false);
    }

    if (images.length > 0 || rejectedImages.length > 0) {
      commitImages(images, rejectedImages, imageReason);
    }

    // Second, so that with a mixed drop the file-side message is the one left
    // standing: it carries the folder notice, which is the more actionable of
    // the two.
    if (attachments.length > 0 || rejected.length > 0 || notice) {
      commitAttachments(attachments, rejected, notice);
    }
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!carriesAttachableFiles(event.dataTransfer)) {
      return;
    }

    // Without this the webview handles the drop itself and navigates away from
    // the app to the dropped file.
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setIsDropTarget(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
    // Crossing from one child of the panel into the next fires dragleave on the
    // one being left; only a pointer that really left the panel ends the state.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }

    setIsDropTarget(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!carriesAttachableFiles(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    setIsDropTarget(false);

    // The transfer is emptied as soon as this handler returns, so both payloads
    // are taken out of it here and only read afterwards.
    const vaultPaths = getDraggedVaultFilePaths(event.dataTransfer);
    const payload = carriesExternalFiles(event.dataTransfer)
      ? readDropPayload(event.dataTransfer)
      : null;

    if (vaultPaths.length > 0) {
      void takeVaultPaths(vaultPaths);
    }

    if (payload) {
      void takeDroppedFiles(payload);
    }
  };

  // Ctrl+V with a screenshot in the clipboard — the most direct way to ask about
  // something on screen, and the reason the picker below is only the fallback.
  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData?.files ?? []).filter((file) =>
      file.type.startsWith("image/")
    );

    if (images.length === 0) {
      return;
    }

    // Only once a picture is actually in the payload: a clipboard carrying both
    // text and an image (copying from a web page does) must still paste its text.
    event.preventDefault();
    void takeImageFiles(images);
  };

  const handleImagePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);

    // Cleared right away, so picking the same file twice in a row fires change
    // again instead of looking like nothing happened.
    event.target.value = "";

    if (files.length > 0) {
      void takeImageFiles(files);
    }
  };

  const handleSend = () => {
    const text = draft.trim();
    if (!text) {
      return;
    }

    // Only one turn runs at a time, whichever chat it belongs to. Read from the
    // store rather than the render, so a turn that just ended is not missed.
    if (useChatStore.getState().isStreaming) {
      if (queueMessage(text)) {
        setDraft("");
      }
      return;
    }

    setDraft("");
    scrollToBottom();
    void sendMessage(text);
  };

  // "Work into the text" goes back through the agent loop rather than pasting
  // the answer at the caret: the agent re-reads the document and proposes the
  // change where it belongs, which the user then accepts or discards inline.
  // The prompt quotes the answer back (the click can target an older message,
  // so "your last answer" would not identify it) — hence the action flag, which
  // keeps that quote out of the transcript.
  const handleApplyToDocument = (answer: string) => {
    if (isStreaming) {
      return;
    }

    scrollToBottom();
    void sendMessage(t("chat.applyToDocumentPrompt", { text: answer }), "applyToDocument");
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // While the microphone is open, Enter belongs to the dictation (stop and
    // insert) — the window-level handler above takes it.
    if (voice.status !== "idle") {
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  return (
    <section
      className={`chat-panel${isDropTarget ? " chat-panel--drop-target" : ""}`}
      aria-label={t("chat.panelLabel")}
      ref={panelRef}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Dropping files anywhere on the panel attaches them, so the hint covers
          the whole panel rather than marking one small target. */}
      {isDropTarget || isAttaching ? (
        <div className="chat-panel__dropzone" aria-hidden="true">
          {isAttaching ? <Loader2 className="size-5 animate-spin" /> : <Paperclip className="size-5" />}
          <span>{isAttaching ? t("chat.attachmentReading") : t("chat.dropFilesHint")}</span>
        </div>
      ) : null}

      <header className="chat-panel__header">
        <button
          type="button"
          className="chat-panel__header-button"
          aria-label={t("chat.back")}
          title={t("chat.back")}
          onClick={showOverview}
        >
          <ArrowLeft className="size-4" />
        </button>
        <h2 className="chat-panel__title">
          {activeSession?.title || t("chat.newChatTitle")}
        </h2>
        <button
          type="button"
          className="chat-panel__header-button"
          aria-label={t("chat.close")}
          title={t("chat.close")}
          onClick={closePanel}
        >
          <X className="size-4" />
        </button>
      </header>

      <div className="chat-panel__transcript">
        <div className="chat-panel__messages" ref={scrollRef}>
          {/* An untouched chat shows the history instead of an empty area; the
              first keystroke already clears it, so the composer is never
              competing with the list for attention. */}
          {isEmptyChat && draft.length === 0 ? (
            hasSessions ? (
              <RecentSessions />
            ) : (
              <p className="chat-panel__empty">
                {t("chat.empty")}
                {/* Dropping files here is invisible until someone tries it, so
                    the empty chat is where it gets said. */}
                <span className="chat-panel__empty-hint">{t("chat.emptyAttachHint")}</span>
              </p>
            )
          ) : null}

          {messages.map((message, index) => {
            if (message.role === "tool") {
              // A UI-only signal, not an editor action — the "In Text
              // einarbeiten" button on the assistant bubble above it already
              // communicates this, so a status line here would be redundant.
              if (message.toolName === FLAG_SUGGESTION_TOOL_NAME || hiddenStatuses.has(index)) {
                return null;
              }

              return (
                <ToolStatusLine
                  key={index}
                  toolName={message.toolName}
                  isError={message.content.startsWith("Error:")}
                />
              );
            }

            if (message.role === "assistant") {
              return (
                <AssistantMessage
                  key={index}
                  message={message}
                  // suggestsEdit is the model's own verdict that this reply offers
                  // a change nothing in the editor is waiting on — see
                  // FLAG_SUGGESTION_TOOL_NAME. Never derived from the reply text
                  // here: a button on every answer is what made it noise.
                  canApplyToDocument={canEditDocument && !isStreaming && (message.suggestsEdit ?? false)}
                  onApplyToDocument={handleApplyToDocument}
                  canUndo={!isStreaming && checkpointByMessage.has(index)}
                  onUndo={() => setUndoTarget(checkpointByMessage.get(index) ?? null)}
                />
              );
            }

            // The turn carrying an image get_image resolved is a user turn only
            // as far as the wire format is concerned — the user never wrote it,
            // so it stays out of the transcript. The get_image tool status line
            // above it is what tells them the image was looked at.
            if (message.imagePaths?.length) {
              return null;
            }

            // The instruction the agent hands itself for one step of a plan.
            // Nobody wrote it, and the plan's own step list above already shows
            // where the agent is — as a user bubble it would just be the same
            // list repeated in prose, once per step.
            if (message.action === "planStep") {
              return null;
            }

            // Likewise for a turn a button generated: its content is a long
            // instruction quoting the assistant's own answer, which as a user
            // bubble looked like the user had pasted that answer back. Show the
            // action that was clicked instead.
            if (message.action === "applyToDocument") {
              return (
                <div key={index} className="chat-message chat-message--user">
                  <div className="chat-tool-status">
                    <PencilLine className="size-3.5" />
                    <span>{t("chat.applyToDocument")}</span>
                  </div>
                </div>
              );
            }

            return (
              <div key={index} className="chat-message chat-message--user">
                {/* Which files were attached when this turn was sent. Same idea as
                    the selection quote below: context the turn carried, not words
                    the user wrote. */}
                {message.attachedFileNames?.length ? (
                  <div
                    className="chat-message__attachments"
                    title={message.attachedFileNames.join("\n")}
                  >
                    <Paperclip className="size-3 shrink-0" />
                    <span>{message.attachedFileNames.map(fileNameFromPath).join(", ")}</span>
                  </div>
                ) : null}

                {/* The pictures the turn was sent with, each opening full size.
                    Only the names are stored with the chat, so after a restart
                    what is left is a plain label. */}
                {message.attachedImageNames?.length ? (
                  <div className="chat-message__images">
                    {message.attachedImageNames.map((name, imageIndex) => {
                      const image = sentImages[message.attachedImageIds?.[imageIndex] ?? ""];

                      return image ? (
                        <button
                          key={imageIndex}
                          type="button"
                          className="chat-message__attachments chat-message__image"
                          title={t("chat.imageAttachmentView", { name })}
                          aria-label={t("chat.imageAttachmentView", { name })}
                          onClick={() => setPreviewImage(image)}
                        >
                          <img className="chat-panel__attachment-thumb" src={imagePreviewUrl(image)} alt="" />
                          <span>{name}</span>
                        </button>
                      ) : (
                        <div key={imageIndex} className="chat-message__attachments" title={name}>
                          <ImageIcon className="size-3 shrink-0" />
                          <span>{name}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {/* The passage this turn was asked about. It is not part of the
                    message the user typed, so it stays a quote above the bubble —
                    the same passage the model received as context. */}
                {message.selection ? (
                  <div className="chat-message__selection" title={message.selection}>
                    <TextQuote className="size-3 shrink-0" />
                    <span>{selectionPreview(message.selection)}</span>
                  </div>
                ) : null}
                <div className="chat-message__bubble">{message.content}</div>
                <MessageMeta content={message.content} />
              </div>
            );
          })}

          {activeSession?.plan?.length ? <PlanView plan={activeSession.plan} /> : null}

          {isAnswering ? (
            <div className="chat-message chat-message--assistant">
              <ThinkingDisclosure
                text={streamingThinking}
                isActive={!streamingText && isThinkingLine}
                activity={streamingActivity}
              />
              {streamingText ? (
                // Rendered as markdown while it streams, the same way the
                // finished message is: text that arrives as its own syntax and
                // then reflows into headings and lists once the turn ends reads
                // as two different answers.
                <div
                  className="chat-message__bubble chat-message__bubble--markdown"
                  dangerouslySetInnerHTML={{ __html: renderChatMarkdown(streamingText) }}
                />
              ) : streamingThinking && isThinkingLine ? null : (
                // Left out while the line above already says what is going on.
                <div className="chat-message__bubble">
                  <AgentActivity activityTool={streamingActivity} />
                </div>
              )}
            </div>
          ) : null}

          {error ? <p className="chat-panel__error">{error}</p> : null}
        </div>

        {!isFollowing && !isEmptyChat ? (
          <button
            type="button"
            className="chat-panel__scroll-down"
            aria-label={t("chat.scrollToBottom")}
            title={t("chat.scrollToBottom")}
            // Keeps the caret in the composer.
            onMouseDown={(event) => event.preventDefault()}
            onClick={scrollToBottom}
          >
            <ArrowDown className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <footer className="chat-panel__footer">
        {!loadedFolderPath ? (
          <p className="chat-panel__hint">{t("chat.noFolderHint")}</p>
        ) : null}

        {/* Only one turn runs at a time, so a message sent here is queued while
            another chat is being answered. Said out loud, because nothing else
            in this chat shows why it waits. */}
        {isStreaming && !isAnswering ? (
          <p className="chat-panel__hint">{t("chat.otherSessionBusy")}</p>
        ) : null}

        {/* The turn is over and the composer is free, but the reply is still
            being judged. On a local model that takes tens of seconds, and a
            proposal arriving out of nowhere afterwards is what this prevents. */}
        {isCheckingReply ? (
          <p className="chat-panel__hint chat-panel__hint--working">
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            <span>{t("chat.checkingReply")}</span>
          </p>
        ) : null}

        <StagedChangesCard
          changes={stagedChanges}
          isApplying={isApplyingStaged}
          onOpen={openStagedChange}
          onApplyAll={() => {
            // The open document's proposals are widgets in the editor; the
            // staging list only carries a marker for them, so they are settled
            // through the bridge rather than by the apply run.
            if (stagedChanges.some((change) => change.editorProposal)) {
              settleOpenDocumentProposals(true);
            }

            void useStagedChangesStore.getState().applyAll();
          }}
          onDiscardAll={() => {
            if (stagedChanges.some((change) => change.editorProposal)) {
              settleOpenDocumentProposals(false);
            }

            void useStagedChangesStore.getState().discardAll();
          }}
        />

        <QueuedMessages />

        {/* The files this chat answers from first. They stay attached until the
            user removes them or starts another chat, so they sit above the
            composer rather than travelling with a single message. */}
        {attachedFiles.length > 0 ? (
          <div className="chat-panel__attachments" aria-label={t("chat.attachmentsLabel")}>
            {attachedFiles.map((file) => (
              <span
                key={file.id}
                className="chat-panel__attachment"
                title={`${file.path || file.name}${file.truncated ? `\n${t("chat.attachmentTruncated")}` : ""}`}
              >
                <Paperclip className="size-3 shrink-0" />
                <span className="chat-panel__attachment-name">{file.name}</span>
                <button
                  type="button"
                  className="chat-panel__selection-drop"
                  aria-label={t("chat.attachmentDetach", { name: file.name })}
                  title={t("chat.attachmentDetach", { name: file.name })}
                  onClick={() => {
                    setAttachError(null);
                    removeAttachedFile(file.id);
                  }}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {/* The pictures the next message will carry. They leave the composer
            with it, unlike the file chips above. A thumbnail instead of an icon:
            what the chip shows is byte for byte what the model is sent. */}
        {attachedImages.length > 0 ? (
          <div
            className="chat-panel__attachments"
            aria-label={t("chat.imageAttachmentsLabel")}
          >
            {attachedImages.map((image) => (
              <span key={image.id} className="chat-panel__attachment">
                {/* Thumbnail and name are one button, so the whole chip opens
                    the picture while the X beside it stays its own target. */}
                <button
                  type="button"
                  className="chat-panel__attachment-open"
                  title={t("chat.imageAttachmentView", { name: image.name })}
                  aria-label={t("chat.imageAttachmentView", { name: image.name })}
                  onClick={() => setPreviewImage(image)}
                >
                  <img
                    className="chat-panel__attachment-thumb"
                    src={imagePreviewUrl(image)}
                    alt=""
                  />
                  <span className="chat-panel__attachment-name">{image.name}</span>
                </button>
                <button
                  type="button"
                  className="chat-panel__selection-drop"
                  aria-label={t("chat.imageAttachmentDetach", { name: image.name })}
                  title={t("chat.imageAttachmentDetach", { name: image.name })}
                  onClick={() => {
                    setAttachError(null);
                    removeAttachedImage(image.id);
                  }}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {attachError ? <p className="chat-panel__attach-error">{attachError}</p> : null}

        {/* What the editor currently has selected. Shown here because the
            passage travels with the next message as context — and because the
            document's own highlight is the unfocused one while the user types
            in this field. */}
        {editorSelection ? (
          <div
            className="chat-panel__selection"
            aria-label={t("chat.selectionAttached")}
            title={editorSelection}
          >
            <TextQuote className="size-3.5 shrink-0" />
            <span className="chat-panel__selection-text">{selectionPreview(editorSelection)}</span>
            <button
              type="button"
              className="chat-panel__selection-drop"
              aria-label={t("chat.selectionDetach")}
              title={t("chat.selectionDetach")}
              onClick={() => setEditorSelection("")}
            >
              <X className="size-3" />
            </button>
          </div>
        ) : null}

        {isRecording ? (
          <VoiceRecordingBanner
            level={voice.level}
            isRecording
            message={t("voice.dialogRecordingHint")}
            className="editor-view__feedback--chat"
          />
        ) : null}

        {isTranscribing ? <p className="voice-status">{t("voice.transcribing")}</p> : null}
        {voiceError ? <p className="voice-status voice-status--error">{voiceError}</p> : null}

        <div className="chat-panel__input-row">
          {/* Read-only rather than disabled while the mic is open: the field
              keeps the focus, so Enter/Esc and Ctrl+Shift+W stay with the
              recording instead of falling through to the document. */}
          <textarea
            ref={inputRef}
            className="chat-panel__input"
            value={draft}
            placeholder={t("chat.inputPlaceholder")}
            rows={2}
            readOnly={isRecording || isTranscribing}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
          />
          {isAnswering ? (
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t("chat.stop")}
              title={t("chat.stop")}
              onClick={cancel}
            >
              <Square size={12} fill="currentColor" strokeWidth={0} />
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon"
            aria-label={isStreaming ? t("chat.queueAdd") : t("chat.send")}
            title={isStreaming ? t("chat.queueAdd") : t("chat.send")}
            disabled={!draft.trim() || (isStreaming && !activeSession)}
            onClick={handleSend}
          >
            {isStreaming ? <ListEnd className="size-4" /> : <SendHorizontal className="size-4" />}
          </Button>
        </div>

        <div className="chat-panel__controls">
          <AssistantSelect onAssistantSettingsRequest={onAssistantSettingsRequest} />
          {/* Drop and paste are the quick ways in, but both are invisible until
              someone tries them — this is what makes attaching a picture
              discoverable at all. */}
          <button
            type="button"
            className="chat-panel__attach-image"
            title={t("chat.attachImage")}
            aria-label={t("chat.attachImage")}
            onClick={() => imageInputRef.current?.click()}
          >
            <ImageIcon className="size-4" aria-hidden="true" />
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"
            multiple
            hidden
            onChange={handleImagePick}
          />
          {platform.features.voiceInput ? (
            <button
              type="button"
              className="voice-mic-button voice-mic-button--chat"
              disabled={isTranscribing || voice.status === "starting"}
              title={`${isRecording ? t("voice.micStop") : t("voice.micStart")} (${formatBinding(t, DICTATION_BINDING)})`}
              aria-label={isRecording ? t("voice.micStop") : t("voice.micStart")}
              onClick={() => {
                setVoiceError(null);
                voice.toggle();
              }}
            >
              {isTranscribing ? (
                <Loader2 className="voice-mic-button__icon voice-mic-button__icon--spinning" aria-hidden="true" />
              ) : isRecording ? (
                <Square className="voice-mic-button__icon" fill="currentColor" strokeWidth={0} aria-hidden="true" />
              ) : (
                <Mic className="voice-mic-button__icon" aria-hidden="true" />
              )}
            </button>
          ) : null}
          {knowledgeBaseReady ? (
            <Toggle
              pressed={useKnowledgeBase}
              className="ai-thinking-toggle"
              aria-label={t("chat.knowledgeBase")}
              title={useKnowledgeBase ? t("chat.knowledgeBaseOn") : t("chat.knowledgeBaseOff")}
              onClick={() => setUseKnowledgeBase(!useKnowledgeBase)}
            >
              <Library className="size-4" />
            </Toggle>
          ) : null}
          <Toggle
            pressed={thinkingEnabled}
            className="ai-thinking-toggle"
            aria-label={t("chat.thinking")}
            title={thinkingEnabled ? t("chat.thinkingOn") : t("chat.thinkingOff")}
            onClick={() => {
              updateSettings({ thinkingMode: thinkingEnabled ? "off" : "default" });
            }}
          >
            <Brain className="size-4" />
          </Toggle>
          {/* Last in the row, next to the controls that change what a request
              costs, and out of the way of the input it reports on. */}
          <ContextUsageRing />
        </div>

        {/* Always visible, not only in an empty chat: a chat with a history
            opens on the session list, and an assistant can carry any name, so
            nothing else here reliably says that the other side is an AI. */}
        <p className="chat-panel__hint chat-panel__hint--notice">{t("chat.aiNotice")}</p>
      </footer>

      <UndoTurnDialog
        open={undoTarget !== null}
        isReverting={isApplyingStaged}
        onCancel={() => setUndoTarget(null)}
        onConfirm={() => {
          const target = undoTarget;
          setUndoTarget(null);

          if (target) {
            void useStagedChangesStore.getState().revertTo(target);
          }
        }}
      />

      <ImagePreviewDialog
        src={previewImage ? imagePreviewUrl(previewImage) : null}
        name={previewImage?.name ?? ""}
        onClose={() => setPreviewImage(null)}
      />

      <VoiceModelDownloadDialog
        open={voice.isModelDialogOpen}
        onClose={voice.closeModelDialog}
        onDownloaded={voice.handleModelDownloaded}
      />
    </section>
  );
}
