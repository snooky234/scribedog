import type { HostToWebview, VaultRpcMethod, WebviewToHost } from "@/vscode/protocol";

// The wire to the extension host: postMessage both ways, plus a small RPC
// layer for the vault storage (src/platform/vscode/index.ts).

type VsCodeApi = {
  postMessage(message: unknown): void;
};

declare function acquireVsCodeApi(): VsCodeApi;

// acquireVsCodeApi may be called exactly once per webview.
const vscode = acquireVsCodeApi();

export function postToHost(message: WebviewToHost): void {
  vscode.postMessage(message);
}

type Listener = (message: HostToWebview) => void;

const listeners = new Set<Listener>();
// Messages that arrive before React subscribed (between "init" and the first
// effect) wait here instead of being dropped.
const backlog: HostToWebview[] = [];

let rpcSequence = 0;
const pendingCalls = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

/** The error a missing file produces; ScribeDog code checks for "not found" in the message. */
export class VaultNotFoundError extends Error {}

window.addEventListener("message", (event: MessageEvent<HostToWebview>) => {
  const message = event.data;

  if (message.type === "rpcResult") {
    const call = pendingCalls.get(message.id);
    pendingCalls.delete(message.id);

    if (!call) {
      return;
    }

    if (message.ok) {
      call.resolve(message.value);
    } else if (message.code === "NotFound") {
      call.reject(new VaultNotFoundError(`File not found: ${message.error}`));
    } else {
      call.reject(new Error(message.error));
    }

    return;
  }

  if (listeners.size === 0) {
    backlog.push(message);
    return;
  }

  for (const listener of listeners) {
    listener(message);
  }
});

export function onHostMessage(listener: Listener): () => void {
  listeners.add(listener);

  for (const message of backlog.splice(0)) {
    listener(message);
  }

  return () => {
    listeners.delete(listener);
  };
}

export function callVault<T>(method: VaultRpcMethod, ...args: unknown[]): Promise<T> {
  const id = ++rpcSequence;

  return new Promise<T>((resolve, reject) => {
    pendingCalls.set(id, { resolve: resolve as (value: unknown) => void, reject });
    postToHost({ type: "rpc", id, method, args });
  });
}
