import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiChatRequest } from "./aiClient";
import { defaultAiSettings, type AiSettings } from "@/store/useAiSettingsStore";

// The module under test talks to the endpoint through Tauri's http plugin,
// which has no implementation outside the app shell.
const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));

const { generateAiChatStep, streamAiChat, streamAiChatStep, WRITE_TOOL_NAMES } = await import("./aiClient");

/**
 * A streaming Response whose body arrives in exactly these pieces.
 *
 * The split points are the interesting part: real endpoints cut the stream at
 * byte boundaries that have nothing to do with line ends, so several tests
 * below deliberately break a line in half to check it still gets read whole.
 */
function streamResponse(pieces: string[]): Response {
  const encoder = new TextEncoder();
  let index = 0;

  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          index < pieces.length
            ? { done: false, value: encoder.encode(pieces[index++]) }
            : { done: true, value: undefined },
        releaseLock: () => {}
      })
    }
  } as unknown as Response;
}

function jsonResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

/** What an endpoint answers when it refuses the request outright. */
function errorResponse(payload: unknown, status = 400): Response {
  return { ok: false, status, json: async () => payload } as unknown as Response;
}

/** A stream that delivers its pieces and then breaks off mid-answer. */
function brokenStreamResponse(pieces: string[], message: string): Response {
  const encoder = new TextEncoder();
  let index = 0;

  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (index < pieces.length) {
            return { done: false, value: encoder.encode(pieces[index++]) };
          }

          throw new Error(message);
        },
        releaseLock: () => {}
      })
    }
  } as unknown as Response;
}

const OLLAMA: AiSettings = {
  ...defaultAiSettings,
  provider: "ollama",
  apiUrl: "http://localhost:11434",
  apiKey: "",
  model: "qwen3",
  contextLength: 8192,
  thinkingMode: "default"
};

const OPENAI: AiSettings = {
  ...defaultAiSettings,
  provider: "openai",
  apiUrl: "https://api.openai.com",
  apiKey: "sk-test",
  model: "gpt-4o",
  contextLength: 8192,
  thinkingMode: "off"
};

const ANTHROPIC: AiSettings = {
  ...defaultAiSettings,
  provider: "anthropic",
  apiUrl: "https://api.anthropic.com",
  apiKey: "sk-ant-test",
  model: "claude-opus-5",
  contextLength: 8192,
  thinkingMode: "off"
};

const REQUEST: AiChatRequest = {
  messages: [{ role: "user", content: "what is in my notes about otters?" }],
  assistantInstruction: ""
};

// The shape the agent loop sends after get_image resolved a picture: the image
// rides on a user turn of its own, following the tool results that produced it.
const IMAGE_REQUEST: AiChatRequest = {
  messages: [
    { role: "user", content: "how could the poem be improved?" },
    {
      role: "user",
      content: "Here is the image you requested (images/mouse.png). Look at it and answer my question.",
      imagePaths: ["images/mouse.png"],
      images: [{ path: "images/mouse.png", base64: "aW1n", mimeType: "image/png" }]
    }
  ],
  assistantInstruction: ""
};

function requestBodyOf(call: number) {
  return JSON.parse((fetchMock.mock.calls[call][1] as { body: string }).body);
}

// Collects everything the panel would have shown while the step ran.
function recorder() {
  const text: string[] = [];
  const thinking: string[] = [];
  const toolCalls: string[] = [];

  return {
    text,
    thinking,
    toolCalls,
    handlers: {
      onText: (chunk: string) => text.push(chunk),
      onThinking: (chunk: string) => thinking.push(chunk),
      onToolCall: (name: string) => toolCalls.push(name)
    }
  };
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe("streamAiChatStep — OpenAI-compatible", () => {
  it("streams answer text and reassembles a tool call split across chunks", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"content":"Let me "}}]}\n',
        'data: {"choices":[{"delta":{"content":"look."}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"search_vault","arguments":"{\\"query\\":"}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"otters\\"}"}}]}}]}\n',
        "data: [DONE]\n"
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OPENAI, REQUEST, seen.handlers);

    expect(seen.text.join("")).toBe("Let me look.");
    expect(step.text).toBe("Let me look.");
    expect(step.toolCalls).toEqual([
      { id: "call_1", name: "search_vault", arguments: { query: "otters" } }
    ]);
  });

  // The name is what the chat turns into "searching your notes …", so it has to
  // be reported while the arguments are still arriving — not once they are in.
  it("announces a tool call as soon as its name arrives", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_note","arguments":""}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"path\\":\\"a.md\\"}"}}]}}]}\n'
      ])
    );

    const seen = recorder();
    await streamAiChatStep(OPENAI, REQUEST, seen.handlers);

    expect(seen.toolCalls).toEqual(["read_note"]);
  });

  // Smaller models produce a tool name from memory rather than from the list
  // they were handed — `create_file` for write_file, `str_replace` for
  // edit_file. Resolving it here means the loop, the consent gate and the
  // chat's status label all see one name per tool.
  it("resolves a hallucinated tool name to the documented one", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"create_file","arguments":"{}"}}]}}]}\n'
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OPENAI, REQUEST, seen.handlers);

    expect(step.toolCalls[0].name).toBe("write_file");
    expect(seen.toolCalls).toEqual(["write_file"]);
  });

  it("keeps parallel tool calls apart by their index", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"read_note","arguments":"{\\"path\\":"}},{"index":1,"id":"b","function":{"name":"read_note","arguments":"{\\"path\\":"}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"arguments":"\\"second.md\\"}"}}]}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"first.md\\"}"}}]}}]}\n'
      ])
    );

    const step = await streamAiChatStep(OPENAI, REQUEST, recorder().handlers);

    expect(step.toolCalls).toEqual([
      { id: "a", name: "read_note", arguments: { path: "first.md" } },
      { id: "b", name: "read_note", arguments: { path: "second.md" } }
    ]);
  });

  it("reads a line that the transport split in half", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['data: {"choices":[{"delta":{"con', 'tent":"whole"}}]}\n'])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OPENAI, REQUEST, seen.handlers);

    expect(step.text).toBe("whole");
    expect(seen.text.join("")).toBe("whole");
  });

  it("reports reasoning tokens separately from the answer", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}\n',
        'data: {"choices":[{"delta":{"content":"Yes."}}]}\n'
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OPENAI, REQUEST, seen.handlers);

    expect(seen.thinking).toEqual(["hmm"]);
    expect(step.text).toBe("Yes.");
  });

  // Some local backends accept `stream: true` alongside `tools` and then send
  // nothing at all; a silent empty bubble would look like the model had no
  // answer, so the step is retried without streaming.
  it("falls back to a non-streaming step when the stream yields nothing", async () => {
    fetchMock
      .mockResolvedValueOnce(streamResponse(["data: [DONE]\n"]))
      .mockResolvedValueOnce(
        jsonResponse({ choices: [{ message: { content: "answered without streaming" } }] })
      );

    const step = await streamAiChatStep(OPENAI, REQUEST, recorder().handlers);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(step.text).toBe("answered without streaming");
  });

  it("sends the same tools with stream turned on", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n']));

    await streamAiChatStep(OPENAI, REQUEST, recorder().handlers);

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);

    expect(body.stream).toBe(true);
    expect(body.tools.length).toBeGreaterThan(0);
  });
});

describe("streamAiChatStep — Ollama", () => {
  it("splits <think> blocks out of the answer as they stream", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        '{"message":{"content":"<think>the user asks"}}\n',
        '{"message":{"content":" about otters</think>They swim."}}\n',
        '{"message":{"content":""},"done":true}\n'
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OLLAMA, REQUEST, seen.handlers);

    expect(step.text).toBe("They swim.");
    expect(seen.text.join("")).toBe("They swim.");
    expect(seen.thinking.join("")).toContain("the user asks about otters");
  });

  // Ollama sends finished calls with object arguments and no id of its own.
  it("takes whole tool calls and invents the missing id", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        '{"message":{"content":"","tool_calls":[{"function":{"name":"search_vault","arguments":{"query":"otters"}}}]}}\n'
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(OLLAMA, REQUEST, seen.handlers);

    expect(seen.toolCalls).toEqual(["search_vault"]);
    expect(step.toolCalls).toHaveLength(1);
    expect(step.toolCalls[0].name).toBe("search_vault");
    expect(step.toolCalls[0].arguments).toEqual({ query: "otters" });
    expect(step.toolCalls[0].id).toBeTruthy();
  });

  it("reads the last payload of a stream that ends without a newline", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(['{"message":{"content":"tail"},"done":true}']));

    const step = await streamAiChatStep(OLLAMA, REQUEST, recorder().handlers);

    expect(step.text).toBe("tail");
  });
});

describe("streamAiChatStep — Anthropic", () => {
  it("assembles a tool_use block from its input_json_delta run", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'event: content_block_start\ndata: {"index":0,"content_block":{"type":"text","text":""}}\n',
        'event: content_block_delta\ndata: {"index":0,"delta":{"type":"text_delta","text":"Looking."}}\n',
        'event: content_block_start\ndata: {"index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"read_note"}}\n',
        'event: content_block_delta\ndata: {"index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}\n',
        'event: content_block_delta\ndata: {"index":1,"delta":{"type":"input_json_delta","partial_json":"\\"notes/a.md\\"}"}}\n',
        "event: message_stop\ndata: {}\n"
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(ANTHROPIC, REQUEST, seen.handlers);

    expect(step.text).toBe("Looking.");
    expect(seen.toolCalls).toEqual(["read_note"]);
    expect(step.toolCalls).toEqual([
      { id: "toolu_1", name: "read_note", arguments: { path: "notes/a.md" } }
    ]);
  });

  it("routes thinking_delta to the reasoning handler", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'event: content_block_delta\ndata: {"index":0,"delta":{"type":"thinking_delta","thinking":"weighing it up"}}\n',
        'event: content_block_delta\ndata: {"index":1,"delta":{"type":"text_delta","text":"Done."}}\n'
      ])
    );

    const seen = recorder();
    const step = await streamAiChatStep(ANTHROPIC, REQUEST, seen.handlers);

    expect(seen.thinking).toEqual(["weighing it up"]);
    expect(step.text).toBe("Done.");
  });

  it("surfaces an error event as a thrown error", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['event: error\ndata: {"error":{"message":"overloaded"}}\n'])
    );

    await expect(streamAiChatStep(ANTHROPIC, REQUEST, recorder().handlers)).rejects.toThrow(
      "overloaded"
    );
  });
});

// A picture in the open document must not cost the user the answer: a model
// without vision rejects the whole request rather than ignoring the image, so
// the step goes out again without it. See IMAGE_UNSUPPORTED_NOTE.
describe("streamAiChatStep — models without vision", () => {
  it("retries without the image when the endpoint rejects image input", async () => {
    fetchMock
      .mockResolvedValueOnce(
        errorResponse({
          error: {
            message:
              "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj"
          }
        })
      )
      .mockResolvedValueOnce(
        streamResponse(['data: {"choices":[{"delta":{"content":"I cannot see images."}}]}\n'])
      );

    const step = await streamAiChatStep(OPENAI, IMAGE_REQUEST, recorder().handlers);

    expect(step.text).toBe("I cannot see images.");
    expect(step.imagesDropped).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const retried = requestBodyOf(1);
    const imageTurn = retried.messages[retried.messages.length - 1];

    // Plain text again, no image_url part — and the model is told why.
    expect(typeof imageTurn.content).toBe("string");
    expect(imageTurn.content).toContain("cannot process images");
    expect(JSON.stringify(retried)).not.toContain("aW1n");
  });

  it("drops the flat images field for the Ollama shape too", async () => {
    fetchMock
      .mockResolvedValueOnce(errorResponse({ error: "model does not support images" }))
      .mockResolvedValueOnce(streamResponse(['{"message":{"content":"no picture here"}}\n']));

    const step = await streamAiChatStep(OLLAMA, IMAGE_REQUEST, recorder().handlers);

    expect(step.imagesDropped).toBe(true);

    const retried = requestBodyOf(1);

    expect(retried.messages[retried.messages.length - 1].images).toBeUndefined();
  });

  it("takes the images out of an Anthropic content array", async () => {
    fetchMock
      .mockResolvedValueOnce(
        errorResponse({
          error: { message: "messages.1.content.0.image: image content blocks are not supported by this model" }
        })
      )
      .mockResolvedValueOnce(
        streamResponse([
          'event: content_block_delta\ndata: {"index":0,"delta":{"type":"text_delta","text":"Text only."}}\n'
        ])
      );

    const step = await streamAiChatStep(ANTHROPIC, IMAGE_REQUEST, recorder().handlers);

    expect(step.text).toBe("Text only.");
    expect(step.imagesDropped).toBe(true);
    expect(JSON.stringify(requestBodyOf(1))).not.toContain("aW1n");
  });

  // Only an image rejection is worth a second request; every other failure is
  // the user's to see, and retrying it would just double the wait.
  it("lets an unrelated error through untouched", async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse({ error: { message: "context length exceeded" } })
    );

    await expect(streamAiChatStep(OPENAI, IMAGE_REQUEST, recorder().handlers)).rejects.toThrow(
      "context length exceeded"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // A model that wrote half an answer and only then failed would have that half
  // written a second time by the retry.
  it("does not retry once the answer has started streaming", async () => {
    fetchMock.mockResolvedValueOnce(
      brokenStreamResponse(
        ['data: {"choices":[{"delta":{"content":"The mouse "}}]}\n'],
        "image input is not supported"
      )
    );

    await expect(streamAiChatStep(OPENAI, IMAGE_REQUEST, recorder().handlers)).rejects.toThrow(
      "image input is not supported"
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves a request without images on the single request it needs", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n'])
    );

    const step = await streamAiChatStep(OPENAI, REQUEST, recorder().handlers);

    expect(step.imagesDropped).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// Some OpenAI-compatible backends refuse to mix tool calls with a reasoning
// model's default effort on /v1/chat/completions and name their own fix in
// the error text — the endpoint switch they also suggest (/v1/responses) is
// not one this client speaks, so the retry takes the other fix instead.
describe("streamAiChatStep — reasoning-effort/tool conflict", () => {
  it("retries with reasoning_effort: none when the endpoint rejects tools alongside it", async () => {
    fetchMock
      .mockResolvedValueOnce(
        errorResponse({
          error: {
            message:
              "Function tools with reasoning_effort are not supported for gpt-5.6-luna in " +
              "/v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'."
          }
        })
      )
      .mockResolvedValueOnce(streamResponse(['data: {"choices":[{"delta":{"content":"hi there"}}]}\n']));

    const step = await streamAiChatStep({ ...OPENAI, model: "gpt-5.6-luna" }, REQUEST, recorder().handlers);

    expect(step.text).toBe("hi there");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodyOf(1).reasoning_effort).toBe("none");
  });

  it("lets an unrelated tool error through untouched", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse({ error: { message: "invalid tool schema" } }));

    await expect(streamAiChatStep(OPENAI, REQUEST, recorder().handlers)).rejects.toThrow("invalid tool schema");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// Mistral 5 refuses any temperature but its own and, while it thinks, sends
// `content` as a list of chunks instead of a string.
describe("Mistral reasoning models", () => {
  const mistral = (model: string): AiSettings => ({
    ...OPENAI,
    provider: "mistral",
    apiUrl: "https://api.mistral.ai",
    model
  });
  const REJECTION = {
    message: "temperature is controlled by reasoning_effort for this model; omit it or use 1.0"
  };
  const ANSWER = ['data: {"choices":[{"delta":{"content":"hi"}}]}\n'];
  const THINKING_ANSWER = [
    'data: {"choices":[{"delta":{"content":[{"type":"thinking","thinking":[{"type":"text","text":"Let me "}]}]}}]}\n',
    'data: {"choices":[{"delta":{"content":[{"type":"thinking","thinking":[{"type":"text","text":"think"}]},{"type":"text","text":"Hel"}]}}]}\n',
    'data: {"choices":[{"delta":{"content":"lo"}}]}\n'
  ];

  it("retries without temperature and remembers the model", async () => {
    fetchMock
      .mockResolvedValueOnce(errorResponse(REJECTION))
      .mockResolvedValueOnce(streamResponse(ANSWER))
      .mockResolvedValueOnce(streamResponse(ANSWER));

    const settings = mistral("mistral-5-flash");
    const step = await streamAiChatStep(settings, REQUEST, recorder().handlers);
    await streamAiChatStep(settings, REQUEST, recorder().handlers);

    expect(step.text).toBe("hi");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requestBodyOf(0).temperature).toBe(0.2);
    expect(requestBodyOf(1)).not.toHaveProperty("temperature");
    expect(requestBodyOf(2)).not.toHaveProperty("temperature");
  });

  it("keeps the temperature for models that accept it", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(ANSWER));

    await streamAiChatStep(mistral("mistral-small-latest"), REQUEST, recorder().handlers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBodyOf(0).temperature).toBe(0.2);
  });

  it("separates thinking chunks from the answer in an agent step", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(THINKING_ANSWER));

    const seen = recorder();
    const step = await streamAiChatStep(mistral("chunks"), REQUEST, seen.handlers);

    expect(step.text).toBe("Hello");
    expect(seen.text.join("")).toBe("Hello");
    expect(seen.thinking.join("")).toBe("Let me think");
  });

  it("does the same in the plain chat stream, retry included", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(REJECTION)).mockResolvedValueOnce(streamResponse(THINKING_ANSWER));

    const thinking: string[] = [];
    const answer = await streamAiChat(mistral("plain"), REQUEST, {
      onChunk: () => {},
      onThinking: (chunk) => thinking.push(chunk)
    });

    expect(answer).toBe("Hello");
    expect(thinking.join("")).toBe("Let me think");
  });

  it("reads chunked content without streaming", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        choices: [
          {
            message: {
              content: [
                { type: "thinking", thinking: [{ type: "text", text: "hmm" }] },
                { type: "text", text: "Hello" }
              ]
            }
          }
        ]
      })
    );

    expect((await generateAiChatStep(mistral("whole"), REQUEST)).text).toBe("Hello");
  });
});

// A chat-only assistant (Assistant.toolAccess "none"): the switch has to reach the wire,
// not just the system prompt. The point of it is that a small model cannot call
// a tool it was never handed — a rule telling it not to is what already failed.
describe("streamAiChatStep — chat-only assistant", () => {
  const CHAT_ONLY: AiChatRequest = {
    ...REQUEST,
    toolsDisabled: true,
    // Everything that would normally widen the tool set, to prove the switch
    // overrides them rather than sitting beside them.
    vaultSearchEnabled: true,
    fileAccessEnabled: true,
    planToolsEnabled: true
  };

  // One streamed "hi", in whichever shape this provider family speaks: a step
  // that streams nothing at all falls back to the non-streaming path and never
  // reaches the assertion.
  const answerChunk = (settings: AiSettings): string =>
    settings.provider === "anthropic"
      ? 'event: content_block_delta\ndata: {"delta":{"type":"text_delta","text":"hi"}}\n\n'
      : settings.provider === "ollama"
        ? '{"message":{"content":"hi"},"done":true}\n'
        : 'data: {"choices":[{"delta":{"content":"hi"}}]}\n';

  it("offers no tools at all, whatever the other switches say", async () => {
    for (const settings of [OPENAI, OLLAMA, ANTHROPIC]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(streamResponse([answerChunk(settings)]));

      await streamAiChatStep(settings, CHAT_ONLY, recorder().handlers);

      expect(requestBodyOf(0).tools).toEqual([]);
    }
  });

  // Without this the model is told nothing about tools at all and concludes it
  // can do nothing — including reading the file the user just attached, which
  // is the one thing it can always do.
  it("replaces the agent rules with the chat-only ones", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n'])
    );

    await streamAiChatStep(OPENAI, CHAT_ONLY, recorder().handlers);

    const system = requestBodyOf(0).messages[0].content as string;

    expect(system).toContain("You have no tools");
    expect(system).toContain("attach to the chat");
    // None of the rule blocks that describe calling a tool.
    expect(system).not.toContain("get_document");
    expect(system).not.toContain("search_vault");
    expect(system).not.toContain("write_file");
    expect(system).not.toContain("create_plan");
  });

  it("keeps the assistant's own persona", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n'])
    );

    await streamAiChatStep(
      OPENAI,
      { ...CHAT_ONLY, assistantInstruction: "Answer like a pirate." },
      recorder().handlers
    );

    expect(requestBodyOf(0).messages[0].content).toContain("Answer like a pirate.");
  });

  // The counter-test: nothing about the switch may leak into a normal turn.
  it("leaves an ordinary assistant's tools untouched", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n'])
    );

    await streamAiChatStep(OPENAI, { ...CHAT_ONLY, toolsDisabled: false }, recorder().handlers);

    const body = requestBodyOf(0);
    const names = (body.tools as { function: { name: string } }[]).map((tool) => tool.function.name);

    expect(names).toContain("get_document");
    expect(names).toContain("write_file");
    expect(body.messages[0].content).not.toContain("You have no tools");
  });
});

// A read-only assistant (Assistant.toolAccess "read"): the reading tools stay,
// every tool that changes something is gone from the wire, and the rules the
// model gets are the reading ones.
describe("streamAiChatStep — read-only assistant", () => {
  const READ_ONLY: AiChatRequest = {
    ...REQUEST,
    readOnly: true,
    vaultSearchEnabled: true,
    fileAccessEnabled: true,
    remindersEnabled: true
  };

  const OPENAI_HI = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n';

  const toolNamesOf = (body: Record<string, unknown>, settings: AiSettings): string[] =>
    (body.tools as ({ name: string } | { function: { name: string } })[]).map((tool) =>
      settings.provider === "anthropic"
        ? (tool as { name: string }).name
        : (tool as { function: { name: string } }).function.name
    );

  it("offers the reading tools and none that change anything, on every provider", async () => {
    for (const settings of [OPENAI, OLLAMA, ANTHROPIC]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(
        streamResponse([
          settings.provider === "anthropic"
            ? 'event: content_block_delta\ndata: {"delta":{"type":"text_delta","text":"hi"}}\n\n'
            : settings.provider === "ollama"
              ? '{"message":{"content":"hi"},"done":true}\n'
              : OPENAI_HI
        ])
      );

      await streamAiChatStep(settings, READ_ONLY, recorder().handlers);

      const names = toolNamesOf(requestBodyOf(0), settings);

      for (const reading of [
        "get_document",
        "get_selection",
        "get_image",
        "search_vault",
        "read_note",
        "list_files",
        "read_file",
        "search_files",
        "get_outline",
        "list_reminders"
      ]) {
        expect(names).toContain(reading);
      }

      for (const writing of WRITE_TOOL_NAMES) {
        expect(names).not.toContain(writing);
      }
    }
  });

  it("replaces the proposing rules with the reading ones", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse([OPENAI_HI]));

    await streamAiChatStep(OPENAI, READ_ONLY, recorder().handlers);

    const system = requestBodyOf(0).messages[0].content as string;

    expect(system).toContain("set to read only");
    expect(system).toContain("You can also read the other notes");
    expect(system).not.toContain("replace_passage");
    expect(system).not.toContain("insert_at_cursor");
    expect(system).not.toContain("write_file");
    expect(system).not.toContain("set_reminder");
    expect(system).not.toContain("keep the marker unchanged");
  });

  it("names the file access switch when reading other notes is off", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse([OPENAI_HI]));

    await streamAiChatStep(OPENAI, { ...READ_ONLY, fileAccessEnabled: false }, recorder().handlers);

    const body = requestBodyOf(0);
    const names = toolNamesOf(body, OPENAI);

    expect(names).not.toContain("read_file");
    expect(body.messages[0].content).toContain("Reading any OTHER note is switched off");
  });
});

describe("streamAiChatStep — stop", () => {
  // tauri-plugin-http does not give up on a request still waiting for its
  // headers, and Ollama sends none before the first token: the stop button
  // has to end the step without the transport's help.
  it("rejects at once when stopped before the endpoint has answered", async () => {
    let cancelled = false;
    let deliver: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (deliver = resolve)));

    const controller = new AbortController();
    const step = streamAiChatStep(OLLAMA, REQUEST, recorder().handlers, controller.signal);
    controller.abort();

    await expect(step).rejects.toMatchObject({ name: "AbortError" });

    // A response that arrives after all is closed right away, so the server
    // stops generating into a connection nobody reads.
    deliver({
      ok: true,
      status: 200,
      body: { cancel: async () => void (cancelled = true) }
    } as unknown as Response);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cancelled).toBe(true);
  });

  it("ends a read that is waiting on a model that is still thinking", async () => {
    const encoder = new TextEncoder();
    let pending: ((result: { done: boolean; value?: Uint8Array }) => void) | null = null;
    let sent = false;

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: () => {
            if (!sent) {
              sent = true;
              return Promise.resolve({ done: false, value: encoder.encode('{"message":{"content":"Hal"}}\n') });
            }

            return new Promise((resolve) => (pending = resolve));
          },
          cancel: async () => pending?.({ done: true }),
          releaseLock: () => {}
        })
      }
    } as unknown as Response);

    const controller = new AbortController();
    const seen = recorder();
    const step = streamAiChatStep(OLLAMA, REQUEST, seen.handlers, controller.signal);

    await vi.waitFor(() => expect(pending).not.toBeNull());
    controller.abort();

    await expect(step).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.text.join("")).toBe("Hal");
  });
});

describe("streamAiChatStep — generation speed", () => {
  it("takes Ollama's own token count and duration", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        '{"message":{"content":"Otters"}}\n',
        '{"message":{"content":" swim."}}\n',
        '{"message":{"content":""},"done":true,"eval_count":120,"eval_duration":2000000000}\n'
      ])
    );

    const step = await streamAiChatStep(OLLAMA, REQUEST, recorder().handlers);

    expect(step.speed).toEqual({ tokensPerSecond: 60, estimated: false });
  });

  it("takes llama.cpp's timings from an OpenAI-shaped stream", async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse([
        'data: {"choices":[{"delta":{"content":"Otters swim."}}]}\n',
        'data: {"choices":[{"delta":{}}],"timings":{"predicted_n":50,"predicted_ms":1000}}\n',
        "data: [DONE]\n"
      ])
    );

    const step = await streamAiChatStep({ ...OPENAI, provider: "lmstudio", apiUrl: "http://localhost:1234", apiKey: "" }, REQUEST, recorder().handlers);

    expect(step.speed).toEqual({ tokensPerSecond: 50, estimated: false });
  });

  it("asks OpenAI for the usage of a streamed answer", async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n']));

    await streamAiChatStep(OPENAI, REQUEST, recorder().handlers);

    expect(requestBodyOf(0).stream_options).toEqual({ include_usage: true });
  });
});
