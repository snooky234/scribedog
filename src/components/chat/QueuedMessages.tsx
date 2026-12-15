import { useEffect, useState } from "react";
import { Image as ImageIcon, ListEnd, Pencil, Play, TextQuote, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import type { QueuedMessage } from "@/lib/chat/messageQueue";
import { useChatStore } from "@/store/useChatStore";
import { useStagedChangesStore } from "@/store/useStagedChangesStore";

function QueuedMessageRow({ message }: { message: QueuedMessage }) {
  const { t } = useTranslation();
  const isEditing = useChatStore((state) => state.editingQueuedId === message.id);
  const isStarting = useChatStore((state) => state.forcedQueuedId === message.id);
  const sendQueuedNow = useChatStore((state) => state.sendQueuedNow);
  const updateQueuedMessage = useChatStore((state) => state.updateQueuedMessage);
  const removeQueuedMessage = useChatStore((state) => state.removeQueuedMessage);
  const setEditing = useChatStore((state) => state.setEditingQueuedMessage);
  const [draft, setDraft] = useState(message.text);

  const save = () => {
    if (draft.trim()) {
      updateQueuedMessage(message.id, draft);
      setEditing(null);
    }
  };

  if (isEditing) {
    return (
      <li className="chat-queue__item">
        <textarea
          autoFocus
          className="chat-panel__input chat-queue__edit"
          aria-label={t("chat.queueEdit")}
          value={draft}
          rows={2}
          onFocus={({ target }) => target.setSelectionRange(target.value.length, target.value.length)}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Enter that confirms an IME candidate is not a "save".
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setEditing(null);
            }
          }}
        />
        <div className="chat-queue__actions">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" size="sm" disabled={!draft.trim()} onClick={save}>
            {t("common.save")}
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="chat-queue__item">
      <div className="chat-queue__text" title={message.text}>
        {message.text}
      </div>
      <div className="chat-queue__actions">
        {/* What else travels with the message, since the composer no longer
            shows it. */}
        {message.images.length > 0 ? (
          <span
            className="chat-queue__context"
            title={message.images.map((image) => image.name).join("\n")}
          >
            <ImageIcon className="size-3.5" aria-hidden="true" />
            {message.images.length}
          </span>
        ) : null}
        {message.selection ? (
          <span className="chat-queue__context" title={message.selection}>
            <TextQuote className="size-3.5" aria-hidden="true" />
          </span>
        ) : null}
        <button
          type="button"
          className="chat-queue__now"
          title={t("chat.queueSendNowTitle")}
          disabled={isStarting}
          onClick={() => sendQueuedNow(message.id)}
        >
          <Play className="size-3" aria-hidden="true" />
          {t("chat.queueSendNow")}
        </button>
        <button
          type="button"
          className="chat-queue__icon"
          title={t("chat.queueEdit")}
          aria-label={t("chat.queueEdit")}
          disabled={isStarting}
          onClick={() => {
            setDraft(message.text);
            setEditing(message.id);
          }}
        >
          <Pencil className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chat-queue__icon"
          title={t("chat.queueRemove")}
          aria-label={t("chat.queueRemove")}
          onClick={() => removeQueuedMessage(message.id)}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

/** The messages of the chat on screen that are still waiting for their turn. */
export function QueuedMessages() {
  const { t } = useTranslation();
  const queuedMessages = useChatStore((state) => state.queuedMessages);
  const activeSessionId = useChatStore((state) => state.activeSessionId);
  const isPaused = useChatStore((state) => state.isQueuePaused);
  const isStreaming = useChatStore((state) => state.isStreaming);
  const resumeQueue = useChatStore((state) => state.resumeQueue);
  const hasOpenProposal = useStagedChangesStore((state) =>
    state.changes.some((change) => change.editorProposal)
  );

  // An edit nobody can finish any more would hold the queue for good.
  useEffect(() => () => useChatStore.getState().setEditingQueuedMessage(null), [activeSessionId]);

  const messages = queuedMessages.filter((message) => message.sessionId === activeSessionId);

  if (messages.length === 0) {
    return null;
  }

  return (
    <div className="chat-queue" aria-label={t("chat.queueTitle", { count: messages.length })}>
      <div className="chat-queue__header">
        <ListEnd className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("chat.queueTitle", { count: messages.length })}</span>
        {isPaused ? (
          <button type="button" className="chat-queue__now chat-queue__resume" onClick={resumeQueue}>
            <Play className="size-3" aria-hidden="true" />
            {t("chat.queueResume")}
          </button>
        ) : null}
      </div>

      {isPaused ? (
        <p className="chat-panel__hint">{t("chat.queuePaused")}</p>
      ) : hasOpenProposal && !isStreaming ? (
        <p className="chat-panel__hint">{t("chat.queueWaitsForReview")}</p>
      ) : null}

      <ul className="chat-queue__list">
        {messages.map((message) => (
          <QueuedMessageRow key={message.id} message={message} />
        ))}
      </ul>
    </div>
  );
}
