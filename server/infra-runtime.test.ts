import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createPool as realCreatePool } from "mysql2/promise";
import * as schema from "../drizzle/schema";
import { loadIntegratedSource } from "./tests-integration-fix-runtime.mjs";

const mock = vi.hoisted(() => ({
  readiness: vi.fn(),
  closeDb: vi.fn(),
  adapter: vi.fn(),
  oauth: vi.fn(),
  stripe: vi.fn(),
}));
vi.mock("./db", () => ({ closeDb: mock.closeDb }));
vi.mock("./routers", () => ({ appRouter: {} }));
vi.mock("./readiness", () => ({ getReadiness: mock.readiness }));
vi.mock("./_core/context", () => ({ createContext: vi.fn() }));
vi.mock("./_core/oauth", () => ({
  registerOAuthRoutes: (app: any) => app.get("/api/oauth/callback", mock.oauth),
}));
vi.mock("./_core/vite", () => ({ serveStatic: vi.fn(), setupVite: vi.fn() }));
vi.mock("./stripe", () => ({ handleStripeWebhook: mock.stripe }));
vi.mock("@trpc/server/adapters/node-http", () => ({
  nodeHTTPRequestHandler: mock.adapter,
}));
vi.mock("./trustedOrigins", () => ({
  isTrustedOrigin: (origin: string) => origin === "https://preview.test",
}));

import * as runtime from "./_core/index";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function response() {
  const res: any = new EventEmitter();
  res.headers = {};
  res.statusCode = 200;
  res.setHeader = (name: string, value: any) => {
    res.headers[name.toLowerCase()] = value;
  };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body: any) => {
    res.body = body;
    res.emit("finish");
    return res;
  };
  return res;
}
const input = (url = "/api/trpc/example", extra: any = {}) => ({
  method: "GET",
  originalUrl: url,
  url,
  socket: { remoteAddress: "192.0.2.1" },
  headers: {},
  ...extra,
});
// Real Express dispatch in memory, never listen/connect/dispatch to providers.
async function request(
  app: any,
  url: string,
  capture?: (req: any, res: any) => void,
  method = "GET"
) {
  const req = new IncomingMessage(new Socket());
  (req as any)._readableState.autoDestroy = false;
  req.url = url;
  req.method = method;
  req.headers = { host: "memory.invalid" };
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const done = deferred<any>();
  Object.assign(res, {
    write(chunk: any) {
      chunks.push(Buffer.from(chunk));
      return true;
    },
    end(chunk?: any) {
      if (chunk) chunks.push(Buffer.from(chunk));
      done.resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString(),
      });
      res.emit("finish");
      return res;
    },
  });
  capture?.(req, res);
  app.handle(req, res);
  req.push(null);
  return done.promise;
}
function isolatedDb(
  createPool: any,
  drizzle = (pool: any) => ({ $client: pool }),
  configured = true
) {
  return loadIntegratedSource(
    "./db.ts",
    { ...schema, ENV: {}, createPool, drizzle },
    {
      DATABASE_URL: configured ? "mysql://mock-only.invalid/fixture" : "",
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("OUTBOUND_FORBIDDEN");
    })
  );
  vi.spyOn(Socket.prototype, "connect").mockImplementation(() => {
    throw new Error("SOCKET_CONNECT_FORBIDDEN");
  });
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("REAL_EXIT_FORBIDDEN");
  });
  mock.readiness.mockResolvedValue({
    status: "degraded",
    coreStatus: "healthy",
    launchReady: false,
  });
  mock.closeDb.mockResolvedValue(undefined);
  mock.adapter.mockImplementation(async ({ res }: any) => {
    res.end("{}");
  });
  mock.oauth.mockImplementation(async (_req: any, res: any) => {
    res.end("{}");
  });
  mock.stripe.mockImplementation(async (_req: any, res: any) => {
    res.end("{}");
  });
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  expect(fetch).not.toHaveBeenCalled();
  expect(Socket.prototype.connect).not.toHaveBeenCalled();
  expect(process.exit).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("infra pool acquisition and cleanup", () => {
  it("exhausted pool fails fast using the installed driver's supported option, without a wait queue", async () => {
    let pool: ReturnType<typeof realCreatePool> | undefined;
    const factory = vi.fn((options: any) => {
      pool = realCreatePool(options);
      return pool;
    });
    const db = isolatedDb(factory);
    await db.getDb();
    try {
      const options = factory.mock.calls[0][0];
      expect(options.waitForConnections).toBe(false);
      expect(options).not.toHaveProperty("timeout");
      expect(options.connectTimeout).toBe(10_000);
      const core = (pool as any).pool;
      // Mark capacity occupied without creating PoolConnections or sockets.
      for (let i = 0; i < options.connectionLimit; i++)
        core._allConnections.push({ _realEnd: (cb: any) => cb() });
      let outcome = "pending";
      void pool!.getConnection().then(
        () => {
          outcome = "acquired";
        },
        () => {
          outcome = "rejected";
        }
      );
      await tick();
      expect(outcome).toBe("rejected");
      expect(core._connectionQueue.length).toBe(0);
    } finally {
      await pool?.end();
    }
  });
  it("retains a single pool, closes once, and never reopens after cleanup starts", async () => {
    const ended = deferred();
    const pool = { end: vi.fn(() => ended.promise) };
    const factory = vi.fn(() => pool);
    const db = isolatedDb(factory);
    expect(await db.getDb()).toBe(await db.getDb());
    const a = db.closeDb();
    const b = db.closeDb();
    expect(a).toBe(b);
    expect(await db.getDb()).toBeNull();
    expect(pool.end).toHaveBeenCalledOnce();
    ended.resolve();
    await Promise.all([a, b]);
    expect(await db.getDb()).toBeNull();
    expect(factory).toHaveBeenCalledOnce();
  });
  it("cleanup is safe before lazy initialization and failed cleanup cannot reopen the pool", async () => {
    const factory = vi.fn();
    const unused = isolatedDb(factory, undefined, false);
    await unused.closeDb();
    expect(await unused.getDb()).toBeNull();
    expect(factory).not.toHaveBeenCalled();
    const broken = isolatedDb(() => ({
      end: () => Promise.reject(new Error("private-dsn")),
    }));
    await broken.getDb();
    await expect(broken.closeDb()).rejects.toThrow();
    expect(await broken.getDb()).toBeNull();
  });
});

describe("infra independent operational probe budgets", () => {
  it("user quota exhaustion never turns core health or release readiness into a user 429", async () => {
    const app = runtime.createRuntimeApp();
    for (let i = 0; i < 180; i++)
      expect((await request(app, "/api/missing")).status).toBe(404);
    expect((await request(app, "/api/missing")).status).toBe(429);
    const health = await request(app, "/aPi/health/?fixture=1");
    const readiness = await request(app, "/API/readiness");
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body).launchReady).toBe(false);
    expect(readiness.status).toBe(503);
    expect(JSON.parse(readiness.body).launchReady).toBe(false);
    expect(health.headers["x-frame-options"]).toBeUndefined();
    expect(health.headers["content-security-policy"]).toBeUndefined();
    expect(health.headers["cache-control"]).toBe("no-store");
  });
  it("probe budgets are independently bounded and cannot spend user quota or one another's quota", async () => {
    const app = runtime.createRuntimeApp();
    for (let i = 0; i < 30; i++)
      expect((await request(app, "/api/readiness")).status).toBe(503);
    expect((await request(app, "/api/readiness")).status).toBe(429);
    for (let i = 0; i < 60; i++)
      expect((await request(app, "/api/health")).status).toBe(200);
    expect((await request(app, "/api/health")).status).toBe(429);
    expect((await request(app, "/api/missing")).status).toBe(404);
    expect(mock.readiness).toHaveBeenCalledTimes(30);
  });
  it("readiness concurrency stays held after disconnect while health remains available", async () => {
    const app = runtime.createRuntimeApp();
    const held = deferred<any>();
    mock.readiness.mockReturnValue(held.promise);
    const responses: any[] = [];
    const pending = [1, 2].map(() =>
      request(app, "/api/readiness", (_req, res) => responses.push(res))
    );
    await tick();
    responses[0].emit("close");
    const busy = await request(app, "/api/readiness");
    expect(busy.status).toBe(503);
    expect(busy.body).toContain("PROBE_BUSY");
    expect(mock.readiness).toHaveBeenCalledTimes(2);
    expect((await request(app, "/api/health")).status).toBe(200);
    held.resolve({ launchReady: false });
    await Promise.all(pending);
    await tick();
    expect((await request(app, "/api/readiness")).body).not.toContain(
      "PROBE_BUSY"
    );
  });
  it("shared socket peers stay canonical despite forged forwarding and req.ip identities", () => {
    const limiter = runtime.createApiRateLimiter({ maxRequests: 2 });
    const next = vi.fn();
    for (let i = 0; i < 3; i++) {
      const res = response();
      limiter(
        input("/api/trpc/example", {
          ip: `198.51.100.${i}`,
          headers: {
            "x-forwarded-for": `203.0.113.${i}`,
            forwarded: `for=203.0.113.${i}`,
          },
        }) as any,
        res,
        next
      );
      expect(res.statusCode).toBe(i === 2 ? 429 : 200);
    }
    expect(next).toHaveBeenCalledTimes(2);
  });
});

function shutdownFixture(
  lifecycle = runtime.createRuntimeLifecycle(),
  options: any = {}
) {
  const signals = new EventEmitter();
  const exit = vi.fn();
  const listenerClosed = deferred();
  const server: any = {
    close: vi.fn((cb: any) => {
      listenerClosed.promise.then(() => cb());
    }),
    closeIdleConnections: vi.fn(),
    closeAllConnections: vi.fn(),
  };
  const shutdown = runtime.installRuntimeShutdown(server, lifecycle, {
    signals,
    exit,
    closeDatabase: mock.closeDb,
    graceMs: 1000,
    ...options,
  });
  return { lifecycle, signals, exit, server, listenerClosed, shutdown };
}

describe("infra bounded shutdown with injected signals and exit", () => {
  it.each(["SIGTERM", "SIGINT"])(
    "%s stops admission then waits for disconnected work, HTTP close, and pool close",
    async signal => {
      const lifecycle = runtime.createRuntimeLifecycle();
      const app = runtime.createRuntimeApp({ lifecycle });
      const held = deferred();
      const poolClosed = deferred();
      mock.closeDb.mockReturnValue(poolClosed.promise);
      mock.adapter.mockImplementation(async ({ res }: any) => {
        await held.promise;
        res.end("{}");
      });
      let activeRes: any;
      const pending = request(app, "/api/trpc/example", (_req, res) => {
        activeRes = res;
      });
      await tick();
      activeRes.emit("close");
      const fixture = shutdownFixture(lifecycle);
      fixture.signals.emit(signal);
      expect(fixture.server.close).toHaveBeenCalledOnce();
      expect(fixture.server.closeIdleConnections).toHaveBeenCalledOnce();
      const refused = await request(app, "/api/trpc/example");
      expect(refused.status).toBe(503);
      expect(refused.body).toContain("SERVER_SHUTTING_DOWN");
      expect(mock.adapter).toHaveBeenCalledOnce();
      expect(mock.closeDb).not.toHaveBeenCalled();
      fixture.listenerClosed.resolve();
      await tick();
      expect(mock.closeDb).not.toHaveBeenCalled();
      held.resolve();
      await pending;
      await tick();
      expect(mock.closeDb).toHaveBeenCalledOnce();
      expect(fixture.exit).not.toHaveBeenCalled();
      poolClosed.resolve();
      await tick();
      expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(0);
      expect(fixture.signals.listenerCount("SIGTERM")).toBe(0);
      expect(fixture.signals.listenerCount("SIGINT")).toBe(0);
      fixture.shutdown.dispose();
    }
  );
  it.each(["oauth", "stripe"])(
    "also drains async %s and readiness work after their client sockets close",
    async route => {
      const lifecycle = runtime.createRuntimeLifecycle();
      const app = runtime.createRuntimeApp({ lifecycle });
      const held = deferred();
      const ready = deferred<any>();
      mock[route as "oauth" | "stripe"].mockImplementation(
        async (_req: any, res: any) => {
          await held.promise;
          res.end("{}");
        }
      );
      mock.readiness.mockReturnValue(ready.promise);
      const responses: any[] = [];
      const a = request(
        app,
        route === "oauth" ? "/api/oauth/callback" : "/api/stripe/webhook",
        (_req, res) => responses.push(res),
        route === "oauth" ? "GET" : "POST"
      );
      const b = request(app, "/api/readiness", (_req, res) =>
        responses.push(res)
      );
      await tick();
      responses.forEach(res => res.emit("close"));
      const fixture = shutdownFixture(lifecycle);
      fixture.shutdown.begin();
      fixture.listenerClosed.resolve();
      await tick();
      expect(mock.closeDb).not.toHaveBeenCalled();
      held.resolve();
      await a;
      await tick();
      expect(mock.closeDb).not.toHaveBeenCalled();
      ready.resolve({ launchReady: false });
      await b;
      await tick();
      expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(0);
      fixture.shutdown.dispose();
    }
  );
  it("a finished HTTP response cannot release still-running adapter work during shutdown", async () => {
    const lifecycle = runtime.createRuntimeLifecycle();
    const app = runtime.createRuntimeApp({ lifecycle });
    const held = deferred();
    mock.adapter.mockImplementation(async ({ res }: any) => {
      res.end("{}");
      await held.promise;
    });
    await request(app, "/api/trpc/example");
    const fixture = shutdownFixture(lifecycle);
    fixture.shutdown.begin();
    fixture.listenerClosed.resolve();
    await tick();
    expect(mock.closeDb).not.toHaveBeenCalled();
    expect(fixture.exit).not.toHaveBeenCalled();
    held.resolve();
    await tick();
    expect(mock.closeDb).toHaveBeenCalledOnce();
    expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(0);
    fixture.shutdown.dispose();
  });
  it("forces one nonzero deadline exit for stalled work or stalled pool cleanup; repeated signals do not extend it", async () => {
    for (const stalled of ["work", "pool"] as const) {
      vi.useFakeTimers();
      const fixture = shutdownFixture();
      const held = deferred();
      if (stalled === "work") void fixture.lifecycle.run(() => held.promise);
      else mock.closeDb.mockReturnValue(held.promise);
      fixture.shutdown.begin();
      fixture.listenerClosed.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(900);
      fixture.signals.emit("SIGINT");
      await vi.advanceTimersByTimeAsync(100);
      expect(fixture.server.close).toHaveBeenCalledOnce();
      expect(fixture.server.closeAllConnections).toHaveBeenCalledOnce();
      expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(1);
      held.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(fixture.exit).toHaveBeenCalledOnce();
      fixture.shutdown.dispose();
      mock.closeDb.mockResolvedValue(undefined);
      vi.useRealTimers();
    }
  });
  it("cleanup errors exit privately", async () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const fixture = shutdownFixture();
    mock.closeDb.mockRejectedValue(new Error("private-token-student-text"));
    fixture.shutdown.begin();
    fixture.listenerClosed.resolve();
    await tick();
    expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(JSON.stringify(output.mock.calls)).not.toContain(
      "private-token-student-text"
    );
    fixture.shutdown.dispose();
  });
  it("synchronous listener-close errors remain private and bounded", async () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const fixture = shutdownFixture();
    fixture.server.close.mockImplementation(() => {
      throw new Error("private-listener-details");
    });
    await fixture.shutdown.begin();
    expect(fixture.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(JSON.stringify(output.mock.calls)).not.toContain(
      "private-listener-details"
    );
    fixture.shutdown.dispose();
  });
});

describe("infra security stdout events", () => {
  it("only emits allowed fixed codes, is rate bounded, and resumes after its window", () => {
    let now = 0;
    const write = vi.fn();
    const emit = runtime.createSecurityEventEmitter({
      write,
      now: () => now,
      maxEvents: 2,
    });
    emit("csrf_rejected");
    emit("api_rate_limited");
    emit("runtime_error");
    emit("private-token-student-text" as any);
    expect(write).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(write.mock.calls)).not.toMatch(
      /private|token|student/
    );
    for (const [line] of write.mock.calls)
      expect(Object.keys(JSON.parse(line)).sort()).toEqual([
        "at",
        "event",
        "kind",
      ]);
    now = 60_000;
    emit("runtime_error");
    expect(write).toHaveBeenCalledTimes(3);
  });
  it("telemetry failures cannot bypass CSRF rejection or expose private authenticated errors", () => {
    vi.spyOn(console, "log").mockImplementation(() => {
      throw new Error("sink down");
    });
    const res = response();
    const next = vi.fn();
    runtime.csrfProtection(
      input("/api/trpc/example", {
        method: "POST",
        headers: {
          origin: "https://evil.test",
          cookie: "private-token",
          body: "student-text",
        },
      }) as any,
      res,
      next
    );
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
    const failed = response();
    runtime.runtimeErrorHandler(
      new Error("SQL private student-text"),
      input() as any,
      failed,
      next
    );
    expect(failed.body).toEqual({ error: "INTERNAL_SERVER_ERROR" });
  });
});
