import type { Express, Request, Response } from "express";

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/callback", (_req: Request, res: Response) => {
    // SKY admits application-owned email identities only. Reject legacy interactive
    // callbacks before any provider exchange or duplicate-email identity upsert.
    // Scheduled provider-JWT verification remains separate in sdk.authenticateRequest.
    res.status(403).json({ error: "EMAIL_LOGIN_REQUIRED" });
  });
}
