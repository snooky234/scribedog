import { describe, expect, it } from "vitest";

import { nextQueuedMessage, type QueueConditions, type QueuedMessage } from "./messageQueue";

function queued(id: string): QueuedMessage {
  return { id, sessionId: "s", text: id, selection: "", images: [], files: [], useKnowledgeBase: true };
}

const idle: QueueConditions = {
  isStreaming: false,
  isCheckingReply: false,
  isPaused: false,
  hasOpenProposal: false,
  editingId: null,
  forcedId: null
};
const queue = [queued("a"), queued("b")];
const next = (conditions: Partial<QueueConditions>) =>
  nextQueuedMessage(queue, { ...idle, ...conditions })?.id ?? null;

describe("nextQueuedMessage", () => {
  it("takes the oldest message once nothing is running", () => {
    expect(next({})).toBe("a");
    expect(nextQueuedMessage([], idle)).toBeNull();
  });

  it("waits for every reason to wait", () => {
    expect(next({ isStreaming: true })).toBeNull();
    expect(next({ isCheckingReply: true })).toBeNull();
    expect(next({ isPaused: true })).toBeNull();
    expect(next({ hasOpenProposal: true })).toBeNull();
  });

  it("does not skip a message that is being edited", () => {
    expect(next({ editingId: "a" })).toBeNull();
    expect(next({ editingId: "b" })).toBe("a");
  });

  it("lets a forced message past everything but the running turn", () => {
    const waiting = { isCheckingReply: true, isPaused: true, hasOpenProposal: true };

    expect(next({ ...waiting, forcedId: "b" })).toBe("b");
    expect(next({ forcedId: "b", isStreaming: true })).toBeNull();
  });
});
