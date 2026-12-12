import { describe, expect, it } from "vitest";

import { createSpeedMeter, formatTokensPerSecond } from "./generationSpeed";

function clock(times: number[]) {
  let index = 0;
  return () => times[Math.min(index++, times.length - 1)];
}

describe("createSpeedMeter", () => {
  it("prefers the backend's own count and duration", () => {
    const meter = createSpeedMeter(clock([0, 10]));
    meter.output("a");
    meter.output("b");
    meter.reportUsage(100, 2000);

    expect(meter.result()).toEqual({ tokensPerSecond: 50, estimated: false });
  });

  it("divides a reported count by the span from first to last output", () => {
    const meter = createSpeedMeter(clock([1000, 1500, 3000]));
    meter.output("Hallo");
    meter.output(" Welt");
    meter.output("!");
    meter.reportUsage(40);

    expect(meter.result()).toEqual({ tokensPerSecond: 20, estimated: false });
  });

  it("estimates from the characters when nothing is reported", () => {
    const meter = createSpeedMeter(clock([0, 1000]));
    meter.output("x".repeat(40));
    meter.output("x".repeat(40));

    expect(meter.result()).toEqual({ tokensPerSecond: 20, estimated: true });
  });

  it("says nothing about an answer that arrived in one piece", () => {
    const meter = createSpeedMeter(clock([0]));
    meter.output("whole answer at once");

    expect(meter.result()).toBeNull();
  });

  it("ignores empty chunks and nonsense usage", () => {
    const meter = createSpeedMeter(clock([0, 500, 1000]));
    meter.output("");
    meter.output("abcd");
    meter.output("abcd");
    meter.reportUsage(0, Number.NaN);

    // The empty chunk takes no timestamp: 8 characters, 2 tokens in 0.5 s.
    expect(meter.result()).toEqual({ tokensPerSecond: 4, estimated: true });
  });
});

describe("formatTokensPerSecond", () => {
  it("uses the locale's decimal separator and one decimal", () => {
    expect(formatTokensPerSecond(66.24, "de")).toBe("66,2");
    expect(formatTokensPerSecond(66.25, "en")).toBe("66.3");
    expect(formatTokensPerSecond(7, "en")).toBe("7.0");
  });
});
