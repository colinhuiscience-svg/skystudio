import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type HistoryMessage = { role: "user" | "assistant"; content: string };
const complete = (finishReason: unknown = "stop") =>
  new Response(
    JSON.stringify({
      model: "sky-qwen-guide",
      choices: [
        {
          message: { content: "Synthetic complete response." },
          finish_reason: finishReason,
        },
      ],
    })
  );
const turn = (label: string): HistoryMessage[] => [
  { role: "user", content: `Question ${label}` },
  { role: "assistant", content: `Answer ${label}` },
];
function sentMessages(): Array<{ role: string; content: string }> {
  expect(fetch).toHaveBeenCalledOnce();
  return JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string).messages;
}
function expectCompleteTurns(
  messages: Array<{ role: string; content: string }>
) {
  expect(messages[0].role).toBe("system");
  expect(messages.at(-1)?.role).toBe("user");
  const context = messages.slice(1, -1);
  expect(context.length % 2).toBe(0);
  expect(context.length).toBeLessThanOrEqual(8);
  for (let i = 0; i < context.length; i += 2) {
    expect(context[i].role).toBe("user");
    expect(context[i + 1].role).toBe("assistant");
  }
  expect(
    messages.reduce((n, m) => n + Buffer.byteLength(m.content, "utf8"), 0)
  ).toBeLessThanOrEqual(64 * 1024);
  for (const message of messages)
    expect(message.content.length).toBeLessThanOrEqual(16_000);
}

beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetModules();
  for (const key of [
    "QWEN_BASE_URL",
    "QWEN_MODEL",
    "OLLAMA_BASE_URL",
    "OLLAMA_MODEL",
    "QWEN_API_KEY",
    "QWEN_TIMEOUT_MS",
    "QWEN_MAX_ACTIVE",
    "QWEN_MAX_QUEUE",
    "QWEN_QUEUE_TIMEOUT_MS",
  ])
    vi.stubEnv(key, "");
  vi.stubEnv("QWEN_BASE_URL", "https://synthetic-qwen.invalid/v1");
  vi.stubEnv("QWEN_MODEL", "sky-qwen-guide");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => complete())
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("qwen-fix audit complete recent inference turns", () => {
  it("omits dangling history and preserves the newest four complete turns in chronological order", async () => {
    const ai = await import("./ai");
    const history: HistoryMessage[] = [
      { role: "assistant", content: "Unpaired old answer" },
      ...Array.from({ length: 6 }, (_, i) => turn(String(i))).flat(),
      { role: "user", content: "Unanswered old prompt" },
    ];
    const snapshot = JSON.stringify(history);
    await ai.conciergeReply(history, "Current prompt");
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages.slice(1, -1)).toEqual(
      Array.from({ length: 4 }, (_, i) => turn(String(i + 2))).flat()
    );
    expect(messages.at(-1)?.content).toBe("Current prompt");
    expect(JSON.stringify(history)).toBe(snapshot);
  });
  it("never dispatches an assistant without its user or an unanswered historical user", async () => {
    const ai = await import("./ai");
    await ai.conciergeReply(
      [
        { role: "assistant", content: "Orphan answer" },
        { role: "user", content: "Older unanswered" },
        ...turn("kept"),
        { role: "user", content: "Trailing unanswered" },
      ],
      "Current"
    );
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages.slice(1, -1)).toEqual(turn("kept"));
  });
  it("reserves the full CJK current prompt and real system bytes before fitting whole historical turns", async () => {
    const ai = await import("./ai");
    const history: HistoryMessage[] = Array.from({ length: 4 }, (_, i) => [
      { role: "user" as const, content: `字${i}` + "字".repeat(3998) },
      {
        role: "assistant" as const,
        content: `Answer ${i}: ` + "a".repeat(4390),
      },
    ]).flat();
    const prompt = "问".repeat(16_000);
    await ai.conciergeReply(history, prompt);
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages.at(-1)?.content).toBe(prompt);
    expect(messages.slice(1, -1)).toEqual(history.slice(-2));
  });
  it("drops context rather than slicing a newest turn that cannot fit", async () => {
    const ai = await import("./ai");
    await ai.conciergeReply(
      [
        ...turn("small but older"),
        { role: "user", content: "字".repeat(16_000) },
        { role: "assistant", content: "a".repeat(16_000) },
      ],
      "问".repeat(16_000)
    );
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages).toHaveLength(2);
  });
  it("never inspects arbitrary old history beyond the bounded recent inference window", async () => {
    const ai = await import("./ai");
    const history = Array.from({ length: 1002 }, (_, i) => ({
      role: i % 2 ? ("assistant" as const) : ("user" as const),
      content: `Entry ${i}`,
    }));
    Object.defineProperty(history, 0, {
      get() {
        throw new Error("Old archived row must not be inspected");
      },
    });
    await ai.conciergeReply(history, "Current");
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages.slice(1, -1)).toEqual(history.slice(-8));
  });
  it("fits JSON-escaped historical turns without letting valid UTF-8 context poison the request body budget", async () => {
    const ai = await import("./ai");
    const history: HistoryMessage[] = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 ? ("assistant" as const) : ("user" as const),
      content: "\u0000".repeat(4000),
    }));
    await ai.conciergeReply(history, "\u0000".repeat(4000));
    const messages = sentMessages();
    expectCompleteTurns(messages);
    expect(messages.slice(1, -1)).toEqual(history.slice(-4));
    expect(
      Buffer.byteLength(
        vi.mocked(fetch).mock.calls[0][1]!.body as string,
        "utf8"
      )
    ).toBeLessThanOrEqual(128 * 1024);
  });
  it("preserves hard input validation and performs no dispatch for an oversized current prompt", async () => {
    const ai = await import("./ai");
    await expect(
      ai.conciergeReply([], "x".repeat(16_001))
    ).rejects.toMatchObject({ code: "QWEN_INVALID_INPUT" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("qwen-fix audit explicit finish reason validation", () => {
  it.each([
    "length",
    "content_filter",
    "tool_calls",
    "function_call",
    "unknown",
    "",
    null,
    7,
  ])(
    "rejects explicit non-completion reason %s before validating success",
    async reason => {
      const ai = await import("./ai");
      vi.mocked(fetch).mockResolvedValue(complete(reason));
      await expect(ai.conciergeReply([], "Current")).rejects.toMatchObject({
        code: "QWEN_INVALID_RESPONSE",
      });
      expect(ai.conciergeProviderStatus()).toMatchObject({
        lastCompletionValidated: false,
        activeRequests: 0,
        queuedRequests: 0,
      });
    }
  );
  it("keeps an omitted finish reason compatible without inferring artifact provenance", async () => {
    const ai = await import("./ai");
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Compatible complete answer" } }],
        })
      )
    );
    await expect(ai.conciergeReply([], "Current")).resolves.toBe(
      "Compatible complete answer"
    );
    expect(ai.conciergeProviderStatus()).toMatchObject({
      lastCompletionValidated: true,
      provenance: "unverified",
      ready: false,
    });
  });
  it("rejects token truncation for structured focus decisions too", async () => {
    const ai = await import("./ai");
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"valid":true,"normalizedFocus":"science","reason":"Complete JSON but truncated provider completion"}',
              },
              finish_reason: "length",
            },
          ],
        })
      )
    );
    await expect(ai.evaluateFocus("science")).rejects.toMatchObject({
      code: "QWEN_INVALID_RESPONSE",
    });
    expect(ai.conciergeProviderStatus().lastCompletionValidated).toBe(false);
  });
});
