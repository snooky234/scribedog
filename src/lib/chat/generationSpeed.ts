/**
 * How fast a model wrote one answer, shown as "66.2 tokens/s" under the reply.
 *
 * The rate is about generation, not about waiting: the clock starts with the
 * first output that arrives, so the time a backend spends reading a long
 * prompt does not drag the number down. What the endpoint reports wins over
 * what the client can measure, in this order:
 *
 * 1. the backend's own token count *and* duration (Ollama's `eval_count` /
 *    `eval_duration`, llama.cpp's `timings`): exact, nothing left to guess;
 * 2. a reported token count (`usage.completion_tokens`, Anthropic's
 *    `output_tokens`) over the measured time from first to last output;
 * 3. neither: an estimate from the streamed characters (about four per token),
 *    flagged as such, so the transcript can mark it "≈" instead of passing a
 *    guess off as a measurement.
 */

/** One answer's rate; `estimated` when the token count is guessed from the text. */
export type GenerationSpeed = { tokensPerSecond: number; estimated: boolean };

// A rough English/German average. Only ever used for the "≈" figure.
const CHARS_PER_TOKEN = 4;

// Below this the measured span is mostly network jitter (a whole answer that
// arrived in one or two chunks), and the quotient would be nonsense.
const MIN_MEASURED_MS = 150;

export type SpeedMeter = {
  /** A piece of streamed output (answer or reasoning text) arrived. */
  output: (chunk: string) => void;
  /** The endpoint's own count of generated tokens, and its duration when it has one. */
  reportUsage: (outputTokens: number, durationMs?: number) => void;
  /** The rate, or null when there is too little to say anything sensible. */
  result: () => GenerationSpeed | null;
};

export function createSpeedMeter(now: () => number = () => performance.now()): SpeedMeter {
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let chars = 0;
  let reportedTokens: number | null = null;
  let reportedMs: number | null = null;

  return {
    output(chunk) {
      if (!chunk) {
        return;
      }

      const at = now();
      firstAt ??= at;
      lastAt = at;
      chars += chunk.length;
    },

    reportUsage(outputTokens, durationMs) {
      if (Number.isFinite(outputTokens) && outputTokens > 0) {
        reportedTokens = outputTokens;
      }

      if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0) {
        reportedMs = durationMs;
      }
    },

    result() {
      if (reportedTokens !== null && reportedMs !== null) {
        return { tokensPerSecond: (reportedTokens / reportedMs) * 1000, estimated: false };
      }

      const measuredMs = firstAt !== null && lastAt !== null ? lastAt - firstAt : 0;

      if (measuredMs < MIN_MEASURED_MS) {
        return null;
      }

      if (reportedTokens !== null) {
        return { tokensPerSecond: (reportedTokens / measuredMs) * 1000, estimated: false };
      }

      const estimatedTokens = chars / CHARS_PER_TOKEN;

      if (estimatedTokens < 1) {
        return null;
      }

      return { tokensPerSecond: (estimatedTokens / measuredMs) * 1000, estimated: true };
    }
  };
}

/** One decimal, in the UI language's number format ("66,2" in German). */
export function formatTokensPerSecond(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
}
