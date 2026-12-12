import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultAiSettings, type AiSettings } from "@/store/useAiSettingsStore";

// The probe talks to the endpoint through Tauri's http plugin, which has no
// implementation outside the app shell.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));

const { lmStudioModelLoadState, ollamaModelLoadState, probeModelLoadState, withFirstSignOfLife } = await import(
  "./aiClient"
);

function jsonResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

function settingsFor(overrides: Partial<AiSettings>): AiSettings {
  return { ...defaultAiSettings, ...overrides };
}

describe("ollamaModelLoadState", () => {
  it("finds the model in /api/ps, with or without its tag", () => {
    const payload = { models: [{ name: "llama3:latest", model: "llama3:latest" }, { name: "qwen3:8b" }] };

    expect(ollamaModelLoadState(payload, "llama3")).toBe("loaded");
    expect(ollamaModelLoadState(payload, "Qwen3:8B")).toBe("loaded");
  });

  // /api/ps lists only what is in memory: absent means the request loads it.
  it("reports a model missing from the list as not loaded", () => {
    expect(ollamaModelLoadState({ models: [{ name: "qwen3:8b" }] }, "qwen3:14b")).toBe("not-loaded");
    expect(ollamaModelLoadState({ models: [] }, "llama3")).toBe("not-loaded");
  });

  it("says nothing about an answer of another shape", () => {
    expect(ollamaModelLoadState({}, "llama3")).toBe("unknown");
    expect(ollamaModelLoadState(null, "llama3")).toBe("unknown");
  });
});

describe("lmStudioModelLoadState", () => {
  const payload = {
    data: [
      { id: "qwen2.5-7b-instruct", state: "loaded" },
      { id: "gemma-3-12b", state: "not-loaded" }
    ]
  };

  it("reads the state of the listed model", () => {
    expect(lmStudioModelLoadState(payload, "qwen2.5-7b-instruct")).toBe("loaded");
    expect(lmStudioModelLoadState(payload, "Gemma-3-12B")).toBe("not-loaded");
  });

  // Unlike Ollama's list this one holds every downloaded model, so a missing
  // id is a spelling question, not proof that the model is not loaded.
  it("says nothing about a model it does not list", () => {
    expect(lmStudioModelLoadState(payload, "mistral-7b")).toBe("unknown");
    expect(lmStudioModelLoadState({ data: [{ id: "x", state: "loading" }] }, "x")).toBe("unknown");
    expect(lmStudioModelLoadState({}, "x")).toBe("unknown");
  });
});

describe("probeModelLoadState", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("asks Ollama's /api/ps", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ models: [] }));

    const state = await probeModelLoadState(
      settingsFor({ provider: "ollama", apiUrl: "http://localhost:11434", model: "llama3" })
    );

    expect(state).toBe("not-loaded");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://localhost:11434/api/ps");
  });

  it("asks LM Studio's /api/v0/models", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [{ id: "m", state: "loaded" }] }));

    const state = await probeModelLoadState(
      settingsFor({ provider: "lmstudio", apiUrl: "http://localhost:1234/v1", model: "m" })
    );

    expect(state).toBe("loaded");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://localhost:1234/api/v0/models");
  });

  it("makes no request for a provider that cannot say", async () => {
    for (const provider of ["jan", "openai", "anthropic", "mistral"] as const) {
      expect(await probeModelLoadState(settingsFor({ provider, apiKey: "k", model: "m" }))).toBe("unknown");
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  // An older server without the route must not stop the turn.
  it("turns a failed probe into unknown", async () => {
    fetchMock.mockRejectedValueOnce(new Error("connection refused"));

    expect(
      await probeModelLoadState(settingsFor({ provider: "ollama", apiUrl: "http://localhost:11434", model: "m" }))
    ).toBe("unknown");
  });
});

describe("withFirstSignOfLife", () => {
  it("fires once, on the first chunk of any kind, and still passes every chunk on", () => {
    const onAlive = vi.fn();
    const inner = { onText: vi.fn(), onThinking: vi.fn(), onToolCall: vi.fn() };
    const handlers = withFirstSignOfLife(inner, onAlive);

    expect(onAlive).not.toHaveBeenCalled();

    handlers.onThinking("a");
    handlers.onText("b");
    handlers.onToolCall("read_file");

    expect(onAlive).toHaveBeenCalledTimes(1);
    expect(inner.onThinking).toHaveBeenCalledWith("a");
    expect(inner.onText).toHaveBeenCalledWith("b");
    expect(inner.onToolCall).toHaveBeenCalledWith("read_file");
  });

  // The store sets the tool's line in onToolCall; the wait has to be cleared
  // before that, or it would overwrite the tool's name.
  it("calls onAlive before the wrapped handler", () => {
    const order: string[] = [];
    const handlers = withFirstSignOfLife(
      { onText: () => {}, onThinking: () => {}, onToolCall: () => order.push("tool") },
      () => order.push("alive")
    );

    handlers.onToolCall("read_file");

    expect(order).toEqual(["alive", "tool"]);
  });
});
