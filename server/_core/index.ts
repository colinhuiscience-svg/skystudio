import "dotenv/config";
import express, {
  type Express,
  type RequestHandler,
  type ErrorRequestHandler,
} from "express";
import { createServer } from "http";
import { nodeHTTPRequestHandler } from "@trpc/server/adapters/node-http";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { getReadiness } from "../readiness";
import { isTrustedOrigin } from "../trustedOrigins";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { handleStripeWebhook } from "../stripe";

export const API_BODY_LIMIT_BYTES = 1024 * 1024;
export const API_MAX_BATCH_ITEMS = 10;
export const API_MAX_INFLIGHT_ITEMS = 60;
export const runtimeSecurityHeaders: RequestHandler = (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Do not add X-Frame-Options or frame-ancestors: Preview embeds cross-site.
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
    return API_MAX_BATCH_ITEMS + 1; // malformed path never reaches the adapter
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
export function createApiRateLimiter(
  options: RateLimitOptions = {}
): RequestHandler {
  const maxRequests = boundedOption(options.maxRequests, 180, 1000);
  const windowMs = boundedOption(options.windowMs, 60_000, 300_000);
  const maxKeys = boundedOption(options.maxKeys, 10_000, 10_000);
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  return (req, res, next) => {
    const now = Date.now();
    const weight = procedureWeight(req);
    if (weight > API_MAX_BATCH_ITEMS) {
      res.status(429).json({ error: "BATCH_LIMIT_EXCEEDED", maxItems: API_MAX_BATCH_ITEMS });
      return;
    }
    if (now >= nextSweep) {
      for (const [key, entry] of windows)
        if (entry.resetAt <= now) windows.delete(key);
      nextSweep = now + 1000;
    }
    // The bucket is canonical, not req.path/procedure/query text supplied by a
    // caller. Do not trust forwarded IP headers without a separately audited proxy.
    const ip = req.socket?.remoteAddress || req.ip || "unknown";
    const key = `${ip.slice(0, 128)}:api`;
    const existing = windows.get(key);
    const current = existing && existing.resetAt > now ? existing : undefined;
    const reject = (resetAt: number) => {
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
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
  const maxInflight = boundedOption(options.maxInflight, API_MAX_INFLIGHT_ITEMS, 1000);
  let inflight = 0;
  return (req, res, next) => {
    const weight = procedureWeight(req);
    if (weight > API_MAX_BATCH_ITEMS) {
      res.status(429).json({ error: "BATCH_LIMIT_EXCEEDED", maxItems: API_MAX_BATCH_ITEMS });
      return;
    }
    if (inflight + weight > maxInflight) {
      res.setHeader("Retry-After", "1");
      res.status(503).json({ error: "API_BUSY", retryAfterSeconds: 1 });
      return;
    }
    inflight += weight;
    // The real adapter promise spans context + all procedure execution. Do not
    // release on socket close: disconnected callers may still have DB work live.
    try {
      void Promise.resolve(handler(req, res, next)).then(
        () => { inflight -= weight; },
        error => { inflight -= weight; next(error); }
      );
    } catch (error) {
      inflight -= weight;
      next(error);
    }
  };
}

export const normalizeRequestMediaType: RequestHandler = (req, _res, next) => {
  const contentType = req.headers["content-type"];
  if (typeof contentType === "string") {
    const separator = contentType.indexOf(";");
    const token = separator < 0 ? contentType : contentType.slice(0, separator);
    // MIME type/subtype is case-insensitive; parameter values may not be.
    req.headers["content-type"] = token.trim().toLowerCase() +
      (separator < 0 ? "" : contentType.slice(separator));
  }
  next();
};

export function runtimeBodyParsers(app: Express) {
  // Article bodies are bounded at 500,000 characters by the API. The 1 MiB
  // transport cap includes JSON overhead; oversized UTF-8 requests fail explicitly.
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
    res.status(413).json({ error: "REQUEST_TOO_LARGE" });
    return;
  }
  if (error?.type === "entity.parse.failed" || error?.status === 400) {
    res.status(400).json({ error: "INVALID_REQUEST_BODY" });
    return;
  }
  if (["charset.unsupported", "encoding.unsupported"].includes(error?.type) || error?.status === 415) {
    res.status(415).json({ error: "UNSUPPORTED_REQUEST_ENCODING" });
    return;
  }
  res.status(500).json({ error: "INTERNAL_SERVER_ERROR" });
};

export function createRuntimeApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(runtimeSecurityHeaders);
  app.use("/api", trustedCors, createApiRateLimiter(), csrfProtection, normalizeRequestMediaType);
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json", limit: API_BODY_LIMIT_BYTES }),
    handleStripeWebhook
  );
  runtimeBodyParsers(app);
  app.get("/api/health", (_req, res) =>
    res.json({ status: "ok", coreStatus: "healthy", launchReady: false })
  );
  app.get("/api/readiness", async (_req, res) => {
    try {
      res.status(503).json(await getReadiness());
    } catch {
      res.status(503).json({
        status: "degraded",
        coreStatus: "healthy",
        launchReady: false,
        error: "READINESS_UNAVAILABLE",
      });
    }
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  app.use(
    "/api/trpc",
    // Express' convenience middleware returns void, not the underlying work
    // promise. Call the supported Node HTTP adapter directly to retain lifetime.
    createTrpcAdmission((req, res) => nodeHTTPRequestHandler({
      req, res, path: req.path.slice(1), router: appRouter, createContext,
    }))
  );
  // Must precede Vite/static SPA fallthrough, including case-variant API paths.
  app.use("/api", (_req, res) => { res.status(404).json({ error: "API_NOT_FOUND" }); });
  app.use(runtimeErrorHandler);
  return app;
}

async function startServer() {
  const app = createRuntimeApp();
  const server = createServer(app);
  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);
  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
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
