import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { and, desc, eq, gte, isNull, isNotNull, sql } from "drizzle-orm";
import {
  betaInvites,
  platformSettings,
  users,
  articles,
  feedback,
  purchases,
} from "../drizzle/schema";
import * as db from "./db";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";

export const BETA_CODE_HASHES = [
  "0292007dca4b50c1f7a98e63acdaa8ac399f7d122a297230133259d03e6f3b94",
  "6d4eabc7d06efb6fc0e83cea7456e7e61f799ed6901a789e98ed1378e14769a8",
  "2bd13a3e1c87bd0f8717d441b1efb1c3359cb34e1a435a2a2a3739073b4de80e",
  "a5d9c7409b58797a00c2ebbe3ba5c42b9e6ffc058ee065009590830ed8d2683a",
  "dc87fd06a1e1f4e28058a96457cc30d2cf69da78fdfa8ebe710d476998f5bcc2",
  "c1d2ceee486787b659d938b99a50db94885814f4c1087a217f41411e19158401",
  "59e9a5efcee2000f2a1acd2d5a34d2dd5a5f455f1138790e76c47e89da9597ed",
  "398e44192cb6e3e3d3eea22f62b500d9b966572525cb6715b79a053a006755fb",
  "8afe1f6ab6095a1b0050576ef28992e7b7bce11db40385f49e48e727faca6459",
  "79777e74d2947fbfbb0ece6f0ba4ef942e9bf6d89674f0a42f8846dad5f64f56",
  "ef0c061ab70b1828f8815229bb43d001734b1df736335ad74a0d8f6ce9fef42c",
  "0770a4602549afa3c7cf4228fe4d242d2dc82d88cc619be899b73e3bc51a5ebb",
  "be5956abe292f7128610847e11a0f3a5a3f060f4ce2ff5f598093b91de74a6fd",
  "2e66ee1b32b870e30698215cb32115024bbba55127810b18ebfd077772a6aae9",
  "3f4f3f4ff407cb074b3aa4196e44cef26715bbfbae5311f35bb5701d52ad5a65",
  "6ff05fc51ad86ba56d22f6227b160ec1a1df18ed5b1870125db137eccc904f29",
  "81f86d092a2f2e5362ee4af52cd60bc0fa633278f29ab1ebd450507df22b8677",
  "fa56ee325a531c809c860bc7f93fe9e24a5baa30c4078caa35efbfbf3b6ae7f4",
  "3729e63584f6856b5b9e24be468de3f8895bc1b289a86b2bcf009129c9ddecb8",
  "4778306b46f2f2950356ea3386c946c3b22b248b8725fa8fe45bba7d42dd2c10",
  "db8daf8e8fe3c6c9a0e934b8b7d779220c74e5a01278c499a859c24fa729b7fc",
  "06a03ac6272cd710cbda7579af1551888ab41f5cde614b1b69e1c2f7e6b57c58",
  "7c386214e05c03a5705f48e92733111523d11f133293bb2b86c6973f4debe910",
  "90cc199448b1cf2c61aeb352818e86efd7ad93b800a7826a18094941f22af9d5",
  "1c35b9af26900519863c4987ea3296ce4ae15d61aeabe596b04a0ab0cebdc303",
] as const;
const OWNER_CODE_HASH =
  "aa0b8d63b1d0aef00205fb4b0d5167a6a5b106b13b7044c9990216f803af65d3";
const OWNER_COOKIE = "sky_owner_session";
const OWNER_OPEN_ID = "owner:sky-studio";

export function hashBetaCode(value: string) {
  return createHash("sha256").update(value.trim().toUpperCase()).digest("hex");
}

async function getDb() {
  return db.getDb();
}

/** Explicit owner/deployment provisioning only. Never call from phase/login/validation reads.
 * Inserts the existing 25 identities without changing usedBy/usedAt or rotating codes.
 * Current source cleanup does not remove their prior historical exposure.
 */
export async function ensureBetaInvites() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  for (const codeHash of BETA_CODE_HASHES) {
    await database
      .insert(betaInvites)
      .values({ codeHash })
      .onDuplicateKeyUpdate({ set: { codeHash } });
  }
}

export async function getPhase(): Promise<"beta" | "public"> {
  const database = await getDb();
  if (!database) return "beta";
  const row = (
    await database
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, "release_phase"))
      .limit(1)
  )[0];
  return row?.value === "public" ? "public" : "beta";
}

export async function redeemBetaCode(userId: number, rawCode: string) {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database.transaction(async tx => {
    // Share signup's phase -> user -> invite lock order. A future explicit
    // transition must not race a grant back into the already-public phase.
    const phase = (
      await tx
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, "release_phase"))
        .limit(1)
        .for("update")
    )[0];
    if (phase?.value === "public") throw new Error("BETA_CLOSED");
    // Lock the user before the invite so simultaneous different codes cannot overwrite its
    // one binding. Signup uses the atomic DB helper rather than this two-step path.
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (
      !user?.passwordHash ||
      user.loginMethod !== "email" ||
      !user.emailVerifiedAt
    )
      throw new Error("EMAIL_NOT_VERIFIED");
    const invite = (
      await tx
        .select()
        .from(betaInvites)
        .where(eq(betaInvites.codeHash, hashBetaCode(rawCode)))
        .limit(1)
        .for("update")
    )[0];
    if (!invite) throw new Error("BETA_CODE_INVALID_OR_USED");
    if (user.betaInviteId != null) {
      if (
        user.betaInviteId !== invite.id ||
        invite.usedBy !== userId ||
        !invite.usedAt
      )
        throw new Error("BETA_CODE_INVALID_OR_USED");
      // Returning testers may validate their bound code, but receive no refresh.
      return { until: user.betaAccessUntil };
    }
    if (invite.usedBy != null || invite.usedAt != null)
      throw new Error("BETA_CODE_INVALID_OR_USED");
    const until = new Date();
    // Preserve the local calendar-month anniversary without overflowing a short
    // target month (January 31 must not become March 3).
    const day = until.getDate();
    until.setDate(1);
    until.setMonth(until.getMonth() + 1);
    const lastDay = new Date(until.getFullYear(), until.getMonth() + 1, 0).getDate();
    until.setDate(Math.min(day, lastDay));
    const claimed = await tx
      .update(betaInvites)
      .set({ usedBy: userId, usedAt: new Date() })
      .where(
        and(
          eq(betaInvites.id, invite.id),
          isNull(betaInvites.usedBy),
          isNull(betaInvites.usedAt)
        )
      );
    if (!claimed[0].affectedRows) throw new Error("BETA_CODE_INVALID_OR_USED");
    // A paid plan is provider-owned; claiming beta must not overwrite it or its credits.
    const benefit =
      user.stripeSubscriptionId != null
        ? {}
        : {
            premium: true,
            planTier: "supernova" as const,
            aiCredits: 300,
            aiCreditsResetAt: until,
          };
    const bound = await tx
      .update(users)
      .set({ betaAccessUntil: until, betaInviteId: invite.id, ...benefit })
      .where(and(eq(users.id, userId), isNull(users.betaInviteId)));
    if (!bound[0].affectedRows) throw new Error("BETA_CODE_INVALID_OR_USED");
    return { until };
  });
}

export async function validateBetaCodeForUser(userId: number, rawCode: string) {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  const user = (
    await database
      .select({ betaInviteId: users.betaInviteId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  )[0];
  const invite = (
    await database
      .select({ id: betaInvites.id })
      .from(betaInvites)
      .where(
        and(
          eq(betaInvites.codeHash, hashBetaCode(rawCode)),
          eq(betaInvites.usedBy, userId),
          isNotNull(betaInvites.usedAt)
        )
      )
      .limit(1)
  )[0];
  if (!invite || user?.betaInviteId !== invite.id)
    throw new Error("BETA_CODE_INVALID_OR_USED");
  return true;
}

export async function validateUnusedBetaCode(rawCode: string) {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  const invite = (
    await database
      .select({ id: betaInvites.id })
      .from(betaInvites)
      .where(
        and(
          eq(betaInvites.codeHash, hashBetaCode(rawCode)),
          isNull(betaInvites.usedBy),
          isNull(betaInvites.usedAt)
        )
      )
      .limit(1)
  )[0];
  if (!invite) throw new Error("BETA_CODE_INVALID_OR_USED");
  return true;
}

export async function signOwnerSession(res: Response, req: Request) {
  const token = await sdk.signSession(
    {
      openId: OWNER_OPEN_ID,
      appId: process.env.MANUS_PROJECT_ID ?? "",
      name: "SKY owner",
    },
    { expiresInMs: 1000 * 60 * 60 * 12 }
  );
  res.cookie(OWNER_COOKIE, token, {
    ...getSessionCookieOptions(req),
    maxAge: 1000 * 60 * 60 * 12,
  });
  return { success: true };
}

export function clearOwnerSession(res: Response, req: Request) {
  // Cookie identity/options must match issuance. Express clearCookie supplies
  // expiry itself; maxAge would override it and is deliberately omitted.
  res.clearCookie(OWNER_COOKIE, getSessionCookieOptions(req));
  return { success: true } as const;
}

export async function isOwnerRequest(req: Request) {
  const raw = req.headers.cookie
    ?.split(";")
    .map(item => item.trim())
    .find(item => item.startsWith(`${OWNER_COOKIE}=`))
    ?.slice(OWNER_COOKIE.length + 1);
  if (!raw) return false;
  const session = await sdk.verifySession(raw);
  return session?.openId === OWNER_OPEN_ID;
}

export function isOwnerCode(value: string) {
  // Preserve the existing owner fallback; replacing it requires an owner-approved
  // protected configuration change, not an automatic rotation during this repair.
  const expected = process.env.OWNER_ACCESS_CODE
    ? hashBetaCode(process.env.OWNER_ACCESS_CODE)
    : OWNER_CODE_HASH;
  return timingSafeEqual(
    Buffer.from(hashBetaCode(value), "hex"),
    Buffer.from(expected, "hex")
  );
}

const ownerAttempts = new Map<string, { count: number; resetAt: number }>();
/** Call before comparing the owner code in the public owner.unlock router. */
export function enforceOwnerThrottle(req: Request) {
  const now = Date.now();
  for (const [key, entry] of ownerAttempts)
    if (entry.resetAt <= now) ownerAttempts.delete(key);
  const key = req.socket?.remoteAddress || "unknown-peer";
  let entry = ownerAttempts.get(key);
  if (!entry) {
    if (ownerAttempts.size >= 10_000) throw new Error("AUTH_RATE_LIMITED");
    entry = { count: 0, resetAt: now + 15 * 60 * 1000 };
    ownerAttempts.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > 12) throw new Error("AUTH_RATE_LIMITED");
}

export async function getOwnerAnalytics(days = 30) {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  const periodStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [
    userCount,
    articleCount,
    publishedCount,
    feedbackCount,
    donationCount,
    recentArticles,
  ] = await Promise.all([
    database.select({ count: sql<number>`count(*)` }).from(users),
    database
      .select({ count: sql<number>`count(*)` })
      .from(articles)
      .where(gte(articles.createdAt, periodStart)),
    database
      .select({ count: sql<number>`count(*)` })
      .from(articles)
      .where(eq(articles.status, "published")),
    database.select({ count: sql<number>`count(*)` }).from(feedback),
    database
      .select({
        count: sql<number>`count(*)`,
        total: sql<number>`coalesce(sum(${purchases.amountCents}), 0)`,
      })
      .from(purchases)
      .where(
        and(eq(purchases.kind, "donation"), eq(purchases.status, "succeeded"))
      ),
    database
      .select({
        date: sql<string>`date(${articles.createdAt})`,
        count: sql<number>`count(*)`,
      })
      .from(articles)
      .groupBy(sql`date(${articles.createdAt})`)
      .orderBy(desc(sql`date(${articles.createdAt})`))
      .limit(14),
  ]);
  return {
    phase: await getPhase(),
    timeframeDays: days,
    users: Number(userCount[0]?.count || 0),
    articles: Number(articleCount[0]?.count || 0),
    publishedArticles: Number(publishedCount[0]?.count || 0),
    feedback: Number(feedbackCount[0]?.count || 0),
    donations: Number(donationCount[0]?.count || 0),
    donationCents: Number(donationCount[0]?.total || 0),
    recentArticles: recentArticles.map(item => ({
      date: item.date,
      count: Number(item.count),
    })),
  };
}

export async function setPhase(phase: "beta" | "public") {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  await database.transaction(async tx => {
    await tx
      .insert(platformSettings)
      .values({ key: "release_phase", value: phase })
      .onDuplicateKeyUpdate({ set: { value: phase, updatedAt: new Date() } });
    // Only temporary unpaid beta entitlements end; keep all accounts/bindings and
    // paid-plan subscription, plan, balances and reset dates untouched.
    if (phase === "public")
      await tx
        .update(users)
        .set({
          betaAccessUntil: null,
          premium: false,
          planTier: "free",
          aiCredits: 0,
          aiCreditsResetAt: null,
        })
        .where(
          and(isNotNull(users.betaInviteId), isNull(users.stripeSubscriptionId))
        );
  });
  return phase;
}

export { OWNER_COOKIE };
