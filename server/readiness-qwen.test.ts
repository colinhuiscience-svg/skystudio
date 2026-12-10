import { afterEach, describe, expect, it, vi } from "vitest";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});
const setup = async (
  endpoint: string,
  content = '{"valid":true,"normalizedFocus":"Biology","reason":"Research area"}'
) => {
  vi.stubEnv("QWEN_BASE_URL", endpoint);
  vi.stubEnv("QWEN_MODEL", "sky-qwen-guide");
  vi.stubEnv("QWEN_API_KEY", "private-test-key");
  vi.stubEnv("QWEN_ALLOW_LOCAL_HTTP", "");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            model: "sky-qwen-guide",
            choices: [{ message: { content } }],
          })
        )
      )
  );
  return import("./ai");
};
describe("deployment Qwen transport and normalized focus", () => {
  it.each(["http://qwen.example/v1", "http://192.0.2.1:11434/v1"])(
    "rejects external plaintext %s without disclosure",
    async endpoint => {
      const ai = await setup(endpoint);
      expect(ai.conciergeProviderStatus().configured).toBe(false);
      await expect(ai.evaluateFocus("Biology")).rejects.toMatchObject({
        code: "QWEN_UNAVAILABLE",
      });
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it("accepts HTTPS without changing provider", async () => {
    const ai = await setup("https://qwen.example/v1");
    await expect(ai.evaluateFocus("Biology")).resolves.toMatchObject({
      valid: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("requires explicit permission for a controlled local HTTP service", async () => {
    const ai = await setup("http://ollama:11434/v1");
    expect(ai.conciergeProviderStatus().configured).toBe(false);
    vi.stubEnv("QWEN_ALLOW_LOCAL_HTTP", "true");
    expect(ai.conciergeProviderStatus().configured).toBe(true);
    await expect(ai.evaluateFocus("Biology")).resolves.toMatchObject({
      valid: true,
    });
  });
  it("does not turn the local exception into arbitrary public HTTP permission", async () => {
    const ai = await setup("http://qwen.example/v1");
    vi.stubEnv("QWEN_ALLOW_LOCAL_HTTP", "true");
    expect(ai.conciergeProviderStatus().configured).toBe(false);
  });
  it.each(["x", "Unassigned", " unassigned "])(
    "rejects accepted but unpublishable normalized focus %s",
    async normalizedFocus => {
      const ai = await setup(
        "https://qwen.example/v1",
        JSON.stringify({
          valid: true,
          normalizedFocus,
          reason: "Research area",
        })
      );
      await expect(ai.evaluateFocus("Biology")).rejects.toMatchObject({
        code: "QWEN_INVALID_RESPONSE",
      });
    }
  );
  it("preserves a genuine rejected decision", async () => {
    const ai = await setup(
      "https://qwen.example/v1",
      '{"valid":false,"normalizedFocus":"x","reason":"Meaningless"}'
    );
    await expect(ai.evaluateFocus("Biology")).resolves.toMatchObject({
      valid: false,
    });
  });
});
