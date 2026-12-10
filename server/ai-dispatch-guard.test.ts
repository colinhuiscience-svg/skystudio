import { TRPCError } from "@trpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MODEL = "sky-qwen-guide";
const result = (content = "Test the assumption in your own question.") =>
  new Response(
    JSON.stringify({ model: MODEL, choices: [{ message: { content } }] })
  );
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
type AI = typeof import("./ai");
type Guard = (signal: AbortSignal) => Promise<void>;
type Operation = "focus" | "feedback" | "concierge";
function request(ai: AI, operation: Operation, guard?: Guard) {
  if (operation === "focus") return ai.evaluateFocus("Solar energy", guard);
  if (operation === "feedback")
    return ai.reviewFeedback(
      { title: "Solar", abstract: "Energy", body: "Evidence" },
      "Measure efficiency over time.",
      guard
    );
  return ai.conciergeReply(
    [],
    "What assumption in my question should I test?",
    guard
  );
}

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
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation((_url: RequestInfo | URL, init?: RequestInit) => {
        const system = JSON.parse(init!.body as string).messages[0]
          .content as string;
        return Promise.resolve(
          result(
            system.includes("focus-confirmation")
              ? '{"valid":true,"normalizedFocus":"Solar energy","reason":"A research area."}'
              : system.includes("You review feedback")
                ? '{"approved":true,"score":90,"reason":"A testable next step."}'
                : "Test the assumption in your own question."
          )
        );
      })
  );
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("authorization rechecked at the bounded Qwen dispatch boundary", () => {
  it.each(["focus", "feedback", "concierge"] as const)(
    "awaits the %s guard once before fetch and supplies the request abort signal",
    async operation => {
      const ai = await import("./ai");
      const permission = deferred<void>();
      const guard = vi.fn((_signal: AbortSignal) => permission.promise);
      const pending = request(ai, operation, guard);
      await vi.advanceTimersByTimeAsync(0);
      expect(guard).toHaveBeenCalledOnce();
      expect(ai.conciergeProviderStatus().activeRequests).toBe(1);
      expect(fetch).not.toHaveBeenCalled();
      permission.resolve();
      await pending;
      expect(fetch).toHaveBeenCalledOnce();
      expect(vi.mocked(fetch).mock.calls[0][1]!.signal).toBe(
        guard.mock.calls[0][0]
      );
      expect(ai.conciergeProviderStatus()).toMatchObject({
        activeRequests: 0,
        queuedRequests: 0,
      });
    }
  );

  it.each(["feedback", "concierge"] as const)(
    "does not read or copy %s content while a guard is pending or after denial",
    async operation => {
      const ai = await import("./ai");
      const readContent = vi.fn(() => "Private research content");
      const permission = deferred<void>();
      const failure = new TRPCError({
        code: "FORBIDDEN",
        message: "Access withdrawn",
      });
      const guard = () => permission.promise;
      const pending = (
        operation === "feedback"
          ? ai.reviewFeedback(
              {
                title: "Solar",
                abstract: "Energy",
                get body() {
                  return readContent();
                },
              },
              "Measure efficiency over time.",
              guard
            )
          : ai.conciergeReply(
              [
                {
                  role: "user",
                  get content() {
                    return readContent();
                  },
                },
              ],
              "My own question",
              guard
            )
      ).catch(error => error);
      await vi.advanceTimersByTimeAsync(0);
      expect(readContent).not.toHaveBeenCalled();
      permission.reject(failure);
      expect(await pending).toBe(failure);
      expect(readContent).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(ai.conciergeProviderStatus()).toMatchObject({
        activeRequests: 0,
        queuedRequests: 0,
        reachability: "not_verified",
      });
    }
  );

  it.each([
    ["consent withdrawal", "concierge", "FORBIDDEN"],
    ["account block", "feedback", "FORBIDDEN"],
    ["account retirement", "focus", "UNAUTHORIZED"],
  ] as const)(
    "rejects queued %s before fetch and lets a later request proceed",
    async (reason, operation, code) => {
      const ai = await import("./ai");
      const firstResponse = deferred<Response>();
      const secondResponse = deferred<Response>();
      vi.mocked(fetch)
        .mockImplementationOnce(() => firstResponse.promise)
        .mockImplementationOnce(() => secondResponse.promise);
      const first = ai.conciergeReply([], "First request");
      const second = ai.conciergeReply([], "Second request");
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledTimes(2);

      let authorized = true;
      const failure = new TRPCError({ code, message: reason });
      const guard = vi.fn(async (signal: AbortSignal) => {
        expect(signal.aborted).toBe(false);
        if (!authorized) throw failure;
      });
      const queued = request(ai, operation, guard).catch(error => error);
      await vi.advanceTimersByTimeAsync(0);
      expect(ai.conciergeProviderStatus()).toMatchObject({
        activeRequests: 2,
        queuedRequests: 1,
      });
      expect(guard).not.toHaveBeenCalled();

      authorized = false;
      firstResponse.resolve(result());
      await vi.advanceTimersByTimeAsync(0);
      await first;
      expect(await queued).toBe(failure);
      expect(guard).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(ai.conciergeProviderStatus()).toMatchObject({
        activeRequests: 1,
        queuedRequests: 0,
      });

      const laterGuard = vi.fn(async () => {});
      await expect(
        ai.conciergeReply([], "Later authorized request", laterGuard)
      ).resolves.toContain("assumption");
      expect(laterGuard).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledTimes(3);
      secondResponse.resolve(result());
      await second;
      expect(ai.conciergeProviderStatus()).toMatchObject({
        activeRequests: 0,
        queuedRequests: 0,
      });
    }
  );

  it("bounds a stalled guard, aborts it, frees the slot, and never dispatches after late resolution", async () => {
    vi.stubEnv("QWEN_TIMEOUT_MS", "1000");
    const ai = await import("./ai");
    const permission = deferred<void>();
    const guard = vi.fn((_signal: AbortSignal) => permission.promise);
    const pending = ai
      .conciergeReply([], "Do not send after permission expires", guard)
      .catch(error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(guard).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toMatchObject({ code: "QWEN_TIMEOUT" });
    expect(guard.mock.calls[0][0].aborted).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
      reachability: "not_verified",
    });

    await ai.conciergeReply([], "A later authorized request", async () => {});
    expect(fetch).toHaveBeenCalledOnce();
    permission.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledOnce();
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });

  it("shares one timeout budget between permission checks and provider inference", async () => {
    vi.stubEnv("QWEN_TIMEOUT_MS", "1000");
    const ai = await import("./ai");
    const permission = deferred<void>();
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    const pending = ai
      .conciergeReply([], "My own question", () => permission.promise)
      .catch(error => error);
    await vi.advanceTimersByTimeAsync(750);
    expect(fetch).not.toHaveBeenCalled();
    permission.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(251);
    expect(await pending).toMatchObject({ code: "QWEN_TIMEOUT" });
    expect(
      (vi.mocked(fetch).mock.calls[0][1]!.signal as AbortSignal).aborted
    ).toBe(true);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });

  it("handles a guard's late rejection after timeout without fetching or leaking a rejection", async () => {
    vi.stubEnv("QWEN_TIMEOUT_MS", "1000");
    const ai = await import("./ai");
    const permission = deferred<void>();
    const pending = ai
      .conciergeReply([], "My own question", () => permission.promise)
      .catch(error => error);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toMatchObject({ code: "QWEN_TIMEOUT" });
    permission.reject(
      new TRPCError({ code: "FORBIDDEN", message: "Late denial" })
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });

  it("never executes a guard or fetch for a request that expires in the queue", async () => {
    const ai = await import("./ai");
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    const first = ai.conciergeReply([], "First request").catch(error => error);
    const second = ai
      .conciergeReply([], "Second request")
      .catch(error => error);
    const guard = vi.fn(async () => {});
    const queued = ai
      .conciergeReply([], "Expired queued request", guard)
      .catch(error => error);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await queued).toMatchObject({ code: "QWEN_BUSY" });
    expect(guard).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(25001);
    await Promise.all([first, second]);
    expect(guard).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(ai.conciergeProviderStatus()).toMatchObject({
      activeRequests: 0,
      queuedRequests: 0,
    });
  });
});
