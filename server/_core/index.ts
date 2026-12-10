import "dotenv/config";
import express, {
  type Express,
  type RequestHandler,
  type ErrorRequestHandler,
} from "express";
import { createServer, type Server } from "http";
import { nodeHTTPRequestHandler } from "@trpc/server/adapters/node-http";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { closeDb } from "../db";
import { getReadiness } from "../readiness";
import { isTrustedOrigin } from "../trustedOrigins";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { handleStripeWebhook } from "../stripe";

export const API_BODY_LIMIT_BYTES = 1024 * 1024;
export const API_MAX_BATCH_ITEMS = 10;
export const API_MAX_INFLIGHT_ITEMS = 60;

const SECURITY_EVENTS = [
  "csrf_rejected",
  "api_rate_limited",
  "batch_rejected",
  "api_busy",
  "probe_limited",
  "probe_busy",
  "request_too_large",
  "invalid_request_body",
  "unsupported_request_encoding",
  "runtime_error",
] as const;
type SecurityEvent = (typeof SECURITY_EVENTS)[number];
export function createSecurityEventEmitter(
  options: {
    write?: (line: string) => void;
    now?: () => number;
    maxEvents?: number;
  } = {}
) {
  const write = options.write ?? (line => console.log(line));
  const clock = options.now ?? Date.now;
  const maxEvents = boundedOption(options.maxEvents, 20, 40);
  let resetAt = 0;
  let count = 0;
  return (kind: SecurityEvent) => {
    // Fixed codes only: never accept an error, path, identity, body or header.
    if (!SECURITY_EVENTS.includes(kind)) return;
    try {
      const at = clock();
      if (at >= resetAt) {
        resetAt = at + 60_000;
        count = 0;
      }
      if (count >= maxEvents) return;
      count++;
      write(JSON.stringify({ event: "sky_security", kind, at }));
    } catch {
      /* Telemetry cannot change the request's security decision. */
    }
  };
}
const securityEvent = createSecurityEventEmitter();

export const runtimeSecurityHeaders: RequestHandler = (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Do not add X-Frame-Options or frame-ancestors: Preview embeds cross-site.
  // A production framing CSP requires an operator-verified embedding contract.
  if (/^\/api(?:\/|\?|$)/i.test(req.originalUrl || ""))
    res.setHeader("Cache-Control", "no-store");
  next();
};

export const csrfProtection: RequestHandler = (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  // Stripe is cookie-independent and must pass the existing raw-body signature check.
  const path = (req.originalUrl || "").split("?", 1)[0];
  if (/^\/api\/stripe\/webhook\/?$/i.test(path)) return next();
  // Check a supplied Origin even before a session exists (including login CSRF).
  const origin = req.headers.origin;
  if (typeof origin === "string") {
    if (isTrustedOrigin(origin)) return next();
    securityEvent("csrf_rejected");
    return res.status(403).json({ error: "CSRF_ORIGIN_REJECTED" });
  }
  // Origin-less server requests without cookies are authenticated by the API.
  // Any cookie, not just a session name, invokes the browser mutation guard.
  if (!req.headers.cookie) return next();
  // Origin-less same-origin JSON transport can occur at Preview ingress. Fetch
  // Metadata is a forbidden browser header; cross-site/same-site form requests
  // cannot opt in. Never infer trust from Host or untrusted Forwarded headers.
  const contentType = (req.headers["content-type"] || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (
    req.headers["sec-fetch-site"] === "same-origin" &&
    contentType === "application/json"
  )
    return next();
  securityEvent("csrf_rejected");
  return res.status(403).json({ error: "CSRF_ORIGIN_REJECTED" });
};

export const trustedCors: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === "string" && isTrustedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "content-type, authorization"
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.vary("Origin");
  }
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
};

type RateLimitOptions = {
  maxRequests?: number;
  windowMs?: number;
  maxKeys?: number;
};
function procedureWeight(req: Parameters<RequestHandler>[0]): number {
  const pathname = (req.originalUrl || req.url || "").split("?", 1)[0];
  const match = /^\/api\/trpc(?:\/(.*))?$/i.exec(pathname);
  if (!match) return 1;
  try {
    // Count encoded delimiters too: the adapter decodes its path before split.
    return Math.max(1, decodeURIComponent(match[1] || "").split(",").length);
  } catch {
    return API_MAX_BATCH_ITEMS + 1;
  }
}
function boundedOption(
  value: number | undefined,
  fallback: number,
  maximum: number
) {
  return Number.isInteger(value) && value! > 0
    ? Math.min(value!, maximum)
    : fallback;
}
function operationalProbe(
  req: Parameters<RequestHandler>[0]
): "health" | "readiness" | undefined {
  if (!["GET", "HEAD"].includes(req.method)) return;
  const path = (req.originalUrl || req.url || "").split("?", 1)[0];
  const match = /^\/api\/(health|readiness)\/?$/i.exec(path);
  return match?.[1].toLowerCase() as "health" | "readiness" | undefined;
}

export function createOperationalProbeLimiter(): RequestHandler {
  // Two global process-local buckets, not attacker-controlled keys. Readiness
  // cannot consume liveness or user quota. Multi-replica limits remain ingress work.
  const budgets = {
    health: { maximum: 60, count: 0, resetAt: 0 },
    readiness: { maximum: 30, count: 0, resetAt: 0 },
  };
  return (req, res, next) => {
    const probe = operationalProbe(req);
    if (!probe) return next();
    const now = Date.now();
    const budget = budgets[probe];
    if (now >= budget.resetAt) {
      budget.resetAt = now + 60_000;
      budget.count = 0;
    }
    if (budget.count >= budget.maximum) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((budget.resetAt - now) / 1000)
      );
      securityEvent("probe_limited");
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: "PROBE_RATE_LIMITED", retryAfterSeconds });
      return;
    }
    budget.count++;
    next();
  };
}

export function createApiRateLimiter(
  options: RateLimitOptions = {}
): RequestHandler {
  const maxRequests = boundedOption(options.maxRequests, 180, 1000);
  const windowMs = boundedOption(options.windowMs, 60_000, 300_000);
  const maxKeys = boundedOption(options.maxKeys, 10_000, 10_000);
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  return (req, res, next) => {
    if (operationalProbe(req)) return next();
    const now = Date.now();
    const weight = procedureWeight(req);
    if (weight > API_MAX_BATCH_ITEMS) {
      securityEvent("batch_rejected");
      res
        .status(429)
        .json({ error: "BATCH_LIMIT_EXCEEDED", maxItems: API_MAX_BATCH_ITEMS });
      return;
    }
    if (now >= nextSweep) {
      for (const [key, entry] of windows)
        if (entry.resetAt <= now) windows.delete(key);
      nextSweep = now + 1000;
    }
    // Preserve socket-peer identity until the ingress topology and trusted header
    // rewriting are verified. Express proxy trust alone does not establish that.
    const ip = req.socket?.remoteAddress || req.ip || "unknown";
    const key = `${ip.slice(0, 128)}:api`;
    const existing = windows.get(key);
    const current = existing && existing.resetAt > now ? existing : undefined;
    const reject = (resetAt: number) => {
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
      securityEvent("api_rate_limited");
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: "RATE_LIMITED", retryAfterSeconds });
    };
    if (weight > maxRequests) {
      reject(current?.resetAt ?? now + windowMs);
      return;
    }
    if (!current) {
      if (!existing && windows.size >= maxKeys) {
        // Reject overflow rather than evict a live bucket and reset its budget.
        let earliest = now + windowMs;
        for (const entry of windows.values())
          earliest = Math.min(earliest, entry.resetAt);
        reject(earliest);
        return;
      }
      windows.set(key, { count: weight, resetAt: now + windowMs });
    } else {
      if (current.count + weight > maxRequests) {
        reject(current.resetAt);
        return;
      }
      current.count += weight;
    }
    next();
  };
}

export function createTrpcAdmission(
  handler: (...args: Parameters<RequestHandler>) => Promise<void>,
  options: { maxInflight?: number } = {}
): RequestHandler {
  const maxInflight = boundedOption(
    options.maxInflight,
    API_MAX_INFLIGHT_ITEMS,
    1000
  );
  let inflight = 0;
  return (req, res, next) => {
    const weight = procedureWeight(req);
    if (weight > API_MAX_BATCH_ITEMS) {
      securityEvent("batch_rejected");
      res
        .status(429)
        .json({ error: "BATCH_LIMIT_EXCEEDED", maxItems: API_MAX_BATCH_ITEMS });
      return;
    }
    if (inflight + weight > maxInflight) {
      securityEvent("api_busy");
      res.setHeader("Retry-After", "1");
      res.status(503).json({ error: "API_BUSY", retryAfterSeconds: 1 });
      return;
    }
    inflight += weight;
    // The real adapter promise spans context + all procedure execution. Do not
    // release on socket close: disconnected callers may still have DB work live.
    try {
      void Promise.resolve(handler(req, res, next)).then(
        () => {
          inflight -= weight;
        },
        error => {
          inflight -= weight;
          next(error);
        }
      );
    } catch (error) {
      inflight -= weight;
      next(error);
    }
  };
}

export function createRuntimeLifecycle() {
  let stopping = false;
  let httpActive = 0;
  let workActive = 0;
  const idleWaiters = new Set<() => void>();
  const notifyIdle = () => {
    if (httpActive || workActive) return;
    for (const resolve of idleWaiters) resolve();
    idleWaiters.clear();
  };
  const middleware: RequestHandler = (_req, res, next) => {
    if (stopping) {
      res.setHeader("Connection", "close");
      res.setHeader("Retry-After", "1");
      res
        .status(503)
        .json({ error: "SERVER_SHUTTING_DOWN", retryAfterSeconds: 1 });
      return;
    }
    httpActive++;
    let finished = false;
    const releaseHttp = () => {
      if (finished) return;
      finished = true;
      res.removeListener("finish", releaseHttp);
      res.removeListener("close", releaseHttp);
      httpActive--;
      notifyIdle();
    };
    res.once("finish", releaseHttp);
    res.once("close", releaseHttp);
    next();
  };
  function run<T>(work: () => T | Promise<T>): Promise<T> {
    workActive++;
    const releaseWork = () => {
      workActive--;
      notifyIdle();
    };
    try {
      return Promise.resolve(work()).finally(releaseWork);
    } catch (error) {
      releaseWork();
      return Promise.reject(error);
    }
  }
  const handler =
    (work: RequestHandler): RequestHandler =>
    (req, res, next) =>
      run(() => work(req, res, next)).then(() => {}, next);
  return {
    middleware,
    run,
    handler,
    stopAdmission: () => {
      stopping = true;
    },
    waitForIdle: () =>
      httpActive || workActive
        ? new Promise<void>(resolve => idleWaiters.add(resolve))
        : Promise.resolve(),
  };
}
type RuntimeLifecycle = ReturnType<typeof createRuntimeLifecycle>;

export const normalizeRequestMediaType: RequestHandler = (req, _res, next) => {
  const contentType = req.headers["content-type"];
  if (typeof contentType === "string") {
    const separator = contentType.indexOf(";");
    const token = separator < 0 ? contentType : contentType.slice(0, separator);
    req.headers["content-type"] =
      token.trim().toLowerCase() +
      (separator < 0 ? "" : contentType.slice(separator));
  }
  next();
};
export function runtimeBodyParsers(app: Express) {
  // The 1 MiB transport cap includes JSON overhead for bounded article bodies.
  app.use(express.json({ limit: API_BODY_LIMIT_BYTES }));
  app.use(
    express.urlencoded({
      limit: API_BODY_LIMIT_BYTES,
      extended: false,
      parameterLimit: 100,
    })
  );
}
export const runtimeErrorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next
) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error?.type === "entity.too.large" || error?.status === 413) {
    securityEvent("request_too_large");
    res.status(413).json({ error: "REQUEST_TOO_LARGE" });
    return;
  }
  if (error?.type === "entity.parse.failed" || error?.status === 400) {
    securityEvent("invalid_request_body");
    res.status(400).json({ error: "INVALID_REQUEST_BODY" });
    return;
  }
  if (
    ["charset.unsupported", "encoding.unsupported"].includes(error?.type) ||
    error?.status === 415
  ) {
    securityEvent("unsupported_request_encoding");
    res.status(415).json({ error: "UNSUPPORTED_REQUEST_ENCODING" });
    return;
  }
  securityEvent("runtime_error");
  res.status(500).json({ error: "INTERNAL_SERVER_ERROR" });
};

export function createRuntimeApp(
  options: { lifecycle?: RuntimeLifecycle } = {}
) {
  const lifecycle = options.lifecycle ?? createRuntimeLifecycle();
  const app = express();
  app.disable("x-powered-by");
  app.use(runtimeSecurityHeaders, lifecycle.middleware);
  app.use(
    "/api",
    trustedCors,
    createOperationalProbeLimiter(),
    createApiRateLimiter(),
    csrfProtection,
    normalizeRequestMediaType
  );
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json", limit: API_BODY_LIMIT_BYTES }),
    lifecycle.handler(handleStripeWebhook)
  );
  runtimeBodyParsers(app);
  app.get("/api/health", (_req, res) =>
    res.json({ status: "ok", coreStatus: "healthy", launchReady: false })
  );
  let activeReadiness = 0;
  app.get("/api/readiness", async (_req, res) => {
    if (activeReadiness >= 2) {
      securityEvent("probe_busy");
      res.setHeader("Retry-After", "1");
      res.status(503).json({ error: "PROBE_BUSY", retryAfterSeconds: 1 });
      return;
    }
    activeReadiness++;
    try {
      await lifecycle.run(async () => {
        try {
          res.status(503).json(await getReadiness());
        } catch {
          res
            .status(503)
            .json({
              status: "degraded",
              coreStatus: "healthy",
              launchReady: false,
              error: "READINESS_UNAVAILABLE",
            });
        }
      });
    } finally {
      activeReadiness--;
    }
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  // OAuth registers async GET callbacks on Express 4 (which discards returned
  // promises). A registration view wraps those handlers without changing OAuth.
  const oauthRegistration = Object.create(app) as Express;
  oauthRegistration.get = ((path: string, ...handlers: RequestHandler[]) =>
    app.get(
      path,
      ...handlers.map(handler => lifecycle.handler(handler))
    )) as Express["get"];
  registerOAuthRoutes(oauthRegistration);
  app.use(
    "/api/trpc",
    createTrpcAdmission((req, res) =>
      lifecycle.run(() =>
        nodeHTTPRequestHandler({
          req,
          res,
          path: req.path.slice(1),
          router: appRouter,
          createContext,
        })
      )
    )
  );
  // Must precede Vite/static SPA fallthrough, including case-variant API paths.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API_NOT_FOUND" });
  });
  app.use(runtimeErrorHandler);
  return app;
}

export function installRuntimeShutdown(
  server: Pick<
    Server,
    "close" | "closeIdleConnections" | "closeAllConnections"
  >,
  lifecycle: RuntimeLifecycle,
  options: {
    graceMs?: number;
    closeDatabase?: () => Promise<void>;
    exit?: (code: number) => void;
    signals?: {
      on(event: string, listener: () => void): unknown;
      removeListener(event: string, listener: () => void): unknown;
    };
  } = {}
) {
  // Local fallback covers the default 5s Qwen queue + 30s dispatch and cleanup.
  // Operators must align this with actual request budgets and platform SIGKILL grace.
  const graceMs = Math.max(
    1000,
    boundedOption(options.graceMs, 45_000, 120_000)
  );
  const closeDatabase = options.closeDatabase ?? closeDb;
  const exit = options.exit ?? (code => process.exit(code));
  const signals = options.signals ?? process;
  let completion: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  const dispose = () => {
    clearTimeout(timer);
    signals.removeListener("SIGTERM", onSignal);
    signals.removeListener("SIGINT", onSignal);
  };
  const finish = (code: number) => {
    if (finished) return;
    finished = true;
    dispose();
    exit(code);
  };
  const begin = () => {
    if (completion) return completion;
    lifecycle.stopAdmission();
    // Keep this timer referenced: even a stuck pool.end() cannot stall shutdown.
    timer = setTimeout(() => {
      console.error("Server shutdown deadline exceeded");
      try {
        server.closeAllConnections();
      } catch {
        /* Exit remains mandatory. */
      }
      finish(1);
    }, graceMs);
    const httpClosed = new Promise<void>((resolve, reject) => {
      try {
        server.close(error => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      } catch (error) {
        reject(error);
      }
    });
    completion = (async () => {
      try {
        await Promise.all([httpClosed, lifecycle.waitForIdle()]);
        if (finished) return;
        await closeDatabase();
        finish(0);
      } catch {
        console.error("Server shutdown failed");
        finish(1);
      }
    })();
    return completion;
  };
  const onSignal = () => {
    void begin();
  };
  signals.on("SIGTERM", onSignal);
  signals.on("SIGINT", onSignal);
  return { begin, dispose };
}

async function startServer() {
  const lifecycle = createRuntimeLifecycle();
  const app = createRuntimeApp({ lifecycle });
  const server = createServer(app);
  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);
  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  installRuntimeShutdown(server, lifecycle, {
    graceMs: Number(process.env.SKY_SHUTDOWN_GRACE_MS),
  });
  server.on("error", () => {
    console.error("Server listener failed");
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () =>
    console.log(`Server listening on port ${port}`)
  );
}

// Importable pure middleware supports regression checks without a duplicate listener.
if (process.env.NODE_ENV !== "test") {
  startServer().catch(() => {
    console.error("Server startup failed");
    process.exit(1);
  });
}
