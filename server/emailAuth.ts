import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import type { User } from "../drizzle/schema";
import * as db from "./db";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import {
  getPhase,
  hashBetaCode,
  redeemBetaCode,
  validateBetaCodeForUser,
  validateUnusedBetaCode,
} from "./beta";
import { resolveEmailOrigin } from "./trustedOrigins";

const scrypt = promisify(scryptCallback);
// A valid-format, non-account hash makes missing/non-email identities perform the
// same 64-byte scrypt verification. Eligibility is checked separately, never granted
// by a dummy comparison. No account credentials or startup hashing are involved.
const DUMMY_PASSWORD_HASH = `scrypt$00000000000000000000000000000000$${"0".repeat(128)}`;
const VERIFICATION_TTL_MS = 1000 * 60 * 60 * 24;
const EMAIL_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_TIMEOUT_MS = 10_000;
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const AUTH_MAX_KEYS = 10_000;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function enforceAuthThrottle(key: string) {
  const now = Date.now();
  for (const [storedKey, entry] of authAttempts)
    if (entry.resetAt <= now) authAttempts.delete(storedKey);
  const current = authAttempts.get(key);
  if (!current) {
    // Fail closed at capacity rather than evicting live counters that an attacker can churn.
    if (authAttempts.size >= AUTH_MAX_KEYS)
      throw new Error("AUTH_RATE_LIMITED");
    authAttempts.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return;
  }
  current.count += 1;
  if (current.count > AUTH_MAX_ATTEMPTS) throw new Error("AUTH_RATE_LIMITED");
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function throttleRequest(operation: string, req: Request, email?: string) {
  // Express req.ip can depend on trust-proxy settings. Only use the transport peer;
  // never take an unauthenticated X-Forwarded-For value as an identity.
  enforceAuthThrottle(
    `${operation}:ip:${req.socket?.remoteAddress || "unknown-peer"}`
  );
  if (email)
    enforceAuthThrottle(
      `${operation}:email:${hashToken(normalizeEmail(email))}`
    );
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password: string, encoded: string) {
  const [algorithm, salt, expectedHex, extra] = encoded.split("$");
  if (
    algorithm !== "scrypt" ||
    !salt ||
    !expectedHex ||
    extra !== undefined ||
    !/^[a-f0-9]{128}$/i.test(expectedHex)
  )
    return false;
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function verifyCurrentEmailPassword(
  req: Request,
  session: Pick<User, "id" | "openId" | "sessionVersion">,
  currentPassword: string
): Promise<void> {
  throttleRequest("reauthenticate", req);
  enforceAuthThrottle(`reauthenticate:user:${session.id}`);
  const loadCurrentUser = async () => {
    let user;
    try {
      user = await db.getUserById(session.id);
    } catch {
      throw new Error("AUTH_SERVICE_UNAVAILABLE");
    }
    if (
      !user?.email ||
      user.id !== session.id ||
      user.openId !== session.openId ||
      user.loginMethod !== "email" ||
      !user.passwordHash ||
      !user.emailVerifiedAt ||
      !Number.isSafeInteger(session.sessionVersion) ||
      session.sessionVersion < 0 ||
      user.sessionVersion !== session.sessionVersion
    )
      throw new Error("SESSION_REVOKED");
    return user;
  };
  const user = await loadCurrentUser();
  // Capture the hash before yielding to scrypt; never trust the request-context hash.
  const passwordHash = user.passwordHash!;
  const email = user.email;
  let passwordValid: boolean;
  try {
    passwordValid = await verifyPassword(currentPassword, passwordHash);
  } catch {
    throw new Error("AUTH_SERVICE_UNAVAILABLE");
  }
  if (!passwordValid) throw new Error("INVALID_CREDENTIALS");
  // Logout/reset/retirement can happen while hashing. Recheck before the caller's
  // destructive action. This creates no login, entitlement, invite claim or session.
  const refreshed = await loadCurrentUser();
  if (refreshed.passwordHash !== passwordHash || refreshed.email !== email)
    throw new Error("SESSION_REVOKED");
}

type EmailConfiguration = { apiKey: string; from: string; origin: string };
function emailConfiguration(req: Request): EmailConfiguration {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  // A verified provider sender is an external release gate, not something that
  // configuration presence can prove. Never fall back to a resend.dev sender.
  const match = from?.match(/^(?:[^<>\r\n]+\s*<([^<>\s]+)>|([^<>\s]+))$/);
  const sender = match?.[1] || match?.[2];
  if (
    !apiKey ||
    /\s/.test(apiKey) ||
    !from ||
    /[\r\n]/.test(from) ||
    !sender ||
    !/^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(sender)
  )
    throw new Error("EMAIL_SERVICE_UNAVAILABLE");
  try {
    return { apiKey, from, origin: resolveEmailOrigin(req) };
  } catch {
    throw new Error("EMAIL_SERVICE_UNAVAILABLE");
  }
}

async function sendEmail(
  config: EmailConfiguration,
  to: string,
  subject: string,
  html: string
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The race also bounds providers/mocks that fail to honor AbortSignal.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("EMAIL_DELIVERY_FAILED"));
      }, EMAIL_TIMEOUT_MS);
    });
    const response = await Promise.race([
      fetch(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: config.from, to: [to], subject, html }),
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (!response.ok) throw new Error("EMAIL_DELIVERY_FAILED");
  } catch {
    // Do not return Resend response bodies, authorization values or network errors.
    throw new Error("EMAIL_DELIVERY_FAILED");
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function sendResetEmail(
  config: EmailConfiguration,
  to: string,
  resetUrl: string
) {
  await sendEmail(
    config,
    to,
    "Reset your SKY Studio password",
    `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#101820"><h1>Reset your SKY Studio password</h1><p>Use the link below to choose a new password. It expires in one hour.</p><p><a href="${resetUrl}" style="display:inline-block;background:#101820;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Reset password</a></p><p>If you did not request this, you can ignore this email.</p></div>`
  );
}

async function sendVerificationEmail(
  config: EmailConfiguration,
  to: string,
  verificationUrl: string
) {
  await sendEmail(
    config,
    to,
    "Verify your SKY Studio email",
    `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#101820"><h1>Verify your SKY Studio email</h1><p>Verify your email to enter the student research studio.</p><p><a href="${verificationUrl}" style="display:inline-block;background:#101820;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Verify email</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>`
  );
}

export async function signupWithEmail(
  req: Request,
  input: {
    email: string;
    password: string;
    name?: string;
    ageConfirmed: true;
    termsAccepted: true;
    betaCode?: string;
  }
) {
  const email = normalizeEmail(input.email);
  throttleRequest("signup", req, email);
  const config = emailConfiguration(req);
  const beta = (await getPhase()) === "beta";
  if (beta) {
    if (!input.betaCode) throw new Error("BETA_CODE_REQUIRED");
    // Read-only early feedback; the DB helper repeats the check under its claim lock.
    await validateUnusedBetaCode(input.betaCode);
  }
  // Anonymous acknowledgement is identical for existing pending/verified accounts
  // and a normally completed signup. It does not prove delivery or account state.
  const acknowledgement = {
    email,
    beta,
    verificationRequired: true as const,
    emailSent: true,
  };
  try {
    if (await db.getUserByEmail(email)) return acknowledgement;
  } catch {
    throw new Error("ACCOUNT_CREATE_FAILED");
  }
  const now = new Date();
  let userId: number;
  try {
    userId = await db.createEmailUserWithInvite(
      {
        openId: `email:${randomUUID()}`,
        email,
        name: input.name?.trim() || null,
        passwordHash: await hashPassword(input.password),
        ageConfirmedAt: now,
        termsAcceptedAt: now,
      },
      beta ? hashBetaCode(input.betaCode!) : undefined
    );
  } catch (error) {
    // Unique-email races must not expose SQL (which can include the credential
    // insert payload). Preserve only our deliberate, bounded domain errors.
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ER_DUP_ENTRY"
    )
      return acknowledgement;
    const message = error instanceof Error ? error.message : "";
    if (message === "EMAIL_ALREADY_REGISTERED") return acknowledgement;
    if (
      [
        "BETA_CODE_INVALID_OR_USED",
        "BETA_CLOSED",
        "BETA_CODE_REQUIRED",
      ].includes(message)
    )
      throw new Error(message);
    if (message === "INVITE_CODE_REQUIRED")
      throw new Error("BETA_CODE_REQUIRED");
    throw new Error("ACCOUNT_CREATE_FAILED");
  }
  let emailSent = false;
  try {
    const rawToken = randomBytes(32).toString("hex");
    await db.createEmailVerificationToken(
      userId,
      hashToken(rawToken),
      new Date(Date.now() + VERIFICATION_TTL_MS)
    );
    await sendVerificationEmail(
      config,
      email,
      `${config.origin}/verify-email?token=${encodeURIComponent(rawToken)}`
    );
    emailSent = true;
  } catch {
    // Account creation has committed. Resend can recover token issuance/delivery;
    // neither an invite nor a failed mail service proves control of this address.
    // Keep the account and consumed invite; never expose token-store exceptions.
  }
  return { email, beta, verificationRequired: true as const, emailSent };
}

export async function resendVerificationEmail(
  req: Request,
  emailInput: string
) {
  const email = normalizeEmail(emailInput);
  throttleRequest("resend", req, email);
  // Validate configuration before lookup so infrastructure failure is not tied to
  // account existence. The normal response remains deliberately generic.
  const config = emailConfiguration(req);
  try {
    const user = await db.getUserByEmail(email);
    if (!user || user.emailVerifiedAt || !user.passwordHash)
      return { sent: true };
    const rawToken = randomBytes(32).toString("hex");
    await db.createEmailVerificationToken(
      user.id,
      hashToken(rawToken),
      new Date(Date.now() + VERIFICATION_TTL_MS)
    );
    await sendVerificationEmail(
      config,
      email,
      `${config.origin}/verify-email?token=${encodeURIComponent(rawToken)}`
    );
  } catch {
    // Lookup, issuance (including verification races), and delivery all acknowledge
    // generically. Never expose SQL, token hashes, credentials or provider errors.
  }
  return { sent: true };
}

export async function loginWithEmail(
  req: Request,
  res: Response,
  input: { email: string; password: string; betaCode?: string }
) {
  const email = normalizeEmail(input.email);
  throttleRequest("login", req, email);
  const user = await db.getUserByEmail(email);
  const passwordHash = user?.loginMethod === "email" ? user.passwordHash : null;
  const passwordValid = await verifyPassword(
    input.password,
    passwordHash || DUMMY_PASSWORD_HASH
  );
  if (!user?.passwordHash || user.loginMethod !== "email" || !passwordValid)
    throw new Error("INVALID_CREDENTIALS");
  if (!user.emailVerifiedAt) throw new Error("EMAIL_NOT_VERIFIED");
  if ((await getPhase()) === "beta") {
    if (!input.betaCode) throw new Error("BETA_CODE_REQUIRED");
    if (user.betaInviteId)
      await validateBetaCodeForUser(user.id, input.betaCode);
    else await redeemBetaCode(user.id, input.betaCode);
  }
  // Use the fresh row after a first claim so the response includes its entitlement.
  const refreshed = await db.touchEmailLogin(user.id);
  if (
    !refreshed?.passwordHash ||
    !refreshed.emailVerifiedAt ||
    refreshed.sessionVersion !== user.sessionVersion
  )
    throw new Error("INVALID_CREDENTIALS");
  const sessionToken = await sdk.createSessionToken(refreshed.openId, {
    name: refreshed.name || refreshed.email || "SKY student",
    expiresInMs: EMAIL_SESSION_MS,
    sessionVersion: refreshed.sessionVersion,
  });
  res.cookie(COOKIE_NAME, sessionToken, {
    ...getSessionCookieOptions(req),
    maxAge: EMAIL_SESSION_MS,
  });
  return db.safeSelfUser(refreshed);
}

export async function verifyEmail(rawToken: string) {
  try {
    const token = await db.getActiveEmailVerificationToken(hashToken(rawToken));
    if (!token || token.expiresAt.getTime() <= Date.now())
      throw new Error("VERIFICATION_LINK_EXPIRED");
    const user = await db.markEmailVerified(token.userId, token.id);
    if (!user) throw new Error("VERIFICATION_LINK_INVALID");
    return { email: user.email };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      [
        "VERIFICATION_LINK_EXPIRED",
        "VERIFICATION_LINK_INVALID",
        "VERIFICATION_LINK_USED",
      ].includes(message)
    )
      throw new Error(message);
    // The store must throw on unavailable lookup rather than return no token.
    // Unknown internal/transport errors remain retryable without exposing details.
    throw new Error("VERIFICATION_SERVICE_UNAVAILABLE");
  }
}

export async function requestPasswordReset(req: Request, emailInput: string) {
  const email = normalizeEmail(emailInput);
  throttleRequest("reset", req, email);
  const config = emailConfiguration(req);
  try {
    const user = await db.getUserByEmail(email);
    if (user?.passwordHash) {
      const rawToken = randomBytes(32).toString("hex");
      await db.createPasswordResetToken(
        user.id,
        hashToken(rawToken),
        new Date(Date.now() + 60 * 60 * 1000)
      );
      await sendResetEmail(
        config,
        email,
        `${config.origin}/auth?reset=${encodeURIComponent(rawToken)}`
      );
    }
  } catch {
    // Include lookup and token issuance in the same generic recovery boundary.
    // Issuance transactions still roll back their own prior-token invalidation.
  }
  return { sent: true };
}

export async function resetPassword(
  rawToken: string,
  password: string,
  req?: Request
) {
  if (req) throttleRequest("reset-consume", req);
  const token = await db.getActivePasswordResetToken(hashToken(rawToken));
  if (!token || token.expiresAt.getTime() <= Date.now())
    throw new Error("PASSWORD_RESET_LINK_EXPIRED");
  await db.consumePasswordResetToken(
    token.id,
    token.userId,
    await hashPassword(password)
  );
  return { success: true };
}
