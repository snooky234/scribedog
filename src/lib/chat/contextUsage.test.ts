import { describe, expect, it } from "vitest";

import type { AiChatMessage } from "@/lib/aiClient";
import {
  countMessagesOutsideWindow,
  createContextMeter,
  estimateRequestTokens,
  latestContextUsage,
  summarizeContext
} from "./contextUsage";

describe("estimateRequestTokens", () => {
  it("counts the whole body at about four characters per token", () => {
    const body = { system: "x".repeat(400), messages: [{ role: "user", content: "y".repeat(400) }] };

    expect(estimateRequestTokens(body)).toBe(Math.ceil(JSON.stringify(body).length / 4));
  });

  it("counts an image at a flat rate instead of by its payload", () => {
    const payload = "A".repeat(200_000);
    const withoutImage = estimateRequestTokens({ messages: [{ role: "user", content: "hi" }] });

    const ollama = estimateRequestTokens({ messages: [{ role: "user", content: "hi", images: [payload] }] });
    const openAi = estimateRequestTokens({
      messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: `data:image/png;base64,${payload}` } }] }]
    });
    const anthropic = estimateRequestTokens({
      messages: [
        { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: payload } }] }
      ]
    });

    for (const estimate of [ollama, openAi, anthropic]) {
      expect(estimate).toBeGreaterThan(withoutImage + 500);
      expect(estimate).toBeLessThan(withoutImage + 1200);
    }
  });
});

describe("createContextMeter", () => {
  it("uses the reported counts where the endpoint sends them", () => {
    const meter = createContextMeter(1000);
    meter.output("abcd".repeat(50));
    meter.reportPrompt(1200);
    meter.reportOutput(42);

    expect(meter.result()).toEqual({ promptTokens: 1200, outputTokens: 42, estimated: false });
  });

  it("falls back to the estimate when nothing is reported", () => {
    const meter = createContextMeter(1000);
    meter.output("abcd".repeat(50));

    expect(meter.result()).toEqual({ promptTokens: 1000, outputTokens: 50, estimated: true });
  });

  it("distrusts a prompt count far below the request's size (prompt cache)", () => {
    const meter = createContextMeter(8000);
    meter.reportPrompt(120);
    meter.reportOutput(30);

    expect(meter.result()).toEqual({ promptTokens: 8000, outputTokens: 30, estimated: true });
  });

  it("ignores counts that are not positive numbers", () => {
    const meter = createContextMeter(500);
    meter.reportPrompt(Number.NaN);
    meter.reportOutput(0);

    expect(meter.result()).toEqual({ promptTokens: 500, outputTokens: 0, estimated: true });
  });
});

describe("summarizeContext", () => {
  it("adds request and answer and compares them with the configured length", () => {
    const summary = summarizeContext({ promptTokens: 6000, outputTokens: 2000, estimated: false }, 32000);

    expect(summary).toEqual({ used: 8000, limit: 32000, free: 24000, ratio: 0.25, percent: 25, level: "ok" });
  });

  it("raises the level as the window fills", () => {
    expect(summarizeContext({ promptTokens: 7600, outputTokens: 0, estimated: false }, 10000).level).toBe("high");
    expect(summarizeContext({ promptTokens: 9000, outputTokens: 0, estimated: false }, 10000).level).toBe("full");
  });

  it("caps the ring but not the percentage on an overrun", () => {
    const summary = summarizeContext({ promptTokens: 10400, outputTokens: 0, estimated: false }, 10000);

    expect(summary.ratio).toBe(1);
    expect(summary.percent).toBe(104);
    expect(summary.free).toBe(0);
  });
});

describe("latestContextUsage", () => {
  it("returns the window of the newest step that recorded one", () => {
    const messages: AiChatMessage[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b", context: { promptTokens: 10, outputTokens: 1, estimated: false } },
      { role: "user", content: "c" },
      { role: "assistant", content: "d", context: { promptTokens: 20, outputTokens: 2, estimated: true } },
      { role: "user", content: "e" }
    ];

    expect(latestContextUsage(messages)).toEqual({ promptTokens: 20, outputTokens: 2, estimated: true });
  });

  it("is null for a chat without a measured step", () => {
    expect(latestContextUsage([{ role: "user", content: "a" }, { role: "assistant", content: "b" }])).toBeNull();
  });
});

describe("countMessagesOutsideWindow", () => {
  it("counts the visible messages the trimmed history leaves out", () => {
    const long = "x".repeat(400); // ~100 tokens each
    const messages: AiChatMessage[] = [
      { role: "user", content: long },
      { role: "assistant", content: long },
      { role: "user", content: long },
      { role: "assistant", content: long }
    ];

    // Budget 0.6 * 400 = 240 tokens: room for the last two messages only.
    expect(countMessagesOutsideWindow(messages, "", 400)).toBe(2);
    expect(countMessagesOutsideWindow(messages, "", 100000)).toBe(0);
  });
});
