import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("self-hosted Qwen Concierge provider", () => {
  it("calls only the configured Qwen endpoint with the guide model", async () => {
    vi.stubEnv("QWEN_BASE_URL", "https://qwen.test/v1/chat/completions");
    vi.stubEnv("QWEN_MODEL", "sky-qwen-guide");

    const request = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"valid":true,"normalizedFocus":"solar energy systems","reason":"A legitimate research area."}',
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", request);

    const { conciergeProviderStatus, evaluateFocus } = await import("./ai");
    expect(conciergeProviderStatus()).toMatchObject({
      provider: "qwen-self-hosted",
      primaryModel: "sky-qwen-guide",
      isQwenConfigured: true,
    });
    await expect(evaluateFocus("solar energy systems")).resolves.toMatchObject({
      valid: true,
      normalizedFocus: "solar energy systems",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe(
      "https://qwen.test/v1/chat/completions"
    );
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
      model: "sky-qwen-guide",
      stream: false,
    });
  });
});
