import type { AttachedChatFile } from "@/lib/chat/attachedFiles";
import type { AttachedChatImage } from "@/lib/chat/imageAttachments";

/**
 * A message the user sent while another turn was still running. It keeps what
 * was in the composer at that moment: "this passage" and "this picture" mean
 * the ones on screen while typing, not whatever is there when its turn comes.
 *
 * Never persisted, so nothing starts on its own after a restart.
 */
export type QueuedMessage = {
  id: string;
  // The chat it was written in, and the only one it is ever sent to.
  sessionId: string;
  text: string;
  selection: string;
  images: AttachedChatImage[];
  files: AttachedChatFile[];
  useKnowledgeBase: boolean;
};

export type QueueConditions = {
  isStreaming: boolean;
  // The previous reply is still being judged and may yet open a proposal.
  isCheckingReply: boolean;
  isPaused: boolean;
  // A proposal in the open document nobody has accepted or discarded yet. It
  // blocks further proposals, and the next message usually builds on it.
  hasOpenProposal: boolean;
  editingId: string | null;
  // The message the user asked to have answered now.
  forcedId: string | null;
};

/** The message whose turn it is, or null while the queue has to wait. */
export function nextQueuedMessage(
  queue: readonly QueuedMessage[],
  conditions: QueueConditions
): QueuedMessage | null {
  if (conditions.isStreaming) {
    return null;
  }

  // An explicit "now" outranks every reason to wait except the running turn.
  const forced = queue.find((message) => message.id === conditions.forcedId);

  if (forced) {
    return forced;
  }

  if (conditions.isCheckingReply || conditions.isPaused || conditions.hasOpenProposal) {
    return null;
  }

  const head = queue[0];

  // Holds the whole queue rather than skipping ahead: the order is the user's.
  return head && head.id !== conditions.editingId ? head : null;
}
