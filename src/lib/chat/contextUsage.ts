/**
 * How much of the model's context window a chat already fills, shown as the
 * ring in the chat panel's control row.
 *
 * The figure is the size of the last request the agent sent plus the answer
 * that came back: that is what the model held in its window at the end of
 * the last step, and what the next request starts from. As with the
 * generation speed (generationSpeed.ts), what the endpoint reports wins over
 * what the client can work out:
 *
 * 1. the backend's own prompt token count (Anthropic's `input_tokens`,
 *    `usage.prompt_tokens`, Ollama's `prompt_eval_count`), and its output
 *    count where it sends one;
 * 2. neither: an estimate from the request body itself, system prompt and
 *    tool definitions included (about four characters per token), flagged as
 *    such so the panel can say "≈" instead of passing a guess off as a count.
 *
 * The limit is the configured context length, not the model's nominal
 * window: it is what the history is trimmed against and what Ollama is told
 * to allocate (`num_ctx`), so it is the number that decides when older
 * messages stop being sent.
 */

import type { AiChatMessage } from "@/lib/aiClient";
import { selectMessagesForModel } from "@/lib/chat/contextWindow";

/** One step's window: the request as sent and the answer to it. */
export type ContextUsage = { promptTokens: number; outputTokens: number; estimated: boolean };

// Same crude unit as contextWindow.ts: only ever used for the "≈" figure.
const CHARS_PER_TOKEN = 4;

// What an attached picture costs varies by provider and resolution (a few
// hundred to well over a thousand tokens). A middle value keeps the estimate
// in the right order of magnitude without counting the base64 payload, which
// would put a single photo at a hundred thousand "tokens".
const TOKENS_PER_IMAGE = 800;

// Prompt caching (llama.cpp, Ollama with a kept-alive model) can make a
// backend report only the part of the prompt it had to evaluate anew. A count
// far below what the request plainly contains is that, not the real size.
const MIN_PLAUSIBLE_REPORT_RATIO = 0.5;

/** Above this share of the window the ring turns to its warning colour. */
export const CONTEXT_HIGH_RATIO = 0.75;
/** Above this share it shows as nearly full. */
export const CONTEXT_FULL_RATIO = 0.9;

/**
 * Estimated token size of a request body: every string in it (system prompt,
 * messages, tool schemas, the JSON framing around them), with image payloads
 * counted at a flat rate instead of by their base64 length.
 */
export function estimateRequestTokens(body: unknown): number {
  let images = 0;

  const text = JSON.stringify(body, function replacer(this: unknown, key: string, value: unknown) {
    // Ollama: `images: ["<base64>", ...]` on a message.
    if (key === "images" && Array.isArray(value)) {
      images += value.length;
      return undefined;
    }

    if (typeof value === "string") {
      // OpenAI-shaped: `image_url: { url: "data:image/png;base64,..." }`.
      if (value.startsWith("data:image/")) {
        images += 1;
        return "";
      }

      // Anthropic: `source: { type: "base64", media_type, data }`.
      const holder = this as { type?: unknown } | null;

      if (key === "data" && holder?.type === "base64") {
        images += 1;
        return "";
      }
    }

    return value;
  });

  return Math.ceil((text?.length ?? 0) / CHARS_PER_TOKEN) + images * TOKENS_PER_IMAGE;
}

export type ContextMeter = {
  /** A piece of streamed output (answer, reasoning or tool arguments) arrived. */
  output: (chunk: string) => void;
  /** The endpoint's count of the request's tokens. */
  reportPrompt: (tokens: number) => void;
  /** The endpoint's count of the generated tokens. */
  reportOutput: (tokens: number) => void;
  result: () => ContextUsage;
};

/** Collects one step's figures; `estimatedPromptTokens` comes from estimateRequestTokens. */
export function createContextMeter(estimatedPromptTokens: number): ContextMeter {
  let reportedPrompt: number | null = null;
  let reportedOutput: number | null = null;
  let outputChars = 0;

  const isCount = (value: number) => Number.isFinite(value) && value > 0;

  return {
    output(chunk) {
      outputChars += chunk.length;
    },

    reportPrompt(tokens) {
      if (isCount(tokens)) {
        reportedPrompt = tokens;
      }
    },

    reportOutput(tokens) {
      if (isCount(tokens)) {
        reportedOutput = tokens;
      }
    },

    result() {
      const estimatedOutput = Math.ceil(outputChars / CHARS_PER_TOKEN);
      const promptTrusted =
        reportedPrompt !== null && reportedPrompt >= estimatedPromptTokens * MIN_PLAUSIBLE_REPORT_RATIO;

      return {
        promptTokens: promptTrusted ? reportedPrompt! : estimatedPromptTokens,
        outputTokens: reportedOutput ?? estimatedOutput,
        estimated: !promptTrusted
      };
    }
  };
}

/** The window of the most recent step in a conversation, if any step recorded one. */
export function latestContextUsage(messages: readonly AiChatMessage[]): ContextUsage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];

    if (message.role === "assistant" && message.context) {
      return message.context;
    }
  }

  return null;
}

export type ContextLevel = "ok" | "high" | "full";

export type ContextSummary = {
  used: number;
  limit: number;
  free: number;
  /** 0..1, capped: a window the backend overran still draws as a full ring. */
  ratio: number;
  /** Whole percent, not capped, so an overrun is visible as "104 %". */
  percent: number;
  level: ContextLevel;
};

export function summarizeContext(usage: ContextUsage, contextLength: number): ContextSummary {
  const limit = Math.max(1, Math.floor(contextLength));
  const used = Math.max(0, Math.round(usage.promptTokens + usage.outputTokens));
  const share = used / limit;

  return {
    used,
    limit,
    free: Math.max(0, limit - used),
    ratio: Math.min(1, share),
    percent: Math.round(share * 100),
    level: share >= CONTEXT_FULL_RATIO ? "full" : share >= CONTEXT_HIGH_RATIO ? "high" : "ok"
  };
}

/**
 * How many of the conversation's messages the next request would leave out,
 * by the same rule the agent trims its history with (selectMessagesForModel).
 * Only messages the user can see in the transcript are counted: a tool result
 * that drops out of the window is not something anyone scrolled past.
 */
export function countMessagesOutsideWindow(
  messages: readonly AiChatMessage[],
  systemPrompt: string,
  contextLength: number
): number {
  const sent = new Set(selectMessagesForModel([...messages], systemPrompt, contextLength));

  return messages.filter(
    (message) => !sent.has(message) && (message.role === "user" || message.role === "assistant") && message.content.trim()
  ).length;
}

/** Thousands separators in the UI language ("32.000" in German). */
export function formatTokenCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}
