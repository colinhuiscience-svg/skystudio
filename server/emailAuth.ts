import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response } from "express";
import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import * as db from "./db";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { getPhase, redeemBetaCode, validateBetaCodeForUser, validateUnusedBetaCode } from "./beta";

const scrypt = promisify(scryptCallback);
const VERIFICATION_TTL_MS = 1000 * 60 * 60 * 24;
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const AUTH_MAX_KEYS = 10_000;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function enforceAuthThrottle(key: string) {
  const now = Date.now();
  for (const [storedKey, entry] of authAttempts) if (entry.resetAt <= now) authAttempts.delete(storedKey);
  if (authAttempts.size >= AUTH_MAX_KEYS && !authAttempts.has(key)) {
    const oldestKey = authAttempts.keys().next().value;
    if (oldestKey) authAttempts.delete(oldestKey);
  }
  const current = authAttempts.get(key);
  if (!current || current.resetAt <= now) { authAttempts.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS }); return; }
  current.count += 1;
  if (current.count > AUTH_MAX_ATTEMPTS) throw new Error("AUTH_RATE_LIMITED");
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password: string, encoded: string) {
  const [, salt, expectedHex] = encoded.split("$");
  if (!salt || !expectedHex) return false;
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function publicOrigin(req: Request) {
  const origin = req.headers.origin;
  if (typeof origin === "string" && /^https?:\/\//.test(origin)) return origin.replace(/\/$/, "");
  const forwardedHost = req.headers["x-forwarded-host"];
  const host = typeof forwardedHost === "string" ? forwardedHost.split(",")[0].trim() : req.headers.host;
  const forwardedProto = req.headers["x-forwarded-proto"];
  const protocol = typeof forwardedProto === "string" ? forwardedProto.split(",")[0].trim() : "https";
  return `${protocol}://${host}`;
}

async function sendResetEmail(to: string, resetUrl: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  const from = process.env.RESEND_FROM_EMAIL || "SKY Studio <onboarding@resend.dev>";
  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: "Reset your SKY Studio password", html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#101820"><h1>Reset your SKY Studio password</h1><p>Use the link below to choose a new password. It expires in one hour.</p><p><a href="${resetUrl}" style="display:inline-block;background:#101820;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Reset password</a></p><p>If you did not request this, you can ignore this email.</p></div>` }),
  });
  if (!response.ok) throw new Error(`Password reset email failed: ${response.status}`);
}

async function sendVerificationEmail(to: string, verificationUrl: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  const from = process.env.RESEND_FROM_EMAIL || "SKY Studio <onboarding@resend.dev>";
  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      subject: "Verify your SKY Studio email",
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#101820"><h1>Verify your SKY Studio email</h1><p>Your account is ready. Verify your email to enter the student research studio.</p><p><a href="${verificationUrl}" style="display:inline-block;background:#101820;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>`,
    }),
  });
  if (!response.ok) throw new Error(`Verification email failed: ${response.status}`);
}

export async function signupWithEmail(req: Request, input: { email: string; password: string; name?: string; ageConfirmed: true; termsAccepted: true; betaCode?: string }) {
  enforceAuthThrottle(`signup:${req.ip}`);
  const email = normalizeEmail(input.email);
  const existing = await db.getUserByEmail(email);
  if (existing) throw new Error(existing.emailVerifiedAt ? "EMAIL_ALREADY_REGISTERED" : "EMAIL_PENDING_VERIFICATION");
  if (await getPhase() === "beta") {
    if (!input.betaCode) throw new Error("BETA_CODE_REQUIRED");
    await validateUnusedBetaCode(input.betaCode);
  }
  const now = new Date();
  const userId = await db.createEmailUser({ openId: `email:${randomUUID()}`, email, name: input.name?.trim() || null, passwordHash: await hashPassword(input.password), ageConfirmedAt: now, termsAcceptedAt: now });
  const rawToken = randomBytes(32).toString("hex");
  if (input.betaCode) {
    await db.markEmailVerifiedWithoutToken(userId);
    try { await redeemBetaCode(userId, input.betaCode); } catch (error) { await db.markEmailVerifiedWithoutToken(userId); throw error; }
    return { email, beta: true };
  }
  await db.createEmailVerificationToken(userId, hashToken(rawToken), new Date(Date.now() + VERIFICATION_TTL_MS));
  try {
    await sendVerificationEmail(email, `${publicOrigin(req)}/verify-email?token=${encodeURIComponent(rawToken)}`);
  } catch (error) {
    if (process.env.SKY_EMAIL_VERIFICATION_REQUIRED === "true") throw error;
    await db.markEmailVerifiedWithoutToken(userId);
    return { email, emailVerificationFallback: true };
  }
  return { email };
}

export async function resendVerificationEmail(req: Request, emailInput: string) {
  const email = normalizeEmail(emailInput);
  const user = await db.getUserByEmail(email);
  // Keep this response deliberately generic so the endpoint cannot be used to enumerate accounts.
  if (!user || user.emailVerifiedAt || !user.passwordHash) return { sent: true };
  const rawToken = randomBytes(32).toString("hex");
  await db.createEmailVerificationToken(user.id, hashToken(rawToken), new Date(Date.now() + VERIFICATION_TTL_MS));
  await sendVerificationEmail(email, `${publicOrigin(req)}/verify-email?token=${encodeURIComponent(rawToken)}`);
  return { sent: true };
}

export async function loginWithEmail(req: Request, res: Response, input: { email: string; password: string; betaCode?: string }) {
  enforceAuthThrottle(`login:${req.ip}:${normalizeEmail(input.email)}`);
  const user = await db.getUserByEmail(normalizeEmail(input.email));
  if (!user?.passwordHash || !(await verifyPassword(input.password, user.passwordHash))) throw new Error("INVALID_CREDENTIALS");
  if (!user.emailVerifiedAt) throw new Error("EMAIL_NOT_VERIFIED");
  if (await getPhase() === "beta") {
    if (!input.betaCode) throw new Error("BETA_CODE_REQUIRED");
    if (user.betaInviteId) await validateBetaCodeForUser(user.id, input.betaCode);
    else await redeemBetaCode(user.id, input.betaCode);
  }
  await db.touchEmailLogin(user.id);
  const sessionToken = await sdk.createSessionToken(user.openId, { name: user.name || user.email || "SKY student", expiresInMs: ONE_YEAR_MS, sessionVersion: user.sessionVersion });
  res.cookie(COOKIE_NAME, sessionToken, { ...getSessionCookieOptions(req), maxAge: ONE_YEAR_MS });
  return { id: user.id, name: user.name, email: user.email, focus: user.focus, coins: user.coins, aiCredits: user.aiCredits, premium: user.premium, planTier: user.planTier };
}

export async function verifyEmail(rawToken: string) {
  const token = await db.getActiveEmailVerificationToken(hashToken(rawToken));
  if (!token || token.expiresAt.getTime() <= Date.now()) throw new Error("VERIFICATION_LINK_EXPIRED");
  const user = await db.markEmailVerified(token.userId, token.id);
  if (!user) throw new Error("USER_NOT_FOUND");
  return { email: user.email };
}

export async function requestPasswordReset(req: Request, emailInput: string) {
  enforceAuthThrottle(`reset:${req.ip}`);
  const email = normalizeEmail(emailInput);
  const user = await db.getUserByEmail(email);
  if (user?.passwordHash) {
    const rawToken = randomBytes(32).toString("hex");
    await db.createPasswordResetToken(user.id, hashToken(rawToken), new Date(Date.now() + 60 * 60 * 1000));
    try { await sendResetEmail(email, `${publicOrigin(req)}/auth?reset=${encodeURIComponent(rawToken)}`); }
    catch (error) { if (process.env.SKY_EMAIL_VERIFICATION_REQUIRED === "true") throw error; }
  }
  return { sent: true };
}

export async function resetPassword(rawToken: string, password: string) {
  const token = await db.getActivePasswordResetToken(hashToken(rawToken));
  if (!token || token.expiresAt.getTime() <= Date.now()) throw new Error("PASSWORD_RESET_LINK_EXPIRED");
  await db.consumePasswordResetToken(token.id, token.userId, await hashPassword(password));
  return { success: true };
}
