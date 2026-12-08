import { afterEach, describe, expect, it, vi } from "vitest";
import { publicPlatformConfig, publicPlatformScript } from "./_core/publicConfig";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { listLLMModels } from "./_core/llm";
import { generateImage } from "./_core/imageGeneration";
import { COOKIE_NAME } from "../shared/const";
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  listPublishedArticles: vi.fn(),
}));
import { appRouter } from "./routers";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("current platform integration", () => {
  it("exposes only named public runtime configuration", () => {
    const env = { MANUS_PROJECT_ID: "project-test", MANUS_API_KEY: "server-only-test", MANUS_JWT_SECRET: "signing-only-test", DATABASE_URL: "db-only-test", MANUS_API_BROWSER_KEY: "public-browser-test", MANUS_ANALYTICS_ENDPOINT: "https://analytics.example", MANUS_ANALYTICS_WEBSITE_ID: "site-test" };
    expect(publicPlatformConfig(env)).toMatchObject({ projectId: "project-test", apiBrowserKey: "public-browser-test" });
    const script = publicPlatformScript(env);
    for (const value of [env.MANUS_API_KEY, env.MANUS_JWT_SECRET, env.DATABASE_URL]) expect(script).not.toContain(value);
    const appended: unknown[] = [];
    const fakeDocument = { createElement: () => ({ setAttribute() {} }), head: { appendChild: (node: unknown) => appended.push(node) } };
    new Function("window", "document", script)({}, fakeDocument);
    expect(appended).toHaveLength(0);
    new Function("window", "document", publicPlatformScript({}))({}, fakeDocument);
    expect(appended).toHaveLength(0);
  });
  it("does not guess a production API when the project environment is absent", async () => {
    vi.stubEnv("MANUS_API_URL", ""); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(listLLMModels()).rejects.toThrow("MANUS_API_URL");
    expect(request).not.toHaveBeenCalled();
  });
  it("persists URL-only image results through current managed storage", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example"); vi.stubEnv("MANUS_API_KEY", "test-only");
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ image: { url: "https://image.example/result.png", mimeType: "image/png" } })))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://upload.example/object" })))
      .mockResolvedValueOnce(new Response(""));
    vi.stubGlobal("fetch", request);
    const image = await generateImage({ prompt: "test", originalImages: [] });
    expect(image.url).toMatch(/^\/manus-storage\/generated\//);
    expect(request).toHaveBeenCalledTimes(4);
    expect(JSON.parse(request.mock.calls[0][1].body)).toHaveProperty("originalImages");
  });
  it("uses a distinct secure app cookie behind the HTTPS Preview proxy", () => {
    expect(COOKIE_NAME).not.toBe("app_session_id");
    expect(getSessionCookieOptions({ protocol: "http", headers: {} } as never)).toMatchObject({ secure: true, httpOnly: true, sameSite: "none" });
  });
  it("binds signed app sessions to this project and accepts an empty display name", async () => {
    vi.stubEnv("MANUS_PROJECT_ID", "project-test");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-test-signing-key-never-deployed");
    const token = await sdk.signSession({ openId: "user-test", appId: "project-test", name: "" });
    expect(await sdk.verifySession(token)).toMatchObject({ openId: "user-test" });
    vi.stubEnv("MANUS_PROJECT_ID", "different-project");
    expect(await sdk.verifySession(token)).toBeNull();
  });
});


describe("SKY plan and provider boundaries", () => {
  it("locks publishing at zero coins and permits exactly one coin", async () => {
    const db = await import("./db");
    expect(db.canPublishWithCoins(0)).toBe(false);
    expect(db.canPublishWithCoins(1)).toBe(true);
  });

  it("locks Concierge at zero credits and consumes one at the boundary", async () => {
    const db = await import("./db");
    expect(db.canConsumeAiCredit(0)).toBe(false);
    expect(db.canConsumeAiCredit(1)).toBe(true);
    expect(db.aiCreditAllowance("free", false)).toBe(0);
    expect(db.aiCreditAllowance("wisp", true)).toBe(0);
    expect(db.aiCreditAllowance("nebula", true)).toBe(100);
    expect(db.aiCreditAllowance("supernova", true)).toBe(300);
  });

  it("preserves partnership and invite-code boundaries", async () => {
    const db = await import("./db");
    expect(db.partnershipLimit("free")).toBe(3);
    expect(db.partnershipLimit("wisp")).toBe(10);
    expect(db.partnershipLimit("nebula")).toBe(20);
    expect(db.partnershipLimit("supernova")).toBe(Infinity);
    expect(db.testerEligibility("free", new Date(), null).reason).toBe("INVITE_CODE_REQUIRED");
    expect(db.testerEligibility("free", new Date(), 7).eligible).toBe(true);
  });

  it("uses Qwen only when explicitly configured and never exposes a fallback", async () => {
    const ai = await import("./ai");
    const status = ai.conciergeProviderStatus();
    expect(status.provider).toBe("qwen-self-hosted");
    expect(status.fallbackModel).toBeNull();
    expect(status.isQwenConfigured).toBe(Boolean(process.env.QWEN_BASE_URL && process.env.QWEN_MODEL));
  });
  it("keeps the published article list public for cross-user feed loading", async () => {
    const db = await import("./db");
    vi.mocked(db.listPublishedArticles).mockResolvedValueOnce([]);
    const caller = appRouter.createCaller({ user: null, req: {} as never, res: {} as never });
    await expect(caller.articles.list()).resolves.toEqual([]);
    expect(db.listPublishedArticles).toHaveBeenCalledWith(undefined);
  });
});
