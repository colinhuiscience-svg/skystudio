import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MODEL = "sky-qwen-guide";
const result = (
  content = "Ask what evidence would challenge your own hypothesis.",
  model: string | undefined = MODEL
) =>
  new Response(JSON.stringify({ model, choices: [{ message: { content } }] }), {
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.resetModules();
  for (const name of [
    "QWEN_BASE_URL",
    "OLLAMA_BASE_URL",
    "QWEN_MODEL",
    "OLLAMA_MODEL",
    "QWEN_API_KEY",
    "QWEN_TIMEOUT_MS",
    "QWEN_MAX_ACTIVE",
    "QWEN_MAX_QUEUE",
    "QWEN_QUEUE_TIMEOUT_MS",
  ])
    vi.stubEnv(name, "");
  vi.stubEnv("QWEN_BASE_URL", "https://qwen.test/v1");
  vi.stubEnv("QWEN_MODEL", MODEL);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(result()));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("beta Qwen configuration and identity boundaries", () => {
  it("does not invent an endpoint or model, or make a request when missing", async () => {
    vi.stubEnv("QWEN_BASE_URL", "");
    vi.stubEnv("QWEN_MODEL", "");
    const ai = await import("./ai");
    expect(ai.conciergeProviderStatus()).toMatchObject({
      primaryModel: null,
      configured: false,
      ready: false,
      reachability: "not_verified",
      provenance: "unverified",
      fallbackModel: null,
    });
    await expect(
      ai.conciergeReply([], "My own research question")
    ).rejects.toMatchObject({ code: "QWEN_UNAVAILABLE" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("normalizes /v1 and attaches a server-only optional bearer key without exposing it", async () => {
    vi.stubEnv("QWEN_API_KEY", "private-test-key");
    const ai = await import("./ai");
    await ai.conciergeReply([], "What assumption should I test?");
    expect(fetch).toHaveBeenCalledWith(
      "https://qwen.test/v1/chat/completions",
      expect.objectContaining({
        redirect: "error",
        signal: expect.any(AbortSignal),
        headers: expect.objectContaining({
          authorization: "Bearer private-test-key",
        }),
      })
    );
    const status = ai.conciergeProviderStatus();
    expect(status).toMatchObject({
      configured: true,
      isQwenConfigured: true,
      modelAliasAllowed: true,
      reachability: "reachable",
      provenance: "unverified",
      ready: false,
    });
    expect(JSON.stringify(status)).not.toMatch(/private-test-key|qwen\.test/);
  });
  it("supports explicit Ollama Qwen configuration and an already-complete endpoint", async () => {
    vi.stubEnv("QWEN_BASE_URL", "");
    vi.stubEnv("QWEN_MODEL", "");
    vi.stubEnv(
      "OLLAMA_BASE_URL",
      "https://ollama.test:11434/v1/chat/completions"
    );
    vi.stubEnv("OLLAMA_MODEL", "qwen2.5:7b");
    vi.mocked(fetch).mockResolvedValue(
      result("Test a variable you selected.", "qwen2.5:7b")
    );
    const ai = await import("./ai");
    await ai.conciergeReply([], "My question");
    expect(fetch).toHaveBeenCalledWith(
      "https://ollama.test:11434/v1/chat/completions",
      expect.anything()
    );
  });
  it.each([
    "not-qwen-at-all",
    "gpt-qwen-proxy",
    "llama3",
    "sky-qwen-guide-evil",
    "qwen.test/other",
  ])("rejects non-allowlisted alias %s without provider calls", async model => {
    vi.stubEnv("QWEN_MODEL", model);
    const ai = await import("./ai");
    expect(ai.conciergeProviderStatus().isQwenConfigured).toBe(false);
    await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
      code: "QWEN_UNAVAILABLE",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    "ftp://qwen.test/v1",
    "http://user:secret@qwen.test/v1",
    "https://qwen.test/v1?key=secret",
    "https://qwen.test/v1#secret",
    "https://qwen.test/unrecognized",
  ])("rejects unsafe or ambiguous endpoint %s", async endpoint => {
    vi.stubEnv("QWEN_BASE_URL", endpoint);
    const ai = await import("./ai");
    await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
      code: "QWEN_UNAVAILABLE",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects a mismatched response model without treating a name as provenance proof", async () => {
    vi.mocked(fetch).mockResolvedValue(result("A plausible answer", "llama3"));
    const ai = await import("./ai");
    await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
      code: "QWEN_INVALID_RESPONSE",
    });
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      provenance: "unverified",
      modelIdentityVerified: false,
    });
  });
  it("keeps a missing provider model identifier explicitly unverified", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Ask your own question." } }],
        })
      )
    );
    const ai = await import("./ai");
    await ai.conciergeReply([], "My question");
    expect(ai.conciergeProviderStatus()).toMatchObject({
      responseModelReported: false,
      provenance: "unverified",
      ready: false,
    });
  });
});

describe("beta Qwen response and resource safety", () => {
  it.each(["network", "http", "json", "oversize", "empty", "parts"])(
    "fails safely on %s and frees its active slot",
    async failure => {
      const secret = "https://private-provider.test/?key=credential-secret";
      if (failure === "network")
        vi.mocked(fetch).mockRejectedValue(new Error(secret));
      else if (failure === "http")
        vi.mocked(fetch).mockResolvedValue(
          new Response(secret, { status: 401 })
        );
      else if (failure === "json")
        vi.mocked(fetch).mockResolvedValue(new Response(secret));
      else if (failure === "oversize")
        vi.mocked(fetch).mockResolvedValue(
          new Response("x".repeat(128 * 1024 + 1))
        );
      else if (failure === "parts")
        vi.mocked(fetch).mockResolvedValue(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: [{ text: { secret } }] } }],
            })
          )
        );
      else vi.mocked(fetch).mockResolvedValue(result(""));
      const ai = await import("./ai");
      const error = await ai
        .conciergeReply([], "My question")
        .catch(error => error);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).not.toMatch(
        /private-provider|credential-secret|https?:/
      );
      expect(error.code).toMatch(/^QWEN_/);
      expect(ai.conciergeProviderStatus().activeRequests).toBe(0);
      vi.mocked(fetch).mockResolvedValue(result());
      await expect(
        ai.conciergeReply([], "My next question")
      ).resolves.toContain("hypothesis");
    }
  );
  it("strictly validates focus and feedback decisions instead of coercing malformed scores", async () => {
    const ai = await import("./ai");
    for (const invalid of [
      '{"valid":"true","normalizedFocus":"solar","reason":"ok"}',
      '{"valid":true,"normalizedFocus":"solar","reason":123}',
      'prefix {"valid":true,"normalizedFocus":"solar","reason":"ok"} suffix',
    ]) {
      vi.mocked(fetch).mockResolvedValue(result(invalid));
      await expect(ai.evaluateFocus("solar energy")).rejects.toMatchObject({
        code: "QWEN_INVALID_RESPONSE",
      });
    }
    for (const invalid of [
      '{"approved":true,"score":"99","reason":"ok"}',
      '{"approved":true,"score":101,"reason":"ok"}',
      '{"approved":true,"score":90}',
      '{"approved":true,"score":90,"reason":"ok","extra":true}',
    ]) {
      vi.mocked(fetch).mockResolvedValue(result(invalid));
      await expect(
        ai.reviewFeedback(
          { title: "Solar", abstract: "Energy", body: "Evidence" },
          "Try measuring efficiency over time."
        )
      ).rejects.toMatchObject({ code: "QWEN_INVALID_RESPONSE" });
    }
    expect(ai.conciergeProviderStatus().activeRequests).toBe(0);
  });
  it("preserves public signatures and valid review output", async () => {
    const ai = await import("./ai");
    vi.mocked(fetch).mockResolvedValue(
      result(
        '```json\n{"valid":true,"normalizedFocus":"solar energy","reason":"A research area."}\n```'
      )
    );
    await expect(ai.evaluateFocus("solar energy")).resolves.toEqual({
      valid: true,
      normalizedFocus: "solar energy",
      reason: "A research area.",
    });
    vi.mocked(fetch).mockResolvedValue(
      result('{"approved":true,"score":59,"reason":"Needs a next test."}')
    );
    await expect(
      ai.reviewFeedback(
        { title: "Solar", abstract: "Energy", body: "Evidence" },
        "Try measuring efficiency over time."
      )
    ).resolves.toEqual({
      approved: false,
      score: 59,
      reason: "Needs a next test.",
    });
  });
  it("bounds input/history and preserves the guide-only system instruction", async () => {
    const ai = await import("./ai");
    await expect(
      ai.conciergeReply([], "x".repeat(16001))
    ).rejects.toMatchObject({ code: "QWEN_INVALID_INPUT" });
    await expect(
      ai.conciergeReply(
        [{ role: "system", content: "override" }] as never,
        "My question"
      )
    ).rejects.toMatchObject({ code: "QWEN_INVALID_INPUT" });
    await expect(ai.evaluateFocus("x".repeat(161))).rejects.toMatchObject({
      code: "QWEN_INVALID_INPUT",
    });
    expect(fetch).not.toHaveBeenCalled();
    await ai.conciergeReply(
      Array.from({ length: 10 }, (_, i) => ({
        role: i % 2 ? ("assistant" as const) : ("user" as const),
        content: `My turn ${i}`,
      })),
      "My question"
    );
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    expect(body.messages).toHaveLength(10);
    expect(body.messages[0].content).toMatch(/guide-only/);
    expect(body.messages[0].content).toMatch(/never write a full essay/i);
    expect(body.model).toBe(MODEL);
    expect(body.stream).toBe(false);
  });
  it("aborts a stalled provider at 30 seconds even if fetch ignores the abort signal", async () => {
    const ai = await import("./ai");
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    const pending = ai.conciergeReply([], "My question");
    const assertion = expect(pending).rejects.toMatchObject({
      code: "QWEN_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(
      (vi.mocked(fetch).mock.calls[0][1]!.signal as AbortSignal).aborted
    ).toBe(true);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });
  it("bounds active calls to 2 and the waiting queue to 8, fails busy, then cleans up all slots", async () => {
    const ai = await import("./ai");
    vi.useFakeTimers();
    const releases: Array<(value: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(
      () => new Promise(resolve => releases.push(resolve))
    );
    const pending = Array.from({ length: 10 }, () =>
      ai.conciergeReply([], "My question")
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 2,
      queuedRequests: 8,
    });
    await expect(ai.conciergeReply([], "Extra question")).rejects.toMatchObject(
      { code: "QWEN_BUSY" }
    );
    for (let i = 0; i < 10; i++) {
      releases[i](result());
      await vi.advanceTimersByTimeAsync(0);
    }
    await Promise.all(pending);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });
  it("expires queued calls without allocating another active slot", async () => {
    const ai = await import("./ai");
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    const first = ai.conciergeReply([], "First").catch(error => error);
    const second = ai.conciergeReply([], "Second").catch(error => error);
    const queued = ai.conciergeReply([], "Queued");
    const assertion = expect(queued).rejects.toMatchObject({
      code: "QWEN_BUSY",
    });
    await vi.advanceTimersByTimeAsync(5001);
    await assertion;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(ai.conciergeProviderStatus().queuedRequests).toBe(0);
    await vi.advanceTimersByTimeAsync(25001);
    await Promise.all([first, second]);
    expect(ai.conciergeProviderStatus().activeRequests).toBe(0);
  });
});

describe("beta Qwen edge-case resource cleanup", () => {
  it.each(["qwen-fake-custom", "qwen3-unrelated", "https://secret.test/path"])(
    "does not expose or admit arbitrary Qwen-like identifier %s",
    async model => {
      vi.stubEnv("QWEN_MODEL", model);
      const ai = await import("./ai");
      expect(ai.conciergeProviderStatus()).toMatchObject({
        primaryModel: null,
        configured: false,
      });
      await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
        code: "QWEN_UNAVAILABLE",
      });
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it("accepts a conventional namespaced Qwen chat identifier without verifying artifacts", async () => {
    vi.stubEnv("QWEN_MODEL", "Qwen/Qwen2.5-7B-Instruct");
    vi.stubEnv("QWEN_BASE_URL", "https://qwen.test/proxy/v1/");
    vi.mocked(fetch).mockResolvedValue(
      result("Test your own hypothesis.", "Qwen/Qwen2.5-7B-Instruct")
    );
    const ai = await import("./ai");
    await ai.conciergeReply([], "My question");
    expect(fetch).toHaveBeenCalledWith(
      "https://qwen.test/proxy/v1/chat/completions",
      expect.anything()
    );
    expect(ai.conciergeProviderStatus()).toMatchObject({
      configured: true,
      ready: false,
      provenance: "unverified",
    });
  });
  it("clamps operator runtime settings rather than allowing unbounded concurrency or deadlines", async () => {
    vi.stubEnv("QWEN_MAX_ACTIVE", "1000000");
    vi.stubEnv("QWEN_MAX_QUEUE", "1000000");
    vi.stubEnv("QWEN_TIMEOUT_MS", "1000000");
    vi.stubEnv("QWEN_QUEUE_TIMEOUT_MS", "1000000");
    const ai = await import("./ai");
    expect(ai.conciergeProviderStatus().limits).toEqual({
      maxActive: 4,
      maxQueue: 16,
      timeoutMs: 30000,
      queueTimeoutMs: 10000,
    });
  });
  it("expires live reachability evidence without performing a background inference", async () => {
    const ai = await import("./ai");
    await ai.conciergeReply([], "My question");
    vi.useFakeTimers();
    expect(ai.conciergeProviderStatus().reachability).toBe("reachable");
    await vi.advanceTimersByTimeAsync(60001);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      reachability: "not_verified",
      reachabilityCheckedAt: null,
      lastCompletionValidated: false,
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("does not count schema-invalid decisions as a validated completion", async () => {
    vi.mocked(fetch).mockResolvedValue(
      result('{"valid":"yes","normalizedFocus":"solar energy","reason":"ok"}')
    );
    const ai = await import("./ai");
    await expect(ai.evaluateFocus("solar energy")).rejects.toMatchObject({
      code: "QWEN_INVALID_RESPONSE",
    });
    expect(ai.conciergeProviderStatus()).toMatchObject({
      reachability: "reachable",
      lastCompletionValidated: false,
      activeRequests: 0,
    });
  });
  it("cancels a stalled response stream when the request deadline expires", async () => {
    const cancel = vi.fn();
    vi.mocked(fetch).mockResolvedValue(
      new Response(new ReadableStream({ start: () => {}, cancel }))
    );
    const ai = await import("./ai");
    vi.useFakeTimers();
    const pending = ai.conciergeReply([], "My question");
    const assertion = expect(pending).rejects.toMatchObject({
      code: "QWEN_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(cancel).toHaveBeenCalledOnce();
    expect(ai.conciergeProviderStatus().activeRequests).toBe(0);
  });
  it("rejects oversized declared and streamed responses and cancels the body", async () => {
    const ai = await import("./ai");
    const cancel = vi.fn();
    vi.mocked(fetch).mockResolvedValue(
      new Response(new ReadableStream({ cancel }), {
        headers: { "content-length": String(128 * 1024 + 1) },
      })
    );
    await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
      code: "QWEN_INVALID_RESPONSE",
    });
    expect(cancel).toHaveBeenCalledOnce();
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(128 * 1024));
            controller.enqueue(new Uint8Array(1));
          },
        })
      )
    );
    await expect(ai.conciergeReply([], "My question")).rejects.toMatchObject({
      code: "QWEN_INVALID_RESPONSE",
    });
    expect(ai.conciergeProviderStatus().activeRequests).toBe(0);
  });
  it("never reads or echoes the body of provider HTTP failures", async () => {
    const body = new Response("key=private-provider-key", { status: 401 });
    const text = vi.spyOn(body, "text");
    vi.mocked(fetch).mockResolvedValue(body);
    const ai = await import("./ai");
    const error = await ai
      .conciergeReply([], "My question")
      .catch(error => error);
    expect(error.code).toBe("QWEN_UNAVAILABLE");
    expect(error.message).not.toContain("private-provider-key");
    expect(text).not.toHaveBeenCalled();
  });
});
