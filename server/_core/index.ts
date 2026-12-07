import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { conciergeProviderStatus } from "../ai";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { handleStripeWebhook } from "../stripe";

async function startServer() {
  const app = express();
  const server = createServer(app);
  const allowedOrigins = new Set((process.env.SKY_ALLOWED_ORIGINS || "").split(",").map(origin => origin.trim()).filter(Boolean));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === "string" && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  const requestWindows = new Map<string, { count: number; resetAt: number }>();
  const REQUEST_WINDOW_MAX_KEYS = 10_000;
  app.use("/api", (req, res, next) => {
    const now = Date.now(); const key = `${req.ip}:${req.path}`; const current = requestWindows.get(key);
    for (const [storedKey, entry] of requestWindows) if (entry.resetAt <= now) requestWindows.delete(storedKey);
    if (requestWindows.size >= REQUEST_WINDOW_MAX_KEYS && !requestWindows.has(key)) {
      const oldestKey = requestWindows.keys().next().value;
      if (oldestKey) requestWindows.delete(oldestKey);
    }
    if (!current || current.resetAt <= now) requestWindows.set(key, { count: 1, resetAt: now + 60_000 });
    else { current.count += 1; if (current.count > 180) return res.status(429).json({ error: "RATE_LIMITED", retryAfterSeconds: 60 }); }
    next();
  });
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/readiness", (_req, res) => {
    const qwen = conciergeProviderStatus();
    const checks = { databaseConfigured: Boolean(process.env.DATABASE_URL), emailConfigured: Boolean(process.env.RESEND_API_KEY), stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY), qwenEndpointConfigured: qwen.endpointConfigured, qwenModelConfigured: qwen.modelConfigured, qwenModelIsQwen: qwen.isQwenConfigured, backupDrillDocumented: true };
    const ready = checks.databaseConfigured && checks.emailConfigured && checks.qwenEndpointConfigured && checks.qwenModelIsQwen;
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "degraded", checks, ai: { provider: qwen.provider, model: qwen.primaryModel, fallbackModel: null, note: qwen.isQwenConfigured ? "Qwen-only provider configuration is present; endpoint reachability still requires a live request." : "Qwen-only Concierge is not configured in this preview. Set QWEN_BASE_URL and QWEN_MODEL server-side; no fallback model is used." }, note: checks.backupDrillDocumented ? "Backup restore drill must be verified with the deployment provider before beta." : undefined });
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
