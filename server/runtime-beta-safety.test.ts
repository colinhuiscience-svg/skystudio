import express from "express";
import { Readable } from "node:stream";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadIntegratedSource } from "./tests-integration-fix-runtime.mjs";
import { conciergeProviderStatus } from "./ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createConnection } = vi.hoisted(() => ({ createConnection: vi.fn() }));
vi.mock("mysql2/promise", () => ({ createConnection }));
vi.mock("./routers", () => ({ appRouter: {} }));
vi.mock("./_core/context", () => ({ createContext: vi.fn() }));
vi.mock("./_core/oauth", () => ({ registerOAuthRoutes: vi.fn() }));
vi.mock("./_core/vite", () => ({ serveStatic: vi.fn(), setupVite: vi.fn() }));
vi.mock("./stripe", () => ({ handleStripeWebhook: vi.fn() }));
vi.mock("@trpc/server/adapters/express", () => ({
  createExpressMiddleware:
    () => (_req: unknown, _res: unknown, next: () => void) =>
      next(),
}));
// Never start an application listener, including when exercising the pre-fix entrypoint.
vi.mock("http", () => ({
  createServer: () => ({ on: vi.fn(), listen: vi.fn() }),
}));
vi.mock("./trustedOrigins", () => ({
  trustedOrigins: () =>
    new Set(["https://preview.test", "https://sky-studio.manus.space"]),
  isTrustedOrigin: (value: string) =>
    ["https://preview.test", "https://sky-studio.manus.space"].includes(value),
}));

let mockDatabaseUrl = "";
let isolatedReadiness: any;
async function loadReadiness() {
  if (!isolatedReadiness) {
    // Configured readiness controls execute unchanged source and every original
    // negative assertion, but only a VM process receives the synthetic DSN.
    const env = new Proxy(process.env, { get(target, key) { return key === "DATABASE_URL" ? mockDatabaseUrl : target[key as string]; } });
    isolatedReadiness = loadIntegratedSource("./readiness.ts", {
      existsSync, resolve, createConnection, conciergeProviderStatus,
      Date: class extends Date { constructor() { super(Date.now()); } static now() { return Date.now(); } },
    }, env);
  }
  return isolatedReadiness;
}
function response() {
  const headers: Record<string, string> = {};
  const res: any = {
    statusCode: 200,
    headers,
    body: undefined,
    setHeader: (name: string, value: unknown) => {
      headers[name.toLowerCase()] = String(value);
    },
    getHeader: (name: string) => headers[name.toLowerCase()],
    set: (name: string, value: string) => {
      res.setHeader(name, value);
      return res;
    },
    status: (code: number) => {
      res.statusCode = code;
      return res;
    },
    json: (body: unknown) => {
      res.body = body;
      return res;
    },
    sendStatus: (code: number) => {
      res.statusCode = code;
      return res;
    },
    vary: vi.fn(),
  };
  return res;
}
const request = (extra: object = {}) => ({
  method: "POST",
  path: "/trpc/profile.update",
  originalUrl: "/api/trpc/profile.update",
  ip: "192.0.2.1",
  headers: {
    cookie: "webdev_app_session=session",
    origin: "https://preview.test",
  },
  ...extra,
});

beforeEach(() => {
  vi.resetModules();
  mockDatabaseUrl = ""; isolatedReadiness = undefined;
  for (const key of [
    "DATABASE_URL",
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "QWEN_BASE_URL",
    "QWEN_MODEL",
    "OLLAMA_BASE_URL",
    "OLLAMA_MODEL",
  ])
    vi.stubEnv(key, "");
  vi.stubEnv("NODE_ENV", "test");
  createConnection.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No live provider calls allowed");
    })
  );
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("beta runtime request guards", () => {
  it("adds safe headers and no-store to APIs without denying Preview frames", async () => {
    const { runtimeSecurityHeaders } = await import("./_core/index");
    const res = response();
    const next = vi.fn();
    runtimeSecurityHeaders(request() as never, res, next);
    expect(res.headers).toMatchObject({
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "cache-control": "no-store",
    });
    expect(res.headers["x-frame-options"]).toBeUndefined();
    expect(res.headers["content-security-policy"]).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });
  it.each(["https://evil.test", "null", "https://preview.test.evil.test"])(
    "blocks cookie mutations from untrusted Origin %s",
    async origin => {
      const { csrfProtection } = await import("./_core/index");
      const res = response();
      const next = vi.fn();
      csrfProtection(
        request({
          headers: {
            cookie: "webdev_app_session=session",
            origin,
            "sec-fetch-site": "same-origin",
          },
        }) as never,
        res,
        next
      );
      expect(res.statusCode).toBe(403);
      expect(res.body).toEqual({ error: "CSRF_ORIGIN_REJECTED" });
      expect(next).not.toHaveBeenCalled();
    }
  );
  it("allows exact trusted Preview origins even with internal Host rewriting", async () => {
    const { csrfProtection } = await import("./_core/index");
    const next = vi.fn();
    csrfProtection(
      request({
        headers: {
          cookie: "session=value",
          origin: "https://preview.test",
          host: "127.0.0.1:3000",
          "sec-fetch-site": "same-origin",
        },
      }) as never,
      response(),
      next
    );
    expect(next).toHaveBeenCalledOnce();
  });
  it("requires trusted origin or browser same-origin transport when cookie Origin is missing", async () => {
    const { csrfProtection } = await import("./_core/index");
    for (const site of [undefined, "cross-site", "same-site", "none"]) {
      const res = response();
      const next = vi.fn();
      csrfProtection(
        request({
          headers: { cookie: "session=value", "sec-fetch-site": site },
        }) as never,
        res,
        next
      );
      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
    const next = vi.fn();
    csrfProtection(
      request({
        headers: {
          cookie: "session=value",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
      }) as never,
      response(),
      next
    );
    expect(next).toHaveBeenCalledOnce();
  });
  it("permits cookie-free server requests, safe GETs, and signature-authenticated Stripe callbacks", async () => {
    const { csrfProtection } = await import("./_core/index");
    for (const input of [
      request({ headers: {} }),
      request({
        method: "GET",
        headers: { cookie: "session=value", origin: "https://evil.test" },
      }),
      request({
        originalUrl: "/api/stripe/webhook",
        path: "/stripe/webhook",
        headers: { cookie: "unrelated=value" },
      }),
    ]) {
      const next = vi.fn();
      csrfProtection(input as never, response(), next);
      expect(next).toHaveBeenCalledOnce();
    }
  });
  it("rate-limits a canonical API bucket instead of allowing arbitrary paths to evade it", async () => {
    const { createApiRateLimiter } = await import("./_core/index");
    const limiter = createApiRateLimiter({
      maxRequests: 2,
      windowMs: 60000,
      maxKeys: 3,
    });
    const next = vi.fn();
    limiter(
      request({
        path: "/trpc/profile.update",
        originalUrl: "/api/trpc/profile.update",
      }) as never,
      response(),
      next
    );
    limiter(
      request({
        path: "/trpc/auth.login",
        originalUrl: "/api/trpc/auth.login?arbitrary=1",
      }) as never,
      response(),
      next
    );
    const res = response();
    limiter(
      request({
        path: "/trpc/arbitrary-9999",
        originalUrl: "/api/trpc/arbitrary-9999",
      }) as never,
      res,
      next
    );
    expect(res.statusCode).toBe(429);
    expect(res.body).toEqual({ error: "RATE_LIMITED", retryAfterSeconds: 60 });
    expect(res.headers["retry-after"]).toBe("60");
    expect(next).toHaveBeenCalledTimes(2);
  });
  it("keeps the rate-limit map bounded without evicting active entries for attacker keys", async () => {
    const { createApiRateLimiter } = await import("./_core/index");
    const limiter = createApiRateLimiter({
      maxRequests: 1,
      maxKeys: 2,
      windowMs: 60000,
    });
    for (const ip of ["192.0.2.1", "192.0.2.2"])
      limiter(request({ ip }) as never, response(), vi.fn());
    const overflow = response();
    limiter(request({ ip: "192.0.2.3" }) as never, overflow, vi.fn());
    expect(overflow.statusCode).toBe(429);
    const original = response();
    limiter(request({ ip: "192.0.2.1" }) as never, original, vi.fn());
    expect(original.statusCode).toBe(429);
  });
  it("expires rate windows and returns the real remaining retry delay", async () => {
    const { createApiRateLimiter } = await import("./_core/index");
    vi.useFakeTimers();
    const limiter = createApiRateLimiter({
      maxRequests: 1,
      maxKeys: 2,
      windowMs: 60000,
    });
    limiter(request() as never, response(), vi.fn());
    await vi.advanceTimersByTimeAsync(12000);
    const res = response();
    limiter(request() as never, res, vi.fn());
    expect(res.body.retryAfterSeconds).toBe(48);
    await vi.advanceTimersByTimeAsync(48001);
    const next = vi.fn();
    limiter(request() as never, response(), next);
    expect(next).toHaveBeenCalledOnce();
  });
  it("rejects JSON above 1 MiB without launching a test application server", async () => {
    const { runtimeBodyParsers, API_BODY_LIMIT_BYTES } = await import(
      "./_core/index"
    );
    expect(API_BODY_LIMIT_BYTES).toBe(1024 * 1024);
    const app = express();
    runtimeBodyParsers(app);
    const parser = app._router.stack.find(
      (layer: any) => layer.name === "jsonParser"
    ).handle;
    const body = JSON.stringify({ body: "x".repeat(API_BODY_LIMIT_BYTES) });
    const req = Readable.from([Buffer.from(body)]) as any;
    req.headers = {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
    };
    req.method = "POST";
    const error = await new Promise<any>(resolve =>
      parser(req, response(), resolve)
    );
    expect(error.status).toBe(413);
  });
});

describe("beta readiness does not certify external launch gates", () => {
  it("never runs inference and does not mark missing services or a document as verified", async () => {
    const { getReadiness } = await loadReadiness();
    const result = await getReadiness();
    expect(result).toMatchObject({
      coreStatus: "healthy",
      launchReady: false,
      status: "degraded",
      checks: {
        databaseConfigured: false,
        databaseReachable: false,
        emailConfigured: false,
        backupRestoreVerified: false,
        qwenIdentityVerified: false,
      },
    });
    expect(
      Object.values(result.checks).every(value => typeof value === "boolean")
    ).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });
  it("requires an explicit email sender and test-only Stripe configuration", async () => {
    vi.stubEnv("RESEND_API_KEY", "private-resend-test");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_do_not_use");
    const { getReadiness } = await loadReadiness();
    expect((await getReadiness()).checks).toMatchObject({
      emailConfigured: false,
      stripeConfigured: false,
      stripeTestMode: false,
    });
    vi.stubEnv("RESEND_FROM_EMAIL", "SKY <hello@example.test>");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
    const result = await getReadiness();
    expect(result.checks).toMatchObject({
      emailConfigured: true,
      emailDeliveryVerified: false,
      stripeConfigured: true,
      stripeTestMode: true,
    });
    expect(result.launchReady).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(
      /private-resend-test|sk_test_fixture|sk_live_do_not_use/
    );
  });
  it("checks only SELECT 1, caches the live read and closes its own connection", async () => {
    mockDatabaseUrl = "mysql://fixture:private-db@db.test/fixture";
    const query = vi.fn().mockResolvedValue([[{ "1": 1 }], []]);
    const end = vi.fn().mockResolvedValue(undefined);
    createConnection.mockResolvedValue({ query, end, destroy: vi.fn() });
    const { getReadiness } = await loadReadiness();
    const [a, b] = await Promise.all([getReadiness(), getReadiness()]);
    expect(a.checks.databaseReachable).toBe(true);
    expect(b.checks.databaseReachable).toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ sql: "SELECT 1", timeout: expect.any(Number) })
    );
    expect(query).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
    await getReadiness();
    expect(createConnection).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(a)).not.toMatch(/private-db|db\.test/);
    expect(a.launchReady).toBe(false);
  });
  it("times out a stalled database probe, destroys it and suppresses driver details", async () => {
    mockDatabaseUrl = "mysql://fixture:private-db@db.test/fixture";
    const destroy = vi.fn();
    createConnection.mockResolvedValue({
      query: () => new Promise(() => {}),
      destroy,
      end: vi.fn(),
    });
    const { getReadiness } = await loadReadiness();
    vi.useFakeTimers();
    const pending = getReadiness();
    await vi.advanceTimersByTimeAsync(5001);
    const result = await pending;
    expect(result.checks.databaseReachable).toBe(false);
    expect(result.database.status).toBe("timeout");
    expect(destroy).toHaveBeenCalledOnce();
    expect(result.launchReady).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/private-db|db\.test/);
  });
});

describe("beta runtime integration edges without listeners", () => {
  it("rejects login CSRF even before a browser has a cookie", async () => {
    const { csrfProtection } = await import("./_core/index");
    const res = response();
    const next = vi.fn();
    csrfProtection(
      request({ headers: { origin: "https://evil.test" } }) as never,
      res,
      next
    );
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });
  it("sets credentialed CORS only for exact trusted origins", async () => {
    const { trustedCors } = await import("./_core/index");
    const trusted = response();
    trustedCors(request() as never, trusted, vi.fn());
    expect(trusted.headers["access-control-allow-origin"]).toBe(
      "https://preview.test"
    );
    expect(trusted.headers["access-control-allow-credentials"]).toBe("true");
    const untrusted = response();
    trustedCors(
      request({ headers: { origin: "https://evil.test" } }) as never,
      untrusted,
      vi.fn()
    );
    expect(untrusted.headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("returns safe parser/handler errors without reflecting request bodies or credentials", async () => {
    const { runtimeErrorHandler } = await import("./_core/index");
    for (const [error, code, expected] of [
      [{ type: "entity.too.large", body: "secret" }, 413, "REQUEST_TOO_LARGE"],
      [
        { type: "entity.parse.failed", body: "secret" },
        400,
        "INVALID_REQUEST_BODY",
      ],
      [
        new Error("https://secret.test/key=private"),
        500,
        "INTERNAL_SERVER_ERROR",
      ],
    ] as const) {
      const res = response();
      runtimeErrorHandler(error, request() as never, res, vi.fn());
      expect(res.statusCode).toBe(code);
      expect(res.body).toEqual({ error: expected });
    }
  });
  it("keeps health core-only and readiness degraded without any inference", async () => {
    const { createRuntimeApp } = await import("./_core/index");
    const app = createRuntimeApp();
    const health = app._router.stack.find(
      (layer: any) => layer.route?.path === "/api/health"
    ).route.stack[0].handle;
    const readiness = app._router.stack.find(
      (layer: any) => layer.route?.path === "/api/readiness"
    ).route.stack[0].handle;
    const healthy = response();
    health(request() as never, healthy);
    expect(healthy.body).toEqual({
      status: "ok",
      coreStatus: "healthy",
      launchReady: false,
    });
    const degraded = response();
    await readiness(request() as never, degraded);
    expect(degraded.statusCode).toBe(503);
    expect(degraded.body.launchReady).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });
  it("refreshes expired database evidence without sharing application connections", async () => {
    mockDatabaseUrl = "mysql://fixture:private-db@db.test/fixture";
    createConnection.mockImplementation(async () => ({
      query: vi.fn().mockResolvedValue([[{ "1": 1 }], []]),
      end: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    }));
    const { getReadiness } = await loadReadiness();
    await getReadiness();
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(15001);
    await getReadiness();
    expect(createConnection).toHaveBeenCalledTimes(2);
  });
  it("suppresses database driver errors and never returns a DSN", async () => {
    mockDatabaseUrl = "mysql://fixture:private-db@db.test/fixture";
    createConnection.mockRejectedValue(
      new Error("mysql://fixture:private-db@db.test/fixture")
    );
    const { getReadiness } = await loadReadiness();
    const result = await getReadiness();
    expect(result.database.status).toBe("unreachable");
    expect(result.launchReady).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/private-db|db\.test/);
  });
  it("destroys a connection arriving after the deadline without running SELECT", async () => {
    mockDatabaseUrl = "mysql://fixture:private-db@db.test/fixture";
    let release!: (value: unknown) => void;
    createConnection.mockImplementation(
      () =>
        new Promise(resolve => {
          release = resolve;
        })
    );
    const { getReadiness } = await loadReadiness();
    vi.useFakeTimers();
    const pending = getReadiness();
    await vi.advanceTimersByTimeAsync(5001);
    expect((await pending).database.status).toBe("timeout");
    const query = vi.fn();
    const destroy = vi.fn();
    release({ query, destroy, end: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(query).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();
  });
});
