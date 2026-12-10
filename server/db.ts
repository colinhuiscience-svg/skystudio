import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { createPool, type Pool } from "mysql2/promise";
import { createHash, randomUUID } from "node:crypto";
import {
  articles,
  articleReactions,
  articleRevisions,
  betaFeedback,
  betaInvites,
  blockedUsers,
  coinTransactions,
  conciergeMessages,
  emailVerificationTokens,
  feedback,
  InsertUser,
  moderationReports,
  notifications,
  paperAnnotations,
  paperAnnotationOperations,
  passwordResetTokens,
  partnershipRequests,
  partnerships,
  platformSettings,
  productEvents,
  purchases,
  researchNotes,
  savedPapers,
  stripeEvents,
  teamConciergeMessages,
  teamMembers,
  teams,
  testerRegistrations,
  users,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import {
  assertStorageGrowth,
  assertCheckoutStorage,
  optionalStorageGrowth,
  payloadBytes,
  storageByteProjection,
  measuredStorageBytes,
  storageError,
} from "./storageBudget";
import {
  ARTICLE_REACTION_EMOJI,
  ARTICLE_REACTION_KEYS,
  type ArticleReactionKey,
} from "@shared/articleReactions";

let _db: MySql2Database<Record<string, unknown>> | null = null;
let _pool: Pool | null = null;
let _closing = false;
let _closePromise: Promise<void> | null = null;
type PlanTier = "wisp" | "nebula" | "supernova";
export const PLAN_ALLOWANCES: Record<
  PlanTier,
  { monthlyCoins: number; aiCredits: number }
> = {
  wisp: { monthlyCoins: 30, aiCredits: 0 },
  nebula: { monthlyCoins: 75, aiCredits: 100 },
  supernova: { monthlyCoins: 150, aiCredits: 300 },
};
export function canPublishWithCoins(coins: number) {
  return Number.isFinite(coins) && coins >= 1;
}
export function canConsumeAiCredit(credits: number) {
  return Number.isFinite(credits) && credits >= 1;
}
export function aiCreditAllowance(planTier?: string | null, premium = false) {
  if (!premium || !planTier || !(planTier in PLAN_ALLOWANCES)) return 0;
  return PLAN_ALLOWANCES[planTier as PlanTier].aiCredits;
}
export async function getDb() {
  if (_closing) return null;
  if (!_db && process.env.DATABASE_URL) {
    try {
      _pool = createPool({
        uri: process.env.DATABASE_URL,
        connectionLimit: 10,
        maxIdle: 4,
        idleTimeout: 240_000,
        // MySQL2 pool queues have no acquisition deadline. Reject exhaustion
        // immediately instead of retaining HTTP admission in a waiting queue.
        waitForConnections: false,
        connectTimeout: 10_000,
      });
      // connectTimeout only bounds login. A server-side statement/transaction
      // limit must be verified on the managed DB; client timeouts do not cancel
      // mutations, so do not add an ignored pool timeout or retry a raced write.
      _db = drizzle(_pool);
    } catch {
      console.warn("[Database] Failed to initialize connection pool");
      _db = null;
      const pool = _pool;
      _pool = null;
      if (pool) void pool.end().catch(() => {});
    }
  }
  return _db;
}

// Call only after draining application work. Shutdown is one-way: no caller
// can lazily reopen a pool once cleanup starts. The runtime bounds end() itself.
export function closeDb(): Promise<void> {
  _closing = true;
  _db = null;
  if (!_closePromise) {
    const pool = _pool;
    _pool = null;
    try {
      _closePromise = pool ? pool.end() : Promise.resolve();
    } catch (error) {
      _closePromise = Promise.reject(error);
    }
  }
  return _closePromise;
}

// Explicitly allow self-facing fields; new schema fields remain private by default.
const SELF_USER_FIELDS = [
  "id",
  "name",
  "email",
  "loginMethod",
  "emailVerifiedAt",
  "ageConfirmedAt",
  "termsAcceptedAt",
  "role",
  "focus",
  "focusValidated",
  "focusValidationNote",
  "profileBio",
  "profileDecoration",
  "profileAccent",
  "notificationsEnabled",
  "aiProcessingConsent",
  "aiConsentVersion",
  "aiConsentAt",
  "betaMetricsConsent",
  "aiCredits",
  "aiCreditsResetAt",
  "betaAccessUntil",
  "betaInviteId",
  "donor",
  "coins",
  "premium",
  "planTier",
  "createdAt",
  "updatedAt",
  "lastSignedIn",
  "hasBillingSubscription",
  "onboardingCompletedAt",
  "badges",
] as const;
type SafeSelf<T> = T extends null
  ? null
  : T extends undefined
    ? undefined
    : Pick<
        NonNullable<T>,
        Extract<keyof NonNullable<T>, (typeof SELF_USER_FIELDS)[number]>
      > & { hasBillingSubscription: boolean };
export function safeSelfUser<
  T extends
    | (Partial<typeof users.$inferSelect> & { badges?: string[] })
    | null
    | undefined,
>(user: T): SafeSelf<T> {
  if (user == null) return user as unknown as SafeSelf<T>;
  const fields = {
    ...user,
    ...profileAppearance(user),
    hasBillingSubscription: Boolean(user.stripeSubscriptionId),
  } as Record<string, unknown>;
  return Object.fromEntries(
    SELF_USER_FIELDS.filter(key =>
      Object.prototype.hasOwnProperty.call(fields, key)
    ).map(key => [key, fields[key]])
  ) as SafeSelf<T>;
}
function profileAppearance(
  user: Partial<typeof users.$inferSelect> | null | undefined
) {
  const allowed = Boolean(
    user?.email && user.premium && user.planTier === "supernova"
  );
  return {
    profileDecoration: allowed ? user?.profileDecoration || null : null,
    profileAccent: allowed ? user?.profileAccent || null : null,
  };
}
function publicIdentity(
  user: Pick<
    typeof users.$inferSelect,
    | "id"
    | "name"
    | "email"
    | "premium"
    | "planTier"
    | "profileDecoration"
    | "profileAccent"
  >
) {
  return { id: user.id, name: user.name, ...profileAppearance(user) };
}
// Entitlement inputs are internal only; every returned identity is allowlisted.
const INTERNAL_USER_PROJECTION = {
  email: users.email,
  premium: users.premium,
  planTier: users.planTier,
  id: users.id,
  name: users.name,
  profileDecoration: users.profileDecoration,
  profileAccent: users.profileAccent,
};
function affectedRows(result: unknown) {
  return Number((result as [{ affectedRows?: number }])[0]?.affectedRows || 0);
}
type DbTransaction = Parameters<
  Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]
>[0];

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values: InsertUser = { openId: user.openId, coins: user.coins ?? 10 };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields)
    if (user[field] !== undefined) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
    }
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db
    .insert(users)
    .values(values)
    .onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result[0];
}
export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return (
    await db.select().from(users).where(eq(users.email, email)).limit(1)
  )[0];
}

// Auth links are ephemeral, unlike research/accounting/invite history. Retain
// recent consumed rows for a durable 20/hour issuance budget. After the existing
// active-link invalidation, delete at most 100 consumed/expired rows older than
// an hour. Never reuse numeric token IDs: a verification/reset already holding
// an old ID must not be able to consume a newly issued link after cleanup.
// Legacy over-cap rows may recover while cleanup strictly reduces their count.
async function issueAuthenticationToken(
  tx: DbTransaction,
  table: typeof passwordResetTokens | typeof emailVerificationTokens,
  userId: number,
  tokenHash: string,
  expiresAt: Date
) {
  const now = new Date(),
    since = new Date(now.getTime() - 3_600_000);
  if (
    !tokenHash ||
    payloadBytes(tokenHash) > 128 ||
    !Number.isFinite(expiresAt.getTime()) ||
    expiresAt <= now
  )
    throw new Error("AUTH_TOKEN_INPUT_INVALID");
  const recent = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.userId, userId), gte(table.createdAt, since)))
    .orderBy(table.id)
    .limit(21)
    .for("update");
  if (recent.length >= 20) storageError("WRITE_RATE_LIMITED");
  // Rollback restores active links and cleanup if the insert fails.
  await tx
    .update(table)
    .set({ consumedAt: now })
    .where(and(eq(table.userId, userId), isNull(table.consumedAt)));
  const dead = await tx
    .select({ id: table.id })
    .from(table)
    .where(
      and(
        eq(table.userId, userId),
        gt(sql`${since}`, table.createdAt),
        or(
          gt(sql`${now}`, table.expiresAt),
          gt(sql`${new Date(now.getTime() + 1)}`, table.consumedAt)
        )
      )
    )
    .orderBy(table.id)
    .limit(100)
    .for("update");
  if (dead.length)
    await tx.delete(table).where(
      and(
        eq(table.userId, userId),
        inArray(
          table.id,
          dead.map(row => row.id)
        )
      )
    );
  const retained = await tx
    .select({ id: table.id })
    .from(table)
    .where(eq(table.userId, userId))
    .orderBy(table.id)
    .limit(51)
    .for("update");
  if (retained.length >= 50 && !dead.length)
    storageError("STORAGE_CHECK_UNAVAILABLE");
  const result = await tx
    .insert(table)
    .values({ userId, tokenHash, expiresAt, createdAt: now });
  return Number(result[0].insertId);
}
export async function createPasswordResetToken(
  userId: number,
  tokenHash: string,
  expiresAt: Date
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    await issueAuthenticationToken(
      tx,
      passwordResetTokens,
      userId,
      tokenHash,
      expiresAt
    );
  });
}
export async function getActivePasswordResetToken(tokenHash: string) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return (
    await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.consumedAt),
          gt(passwordResetTokens.expiresAt, new Date())
        )
      )
      .limit(1)
  )[0];
}
export async function consumePasswordResetToken(
  tokenId: number,
  userId: number,
  passwordHash: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const user = (
      await tx
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email) throw new Error("RESET_LINK_INVALID");
    const now = new Date();
    const condition = and(
      eq(passwordResetTokens.id, tokenId),
      eq(passwordResetTokens.userId, userId),
      isNull(passwordResetTokens.consumedAt),
      gt(passwordResetTokens.expiresAt, now)
    );
    const token = (
      await tx
        .select({ id: passwordResetTokens.id })
        .from(passwordResetTokens)
        .where(condition)
        .limit(1)
        .for("update")
    )[0];
    if (
      !token ||
      affectedRows(
        await tx
          .update(passwordResetTokens)
          .set({ consumedAt: now })
          .where(condition)
      ) !== 1
    )
      throw new Error("RESET_LINK_INVALID");
    if (
      affectedRows(
        await tx
          .update(users)
          .set({
            passwordHash,
            sessionVersion: sql`${users.sessionVersion} + 1`,
          })
          .where(eq(users.id, userId))
      ) !== 1
    )
      throw new Error("RESET_LINK_INVALID");
  });
}
export async function revokeAllSessions(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));
}
export const ACTIVATION_EVENT_NAMES = [
  "studio_opened",
  "focus_saved",
  "draft_saved",
  "article_published",
  "feedback_submitted",
  "paper_saved",
  "onboarding_completed",
] as const;
export const ACTIVATION_EVENT_SOURCES = [
  "studio",
  "manual",
  "autosave",
  "onboarding",
  "paper_desk",
  "composer",
  "peer_feedback",
] as const;
export async function recordEvent(
  userId: number,
  name: string,
  metadata?: Record<string, unknown>
) {
  if (!(ACTIVATION_EVENT_NAMES as readonly string[]).includes(name))
    throw new Error("EVENT_NAME_INVALID");
  // No free-form strings, arbitrary keys, URLs, IDs or research text at this seam.
  const entries = metadata ? Object.entries(metadata) : [];
  if (
    entries.some(
      ([key, value]) =>
        key !== "source" ||
        typeof value !== "string" ||
        !(ACTIVATION_EVENT_SOURCES as readonly string[]).includes(value)
    )
  )
    throw new Error("EVENT_METADATA_INVALID");
  const db = await getDb();
  if (!db) return;
  await db.transaction(async tx => {
    const user = (
      await tx
        .select({ consent: users.betaMetricsConsent, email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email || !user.consent) return;
    const eventMetadata = entries.length
      ? JSON.stringify(Object.fromEntries(entries))
      : null;
    if (
      !(await optionalStorageGrowth(
        tx,
        "productEvents",
        userId,
        payloadBytes(name, eventMetadata)
      ))
    )
      return;
    await tx.insert(productEvents).values({
      userId,
      name,
      metadata: entries.length
        ? JSON.stringify(Object.fromEntries(entries))
        : null,
    });
  });
}
export async function completeOnboarding(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    await tx
      .update(users)
      .set({ onboardingCompletedAt: new Date() })
      .where(eq(users.id, userId));
  });
  const user = await getUserById(userId);
  return user ? safeSelfUser(user) : undefined;
}
export async function listNotifications(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 50);
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(page.limit)
    .offset(page.offset);
}
export async function markNotificationsRead(userId: number) {
  const db = await getDb();
  if (!db) return;
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}
// Internal transaction seam: callers MUST hold this user's lock, and peer callers
// must hold both users in ascending ID order and recheck no-contact before insertion.
export async function notifyLockedUser(
  tx: DbTransaction,
  user:
    | Pick<typeof users.$inferSelect, "id" | "email" | "notificationsEnabled">
    | undefined,
  type: string,
  title: string,
  body: string,
  href?: string
) {
  if (
    user?.email &&
    user.notificationsEnabled !== false &&
    (await optionalStorageGrowth(
      tx,
      "notifications",
      user.id,
      payloadBytes(type, title, body, href)
    ))
  )
    await tx
      .insert(notifications)
      .values({ userId: user.id, type, title, body, href: href || null });
}
export async function notify(
  userId: number,
  type: string,
  title: string,
  body: string,
  href?: string,
  actorId?: number
) {
  const db = await getDb();
  if (!db) return;
  if (
    actorId === undefined &&
    [
      "partnership_request",
      "partnership_accepted",
      "team_message",
      "feedback",
    ].includes(type)
  )
    return;
  await db.transaction(async tx => {
    const participants = await lockUsers(
      tx,
      actorId === undefined ? [userId] : [userId, actorId]
    );
    if (actorId !== undefined) {
      if (!participants.get(actorId)?.email) return;
      try {
        await assertNotBlockedWithDb(tx, userId, actorId);
      } catch (error) {
        if (error instanceof Error && error.message === "NO_CONTACT_RESTRICTED")
          return;
        throw error;
      }
    }
    await notifyLockedUser(
      tx,
      participants.get(userId),
      type,
      title,
      body,
      href
    );
  });
}
export async function submitBetaFeedback(
  userId: number,
  input: {
    task: string;
    blocker: string;
    severity: "low" | "medium" | "high" | "critical";
    details?: string;
    followUp: boolean;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    await assertStorageGrowth(
      tx,
      "betaFeedback",
      userId,
      1,
      payloadBytes(input.task, input.blocker, input.details, input.severity)
    );
    const row = await tx
      .insert(betaFeedback)
      .values({ userId, ...input, details: input.details || null });
    return Number(row[0].insertId);
  });
}
export async function createReport(
  reporterId: number,
  input: {
    targetType: string;
    targetId: number;
    reason: string;
    details?: string;
    evidence?: string;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockActiveUser(tx, reporterId);
    await assertStorageGrowth(
      tx,
      "moderationReports",
      reporterId,
      1,
      payloadBytes(
        input.targetType,
        input.reason,
        input.details,
        input.evidence
      )
    );
    const row = await tx.insert(moderationReports).values({
      reporterId,
      ...input,
      details: input.details || null,
      evidence: input.evidence || null,
    });
    return Number(row[0].insertId);
  });
}
async function lockUsers(tx: DbTransaction, ids: number[]) {
  const result = new Map<number, typeof users.$inferSelect>();
  for (const id of [...new Set(ids)].sort((x, y) => x - y)) {
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (user) result.set(id, user);
  }
  return result;
}
async function lockUserPair(tx: DbTransaction, a: number, b: number) {
  const result = await lockUsers(tx, [a, b]);
  if (!result.get(a)?.email || !result.get(b)?.email)
    throw new Error("USER_NOT_FOUND");
  return result;
}
async function lockActiveUser(tx: DbTransaction, userId: number) {
  const user = (
    await tx
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for("update")
  )[0];
  if (!user?.email) throw new Error("USER_NOT_FOUND");
  return user;
}
async function assertNotBlockedWithDb(
  db: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  a: number,
  b: number
) {
  const block = (
    await db
      .select({ id: blockedUsers.id })
      .from(blockedUsers)
      .where(
        or(
          and(eq(blockedUsers.blockerId, a), eq(blockedUsers.blockedId, b)),
          and(eq(blockedUsers.blockerId, b), eq(blockedUsers.blockedId, a))
        )
      )
      .limit(1)
  )[0];
  if (block) throw new Error("NO_CONTACT_RESTRICTED");
}
export async function assertNotBlocked(a: number, b: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await assertNotBlockedWithDb(db, a, b);
}
export async function blockUser(blockerId: number, blockedId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (blockerId === blockedId) throw new Error("CANNOT_BLOCK_SELF");
  await db.transaction(async tx => {
    await lockUserPair(tx, blockerId, blockedId);
    await tx
      .insert(blockedUsers)
      .values({ blockerId, blockedId })
      .onDuplicateKeyUpdate({ set: { blockedId } });
    // These pending contacts are unusable in either direction; release both slots
    // under the same ordered user locks used by request/accept.
    await tx
      .update(partnershipRequests)
      .set({ status: "rejected", updatedAt: new Date() })
      .where(
        and(
          eq(partnershipRequests.status, "pending"),
          or(
            and(
              eq(partnershipRequests.requesterId, blockerId),
              eq(partnershipRequests.recipientId, blockedId)
            ),
            and(
              eq(partnershipRequests.requesterId, blockedId),
              eq(partnershipRequests.recipientId, blockerId)
            )
          )
        )
      );
  });
}
export async function listReports(
  limit = 100,
  options: { status?: "open" | "closed" | "all"; offset?: number } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const page = pageBounds({ limit, offset: options.offset }, 100);
  const status = options.status || "open";
  const predicate =
    status === "all"
      ? undefined
      : status === "closed"
        ? or(
            eq(moderationReports.status, "resolved"),
            eq(moderationReports.status, "dismissed")
          )
        : or(
            eq(moderationReports.status, "open"),
            eq(moderationReports.status, "reviewing")
          );
  return db
    .select()
    .from(moderationReports)
    .where(predicate)
    .orderBy(desc(moderationReports.createdAt), desc(moderationReports.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function resolveReport(
  id: number,
  status: "reviewing" | "resolved" | "dismissed",
  reviewerNote?: string
) {
  if (!["reviewing", "resolved", "dismissed"].includes(status))
    throw new Error("REPORT_STATUS_INVALID");
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const initial = (
    await db
      .select({ reporterId: moderationReports.reporterId })
      .from(moderationReports)
      .where(eq(moderationReports.id, id))
      .limit(1)
  )[0];
  if (!initial) throw new Error("REPORT_NOT_FOUND");
  return db.transaction(async tx => {
    await lockUsers(tx, [initial.reporterId]);
    const row = (
      await tx
        .select()
        .from(moderationReports)
        .where(eq(moderationReports.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (!row || row.reporterId !== initial.reporterId)
      throw new Error("REPORT_NOT_FOUND");
    // A stale owner cannot reverse a closed report or overwrite its decision note.
    if (
      row.status === "resolved" ||
      row.status === "dismissed" ||
      row.status === status
    )
      return { changed: false, status: row.status };
    await assertStorageGrowth(
      tx,
      "moderationReports",
      row.reporterId,
      0,
      payloadBytes(reviewerNote) - payloadBytes(row.reviewerNote)
    );
    const result = await tx
      .update(moderationReports)
      .set({
        status,
        reviewerNote: reviewerNote || null,
        resolvedAt: status === "reviewing" ? null : new Date(),
      })
      .where(
        and(
          eq(moderationReports.id, id),
          eq(moderationReports.status, row.status)
        )
      );
    if (affectedRows(result) !== 1) throw new Error("REPORT_CONFLICT");
    return { changed: true, status };
  });
}
export async function createEmailUser(input: {
  openId: string;
  email: string;
  passwordHash: string;
  name?: string | null;
  ageConfirmedAt: Date;
  termsAcceptedAt: Date;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.insert(users).values({
    openId: input.openId,
    email: input.email,
    passwordHash: input.passwordHash,
    name: input.name || null,
    loginMethod: "email",
    emailVerifiedAt: null,
    ageConfirmedAt: input.ageConfirmedAt,
    termsAcceptedAt: input.termsAcceptedAt,
    coins: 10,
  });
  return Number(result[0].insertId);
}
export async function createEmailUserWithInvite(
  input: Parameters<typeof createEmailUser>[0],
  codeHash?: string
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    // The unique email index is the cross-process race guard. Never upsert credentials.
    const phase =
      (
        await tx
          .select({ value: platformSettings.value })
          .from(platformSettings)
          .where(eq(platformSettings.key, "release_phase"))
          .limit(1)
          .for("update")
      )[0]?.value || "beta";
    if (phase !== "beta" && codeHash) throw new Error("BETA_CLOSED");
    if (phase === "beta" && !codeHash) throw new Error("INVITE_CODE_REQUIRED");
    const email = input.email.trim().toLowerCase();
    if (
      (
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, email))
          .limit(1)
          .for("update")
      )[0]
    )
      throw new Error("EMAIL_ALREADY_REGISTERED");
    const invite = codeHash
      ? (
          await tx
            .select({ id: betaInvites.id })
            .from(betaInvites)
            .where(
              and(
                eq(betaInvites.codeHash, codeHash),
                isNull(betaInvites.usedBy),
                isNull(betaInvites.usedAt)
              )
            )
            .limit(1)
            .for("update")
        )[0]
      : undefined;
    if (codeHash && !invite) throw new Error("BETA_CODE_INVALID_OR_USED");
    const now = new Date();
    const until = nextMonth();
    const entitlement =
      invite && phase === "beta"
        ? {
            premium: true,
            planTier: "supernova" as const,
            aiCredits: PLAN_ALLOWANCES.supernova.aiCredits,
            aiCreditsResetAt: until,
            betaAccessUntil: until,
          }
        : {};
    const result = await tx.insert(users).values({
      openId: input.openId,
      passwordHash: input.passwordHash,
      ageConfirmedAt: input.ageConfirmedAt,
      termsAcceptedAt: input.termsAcceptedAt,
      email,
      name: input.name || null,
      loginMethod: "email",
      emailVerifiedAt: null,
      coins: 10,
      betaInviteId: invite?.id || null,
      ...entitlement,
    });
    const userId = Number(result[0].insertId);
    if (!Number.isSafeInteger(userId) || userId <= 0)
      throw new Error("ACCOUNT_CREATE_FAILED");
    if (
      invite &&
      affectedRows(
        await tx
          .update(betaInvites)
          .set({ usedBy: userId, usedAt: now })
          .where(
            and(
              eq(betaInvites.id, invite.id),
              isNull(betaInvites.usedBy),
              isNull(betaInvites.usedAt)
            )
          )
      ) !== 1
    )
      throw new Error("BETA_CODE_INVALID_OR_USED");
    return userId;
  });
}
export async function createEmailVerificationToken(
  userId: number,
  tokenHash: string,
  expiresAt: Date
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const user = await lockActiveUser(tx, userId);
    if (user.emailVerifiedAt) throw new Error("EMAIL_ALREADY_VERIFIED");
    return issueAuthenticationToken(
      tx,
      emailVerificationTokens,
      userId,
      tokenHash,
      expiresAt
    );
  });
}
export async function getActiveEmailVerificationToken(tokenHash: string) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return (
    await db
      .select()
      .from(emailVerificationTokens)
      .where(
        and(
          eq(emailVerificationTokens.tokenHash, tokenHash),
          isNull(emailVerificationTokens.consumedAt),
          gt(emailVerificationTokens.expiresAt, new Date())
        )
      )
      .limit(1)
  )[0];
}
export async function markEmailVerified(userId: number, tokenId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const user = (
      await tx
        .select({
          id: users.id,
          email: users.email,
          emailVerifiedAt: users.emailVerifiedAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email) throw new Error("VERIFICATION_LINK_INVALID");
    const now = new Date();
    const condition = and(
      eq(emailVerificationTokens.id, tokenId),
      eq(emailVerificationTokens.userId, userId),
      isNull(emailVerificationTokens.consumedAt),
      gt(emailVerificationTokens.expiresAt, now)
    );
    const token = (
      await tx
        .select({ id: emailVerificationTokens.id })
        .from(emailVerificationTokens)
        .where(condition)
        .limit(1)
        .for("update")
    )[0];
    if (
      !token ||
      affectedRows(
        await tx
          .update(emailVerificationTokens)
          .set({ consumedAt: now })
          .where(condition)
      ) !== 1
    )
      throw new Error("VERIFICATION_LINK_INVALID");
    if (
      !user.emailVerifiedAt &&
      affectedRows(
        await tx
          .update(users)
          .set({ emailVerifiedAt: now, lastSignedIn: now })
          .where(eq(users.id, userId))
      ) !== 1
    )
      throw new Error("VERIFICATION_LINK_INVALID");
  });
  return getUserById(userId);
}
export async function markEmailVerifiedWithoutToken(
  _userId: number
): Promise<never> {
  throw new Error("VERIFICATION_LINK_REQUIRED");
}
export async function touchEmailLogin(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(users)
    .set({ lastSignedIn: new Date() })
    .where(eq(users.id, userId));
  return getUserById(userId);
}
export async function getUserBadges(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const [user, articleRows, commentRows] = await Promise.all([
    db
      .select({
        email: users.email,
        donor: users.donor,
        betaInviteId: users.betaInviteId,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1),
    db
      .select({ count: sql<number>`count(*)` })
      .from(articles)
      .where(and(eq(articles.authorId, id), eq(articles.status, "published"))),
    db
      .select({ count: sql<number>`count(*)` })
      .from(feedback)
      .where(and(eq(feedback.authorId, id), eq(feedback.status, "approved"))),
  ]);
  const badges: string[] = [];
  if (Number(articleRows[0]?.count || 0) >= 10) badges.push("10 articles");
  if (Number(commentRows[0]?.count || 0) >= 10) badges.push("10 comments");
  if (user[0]?.email && user[0]?.donor) badges.push("Heart");
  if (user[0]?.email && user[0]?.betaInviteId) badges.push("Beta tester");
  return badges;
}
export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const user = (
    await db.select().from(users).where(eq(users.id, id)).limit(1)
  )[0];
  return user ? { ...user, badges: await getUserBadges(id) } : undefined;
}

function parseTags(tags: string | null) {
  try {
    return tags ? (JSON.parse(tags) as string[]) : [];
  } catch {
    return tags
      ? tags
          .split(",")
          .map(tag => tag.trim())
          .filter(Boolean)
      : [];
  }
}
export type ArticleReactionProjection = {
  key: ArticleReactionKey;
  emoji: string;
  count: number;
  selected: boolean;
};

function mapArticle(
  row: any,
  feedbackCount = 0,
  reactions: ArticleReactionProjection[] = []
) {
  return {
    id: row.article.id,
    title: row.article.title,
    excerpt: row.article.abstract || row.article.body.slice(0, 180),
    body: row.article.body,
    focus: row.article.focus,
    tags: parseTags(row.article.tags),
    author: row.user?.name || "SKY student",
    initials: (row.user?.name || "SS")
      .split(" ")
      .map((part: string) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
    authorId: row.article.authorId,
    authorDecoration: profileAppearance(row.user).profileDecoration,
    authorAccent: profileAppearance(row.user).profileAccent,
    time: row.article.publishedAt || row.article.createdAt,
    feedback: Number(feedbackCount),
    reactions,
    score: null,
    status: row.article.status,
    moderationHidden: Boolean(row.article.moderationHidden),
    moderationReason: row.article.moderationHidden
      ? row.article.moderationReason
      : null,
  };
}

async function listArticleReactionProjections(
  articleIds: number[],
  viewerId?: number,
  connection?: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>
) {
  if (!articleIds.length) return new Map<number, ArticleReactionProjection[]>();
  const db = connection || (await getDb());
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const counts = await db
    .select({
      articleId: articleReactions.articleId,
      reactionKey: articleReactions.reactionKey,
      count: sql<number>`count(*)`,
    })
    .from(articleReactions)
    .where(inArray(articleReactions.articleId, articleIds))
    .groupBy(articleReactions.articleId, articleReactions.reactionKey);
  const selected = viewerId
    ? await db
        .select({
          articleId: articleReactions.articleId,
          reactionKey: articleReactions.reactionKey,
        })
        .from(articleReactions)
        .where(
          and(
            eq(articleReactions.userId, viewerId),
            inArray(articleReactions.articleId, articleIds)
          )
        )
    : [];
  const selectedSet = new Set(
    selected.map(row => `${row.articleId}:${row.reactionKey}`)
  );
  const result = new Map<number, ArticleReactionProjection[]>();
  for (const articleId of articleIds) {
    result.set(
      articleId,
      ARTICLE_REACTION_KEYS.map(key => {
        const row = counts.find(
          item => item.articleId === articleId && item.reactionKey === key
        );
        return {
          key,
          emoji: ARTICLE_REACTION_EMOJI[key],
          count: Number(row?.count || 0),
          selected: selectedSet.has(`${articleId}:${key}`),
        };
      })
    );
  }
  return result;
}

// Array-list APIs default to finite legacy pages (100 unless explicitly stated);
// callers requesting older history must pass {limit, offset}. No data is pruned.
function pageBounds(
  options: { limit?: number; offset?: number },
  defaultLimit = 200
) {
  const limit = options.limit ?? defaultLimit;
  const offset = options.offset ?? 0;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 201 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error("PAGE_INPUT_INVALID");
  return { limit, offset };
}
async function getBlockedUserIds(
  viewerId?: number,
  connection?: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>
) {
  if (!viewerId) return new Set<number>();
  const db = connection || (await getDb());
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const rows = await db
    .select({
      blockedId: blockedUsers.blockedId,
      blockerId: blockedUsers.blockerId,
    })
    .from(blockedUsers)
    .where(
      or(
        eq(blockedUsers.blockerId, viewerId),
        eq(blockedUsers.blockedId, viewerId)
      )
    );
  return new Set(
    rows.map(row =>
      row.blockerId === viewerId ? row.blockedId : row.blockerId
    )
  );
}

export async function listPublishedArticles(
  viewerId?: number,
  options: {
    limit?: number;
    offset?: number;
    search?: string;
    focus?: string | null;
    sort?: "newest" | "discussed";
  } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const page = pageBounds(options);
  const blockedIds = await getBlockedUserIds(viewerId, db);
  const excluded = [...blockedIds];
  const pattern = options.search?.trim();
  const predicates = [
    eq(articles.status, "published"),
    eq(articles.moderationHidden, false),
  ];
  if (excluded.length) predicates.push(notInArray(articles.authorId, excluded));
  if (options.focus != null) predicates.push(eq(articles.focus, options.focus));
  if (pattern) {
    // Literal substring, not user-supplied SQL wildcards.
    const match = `%${pattern.replace(/[\\%_]/g, char => `\\${char}`)}%`;
    predicates.push(
      or(
        like(articles.title, match),
        like(articles.abstract, match),
        like(articles.body, match),
        like(users.name, match),
        like(articles.focus, match),
        like(articles.tags, match)
      )!
    );
  }
  const discussionCount = sql<number>`(select count(*) from ${feedback} where ${feedback.articleId} = ${articles.id}
    and ${feedback.status} = 'approved' ${excluded.length ? sql`and ${notInArray(feedback.authorId, excluded)}` : sql``})`;
  const ordering = [
    desc(articles.publishedAt),
    desc(articles.createdAt),
    desc(articles.id),
  ];
  const rows = await db
    .select({ article: articles, user: users })
    .from(articles)
    .innerJoin(users, eq(articles.authorId, users.id))
    .where(and(...predicates))
    .orderBy(
      ...(options.sort === "discussed"
        ? [desc(discussionCount), ...ordering]
        : ordering)
    )
    .limit(page.limit)
    .offset(page.offset);
  if (!rows.length) return [];
  const feedbackRows = await db
    .select({ articleId: feedback.articleId, authorId: feedback.authorId })
    .from(feedback)
    .where(
      and(
        eq(feedback.status, "approved"),
        inArray(
          feedback.articleId,
          rows.map(row => row.article.id)
        ),
        ...(excluded.length ? [notInArray(feedback.authorId, excluded)] : [])
      )
    );
  const counts = new Map<number, number>();
  for (const item of feedbackRows)
    counts.set(item.articleId, (counts.get(item.articleId) || 0) + 1);
  const badges = new Map(
    await Promise.all(
      [...new Set(rows.map(row => row.article.authorId))].map(
        async id => [id, await getUserBadges(id)] as const
      )
    )
  );
  const reactions = await listArticleReactionProjections(
    rows.map(row => row.article.id),
    viewerId,
    db
  );
  return rows.map(row => ({
    ...mapArticle(
      row,
      counts.get(row.article.id) || 0,
      reactions.get(row.article.id)
    ),
    authorBadges: badges.get(row.article.authorId) || [],
  }));
}

export async function toggleArticleReaction(
  userId: number,
  articleId: number,
  reactionKey: ArticleReactionKey
) {
  if (!(ARTICLE_REACTION_KEYS as readonly string[]).includes(reactionKey))
    throw new Error("ARTICLE_REACTION_INVALID");
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    const article = (
      await tx
        .select({
          id: articles.id,
          authorId: articles.authorId,
          moderationHidden: articles.moderationHidden,
        })
        .from(articles)
        .where(
          and(eq(articles.id, articleId), eq(articles.status, "published"))
        )
        .limit(1)
        .for("update")
    )[0];
    if (!article) throw new Error("ARTICLE_NOT_FOUND");
    const blockedIds = await getBlockedUserIds(userId, tx);
    if (
      (article.moderationHidden && article.authorId !== userId) ||
      blockedIds.has(article.authorId)
    )
      throw new Error("ARTICLE_NOT_FOUND");
    const existing = (
      await tx
        .select({ id: articleReactions.id })
        .from(articleReactions)
        .where(
          and(
            eq(articleReactions.articleId, articleId),
            eq(articleReactions.userId, userId),
            eq(articleReactions.reactionKey, reactionKey)
          )
        )
        .limit(1)
        .for("update")
    )[0];
    const selected = !existing;
    if (existing) {
      await tx
        .delete(articleReactions)
        .where(eq(articleReactions.id, existing.id));
    } else {
      await assertStorageGrowth(
        tx,
        "articleReactions",
        userId,
        1,
        payloadBytes(reactionKey)
      );
      await tx.insert(articleReactions).values({
        articleId,
        userId,
        reactionKey,
      });
    }
    const projections = await listArticleReactionProjections(
      [articleId],
      userId,
      tx
    );
    return {
      articleId,
      reactionKey,
      selected,
      reactions: projections.get(articleId) || [],
    };
  });
}

export async function getArticleById(id: number, viewerId?: number) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const rows = await db
    .select({ article: articles, user: users })
    .from(articles)
    .innerJoin(users, eq(articles.authorId, users.id))
    .where(and(eq(articles.id, id), eq(articles.status, "published")))
    .limit(1);
  if (
    !rows[0] ||
    (rows[0].article.moderationHidden && rows[0].article.authorId !== viewerId)
  )
    return undefined;
  const blockedIds = await getBlockedUserIds(viewerId);
  if (blockedIds.has(rows[0].article.authorId)) return undefined;
  const page = await listArticleFeedbackPage(viewerId, id, {
    limit: 100,
    offset: 0,
  });
  const reactions = await listArticleReactionProjections([id], viewerId, db);
  return {
    ...mapArticle(rows[0], page.total, reactions.get(id)),
    authorBadges: await getUserBadges(rows[0].article.authorId),
    feedback: page.items,
    feedbackTotal: page.total,
  };
}
export async function listArticleFeedbackPage(
  viewerId: number | undefined,
  articleId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const page = pageBounds(options, 100);
  const article = (
    await db
      .select()
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.status, "published")))
      .limit(1)
  )[0];
  const excluded = [...(await getBlockedUserIds(viewerId, db))];
  if (
    !article ||
    (article.moderationHidden && article.authorId !== viewerId) ||
    excluded.includes(article.authorId)
  )
    throw new Error("ARTICLE_NOT_FOUND");
  const predicate = and(
    eq(feedback.articleId, articleId),
    eq(feedback.status, "approved"),
    ...(excluded.length ? [notInArray(feedback.authorId, excluded)] : [])
  );
  const [counts, rows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(feedback)
      .innerJoin(users, eq(feedback.authorId, users.id))
      .where(predicate),
    db
      .select({ item: feedback, user: users })
      .from(feedback)
      .innerJoin(users, eq(feedback.authorId, users.id))
      .where(predicate)
      .orderBy(desc(feedback.createdAt), desc(feedback.id))
      .limit(page.limit)
      .offset(page.offset),
  ]);
  const total = Number(counts[0]?.count || 0);
  const items = await Promise.all(
    rows.map(async row => ({
      id: row.item.id,
      authorId: row.item.authorId,
      author: row.user.name || "SKY student",
      authorDecoration: profileAppearance(row.user).profileDecoration,
      authorAccent: profileAppearance(row.user).profileAccent,
      authorBadges: await getUserBadges(row.item.authorId),
      body: row.item.body,
      aiReason: row.item.aiReason,
      reward: row.item.rewardAmount,
    }))
  );
  const end = page.offset + items.length;
  return { items, total, nextOffset: end < total ? end : null };
}
export async function listUserPublishedArticles(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const page = pageBounds(options);
  return db
    .select()
    .from(articles)
    .where(and(eq(articles.authorId, userId), eq(articles.status, "published")))
    .orderBy(
      desc(articles.publishedAt),
      desc(articles.createdAt),
      desc(articles.id)
    )
    .limit(page.limit)
    .offset(page.offset);
}

export async function listUserDrafts(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(articles)
    .where(and(eq(articles.authorId, userId), eq(articles.status, "draft")))
    .orderBy(desc(articles.updatedAt), desc(articles.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function listUserArticles(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(articles)
    .where(eq(articles.authorId, userId))
    .orderBy(desc(articles.updatedAt))
    .limit(page.limit)
    .offset(page.offset);
}
export async function listArticleRevisions(
  userId: number,
  articleId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 20);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(articleRevisions)
    .where(
      and(
        eq(articleRevisions.authorId, userId),
        eq(articleRevisions.articleId, articleId)
      )
    )
    .orderBy(desc(articleRevisions.createdAt), desc(articleRevisions.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function exportArticleMarkdown(userId: number, articleId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const row = (
    await db
      .select()
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.authorId, userId)))
      .limit(1)
  )[0];
  if (!row) throw new Error("ARTICLE_NOT_FOUND");
  const tags = parseTags(row.tags);
  return `# ${row.title}\n\n**Focus:** ${row.focus}\n\n${row.abstract ? `> ${row.abstract}\n\n` : ""}${row.body}\n\n${tags.length ? `\nTags: ${tags.map(tag => `#${tag}`).join(" ")}\n` : ""}`;
}
export const ACCOUNT_RETENTION_NOTE =
  "Private drafts, revisions, saved papers, annotations, notes, personal Concierge history, tokens, notifications and activation events are removed on retirement. Published articles, peer feedback and shared team/partnership contributions remain attributed to Deleted student so other contributors' work is preserved. Financial transaction records and consumed invite bindings remain for accounting, abuse prevention and invite single-use retention. Exports include only your own contributions, not teammates' messages or peers' feedback.";
export async function exportProfile(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const user = (
      await tx.select().from(users).where(eq(users.id, userId)).limit(1)
    )[0];
    if (!user) throw new Error("USER_NOT_FOUND");
    const [
      articleRows,
      revisions,
      annotations,
      notes,
      ownFeedback,
      concierge,
      sharedConcierge,
      transactions,
      papers,
      purchaseRows,
      ownBetaFeedback,
      ownTesterRegistrations,
      ownProductEvents,
    ] = await Promise.all([
      tx
        .select()
        .from(articles)
        .where(eq(articles.authorId, userId))
        .orderBy(articles.id),
      tx
        .select()
        .from(articleRevisions)
        .where(eq(articleRevisions.authorId, userId))
        .orderBy(articleRevisions.id),
      tx
        .select()
        .from(paperAnnotations)
        .where(eq(paperAnnotations.userId, userId))
        .orderBy(paperAnnotations.id),
      tx
        .select()
        .from(researchNotes)
        .where(eq(researchNotes.userId, userId))
        .orderBy(researchNotes.id),
      tx
        .select()
        .from(feedback)
        .where(eq(feedback.authorId, userId))
        .orderBy(feedback.id),
      tx
        .select()
        .from(conciergeMessages)
        .where(eq(conciergeMessages.userId, userId))
        .orderBy(conciergeMessages.id),
      tx
        .select()
        .from(teamConciergeMessages)
        .where(eq(teamConciergeMessages.userId, userId))
        .orderBy(teamConciergeMessages.id),
      tx
        .select()
        .from(coinTransactions)
        .where(eq(coinTransactions.userId, userId))
        .orderBy(coinTransactions.id),
      tx
        .select()
        .from(savedPapers)
        .where(eq(savedPapers.userId, userId))
        .orderBy(savedPapers.id),
      tx
        .select({
          id: purchases.id,
          userId: purchases.userId,
          kind: purchases.kind,
          planTier: purchases.planTier,
          amountCents: purchases.amountCents,
          coinAmount: purchases.coinAmount,
          status: purchases.status,
          createdAt: purchases.createdAt,
          updatedAt: purchases.updatedAt,
        })
        .from(purchases)
        .where(eq(purchases.userId, userId))
        .orderBy(purchases.id),
      tx
        .select({
          id: betaFeedback.id,
          userId: betaFeedback.userId,
          task: betaFeedback.task,
          blocker: betaFeedback.blocker,
          severity: betaFeedback.severity,
          details: betaFeedback.details,
          followUp: betaFeedback.followUp,
          status: betaFeedback.status,
          createdAt: betaFeedback.createdAt,
        })
        .from(betaFeedback)
        .where(eq(betaFeedback.userId, userId))
        .orderBy(betaFeedback.id),
      tx
        .select({
          id: testerRegistrations.id,
          userId: testerRegistrations.userId,
          track: testerRegistrations.track,
          interests: testerRegistrations.interests,
          device: testerRegistrations.device,
          availability: testerRegistrations.availability,
          consent: testerRegistrations.consent,
          status: testerRegistrations.status,
          createdAt: testerRegistrations.createdAt,
          updatedAt: testerRegistrations.updatedAt,
        })
        .from(testerRegistrations)
        .where(eq(testerRegistrations.userId, userId))
        .orderBy(testerRegistrations.id),
      tx
        .select({
          id: productEvents.id,
          userId: productEvents.userId,
          name: productEvents.name,
          metadata: productEvents.metadata,
          createdAt: productEvents.createdAt,
        })
        .from(productEvents)
        .where(eq(productEvents.userId, userId))
        .orderBy(productEvents.id),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      retentionNote: ACCOUNT_RETENTION_NOTE,
      profile: safeSelfUser(user),
      articles: articleRows,
      revisions,
      annotations: annotations.map(row => ({
        ...row,
        style: (row as { style?: string }).style || "highlight",
      })),
      notes,
      feedback: ownFeedback,
      concierge,
      sharedConcierge,
      transactions,
      savedPapers: papers,
      purchases: purchaseRows,
      betaFeedback: ownBetaFeedback,
      testerRegistrations: ownTesterRegistrations,
      productEvents: ownProductEvents,
    };
  });
}
export async function deleteAccount(
  userId: number,
  expectedSessionVersion?: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const user = (
      await tx
        .select({
          id: users.id,
          email: users.email,
          sessionVersion: users.sessionVersion,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user) throw new Error("USER_NOT_FOUND");
    // Every application closure supplies the password-proved session version.
    // Logout/reset after proof must not authorize destructive work under this lock.
    if (
      expectedSessionVersion !== undefined &&
      (!Number.isSafeInteger(expectedSessionVersion) ||
        !user.email ||
        user.sessionVersion !== expectedSessionVersion)
    )
      throw new Error("SESSION_REVOKED");
    // Preserve shared rows and the identity FK tombstone, never recycle consumed invites.
    const drafts = await tx
      .select({ id: articles.id })
      .from(articles)
      .where(and(eq(articles.authorId, userId), eq(articles.status, "draft")))
      .for("update");
    for (const draft of drafts) {
      // Unexpected shared references are retained rather than deleting someone else's row.
      const contributed = (
        await tx
          .select({ id: feedback.id })
          .from(feedback)
          .where(eq(feedback.articleId, draft.id))
          .limit(1)
      )[0];
      const linked = (
        await tx
          .select({ id: partnershipRequests.id })
          .from(partnershipRequests)
          .where(eq(partnershipRequests.articleId, draft.id))
          .limit(1)
      )[0];
      const revisions = await tx
        .select({ authorId: articleRevisions.authorId })
        .from(articleRevisions)
        .where(eq(articleRevisions.articleId, draft.id));
      if (
        !contributed &&
        !linked &&
        !revisions.some(row => row.authorId !== userId)
      ) {
        await tx
          .delete(articleRevisions)
          .where(
            and(
              eq(articleRevisions.articleId, draft.id),
              eq(articleRevisions.authorId, userId)
            )
          );
        await tx
          .delete(articles)
          .where(
            and(
              eq(articles.id, draft.id),
              eq(articles.authorId, userId),
              eq(articles.status, "draft")
            )
          );
      }
    }
    await tx.delete(teamMembers).where(eq(teamMembers.userId, userId));
    await tx
      .update(partnershipRequests)
      .set({ status: "rejected", updatedAt: new Date() })
      .where(
        and(
          or(
            eq(partnershipRequests.requesterId, userId),
            eq(partnershipRequests.recipientId, userId)
          ),
          eq(partnershipRequests.status, "pending")
        )
      );
    await tx
      .delete(conciergeMessages)
      .where(eq(conciergeMessages.userId, userId));
    await tx
      .delete(paperAnnotations)
      .where(eq(paperAnnotations.userId, userId));
    await tx.delete(researchNotes).where(eq(researchNotes.userId, userId));
    await tx.delete(savedPapers).where(eq(savedPapers.userId, userId));
    await tx
      .delete(articleRevisions)
      .where(eq(articleRevisions.authorId, userId));
    await tx.delete(notifications).where(eq(notifications.userId, userId));
    await tx.delete(betaFeedback).where(eq(betaFeedback.userId, userId));
    await tx.delete(productEvents).where(eq(productEvents.userId, userId));
    await tx
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, userId));
    await tx
      .delete(emailVerificationTokens)
      .where(eq(emailVerificationTokens.userId, userId));
    await tx
      .delete(testerRegistrations)
      .where(eq(testerRegistrations.userId, userId));
    await tx
      .update(users)
      .set({ betaMetricsConsent: false })
      .where(eq(users.id, userId));
    await tx
      .update(users)
      .set({
        openId: `retired:${randomUUID()}`,
        name: "Deleted student",
        email: null,
        passwordHash: null,
        loginMethod: null,
        emailVerifiedAt: null,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        profileBio: null,
        profileDecoration: null,
        profileAccent: null,
        focus: null,
        focusValidated: false,
        focusValidationNote: null,
        aiProcessingConsent: false,
        aiConsentVersion: null,
        aiConsentAt: null,
        notificationsEnabled: false,
        coins: 0,
        aiCredits: 0,
        aiCreditsResetAt: null,
        betaAccessUntil: null,
        premium: false,
        planTier: "free",
      })
      .where(eq(users.id, userId));
  });
}

type DraftInput = {
  id?: number;
  clientDraftId?: string;
  expectedRevisionId?: number | null;
  title: string;
  abstract?: string;
  body: string;
  focus: string;
  tags: string[];
};
async function findLockedDraft(
  tx: DbTransaction,
  userId: number,
  input: DraftInput
) {
  if (input.clientDraftId && !/^[a-zA-Z0-9_-]{1,64}$/.test(input.clientDraftId))
    throw new Error("DRAFT_KEY_INVALID");
  const keyed = input.clientDraftId
    ? (
        await tx
          .select()
          .from(articles)
          .where(
            and(
              eq(articles.authorId, userId),
              eq(articles.clientDraftId, input.clientDraftId)
            )
          )
          .limit(1)
          .for("update")
      )[0]
    : undefined;
  const article = input.id
    ? (
        await tx
          .select()
          .from(articles)
          .where(and(eq(articles.id, input.id), eq(articles.authorId, userId)))
          .limit(1)
          .for("update")
      )[0]
    : keyed;
  if (input.id && !article) throw new Error("ARTICLE_NOT_FOUND");
  if (
    (keyed && article && keyed.id !== article.id) ||
    (article &&
      input.clientDraftId &&
      (article as { clientDraftId?: string | null }).clientDraftId &&
      (article as { clientDraftId?: string | null }).clientDraftId !==
        input.clientDraftId)
  )
    throw new Error("DRAFT_KEY_MISMATCH");
  return article;
}
async function assertDraftStorage(
  tx: DbTransaction,
  userId: number,
  existing: typeof articles.$inferSelect | undefined,
  content: {
    title: string;
    abstract: string | null;
    body: string;
    focus: string;
    tags: string;
  },
  clientDraftId?: string
) {
  const nextBytes = payloadBytes(
    content.title,
    content.abstract,
    content.body,
    content.focus,
    content.tags
  );
  const old = existing
    ? (
        await tx
          .select({ storageBytes: storageByteProjection("articles") })
          .from(articles)
          .where(
            and(eq(articles.id, existing.id), eq(articles.authorId, userId))
          )
          .limit(1)
          .for("update")
      )[0]
    : undefined;
  if (existing && !old) storageError("STORAGE_CHECK_UNAVAILABLE");
  const articleBytes =
    nextBytes +
    payloadBytes(
      clientDraftId || existing?.clientDraftId,
      existing?.moderationReason
    );
  await assertStorageGrowth(
    tx,
    "articles",
    userId,
    existing ? 0 : 1,
    articleBytes - (old ? measuredStorageBytes(old.storageBytes) : 0)
  );
  // Every changed save/publication retains its revision. Never prune research
  // history to make room; even a smaller current draft can add retained history.
  await assertStorageGrowth(tx, "articleRevisions", userId, 1, nextBytes);
}
export async function saveDraft(userId: number, input: DraftInput) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    if (
      !(
        await tx
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
          .for("update")
      )[0]?.email
    )
      throw new Error("USER_NOT_FOUND");
    const existing = await findLockedDraft(tx, userId, input);
    if (existing?.status === "published")
      throw new Error("ARTICLE_ALREADY_PUBLISHED");
    const now = new Date();
    const content = {
      title: input.title || "Untitled research note",
      abstract: input.abstract || null,
      body: input.body,
      focus: input.focus,
      tags: JSON.stringify(input.tags),
    };
    // A lost-ack retry of exactly the current content is a no-op, not a stale
    // overwrite. It keeps the original numeric ID and creates no extra revision.
    if (
      existing &&
      Object.entries(content).every(
        ([key, value]) => existing[key as keyof typeof existing] === value
      ) &&
      (!input.clientDraftId || existing.clientDraftId === input.clientDraftId)
    )
      return existing.id;
    if (input.expectedRevisionId !== undefined) {
      if (
        input.expectedRevisionId !== null &&
        (!Number.isSafeInteger(input.expectedRevisionId) ||
          input.expectedRevisionId <= 0)
      )
        throw new Error("DRAFT_REVISION_INVALID");
      const latest = existing
        ? ((
            await tx
              .select({ id: articleRevisions.id })
              .from(articleRevisions)
              .where(
                and(
                  eq(articleRevisions.articleId, existing.id),
                  eq(articleRevisions.authorId, userId)
                )
              )
              .orderBy(
                desc(articleRevisions.createdAt),
                desc(articleRevisions.id)
              )
              .limit(1)
              .for("update")
          )[0]?.id ?? null)
        : null;
      if (latest !== input.expectedRevisionId)
        throw new Error("DRAFT_CONFLICT");
    }
    await assertDraftStorage(
      tx,
      userId,
      existing,
      content,
      input.clientDraftId
    );
    const values = {
      ...content,
      status: "draft" as const,
      updatedAt: now,
      autosaveAt: now,
      ...(input.clientDraftId ? { clientDraftId: input.clientDraftId } : {}),
    };
    let id = existing?.id;
    if (id) {
      if (
        affectedRows(
          await tx
            .update(articles)
            .set(values)
            .where(
              and(
                eq(articles.id, id),
                eq(articles.authorId, userId),
                eq(articles.status, "draft")
              )
            )
        ) !== 1
      )
        throw new Error("DRAFT_SAVE_FAILED");
    } else {
      const result = await tx
        .insert(articles)
        .values({ ...values, authorId: userId });
      id = Number(result[0].insertId);
    }
    await tx
      .insert(articleRevisions)
      .values({ articleId: id, authorId: userId, ...content });
    return id;
  });
}

export async function publishArticle(userId: number, input: DraftInput) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const user = (
      await tx
        .select({
          id: users.id,
          email: users.email,
          coins: users.coins,
          focus: users.focus,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email) throw new Error("USER_NOT_FOUND");
    const article = await findLockedDraft(tx, userId, input);
    if (article?.moderationHidden) throw new Error("ARTICLE_REVIEW_REQUIRED");
    // A retried publication never edits already published content or charges again.
    if (article?.status === "published")
      return { articleId: article.id, coins: user.coins };
    // Save/read/publish are separate requests. Recheck the acquired revision
    // while holding the same user/article locks as save, before any debit/write.
    // Absent tokens retain legacy behavior; null explicitly means no revision.
    if (input.expectedRevisionId !== undefined) {
      if (
        input.expectedRevisionId !== null &&
        (!Number.isSafeInteger(input.expectedRevisionId) ||
          input.expectedRevisionId <= 0)
      )
        throw new Error("DRAFT_REVISION_INVALID");
      const latest = article
        ? ((
            await tx
              .select({ id: articleRevisions.id })
              .from(articleRevisions)
              .where(
                and(
                  eq(articleRevisions.articleId, article.id),
                  eq(articleRevisions.authorId, userId)
                )
              )
              .orderBy(
                desc(articleRevisions.createdAt),
                desc(articleRevisions.id)
              )
              .limit(1)
              .for("update")
          )[0]?.id ?? null)
        : null;
      if (latest !== input.expectedRevisionId)
        throw new Error("DRAFT_CONFLICT");
    }
    if (!user.focus?.trim() || user.focus.trim().toLowerCase() === "unassigned")
      throw new Error("FOCUS_REQUIRED");
    const publicationContent = {
      title: input.title,
      abstract: input.abstract || null,
      body: input.body,
      focus: input.focus,
      tags: JSON.stringify(input.tags),
    };
    await assertDraftStorage(
      tx,
      userId,
      article,
      publicationContent,
      input.clientDraftId
    );
    if (
      !canPublishWithCoins(user.coins) ||
      affectedRows(
        await tx
          .update(users)
          .set({ coins: sql`${users.coins} - 1` })
          .where(and(eq(users.id, userId), gte(users.coins, 1)))
      ) !== 1
    )
      throw new Error("INSUFFICIENT_COINS");
    const now = new Date();
    let articleId = article?.id;
    const content = {
      title: input.title,
      abstract: input.abstract || null,
      body: input.body,
      focus: input.focus,
      tags: JSON.stringify(input.tags),
    };
    const values = {
      ...content,
      status: "published" as const,
      publishedAt: now,
      updatedAt: now,
      ...(input.clientDraftId ? { clientDraftId: input.clientDraftId } : {}),
    };
    if (articleId) {
      if (
        affectedRows(
          await tx
            .update(articles)
            .set(values)
            .where(
              and(
                eq(articles.id, articleId),
                eq(articles.authorId, userId),
                eq(articles.status, "draft")
              )
            )
        ) !== 1
      )
        throw new Error("ARTICLE_NOT_FOUND");
    } else {
      const result = await tx
        .insert(articles)
        .values({ authorId: userId, ...values });
      articleId = Number(result[0].insertId);
    }
    await tx
      .insert(articleRevisions)
      .values({ articleId, authorId: userId, ...content });
    await tx.insert(coinTransactions).values({
      userId,
      amount: -1,
      kind: "publish",
      description: `Published “${input.title}”`,
    });
    return { articleId, coins: user.coins - 1 };
  });
}

// Keep the submitted display body unchanged. Retry identity only canonicalizes
// surrounding whitespace, newline encoding and canonically equivalent Unicode.
function normalizeFeedbackBody(body: string) {
  return body.replace(/\r\n?/g, "\n").trim().normalize("NFC");
}
function feedbackSubmissionHash(
  userId: number,
  articleId: number,
  body: string
) {
  return createHash("sha256")
    .update(JSON.stringify([articleId, userId, normalizeFeedbackBody(body)]))
    .digest("hex");
}
async function findFeedbackSubmission(
  tx: DbTransaction,
  userId: number,
  articleId: number,
  body: string,
  submissionHash: string
) {
  const existing = (
    await tx
      .select()
      .from(feedback)
      .where(
        and(
          eq(feedback.authorId, userId),
          eq(feedback.submissionHash, submissionHash)
        )
      )
      .limit(1)
      .for("update")
  )[0];
  if (existing) return existing;
  // Do not backfill/delete historical duplicate rows: nullable hashes preserve
  // legacy data, and the active author's lock serializes this compatibility path.
  const legacy = await tx
    .select()
    .from(feedback)
    .where(
      and(
        eq(feedback.authorId, userId),
        eq(feedback.articleId, articleId),
        isNull(feedback.submissionHash)
      )
    )
    .orderBy(feedback.id)
    .for("update");
  return legacy.find(
    item => normalizeFeedbackBody(item.body) === normalizeFeedbackBody(body)
  );
}
async function notifyFeedbackPeer(
  tx: DbTransaction,
  reviewer: typeof users.$inferSelect | undefined,
  articleAuthor: typeof users.$inferSelect | undefined
) {
  if (
    !reviewer?.email ||
    !articleAuthor?.email ||
    reviewer.id === articleAuthor.id
  )
    return;
  try {
    await assertNotBlockedWithDb(tx, reviewer.id, articleAuthor.id);
  } catch (error) {
    if (error instanceof Error && error.message === "NO_CONTACT_RESTRICTED")
      return;
    throw error;
  }
  await notifyLockedUser(
    tx,
    articleAuthor,
    "feedback",
    "Peer feedback available",
    "Approved peer feedback is available on your article. Open your article to read it.",
    "/dashboard"
  );
}
// Parent-owned router can call this before Qwen dispatch. Exact lost-ack replay
// returns the existing result ahead of quota, never a second provider invocation.
// Final writes recheck authorization and actual payload under the peer mutex.
export async function preflightFeedbackStorage(
  userId: number,
  articleId: number,
  body: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const user = await lockActiveUser(tx, userId);
    const hash = feedbackSubmissionHash(userId, articleId, body);
    const existing = await findFeedbackSubmission(
      tx,
      userId,
      articleId,
      body,
      hash
    );
    if (existing)
      return {
        id: existing.id,
        status: existing.status,
        reason: existing.aiReason,
        coins: user.coins,
      };
    await assertStorageGrowth(
      tx,
      "feedback",
      userId,
      1,
      payloadBytes(body, hash) + 16 * 1024
    );
    return null;
  });
}
export async function addFeedback(
  userId: number,
  articleId: number,
  body: string,
  review: { approved: boolean; score: number; reason: string }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const article = (
    await db
      .select({ authorId: articles.authorId })
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.status, "published")))
      .limit(1)
  )[0];
  if (!article) throw new Error("ARTICLE_NOT_FOUND");
  if (article.authorId === userId) throw new Error("FEEDBACK_SELF_REVIEW");
  return db.transaction(async tx => {
    const participants = await lockUserPair(tx, userId, article.authorId);
    await assertNotBlockedWithDb(tx, userId, article.authorId);
    if (
      !(
        await tx
          .select({ id: articles.id })
          .from(articles)
          .where(
            and(
              eq(articles.id, articleId),
              eq(articles.authorId, article.authorId),
              eq(articles.status, "published"),
              eq(articles.moderationHidden, false)
            )
          )
          .limit(1)
          .for("update")
      )[0]
    )
      throw new Error("ARTICLE_NOT_FOUND");
    const submissionHash = feedbackSubmissionHash(userId, articleId, body);
    const existing = await findFeedbackSubmission(
      tx,
      userId,
      articleId,
      body,
      submissionHash
    );
    if (existing)
      return {
        id: existing.id,
        status: existing.status,
        reason: existing.aiReason,
        coins: participants.get(userId)?.coins ?? 0,
      };
    await assertStorageGrowth(
      tx,
      "feedback",
      userId,
      1,
      payloadBytes(body, submissionHash, review.reason)
    );
    const row = await tx.insert(feedback).values({
      articleId,
      authorId: userId,
      body,
      submissionHash,
      status: review.approved ? "approved" : "rejected",
      aiScore: review.score,
      aiReason: review.reason,
      rewardAmount: review.approved ? 3 : 0,
      rewardedAt: review.approved ? new Date() : null,
    });
    if (review.approved) {
      await tx
        .update(users)
        .set({ coins: sql`${users.coins} + 3` })
        .where(eq(users.id, userId));
      await tx.insert(coinTransactions).values({
        userId,
        amount: 3,
        kind: "feedback",
        description: "Useful feedback approved by the Concierge",
      });
    }
    if (review.approved)
      await notifyFeedbackPeer(
        tx,
        participants.get(userId),
        participants.get(article.authorId)
      );
    const current = await tx
      .select({ coins: users.coins })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return {
      id: Number(row[0].insertId),
      status: review.approved ? "approved" : "rejected",
      reason: review.reason,
      coins: current[0]?.coins ?? 0,
    };
  });
}

export async function addPendingFeedback(
  userId: number,
  articleId: number,
  body: string,
  reason: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const article = (
    await db
      .select({ authorId: articles.authorId })
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.status, "published")))
      .limit(1)
  )[0];
  if (!article) throw new Error("ARTICLE_NOT_FOUND");
  if (article.authorId === userId) throw new Error("FEEDBACK_SELF_REVIEW");
  return db.transaction(async tx => {
    const participants = await lockUserPair(tx, userId, article.authorId);
    await assertNotBlockedWithDb(tx, userId, article.authorId);
    if (
      !(
        await tx
          .select({ id: articles.id })
          .from(articles)
          .where(
            and(
              eq(articles.id, articleId),
              eq(articles.authorId, article.authorId),
              eq(articles.status, "published"),
              eq(articles.moderationHidden, false)
            )
          )
          .limit(1)
          .for("update")
      )[0]
    )
      throw new Error("ARTICLE_NOT_FOUND");
    const submissionHash = feedbackSubmissionHash(userId, articleId, body);
    const existing = await findFeedbackSubmission(
      tx,
      userId,
      articleId,
      body,
      submissionHash
    );
    if (existing)
      return {
        id: existing.id,
        status: existing.status,
        reason: existing.aiReason,
        coins: participants.get(userId)?.coins ?? 0,
      };
    await assertStorageGrowth(
      tx,
      "feedback",
      userId,
      1,
      payloadBytes(body, submissionHash, reason)
    );
    const row = await tx.insert(feedback).values({
      articleId,
      authorId: userId,
      body,
      submissionHash,
      status: "pending",
      aiReason: reason,
      rewardAmount: 0,
      rewardedAt: null,
    });
    return {
      id: Number(row[0].insertId),
      status: "pending",
      reason,
      coins: participants.get(userId)?.coins ?? 0,
    };
  });
}

function humanReason(reason: string) {
  const value = reason.trim();
  if (!value || value.length > 4000) throw new Error("REVIEW_REASON_REQUIRED");
  return value;
}
export async function listOwnFeedback(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(feedback)
    .where(eq(feedback.authorId, userId))
    .orderBy(desc(feedback.createdAt), desc(feedback.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function listPendingFeedback(
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const rows = await db
    .select({
      feedback,
      author: INTERNAL_USER_PROJECTION,
      article: {
        id: articles.id,
        title: articles.title,
        authorId: articles.authorId,
      },
    })
    .from(feedback)
    .innerJoin(users, eq(feedback.authorId, users.id))
    .innerJoin(articles, eq(feedback.articleId, articles.id))
    .where(eq(feedback.status, "pending"))
    .orderBy(feedback.createdAt, feedback.id)
    .limit(page.limit)
    .offset(page.offset);
  return rows.map(row => ({ ...row, author: publicIdentity(row.author) }));
}
export async function reviewPendingFeedback(
  id: number,
  status: "approved" | "rejected",
  reason: string
) {
  if (!["approved", "rejected"].includes(status))
    throw new Error("REVIEW_STATUS_INVALID");
  const note = humanReason(reason);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const initial = (
    await db
      .select({ authorId: feedback.authorId, articleId: feedback.articleId })
      .from(feedback)
      .where(eq(feedback.id, id))
      .limit(1)
  )[0];
  if (!initial) throw new Error("FEEDBACK_NOT_FOUND");
  const initialArticle = (
    await db
      .select({ authorId: articles.authorId })
      .from(articles)
      .where(eq(articles.id, initial.articleId))
      .limit(1)
  )[0];
  return db.transaction(async tx => {
    // Retired authors' shared feedback can still be resolved, never rewarded or
    // notified. Use the same ascending user -> article -> feedback lock order.
    const participants = await lockUsers(tx, [
      initial.authorId,
      ...(initialArticle ? [initialArticle.authorId] : []),
    ]);
    const user = participants.get(initial.authorId);
    const article = (
      await tx
        .select()
        .from(articles)
        .where(eq(articles.id, initial.articleId))
        .limit(1)
        .for("update")
    )[0];
    if (article && article.authorId !== initialArticle?.authorId)
      throw new Error("FEEDBACK_REVIEW_CONFLICT");
    const item = (
      await tx
        .select()
        .from(feedback)
        .where(eq(feedback.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (
      !item ||
      item.authorId !== initial.authorId ||
      item.articleId !== initial.articleId
    )
      throw new Error("FEEDBACK_NOT_FOUND");
    if (item.status !== "pending")
      return {
        id,
        status: item.status,
        reason: item.aiReason,
        changed: false,
        coins: user?.coins ?? 0,
      };
    const reward =
      status === "approved" && !item.rewardedAt && Boolean(user?.email);
    const reviewReason = `Human review (${status}): ${note}`;
    await assertStorageGrowth(
      tx,
      "feedback",
      item.authorId,
      0,
      payloadBytes(reviewReason) - payloadBytes(item.aiReason)
    );
    const appealRows = await tx
      .select({
        id: moderationReports.id,
        oldBytes: sql<number>`coalesce(octet_length(${moderationReports.reviewerNote}), 0)`,
      })
      .from(moderationReports)
      .where(
        and(
          eq(moderationReports.reporterId, item.authorId),
          eq(moderationReports.targetType, "feedback_appeal"),
          eq(moderationReports.targetId, id),
          or(
            eq(moderationReports.status, "open"),
            eq(moderationReports.status, "reviewing")
          )
        )
      )
      .orderBy(moderationReports.id)
      .limit(501)
      .for("update");
    if (appealRows.length > 500) storageError("STORAGE_LIMIT_REACHED");
    const appealGrowth = appealRows.reduce(
      (total, row) =>
        total + payloadBytes(reviewReason) - measuredStorageBytes(row.oldBytes),
      0
    );
    await assertStorageGrowth(
      tx,
      "moderationReports",
      item.authorId,
      0,
      appealGrowth
    );
    if (
      affectedRows(
        await tx
          .update(feedback)
          .set({
            status,
            aiScore: null,
            aiReason: reviewReason,
            ...(reward ? { rewardAmount: 3, rewardedAt: new Date() } : {}),
          })
          .where(and(eq(feedback.id, id), eq(feedback.status, "pending")))
      ) !== 1
    )
      throw new Error("FEEDBACK_REVIEW_CONFLICT");
    if (reward) {
      if (
        affectedRows(
          await tx
            .update(users)
            .set({ coins: sql`${users.coins} + 3` })
            .where(eq(users.id, item.authorId))
        ) !== 1
      )
        throw new Error("USER_NOT_FOUND");
      await tx.insert(coinTransactions).values({
        userId: item.authorId,
        amount: 3,
        kind: "feedback",
        description: "Constructive feedback approved by human review",
      });
    }
    await tx
      .update(moderationReports)
      .set({
        status: "resolved",
        reviewerNote: reviewReason,
        resolvedAt: new Date(),
      })
      .where(
        and(
          eq(moderationReports.targetType, "feedback_appeal"),
          eq(moderationReports.targetId, id),
          or(
            eq(moderationReports.status, "open"),
            eq(moderationReports.status, "reviewing")
          )
        )
      );
    await notifyLockedUser(
      tx,
      user,
      "feedback_review",
      "Feedback review completed",
      "A human review decision is available for your feedback. Open your feedback history to see the outcome.",
      "/dashboard"
    );
    if (
      status === "approved" &&
      article?.status === "published" &&
      !article.moderationHidden
    )
      await notifyFeedbackPeer(tx, user, participants.get(article.authorId));
    return {
      id,
      status,
      reason: reviewReason,
      changed: true,
      coins: (user?.coins ?? 0) + (reward ? 3 : 0),
    };
  });
}
export async function appealFeedback(
  userId: number,
  id: number,
  reason: string
) {
  const note = humanReason(reason);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    if (
      !(
        await tx
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
          .for("update")
      )[0]?.email
    )
      throw new Error("USER_NOT_FOUND");
    const item = (
      await tx
        .select()
        .from(feedback)
        .where(and(eq(feedback.id, id), eq(feedback.authorId, userId)))
        .limit(1)
        .for("update")
    )[0];
    if (!item) throw new Error("FEEDBACK_NOT_FOUND");
    if (item.status !== "rejected") throw new Error("FEEDBACK_NOT_REJECTED");
    await assertStorageGrowth(
      tx,
      "moderationReports",
      userId,
      1,
      payloadBytes("feedback_appeal", "feedback_appeal", note)
    );
    await assertStorageGrowth(
      tx,
      "feedback",
      userId,
      0,
      payloadBytes("Appeal pending manual review. Previous decision: ")
    );
    if (
      affectedRows(
        await tx
          .update(feedback)
          .set({
            status: "pending",
            aiReason: `Appeal pending manual review. Previous decision: ${item.aiReason || "No reason recorded"}`,
          })
          .where(
            and(
              eq(feedback.id, id),
              eq(feedback.authorId, userId),
              eq(feedback.status, "rejected")
            )
          )
      ) !== 1
    )
      throw new Error("FEEDBACK_REVIEW_CONFLICT");
    const result = await tx.insert(moderationReports).values({
      reporterId: userId,
      targetType: "feedback_appeal",
      targetId: id,
      reason: "feedback_appeal",
      details: note,
    });
    return {
      id,
      reportId: Number(result[0].insertId),
      status: "pending" as const,
    };
  });
}
export async function listPendingFocus(
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      focus: users.focus,
      focusValidated: users.focusValidated,
      focusValidationNote: users.focusValidationNote,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(
      and(
        eq(users.focusValidated, false),
        sql`${users.focus} is not null`,
        sql`${users.focus} <> ''`,
        or(
          isNull(users.focusValidationNote),
          sql`${users.focusValidationNote} not like 'Human review (rejected):%'`
        )
      )
    )
    .orderBy(users.updatedAt, users.id)
    .limit(page.limit)
    .offset(page.offset);
  return rows;
}
export async function reviewFocus(
  userId: number,
  approved: boolean,
  reason: string,
  expected: { expectedFocus?: string; expectedStatus?: string } = {}
) {
  const note = humanReason(reason);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db.transaction(async tx => {
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email || !user.focus) throw new Error("FOCUS_NOT_FOUND");
    // Existing pending state is the validation note, not an invented schema column.
    if (
      user.focusValidated ||
      user.focusValidationNote?.startsWith("Human review (rejected):") ||
      (expected.expectedFocus !== undefined &&
        expected.expectedFocus !== user.focus) ||
      (expected.expectedStatus !== undefined &&
        expected.expectedStatus !== (user.focusValidationNote || ""))
    )
      throw new Error("FOCUS_REVIEW_CONFLICT");
    const validationNote = `Human review (${approved ? "approved" : "rejected"}): ${note}`;
    await tx
      .update(users)
      .set({ focusValidated: approved, focusValidationNote: validationNote })
      .where(eq(users.id, userId));
    if (
      user.focusValidated !== approved ||
      user.focusValidationNote !== validationNote
    )
      await notifyLockedUser(
        tx,
        user,
        "focus_review",
        "Focus review completed",
        "A human review decision is available for your research focus. Open your profile to see the outcome.",
        "/dashboard"
      );
    return safeSelfUser({
      ...user,
      focusValidated: approved,
      focusValidationNote: validationNote,
    });
  });
}
export async function listBetaBlockers(
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(betaFeedback)
    .where(
      or(eq(betaFeedback.status, "open"), eq(betaFeedback.status, "triaged"))
    )
    .orderBy(desc(betaFeedback.createdAt), desc(betaFeedback.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function getActivationMetrics(days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 3650)
    throw new Error("METRICS_DAYS_INVALID");
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({ userId: productEvents.userId, name: productEvents.name })
    .from(productEvents)
    .where(gte(productEvents.createdAt, since));
  return {
    timeframeDays: days,
    since: since.toISOString(),
    events: ACTIVATION_EVENT_NAMES.map(name => {
      const matching = rows.filter(row => row.name === name);
      return {
        name,
        count: matching.length,
        users: new Set(matching.map(row => row.userId)).size,
      };
    }),
  };
}

export async function listConciergeMessages(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select()
    .from(conciergeMessages)
    .where(eq(conciergeMessages.userId, userId))
    .orderBy(desc(conciergeMessages.createdAt), desc(conciergeMessages.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function listConciergeInferenceHistory(userId: number, limit = 8) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const page = pageBounds({ limit }, 8);
  const rows = await db
    .select({
      role: conciergeMessages.role,
      content: conciergeMessages.content,
    })
    .from(conciergeMessages)
    .where(eq(conciergeMessages.userId, userId))
    .orderBy(desc(conciergeMessages.createdAt), desc(conciergeMessages.id))
    .limit(page.limit);
  return rows.reverse();
}
export async function addConciergeTurn(
  userId: number,
  userText: string,
  assistantText: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const user = await lockActiveUser(tx, userId);
    if (!user.aiProcessingConsent) throw new Error("AI_CONSENT_REQUIRED");
    await assertStorageGrowth(
      tx,
      "conciergeMessages",
      userId,
      2,
      payloadBytes(userText, assistantText, "user", "assistant")
    );
    await tx.insert(conciergeMessages).values([
      { userId, role: "user", content: userText },
      { userId, role: "assistant", content: assistantText },
    ]);
  });
}
function nextMonth(base = new Date()) {
  const date = new Date(base);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date;
}
export async function consumeAiCredit(
  userId: number,
  options: { storage?: "personal" | "team" } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const reservation = await db.transaction(async tx => {
    const row = (
      await tx
        .select({
          email: users.email,
          aiCredits: users.aiCredits,
          aiCreditsResetAt: users.aiCreditsResetAt,
          premium: users.premium,
          planTier: users.planTier,
          stripeSubscriptionId: users.stripeSubscriptionId,
          stripeCustomerId: users.stripeCustomerId,
          betaAccessUntil: users.betaAccessUntil,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!row?.email) throw new Error("USER_NOT_FOUND");
    if (options.storage) {
      // Reserve headroom before debit/provider dispatch, then recheck actual bytes
      // at persistence. No in-memory quota state; concurrent completions still
      // serialize at the final account lock and the router refunds a failed turn.
      await assertStorageGrowth(
        tx,
        options.storage === "team"
          ? "teamConciergeMessages"
          : "conciergeMessages",
        userId,
        2,
        64 * 1024
      );
    }
    let credits = row.aiCredits;
    let resetAt = row.aiCreditsResetAt;
    if (!resetAt || resetAt <= new Date()) {
      // Paid allowances are only refilled by settled invoice periods. Keep stored
      // balances/access intact while renewal/grace policy remains undecided.
      // Customer-only legacy bindings also fail closed unless active beta access
      // independently authorizes a non-subscription rollover.
      const activeBeta =
        row.betaAccessUntil && row.betaAccessUntil > new Date();
      if (row.stripeSubscriptionId || (row.stripeCustomerId && !activeBeta)) {
        if (!canConsumeAiCredit(credits))
          return {
            error: resetAt
              ? `AI_CREDITS_EXHAUSTED:${resetAt.toISOString()}`
              : "AI_CREDITS_EXHAUSTED",
          } as const;
        resetAt = resetAt || nextMonth();
      } else {
        const tier =
          row.premium && row.planTier !== "free"
            ? (row.planTier as PlanTier)
            : null;
        credits =
          tier && PLAN_ALLOWANCES[tier] ? PLAN_ALLOWANCES[tier].aiCredits : 0;
        resetAt = nextMonth();
      }
    }
    if (!canConsumeAiCredit(credits)) {
      await tx
        .update(users)
        .set({ aiCredits: credits, aiCreditsResetAt: resetAt })
        .where(eq(users.id, userId));
      return {
        error: `AI_CREDITS_EXHAUSTED:${resetAt.toISOString()}`,
      } as const;
    }
    if (resetAt !== row.aiCreditsResetAt)
      await tx
        .update(users)
        .set({ aiCredits: credits, aiCreditsResetAt: resetAt })
        .where(eq(users.id, userId));
    if (
      affectedRows(
        await tx
          .update(users)
          .set({
            aiCredits: sql`${users.aiCredits} - 1`,
            aiCreditsResetAt: resetAt,
          })
          .where(and(eq(users.id, userId), gte(users.aiCredits, 1)))
      ) !== 1
    )
      throw new Error("AI_CREDITS_EXHAUSTED");
    credits -= 1;
    const monthlyAllowance = aiCreditAllowance(row.planTier, row.premium);
    return {
      creditsRemaining: credits,
      resetAt,
      monthlyAllowance,
      refundContext: { resetAt, premium: row.premium, planTier: row.planTier },
    };
  });
  if ("error" in reservation) throw new Error(reservation.error);
  return reservation;
}
export async function refundAiCredit(
  userId: number,
  context?: { resetAt: Date; premium: boolean; planTier: string }
) {
  const db = await getDb();
  if (!db) return false;
  return db.transaction(async tx => {
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email) return false;
    if (
      context &&
      (user.premium !== context.premium ||
        user.planTier !== context.planTier ||
        !user.aiCreditsResetAt ||
        Math.floor(user.aiCreditsResetAt.getTime() / 1000) !==
          Math.floor(context.resetAt.getTime() / 1000))
    )
      return false;
    await tx
      .update(users)
      .set({ aiCredits: sql`${users.aiCredits} + 1` })
      .where(eq(users.id, userId));
    return true;
  });
}
export async function savePaper(
  userId: number,
  input: {
    source: "arxiv" | "pubmed";
    externalId: string;
    title: string;
    authors: string;
    abstract: string;
    year: number | null;
    url: string;
    pdfUrl: string | null;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    const prior = (
      await tx
        .select({
          id: savedPapers.id,
          storageBytes: storageByteProjection("savedPapers"),
        })
        .from(savedPapers)
        .where(
          and(
            eq(savedPapers.userId, userId),
            eq(savedPapers.source, input.source),
            eq(savedPapers.externalId, input.externalId)
          )
        )
        .limit(1)
        .for("update")
    )[0];
    const nextBytes = payloadBytes(
      input.source,
      input.externalId,
      input.title,
      input.authors,
      input.abstract,
      input.url,
      input.pdfUrl
    );
    await assertStorageGrowth(
      tx,
      "savedPapers",
      userId,
      prior ? 0 : 1,
      nextBytes - (prior ? measuredStorageBytes(prior.storageBytes) : 0),
      { recentRows: 1 }
    );
    await tx
      .insert(savedPapers)
      .values({
        source: input.source,
        externalId: input.externalId,
        title: input.title,
        authors: input.authors,
        abstract: input.abstract,
        year: input.year,
        url: input.url,
        pdfUrl: input.pdfUrl,
        userId,
      })
      .onDuplicateKeyUpdate({
        set: {
          title: input.title,
          authors: input.authors,
          abstract: input.abstract,
          year: input.year,
          url: input.url,
          pdfUrl: input.pdfUrl,
          updatedAt: new Date(),
        },
      });
    return (
      await tx
        .select()
        .from(savedPapers)
        .where(
          and(
            eq(savedPapers.userId, userId),
            eq(savedPapers.source, input.source),
            eq(savedPapers.externalId, input.externalId)
          )
        )
        .limit(1)
    )[0];
  });
}
export async function listSavedPapers(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(savedPapers)
    .where(eq(savedPapers.userId, userId))
    .orderBy(desc(savedPapers.updatedAt), desc(savedPapers.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function getSavedPaper(userId: number, paperId: number) {
  const db = await getDb();
  if (!db) return undefined;
  return (
    await db
      .select()
      .from(savedPapers)
      .where(and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId)))
      .limit(1)
  )[0];
}
export async function listPaperAnnotations(
  userId: number,
  paperId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(paperAnnotations)
    .where(
      and(
        eq(paperAnnotations.userId, userId),
        eq(paperAnnotations.paperId, paperId)
      )
    )
    .orderBy(desc(paperAnnotations.createdAt), desc(paperAnnotations.id))
    .limit(page.limit)
    .offset(page.offset);
  return rows.map(row => ({
    ...row,
    style: (row as { style?: string }).style || "highlight",
  }));
}
export async function addPaperAnnotation(
  userId: number,
  paperId: number,
  input: {
    quote: string;
    color: "yellow" | "green";
    note?: string;
    style?: "highlight" | "underline";
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (input.style && !["highlight", "underline"].includes(input.style))
    throw new Error("ANNOTATION_STYLE_INVALID");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    const paper = (
      await tx
        .select({ id: savedPapers.id })
        .from(savedPapers)
        .where(and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId)))
        .limit(1)
        .for("update")
    )[0];
    if (!paper) throw new Error("PAPER_NOT_FOUND");
    const allocationNumber = await nextAnnotationAllocation(
      tx,
      userId,
      paperId
    );
    const operationId = randomUUID();
    const requestFingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          1,
          paperId,
          input.quote,
          input.color,
          input.style || "highlight",
          input.note || null,
        ]),
        "utf8"
      )
      .digest("hex");
    await assertStorageGrowth(
      tx,
      "paperAnnotations",
      userId,
      1,
      payloadBytes(
        input.quote,
        input.note,
        input.color,
        input.style || "highlight"
      )
    );
    await assertStorageGrowth(
      tx,
      "paperAnnotationOperations",
      userId,
      1,
      payloadBytes(operationId, requestFingerprint)
    );
    const row = await tx.insert(paperAnnotations).values({
      userId,
      paperId,
      quote: input.quote,
      color: input.color,
      note: input.note || null,
      ...((paperAnnotations as any).style
        ? { style: input.style || "highlight" }
        : {}),
    });
    const id = Number(row[0].insertId);
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new Error("ANNOTATION_INSERT_RESULT_INVALID");
    // Even the non-idempotent legacy endpoint retains a durable allocation after
    // mark deletion; alternating create/delete cannot reset its recent-write cap.
    await tx.insert(paperAnnotationOperations).values({
      userId,
      paperId,
      operationId,
      requestFingerprint,
      annotationId: id,
      allocationNumber,
    });
    return id;
  });
}
async function nextAnnotationAllocation(
  tx: DbTransaction,
  userId: number,
  paperId: number
) {
  // This indexed current read sees the newest allocation even when the
  // transaction waited for the user lock. Tombstones keep the sequence
  // monotonic; the user mutex serializes allocations even for an empty paper.
  const latest = await tx
    .select({
      allocationNumber: paperAnnotationOperations.allocationNumber,
    })
    .from(paperAnnotationOperations)
    .where(
      and(
        eq(paperAnnotationOperations.userId, userId),
        eq(paperAnnotationOperations.paperId, paperId)
      )
    )
    .orderBy(desc(paperAnnotationOperations.allocationNumber))
    .limit(1)
    .for("update");
  const lastAllocation = latest.length ? latest[0].allocationNumber : 0;
  if (
    typeof lastAllocation !== "number" ||
    !Number.isSafeInteger(lastAllocation) ||
    lastAllocation < (latest.length ? 1 : 0)
  )
    throw new Error("ANNOTATION_OPERATION_COUNT_INVALID");
  if (lastAllocation >= PAPER_ANNOTATION_OPERATION_LIMIT)
    throw new Error("ANNOTATION_OPERATION_LIMIT");

  return lastAllocation + 1;
}

// Keep retry records after deletion. Replays do not consume new allocations.
export const PAPER_ANNOTATION_OPERATION_LIMIT = 100_000;
const canonicalAnnotationOperationId =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

// InnoDB can deadlock on gap locks between different users even when each
// user is serialized. Retry only a database-confirmed deadlock victim, never
// an ambiguous network/commit error, and restart the entire transaction.
function isAnnotationDeadlock(error: unknown) {
  const seen = new Set<object>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const details = current as {
      code?: unknown;
      errno?: unknown;
      cause?: unknown;
    };
    if (details.code === "ER_LOCK_DEADLOCK" || details.errno === 1213)
      return true;
    current = details.cause;
  }
  return false;
}

async function retryAnnotationDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 2 || !isAnnotationDeadlock(error)) throw error;
      await new Promise(resolve =>
        setTimeout(resolve, 10 * (attempt + 1) + Math.floor(Math.random() * 15))
      );
    }
  }
}

export async function annotationRetryReady() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    // Check every required column without reading any user's ledger entries.
    // An incompatible partial/older schema is an error, not ready or absent.
    await db
      .select({
        userId: paperAnnotationOperations.userId,
        operationId: paperAnnotationOperations.operationId,
        paperId: paperAnnotationOperations.paperId,
        requestFingerprint: paperAnnotationOperations.requestFingerprint,
        annotationId: paperAnnotationOperations.annotationId,
        allocationNumber: paperAnnotationOperations.allocationNumber,
        createdAt: paperAnnotationOperations.createdAt,
      })
      .from(paperAnnotationOperations)
      .limit(0);
    return { ready: true as const };
  } catch (error) {
    // Drizzle can wrap the MySQL/TiDB driver error in one or more causes.
    // A cycle or any other error must fail closed rather than claim absence.
    const visited = new Set<object>();
    let cause: unknown = error;
    while (cause && typeof cause === "object" && !visited.has(cause)) {
      visited.add(cause);
      const current = cause as {
        code?: unknown;
        errno?: unknown;
        cause?: unknown;
      };
      if (current.code === "ER_NO_SUCH_TABLE" || current.errno === 1146)
        return { ready: false as const };
      cause = current.cause;
    }
    throw error;
  }
}

export async function addPaperAnnotationOnce(
  userId: number,
  paperId: number,
  input: {
    operationId: string;
    quote: string;
    color: "yellow" | "green";
    note?: string;
    style?: "highlight" | "underline";
  }
) {
  // Binary-collated keys must not admit alternative UUID spellings, even for
  // callers that bypass the router.
  if (
    !input ||
    typeof input.operationId !== "string" ||
    !canonicalAnnotationOperationId.test(input.operationId)
  )
    throw new Error("ANNOTATION_OPERATION_ID_INVALID");
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !Number.isSafeInteger(paperId) ||
    paperId <= 0 ||
    typeof input.quote !== "string" ||
    !input.quote.trim() ||
    input.quote.trim().length > 5000 ||
    !["yellow", "green"].includes(input.color) ||
    (input.style !== undefined &&
      !["highlight", "underline"].includes(input.style)) ||
    (input.note !== undefined &&
      (typeof input.note !== "string" || input.note.length > 1000))
  )
    throw new Error("ANNOTATION_INPUT_INVALID");

  // Snapshot all values before awaiting so later caller mutation cannot make
  // the fingerprint, key and inserted row disagree.
  const operationId = input.operationId;
  const quote = input.quote.trim();
  const color = input.color;
  const style = input.style ?? "highlight";
  const note = input.note || null;
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return retryAnnotationDeadlock(() =>
    db.transaction(async tx => {
      // Match the existing user -> paper lock order. The user lock serializes
      // operation IDs and quota allocations, even across different papers.
      await lockActiveUser(tx, userId);
      const paper = (
        await tx
          .select({ id: savedPapers.id })
          .from(savedPapers)
          .where(
            and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId))
          )
          .limit(1)
          .for("update")
      )[0];
      if (!paper) throw new Error("PAPER_NOT_FOUND");

      // The array unambiguously fingerprints the exact stored values with a
      // version tag, without retaining quote or note plaintext in the ledger.
      const requestFingerprint = createHash("sha256")
        .update(JSON.stringify([1, paperId, quote, color, style, note]), "utf8")
        .digest("hex");
      const operation = (
        await tx
          .select({
            requestFingerprint: paperAnnotationOperations.requestFingerprint,
            annotationId: paperAnnotationOperations.annotationId,
          })
          .from(paperAnnotationOperations)
          .where(
            and(
              eq(paperAnnotationOperations.userId, userId),
              eq(paperAnnotationOperations.operationId, operationId)
            )
          )
          .limit(1)
          // TiDB's ordinary REPEATABLE READ sees the transaction-start snapshot
          // even after waiting for the user mutex; replay needs a current read.
          .for("update")
      )[0];
      if (operation) {
        if (operation.requestFingerprint !== requestFingerprint)
          throw new Error("ANNOTATION_OPERATION_CONFLICT");
        const annotation = (
          await tx
            .select({ id: paperAnnotations.id })
            .from(paperAnnotations)
            .where(
              and(
                eq(paperAnnotations.id, operation.annotationId),
                eq(paperAnnotations.userId, userId),
                eq(paperAnnotations.paperId, paperId)
              )
            )
            .limit(1)
            .for("update")
        )[0];
        return {
          status: annotation ? ("saved" as const) : ("deleted" as const),
          id: operation.annotationId,
        };
      }

      const allocationNumber = await nextAnnotationAllocation(
        tx,
        userId,
        paperId
      );

      await assertStorageGrowth(
        tx,
        "paperAnnotations",
        userId,
        1,
        payloadBytes(quote, note, color, style)
      );
      await assertStorageGrowth(
        tx,
        "paperAnnotationOperations",
        userId,
        1,
        payloadBytes(operationId, requestFingerprint)
      );
      const inserted = await tx.insert(paperAnnotations).values({
        userId,
        paperId,
        quote,
        color,
        style,
        note,
      });
      const id = Number(inserted[0].insertId);
      if (!Number.isSafeInteger(id) || id <= 0)
        throw new Error("ANNOTATION_INSERT_RESULT_INVALID");
      // Inserting the ledger in this transaction ensures its failure rolls back
      // the mark instead of allowing a duplicate on retry.
      await tx.insert(paperAnnotationOperations).values({
        userId,
        operationId,
        paperId,
        requestFingerprint,
        annotationId: id,
        allocationNumber,
      });
      return { status: "saved" as const, id };
    })
  );
}

export async function removePaperAnnotation(
  userId: number,
  annotationId: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db
    .delete(paperAnnotations)
    .where(
      and(
        eq(paperAnnotations.id, annotationId),
        eq(paperAnnotations.userId, userId)
      )
    );
  const count = result[0]?.affectedRows;
  if (!Number.isSafeInteger(count) || count < 0)
    throw new Error("ANNOTATION_DELETE_RESULT_INVALID");
  return {
    status: count ? ("removed" as const) : ("absent" as const),
  };
}

export async function deletePaperAnnotation(
  userId: number,
  annotationId: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db
    .delete(paperAnnotations)
    .where(
      and(
        eq(paperAnnotations.id, annotationId),
        eq(paperAnnotations.userId, userId)
      )
    );
  if (!result[0].affectedRows) throw new Error("ANNOTATION_NOT_FOUND");
  return { success: true };
}
export async function getResearchNote(userId: number, paperId: number) {
  const db = await getDb();
  if (!db) return undefined;
  return (
    await db
      .select()
      .from(researchNotes)
      .where(
        and(
          eq(researchNotes.userId, userId),
          eq(researchNotes.paperId, paperId)
        )
      )
      .limit(1)
  )[0];
}
// Unlike the legacy read, an edit read distinguishes an unavailable database
// from an absent note and verifies ownership before returning either state.
export async function getResearchNoteForEdit(userId: number, paperId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    const paper = (
      await tx
        .select({ id: savedPapers.id })
        .from(savedPapers)
        .where(and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId)))
        .limit(1)
        .for("update")
    )[0];
    if (!paper) throw new Error("PAPER_NOT_FOUND");
    const current = (
      await tx
        .select({ content: researchNotes.content })
        .from(researchNotes)
        .where(
          and(
            eq(researchNotes.userId, userId),
            eq(researchNotes.paperId, paperId)
          )
        )
        .limit(1)
        .for("update")
    )[0];
    return current
      ? { exists: true as const, content: current.content }
      : { exists: false as const };
  });
}
export async function saveResearchNote(
  userId: number,
  paperId: number,
  content: string,
  expectedContent?: string | null
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    const paper = (
      await tx
        .select({ id: savedPapers.id })
        .from(savedPapers)
        .where(and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId)))
        .limit(1)
        .for("update")
    )[0];
    if (!paper) throw new Error("PAPER_NOT_FOUND");
    const current = (
      await tx
        .select()
        .from(researchNotes)
        .where(
          and(
            eq(researchNotes.userId, userId),
            eq(researchNotes.paperId, paperId)
          )
        )
        .limit(1)
        .for("update")
    )[0];
    if (current && current.content === content) return current;
    if (expectedContent !== undefined) {
      // A retry of content already committed is successful even with a stale
      // expectation. Return the row unchanged, including its updatedAt.
      if (current && current.content === content) return current;
      if ((current?.content ?? null) !== expectedContent)
        throw new Error("NOTE_CONFLICT");
    }
    await assertStorageGrowth(
      tx,
      "researchNotes",
      userId,
      current ? 0 : 1,
      payloadBytes(content) - payloadBytes(current?.content),
      { recentRows: 1 }
    );
    await tx
      .insert(researchNotes)
      .values({ userId, paperId, content })
      .onDuplicateKeyUpdate({ set: { content, updatedAt: new Date() } });
    return (
      await tx
        .select()
        .from(researchNotes)
        .where(
          and(
            eq(researchNotes.userId, userId),
            eq(researchNotes.paperId, paperId)
          )
        )
        .limit(1)
    )[0];
  });
}
export const AI_CONSENT_VERSION = "2026-12-07";
export async function setAiProcessingConsent(userId: number, consent: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    await lockActiveUser(tx, userId);
    await tx
      .update(users)
      .set({
        aiProcessingConsent: consent,
        aiConsentVersion: AI_CONSENT_VERSION,
        aiConsentAt: new Date(),
      })
      .where(eq(users.id, userId));
  });
  const user = await getUserById(userId);
  return user ? safeSelfUser(user) : undefined;
}
export async function listTransactions(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(coinTransactions)
    .where(eq(coinTransactions.userId, userId))
    .orderBy(desc(coinTransactions.createdAt), desc(coinTransactions.id))
    .limit(page.limit)
    .offset(page.offset);
}
export async function listPurchases(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db.transaction(async tx => {
    const rows = await tx
      .select({
        id: purchases.id,
        userId: purchases.userId,
        kind: purchases.kind,
        planTier: purchases.planTier,
        amountCents: purchases.amountCents,
        coinAmount: purchases.coinAmount,
        status: purchases.status,
        createdAt: purchases.createdAt,
        updatedAt: purchases.updatedAt,
      })
      .from(purchases)
      .where(eq(purchases.userId, userId))
      .orderBy(desc(purchases.createdAt), desc(purchases.id))
      .limit(page.limit)
      .offset(page.offset);
    const refunded = new Map<number, number>();
    // Select markers only for already owner-scoped purchase IDs, in bounded
    // query batches. Never expose provider/event IDs or unrelated refund data.
    for (let offset = 0; offset < rows.length; offset += 100) {
      const owned = new Map(
        rows.slice(offset, offset + 100).map(row => [row.id, row])
      );
      const markers = await tx
        .select({ id: stripeEvents.id, type: stripeEvents.type })
        .from(stripeEvents)
        .where(
          or(
            ...[...owned.keys()].map(id =>
              like(stripeEvents.type, `sky.refund:${id}:%`)
            )
          )
        );
      for (const marker of markers) {
        if (!/^sky:refund:[a-f0-9]{64}$/.test(marker.id)) continue;
        const match = /^sky\.refund:(\d+):(\d+)$/.exec(marker.type);
        const id = Number(match?.[1]),
          amount = Number(match?.[2]);
        const purchase = owned.get(id);
        if (
          !match ||
          !purchase ||
          !Number.isSafeInteger(amount) ||
          amount < 0 ||
          amount > purchase.amountCents
        )
          throw new Error("BILLING_REFUND_UNRESOLVED");
        // Existing markers are cumulative per payment. Do not guess a sum or
        // claw back spent coins/entitlements; retain the confirmed high-water.
        refunded.set(id, Math.max(refunded.get(id) || 0, amount));
      }
    }
    return rows.map(row => {
      const refundAmountCents = refunded.get(row.id) || 0;
      const refundState: "none" | "partial" | "full" =
        refundAmountCents === 0
          ? "none"
          : refundAmountCents === row.amountCents
            ? "full"
            : "partial";
      return { ...row, refundAmountCents, refundState };
    });
  });
}
// Billing reconciliation uses existing stripeEvents primary keys as namespaced,
// deterministic markers; no operation-ledger table or migration is assumed.
function billingMarker(kind: string, identity: string) {
  return `sky:${kind}:${createHash("sha256").update(identity).digest("hex")}`;
}
function billingDuplicate(error: unknown) {
  const driver = error as {
    code?: string;
    errno?: number;
    cause?: { code?: string; errno?: number };
  };
  return (
    (driver?.cause?.code || driver?.code) === "ER_DUP_ENTRY" ||
    (driver?.cause?.errno || driver?.errno) === 1062
  );
}
async function insertBillingEvent(tx: DbTransaction, id: string, type: string) {
  const existing = (
    await tx
      .select()
      .from(stripeEvents)
      .where(eq(stripeEvents.id, id))
      .limit(1)
      .for("update")
  )[0];
  if (existing) {
    if (existing.type !== type) throw new Error("BILLING_EVENT_CONFLICT");
    return false;
  }
  try {
    await tx.insert(stripeEvents).values({ id, type });
  } catch (error) {
    if (!billingDuplicate(error)) throw error;
    const duplicate = (
      await tx
        .select()
        .from(stripeEvents)
        .where(eq(stripeEvents.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (!duplicate || duplicate.type !== type)
      throw new Error("BILLING_EVENT_CONFLICT");
    return false;
  }
  return true;
}
export async function getUserBillingState(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  const user = (
    await db
      .select({
        id: users.id,
        email: users.email,
        stripeCustomerId: users.stripeCustomerId,
        stripeSubscriptionId: users.stripeSubscriptionId,
        premium: users.premium,
        planTier: users.planTier,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  )[0];
  if (!user?.email) throw new Error("USER_NOT_FOUND");
  return user;
}
// Router must reserve BEFORE the external checkout call, and use this scoped
// key for both Stripe idempotency and createPendingPurchase. Ambiguous failures
// retain the reservation. A conservative local replay cutoff is NOT a promise
// about provider key retention; stale unknown sessions require reconciliation.
const CHECKOUT_UNKNOWN_REPLAY_MAX_MS = 60 * 60 * 1000;
function completeCheckoutReservation(
  sessionId: string | null,
  url: string | null
) {
  if (!sessionId || !url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "checkout.stripe.com" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port
    );
  } catch {
    return false;
  }
}
export async function reserveCheckoutAttempt(
  userId: number,
  kind: "coin_pack" | "coffee" | "premium" | "donation",
  amountCents: number,
  coinAmount: number,
  attemptId: string,
  planTier?: PlanTier
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  if (
    !attemptId ||
    attemptId.length > 128 ||
    !Number.isInteger(amountCents) ||
    amountCents < 0
  )
    throw new Error("BILLING_INPUT_INVALID");
  const key = billingMarker("checkout", `${userId}:${attemptId}`);
  return db.transaction(async tx => {
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user?.email) throw new Error("USER_NOT_FOUND");
    if (kind === "premium" && user.stripeSubscriptionId)
      throw new Error("SUBSCRIPTION_MANAGEMENT_REQUIRED");
    const prior = (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.checkoutIdempotencyKey, key))
        .limit(1)
        .for("update")
    )[0];
    if (prior) {
      if (
        prior.userId !== userId ||
        prior.kind !== kind ||
        prior.amountCents !== amountCents ||
        prior.coinAmount !== coinAmount ||
        (prior.planTier || "free") !== (planTier || "free")
      )
        throw new Error("BILLING_ATTEMPT_CONFLICT");
      if (prior.status !== "processing")
        throw new Error("BILLING_ATTEMPT_TERMINAL");
      if (
        !completeCheckoutReservation(
          prior.stripeSessionId,
          prior.stripeCheckoutUrl
        )
      ) {
        const createdAt =
          prior.createdAt instanceof Date ? prior.createdAt.getTime() : NaN;
        const age = Date.now() - (createdAt ?? NaN);
        if (
          prior.stripeSessionId ||
          prior.stripeCheckoutUrl ||
          !Number.isFinite(age) ||
          age < 0 ||
          age >= CHECKOUT_UNKNOWN_REPLAY_MAX_MS
        )
          throw new Error("BILLING_RECONCILIATION_REQUIRED");
      }
      return {
        idempotencyKey: key,
        sessionId: prior.stripeSessionId,
        url: prior.stripeCheckoutUrl,
        email: user.email,
        customerId: user.stripeCustomerId,
      };
    }
    if (!user.stripeCustomerId) {
      // Until first settlement binds a provider customer, different kinds must
      // not create different customers concurrently. Existing attempts replay.
      const pendingCustomer = (
        await tx
          .select({ id: purchases.id })
          .from(purchases)
          .where(
            and(
              eq(purchases.userId, userId),
              eq(purchases.status, "processing")
            )
          )
          .limit(1)
          .for("update")
      )[0];
      if (pendingCustomer) throw new Error("BILLING_CHECKOUT_IN_PROGRESS");
    }
    if (kind === "premium") {
      const pending = (
        await tx
          .select({ id: purchases.id })
          .from(purchases)
          .where(
            and(
              eq(purchases.userId, userId),
              eq(purchases.kind, "premium"),
              eq(purchases.status, "processing")
            )
          )
          .limit(1)
          .for("update")
      )[0];
      if (pending) throw new Error("BILLING_CHECKOUT_IN_PROGRESS");
    }
    await assertCheckoutStorage(
      tx,
      userId,
      payloadBytes(kind, planTier || "free", key)
    );
    await tx.insert(purchases).values({
      userId,
      kind,
      amountCents,
      coinAmount,
      planTier: planTier || "free",
      checkoutIdempotencyKey: key,
      status: "processing",
      createdAt: new Date(),
    });
    return {
      idempotencyKey: key,
      sessionId: null,
      url: null,
      email: user.email,
      customerId: user.stripeCustomerId,
    };
  });
}
export async function createPendingPurchase(
  userId: number,
  kind: "coin_pack" | "coffee" | "premium" | "donation",
  amountCents: number,
  coinAmount: number,
  stripeSessionId: string,
  checkoutIdempotencyKey: string,
  stripeCheckoutUrl: string,
  planTier?: PlanTier
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  return db.transaction(async tx => {
    const user = (
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!user) throw new Error("USER_NOT_FOUND");
    const prior = (
      await tx
        .select()
        .from(purchases)
        .where(
          or(
            eq(purchases.stripeSessionId, stripeSessionId),
            eq(purchases.checkoutIdempotencyKey, checkoutIdempotencyKey)
          )
        )
        .limit(1)
        .for("update")
    )[0];
    if (prior) {
      if (
        prior.userId !== userId ||
        prior.kind !== kind ||
        prior.coinAmount !== coinAmount ||
        (prior.planTier || "free") !== (planTier || "free") ||
        (prior.status === "processing" && prior.amountCents !== amountCents) ||
        (prior.stripeSessionId && prior.stripeSessionId !== stripeSessionId) ||
        (prior.checkoutIdempotencyKey &&
          prior.checkoutIdempotencyKey !== checkoutIdempotencyKey)
      )
        throw new Error("BILLING_PURCHASE_CONFLICT");
      await tx
        .update(purchases)
        .set({
          stripeSessionId,
          stripeCheckoutUrl,
          checkoutIdempotencyKey,
          updatedAt: new Date(),
        })
        .where(eq(purchases.id, prior.id));
      return prior.id; // never downgrade succeeded/refunded/failed state
    }
    await assertCheckoutStorage(
      tx,
      userId,
      payloadBytes(
        kind,
        planTier || "free",
        stripeSessionId,
        checkoutIdempotencyKey,
        stripeCheckoutUrl
      )
    );
    const result = await tx.insert(purchases).values({
      userId,
      kind,
      amountCents,
      coinAmount,
      planTier: planTier || "free",
      stripeSessionId,
      checkoutIdempotencyKey,
      stripeCheckoutUrl,
      status: "processing",
    });
    return Number(result[0].insertId);
  });
}
export async function recordStripeEvent(eventId: string, type: string) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  return db.transaction(tx => insertBillingEvent(tx, eventId, type));
}
export async function listStripeEvents(
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db
    .select({
      id: stripeEvents.id,
      type: stripeEvents.type,
      createdAt: stripeEvents.createdAt,
    })
    .from(stripeEvents)
    .orderBy(desc(stripeEvents.createdAt))
    .limit(page.limit)
    .offset(page.offset);
}
export async function clearPremiumBySubscription(
  subscriptionId: string,
  eventId?: string
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  await db.transaction(async tx => {
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.stripeSubscriptionId, subscriptionId))
        .limit(1)
        .for("update")
    )[0];
    if (
      eventId &&
      !(await insertBillingEvent(tx, eventId, "customer.subscription.deleted"))
    )
      return;
    await insertBillingEvent(
      tx,
      billingMarker("cancel", subscriptionId),
      "sky.subscription.cancelled"
    );
    if (user) {
      const activeBeta = Boolean(
        user.betaAccessUntil && user.betaAccessUntil > new Date()
      );
      // Keep an independently active beta grant's existing state, without
      // guessing a replacement tier, adding credits or extending its expiry.
      await tx
        .update(users)
        .set({
          premium: activeBeta && user.premium,
          planTier: activeBeta ? user.planTier : "free",
          stripeSubscriptionId: null,
          aiCredits: activeBeta ? user.aiCredits : 0,
        })
        .where(
          and(
            eq(users.id, user.id),
            eq(users.stripeSubscriptionId, subscriptionId)
          )
        );
    }
    await tx
      .update(purchases)
      .set({ status: "cancelled" })
      .where(eq(purchases.stripeSubscriptionId, subscriptionId));
  });
}
type BillingPeriod = { start: Date; end: Date };
function validBillingPeriod(period?: BillingPeriod): period is BillingPeriod {
  return Boolean(
    period &&
    Number.isFinite(period.start.getTime()) &&
    Number.isFinite(period.end.getTime()) &&
    period.start.getTime() > 0 &&
    period.end > period.start
  );
}
export async function fulfillPremiumRenewal(
  subscriptionId: string,
  eventId: string,
  customerId?: string,
  period?: BillingPeriod
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  return db.transaction(async tx => {
    // A tombstone makes cancellation terminal even if checkout/invoice was late.
    const canceled = (
      await tx
        .select({ id: stripeEvents.id })
        .from(stripeEvents)
        .where(eq(stripeEvents.id, billingMarker("cancel", subscriptionId)))
        .limit(1)
    )[0];
    if (canceled) {
      await insertBillingEvent(tx, eventId, "invoice.paid");
      return;
    }
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.stripeSubscriptionId, subscriptionId))
        .limit(1)
        .for("update")
    )[0];
    if (!user) throw new Error("BILLING_SUBSCRIPTION_UNRESOLVED"); // rollback; retry after initial binding
    if (!user.email) {
      await insertBillingEvent(tx, eventId, "invoice.paid");
      return;
    }
    if (
      !user.premium ||
      !customerId ||
      user.stripeCustomerId !== customerId ||
      !["wisp", "nebula", "supernova"].includes(user.planTier || "")
    )
      throw new Error("BILLING_SUBSCRIPTION_UNRESOLVED");
    if (!validBillingPeriod(period))
      throw new Error("BILLING_PERIOD_UNRESOLVED");
    if (!(await insertBillingEvent(tx, eventId, "invoice.paid"))) return;
    const periodKey = billingMarker(
      "period",
      `${subscriptionId}:${period.end.getTime()}`
    );
    if (
      !(await insertBillingEvent(
        tx,
        periodKey,
        `sky.funded:${period.start.getTime()}:${period.end.getTime()}`
      ))
    )
      return;
    const allowance = PLAN_ALLOWANCES[user.planTier as PlanTier];
    const newerPeriod =
      !user.aiCreditsResetAt || period.end > user.aiCreditsResetAt;
    // Coins belong to each funded period. AI balance is a high-water boundary:
    // old/duplicate delivery may not reset spent credits or move time backwards.
    await tx
      .update(users)
      .set({
        coins: sql`${users.coins} + ${allowance.monthlyCoins}`,
        ...(newerPeriod
          ? { aiCredits: allowance.aiCredits, aiCreditsResetAt: period.end }
          : {}),
      })
      .where(eq(users.id, user.id));
    await tx.insert(coinTransactions).values({
      userId: user.id,
      amount: allowance.monthlyCoins,
      kind: "premium_renewal",
      description: `${user.planTier} monthly coins`,
    });
  });
}
export async function failPendingPurchase(
  sessionId: string,
  eventId: string,
  eventType: string
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  await db.transaction(async tx => {
    const purchase = (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.stripeSessionId, sessionId))
        .limit(1)
        .for("update")
    )[0];
    if (!purchase) throw new Error("BILLING_PURCHASE_UNRESOLVED");
    if (!(await insertBillingEvent(tx, eventId, eventType))) return;
    if (purchase.status === "processing")
      await tx
        .update(purchases)
        .set({
          status:
            eventType === "checkout.session.expired" ? "cancelled" : "failed",
        })
        .where(eq(purchases.id, purchase.id));
  });
}
export async function reconcilePurchaseRefund(
  eventId: string,
  paymentIntentId: string | undefined,
  amount: number,
  amountRefunded: number,
  currency: string
) {
  if (
    !paymentIntentId ||
    currency !== "usd" ||
    !Number.isInteger(amount) ||
    amount < 0 ||
    !Number.isInteger(amountRefunded) ||
    amountRefunded < 0 ||
    amountRefunded > amount
  )
    throw new Error("BILLING_REFUND_UNRESOLVED");
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  await db.transaction(async tx => {
    const link = (
      await tx
        .select()
        .from(stripeEvents)
        .where(eq(stripeEvents.id, billingMarker("payment", paymentIntentId)))
        .limit(1)
    )[0];
    const purchaseId = Number(link?.type?.split(":")[1]);
    if (!Number.isSafeInteger(purchaseId) || purchaseId < 1)
      throw new Error("BILLING_REFUND_UNRESOLVED");
    const purchase = (
      await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, purchaseId))
        .limit(1)
        .for("update")
    )[0];
    if (!purchase || purchase.amountCents !== amount)
      throw new Error("BILLING_REFUND_UNRESOLVED");
    if (!(await insertBillingEvent(tx, eventId, "charge.refunded"))) return;
    const refundKey = billingMarker("refund", paymentIntentId);
    const previous = (
      await tx
        .select()
        .from(stripeEvents)
        .where(eq(stripeEvents.id, refundKey))
        .limit(1)
    )[0];
    const previousAmount = Number(previous?.type?.split(":")[2] || 0);
    const cumulative = Math.max(previousAmount, amountRefunded);
    const type = `sky.refund:${purchaseId}:${cumulative}`;
    if (previous)
      await tx
        .update(stripeEvents)
        .set({ type })
        .where(eq(stripeEvents.id, refundKey));
    else await tx.insert(stripeEvents).values({ id: refundKey, type });
    if (amount > 0 && cumulative === amount && purchase.status === "succeeded")
      await tx
        .update(purchases)
        .set({ status: "cancelled" })
        .where(eq(purchases.id, purchase.id));
    // Existing enum has no refunded/partial_refund state. Marker records exact
    // financial reconciliation; entitlement recovery is intentionally undecided.
  });
}
export async function fulfillPurchase(
  sessionId: string,
  eventId: string,
  type: "coin_pack" | "coffee" | "premium" | "donation",
  userId: number,
  coins: number,
  subscriptionId?: string,
  customerId?: string,
  amountCents = 0,
  planTier?: PlanTier,
  aiCredits = 0,
  evidence?: {
    eventType?: string;
    expectedAmountCents?: number;
    checkoutIdempotencyKey?: string;
    paymentIntentId?: string;
    period?: BillingPeriod;
    occurredAt?: Date;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("BILLING_UNAVAILABLE");
  return db.transaction(async tx => {
    const beneficiary = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update")
    )[0];
    if (!beneficiary) throw new Error("USER_NOT_FOUND");
    const purchase = (
      await tx
        .select()
        .from(purchases)
        .where(
          evidence?.checkoutIdempotencyKey
            ? or(
                eq(purchases.stripeSessionId, sessionId),
                eq(
                  purchases.checkoutIdempotencyKey,
                  evidence.checkoutIdempotencyKey
                )
              )
            : eq(purchases.stripeSessionId, sessionId)
        )
        .limit(1)
        .for("update")
    )[0];
    if (
      purchase &&
      (purchase.userId !== userId ||
        purchase.kind !== type ||
        purchase.coinAmount !== coins ||
        (purchase.planTier || "free") !== (planTier || "free") ||
        (purchase.status === "processing" &&
          purchase.amountCents !==
            (evidence?.expectedAmountCents ?? amountCents)) ||
        (purchase.stripeSubscriptionId &&
          purchase.stripeSubscriptionId !== subscriptionId) ||
        (purchase.stripeSessionId && purchase.stripeSessionId !== sessionId) ||
        (evidence?.checkoutIdempotencyKey &&
          purchase.checkoutIdempotencyKey &&
          purchase.checkoutIdempotencyKey !== evidence.checkoutIdempotencyKey))
    )
      throw new Error("BILLING_PURCHASE_CONFLICT");
    if (
      type === "premium" &&
      (!planTier ||
        !PLAN_ALLOWANCES[planTier] ||
        !subscriptionId ||
        !customerId)
    )
      throw new Error("BILLING_SUBSCRIPTION_UNRESOLVED");
    if (!Number.isInteger(amountCents) || amountCents < 0)
      throw new Error("BILLING_SETTLEMENT_INVALID");
    if (
      !(await insertBillingEvent(
        tx,
        eventId,
        evidence?.eventType || "checkout.session.completed"
      ))
    )
      return;
    let purchaseId = purchase?.id;
    if (!purchase) {
      const result = await tx.insert(purchases).values({
        userId,
        kind: type,
        planTier: planTier || "free",
        amountCents,
        coinAmount: coins,
        stripeSessionId: sessionId,
        checkoutIdempotencyKey: evidence?.checkoutIdempotencyKey,
        stripeSubscriptionId: subscriptionId || null,
        status: "succeeded",
      });
      purchaseId = Number(result[0].insertId);
    }
    if (evidence?.paymentIntentId)
      await insertBillingEvent(
        tx,
        billingMarker("payment", evidence.paymentIntentId),
        `sky.payment:${purchaseId}`
      );
    if (purchase?.status === "succeeded" || purchase?.status === "cancelled")
      return;
    if (purchase)
      await tx
        .update(purchases)
        .set({
          status: "succeeded",
          amountCents,
          stripeSessionId: sessionId,
          stripeSubscriptionId: subscriptionId || null,
        })
        .where(eq(purchases.id, purchase.id));
    if (!beneficiary.email) return; // financial history, never revive retired users
    if (type === "coin_pack" && coins > 0) {
      await tx
        .update(users)
        .set({ coins: sql`${users.coins} + ${coins}` })
        .where(eq(users.id, userId));
      await tx.insert(coinTransactions).values({
        userId,
        amount: coins,
        kind: "purchase",
        description: `Purchased ${coins} coins`,
      });
    }
    if (type === "premium") {
      const canceled = (
        await tx
          .select({ id: stripeEvents.id })
          .from(stripeEvents)
          .where(eq(stripeEvents.id, billingMarker("cancel", subscriptionId!)))
          .limit(1)
          .for("update")
      )[0];
      if (
        canceled ||
        (beneficiary.stripeSubscriptionId &&
          beneficiary.stripeSubscriptionId !== subscriptionId) ||
        (beneficiary.stripeCustomerId &&
          beneficiary.stripeCustomerId !== customerId)
      ) {
        await insertBillingEvent(
          tx,
          billingMarker("conflict", sessionId),
          "sky.subscription.reconciliation_required"
        );
        return; // record settled purchase, never detach current subscription
      }
      if (beneficiary.stripeSubscriptionId === subscriptionId) return; // another session cannot mint another initial allowance
      const allowance = PLAN_ALLOWANCES[planTier!];
      const period = validBillingPeriod(evidence?.period)
        ? evidence.period
        : undefined;
      const resetAt =
        period?.end || nextMonth(evidence?.occurredAt || new Date());
      if (period)
        await insertBillingEvent(
          tx,
          billingMarker("period", `${subscriptionId}:${period.end.getTime()}`),
          `sky.funded:${period.start.getTime()}:${period.end.getTime()}`
        );
      await tx
        .update(users)
        .set({
          premium: true,
          planTier: planTier!,
          stripeSubscriptionId: subscriptionId!,
          stripeCustomerId: beneficiary.stripeCustomerId || customerId!,
          coins: sql`${users.coins} + ${allowance.monthlyCoins}`,
          aiCredits: allowance.aiCredits,
          aiCreditsResetAt: resetAt,
        })
        .where(eq(users.id, userId));
      await tx.insert(coinTransactions).values({
        userId,
        amount: allowance.monthlyCoins,
        kind: "premium",
        description: `${planTier} monthly coins`,
      });
    } else {
      const binding =
        !beneficiary.stripeCustomerId && customerId
          ? { stripeCustomerId: customerId }
          : {};
      if (type === "donation" || Object.keys(binding).length)
        await tx
          .update(users)
          .set({ ...(type === "donation" ? { donor: true } : {}), ...binding })
          .where(eq(users.id, userId));
    }
  });
}
const PROFILE_DECORATIONS = new Set(["cloud", "constellation", "orbit"]);
const PROFILE_ACCENTS = new Set(["sky", "mint", "gold"]);
export async function updateProfile(
  userId: number,
  input: {
    name?: string;
    profileBio?: string;
    notificationsEnabled?: boolean;
    aiProcessingConsent?: boolean;
    betaMetricsConsent?: boolean;
    focus?: string;
    focusValidated?: boolean;
    focusValidationNote?: string;
    profileDecoration?: string | null;
    profileAccent?: string | null;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (
    Object.keys(input).some(
      key =>
        ![
          "name",
          "profileBio",
          "notificationsEnabled",
          "aiProcessingConsent",
          "betaMetricsConsent",
          "focus",
          "focusValidated",
          "focusValidationNote",
          "profileDecoration",
          "profileAccent",
        ].includes(key)
    )
  )
    throw new Error("PROFILE_FIELD_INVALID");
  const user = await getUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  if (
    input.profileDecoration !== undefined ||
    input.profileAccent !== undefined
  ) {
    if (!user.premium || user.planTier !== "supernova")
      throw new Error("PROFILE_CUSTOMIZATION_PLAN_REQUIRED");
    if (
      input.profileDecoration !== undefined &&
      input.profileDecoration !== null &&
      !PROFILE_DECORATIONS.has(input.profileDecoration)
    )
      throw new Error("PROFILE_DECORATION_INVALID");
    if (
      input.profileAccent !== undefined &&
      input.profileAccent !== null &&
      !PROFILE_ACCENTS.has(input.profileAccent)
    )
      throw new Error("PROFILE_ACCENT_INVALID");
  }
  await db.transaction(async tx => {
    const current = await lockActiveUser(tx, userId);
    if (
      (input.profileDecoration !== undefined ||
        input.profileAccent !== undefined) &&
      (!current.premium || current.planTier !== "supernova")
    )
      throw new Error("PROFILE_CUSTOMIZATION_PLAN_REQUIRED");
    await tx
      .update(users)
      .set({
        ...input,
        ...(input.aiProcessingConsent !== undefined
          ? { aiConsentVersion: AI_CONSENT_VERSION, aiConsentAt: new Date() }
          : {}),
      })
      .where(eq(users.id, userId));
  });
  const updated = await getUserById(userId);
  return updated ? safeSelfUser(updated) : undefined;
}

const PARTNERSHIP_LIMITS = {
  free: 3,
  wisp: 10,
  nebula: 20,
  supernova: Infinity,
} as const;
export function partnershipLimit(planTier?: string | null) {
  return (
    PARTNERSHIP_LIMITS[
      (planTier || "free") as keyof typeof PARTNERSHIP_LIMITS
    ] ?? 3
  );
}
export async function partnershipUsage(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return partnershipUsageWithDb(db, userId);
}
async function activePartnershipsWithDb(
  db: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number
) {
  const pairs = await db
    .select()
    .from(partnerships)
    .where(
      or(eq(partnerships.userAId, userId), eq(partnerships.userBId, userId))
    );
  if (!pairs.length) return [];
  const rooms = await db
    .select()
    .from(teams)
    .where(
      inArray(
        teams.partnershipId,
        pairs.map(row => row.id)
      )
    );
  if (!rooms.length) return [];
  const members = await db
    .select({
      teamId: teamMembers.teamId,
      userId: teamMembers.userId,
      email: users.email,
    })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.userId, users.id))
    .where(
      inArray(
        teamMembers.teamId,
        rooms.map(row => row.id)
      )
    );
  return pairs.filter(pair =>
    rooms.some(
      room =>
        room.partnershipId === pair.id &&
        [pair.userAId, pair.userBId].every(id =>
          members.some(
            member =>
              member.teamId === room.id &&
              member.userId === id &&
              Boolean(member.email)
          )
        )
    )
  );
}
async function pendingPartnershipsWithDb(
  db: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number
) {
  const rows = await db
    .select()
    .from(partnershipRequests)
    .where(
      and(
        eq(partnershipRequests.status, "pending"),
        or(
          eq(partnershipRequests.requesterId, userId),
          eq(partnershipRequests.recipientId, userId)
        )
      )
    );
  if (!rows.length) return [];
  const ids = [
    ...new Set(rows.flatMap(row => [row.requesterId, row.recipientId])),
  ];
  const participants = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.id, ids));
  const activeIds = new Set(
    participants.filter(row => row.email).map(row => row.id)
  );
  const blocked = await getBlockedUserIds(userId, db);
  return rows.filter(
    row =>
      activeIds.has(row.requesterId) &&
      activeIds.has(row.recipientId) &&
      !blocked.has(
        row.requesterId === userId ? row.recipientId : row.requesterId
      )
  );
}
async function partnershipUsageWithDb(
  db: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number
) {
  const [active, pending] = await Promise.all([
    activePartnershipsWithDb(db, userId),
    pendingPartnershipsWithDb(db, userId),
  ]);
  return { active: active.length, pending: pending.length };
}
export async function requestPartnership(
  requesterId: number,
  recipientId: number,
  articleId?: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (requesterId === recipientId) throw new Error("PARTNERSHIP_SELF_REQUEST");
  return db.transaction(async tx => {
    const participants = await lockUserPair(tx, requesterId, recipientId);
    await assertNotBlockedWithDb(tx, requesterId, recipientId);
    const existing = (await activePartnershipsWithDb(tx, requesterId)).some(
      pair =>
        (pair.userAId === requesterId && pair.userBId === recipientId) ||
        (pair.userAId === recipientId && pair.userBId === requesterId)
    );
    if (existing) throw new Error("PARTNERSHIP_EXISTS");
    const pending = (
      await tx
        .select({ id: partnershipRequests.id })
        .from(partnershipRequests)
        .where(
          and(
            or(
              and(
                eq(partnershipRequests.requesterId, requesterId),
                eq(partnershipRequests.recipientId, recipientId)
              ),
              and(
                eq(partnershipRequests.requesterId, recipientId),
                eq(partnershipRequests.recipientId, requesterId)
              )
            ),
            eq(partnershipRequests.status, "pending")
          )
        )
        .limit(1)
    )[0];
    if (pending) throw new Error("PARTNERSHIP_REQUEST_EXISTS");
    for (const id of [requesterId, recipientId]) {
      const usage = await partnershipUsageWithDb(tx, id);
      if (
        usage.active + usage.pending >=
        partnershipLimit(participants.get(id)?.planTier)
      )
        throw new Error("PARTNERSHIP_LIMIT_REACHED");
    }
    if (
      articleId &&
      !(
        await tx
          .select({ id: articles.id })
          .from(articles)
          .where(
            and(
              eq(articles.id, articleId),
              eq(articles.authorId, recipientId),
              eq(articles.status, "published"),
              eq(articles.moderationHidden, false)
            )
          )
          .limit(1)
      )[0]
    )
      throw new Error("ARTICLE_NOT_FOUND");
    for (const id of [requesterId, recipientId].sort((a, b) => a - b))
      await assertStorageGrowth(tx, "partnershipRequests", id, 1, 0);
    const result = await tx
      .insert(partnershipRequests)
      .values({ requesterId, recipientId, articleId: articleId || null });
    await notifyLockedUser(
      tx,
      participants.get(recipientId),
      "partnership_request",
      "New partnership request",
      "A SKY student invited you to build a research team.",
      "/dashboard"
    );
    return { id: Number(result[0].insertId) };
  });
}
export async function listPartnershipRequests(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const received = await db
    .select({ request: partnershipRequests, requester: users })
    .from(partnershipRequests)
    .innerJoin(users, eq(partnershipRequests.requesterId, users.id))
    .where(
      and(
        eq(partnershipRequests.recipientId, userId),
        eq(partnershipRequests.status, "pending")
      )
    )
    .orderBy(desc(partnershipRequests.createdAt), desc(partnershipRequests.id))
    .limit(page.limit)
    .offset(page.offset);
  const allowed = new Set(
    (await pendingPartnershipsWithDb(db, userId)).map(row => row.id)
  );
  return received
    .filter(row => allowed.has(row.request.id))
    .map(row => ({
      ...row.request,
      requesterName: row.requester.name || "SKY student",
    }));
}
export async function listSentPartnershipRequests(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const sent = await db
    .select({ request: partnershipRequests, recipient: users })
    .from(partnershipRequests)
    .innerJoin(users, eq(partnershipRequests.recipientId, users.id))
    .where(
      and(
        eq(partnershipRequests.requesterId, userId),
        eq(partnershipRequests.status, "pending")
      )
    )
    .orderBy(desc(partnershipRequests.createdAt), desc(partnershipRequests.id))
    .limit(page.limit)
    .offset(page.offset);
  const allowed = new Set(
    (await pendingPartnershipsWithDb(db, userId)).map(row => row.id)
  );
  return sent
    .filter(row => allowed.has(row.request.id))
    .map(row => ({
      ...row.request,
      recipientName: row.recipient.name || "SKY student",
    }));
}
export async function cancelPartnershipRequest(
  userId: number,
  requestId: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db
    .update(partnershipRequests)
    .set({ status: "rejected", updatedAt: new Date() })
    .where(
      and(
        eq(partnershipRequests.id, requestId),
        eq(partnershipRequests.requesterId, userId),
        eq(partnershipRequests.status, "pending")
      )
    );
  return { changed: Number(result[0].affectedRows || 0) > 0 };
}
function boundedTeamName(a?: string | null, b?: string | null) {
  // Bound UTF-16 units too, without splitting a surrogate pair. Keep both names.
  const shorten = (name?: string | null) => {
    let result = "";
    for (const point of name || "Researcher") {
      if (result.length + point.length > 78) break;
      result += point;
    }
    return result;
  };
  return `${shorten(a)} + ${shorten(b)}`;
}
export async function leaveTeam(userId: number, teamId: number) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const room = (
    await db.select().from(teams).where(eq(teams.id, teamId)).limit(1)
  )[0];
  if (!room) throw new Error("TEAM_ACCESS_DENIED");
  const pair = (
    await db
      .select()
      .from(partnerships)
      .where(eq(partnerships.id, room.partnershipId))
      .limit(1)
  )[0];
  return db.transaction(async tx => {
    // Same ascending user locks as acceptance and final AI persistence.
    const participants = await lockUsers(
      tx,
      pair ? [userId, pair.userAId, pair.userBId] : [userId]
    );
    if (!participants.get(userId)?.email) throw new Error("USER_NOT_FOUND");
    const member = (
      await tx
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))
        )
        .limit(1)
        .for("update")
    )[0];
    if (!member) throw new Error("TEAM_ACCESS_DENIED");
    await tx
      .delete(teamMembers)
      .where(
        and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))
      );
    // No ended status exists. Historical rows/room/messages remain; active checks
    // require both original users' active memberships. Re-partnering creates a NEW room.
    return { left: true as const };
  });
}
export async function acceptPartnership(userId: number, requestId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const initial = (
    await db
      .select({ requesterId: partnershipRequests.requesterId })
      .from(partnershipRequests)
      .where(
        and(
          eq(partnershipRequests.id, requestId),
          eq(partnershipRequests.recipientId, userId)
        )
      )
      .limit(1)
  )[0];
  if (!initial) throw new Error("PARTNERSHIP_REQUEST_NOT_FOUND");
  return db.transaction(async tx => {
    const participants = await lockUserPair(tx, initial.requesterId, userId);
    await assertNotBlockedWithDb(tx, initial.requesterId, userId);
    const request = (
      await tx
        .select()
        .from(partnershipRequests)
        .where(
          and(
            eq(partnershipRequests.id, requestId),
            eq(partnershipRequests.recipientId, userId),
            eq(partnershipRequests.status, "pending")
          )
        )
        .limit(1)
        .for("update")
    )[0];
    if (!request) throw new Error("PARTNERSHIP_REQUEST_NOT_FOUND");
    if (request.requesterId !== initial.requesterId)
      throw new Error("PARTNERSHIP_REQUEST_NOT_FOUND");
    const existing = (
      await activePartnershipsWithDb(tx, request.requesterId)
    ).some(
      pair =>
        (pair.userAId === request.requesterId && pair.userBId === userId) ||
        (pair.userAId === userId && pair.userBId === request.requesterId)
    );
    if (existing) throw new Error("PARTNERSHIP_EXISTS");
    for (const id of [request.requesterId, userId]) {
      const usage = await partnershipUsageWithDb(tx, id);
      if (
        usage.active >= partnershipLimit(participants.get(id)?.planTier) ||
        usage.active + usage.pending >
          partnershipLimit(participants.get(id)?.planTier)
      )
        throw new Error("PARTNERSHIP_LIMIT_REACHED");
    }
    if (
      affectedRows(
        await tx
          .update(partnershipRequests)
          .set({ status: "accepted", updatedAt: new Date() })
          .where(
            and(
              eq(partnershipRequests.id, requestId),
              eq(partnershipRequests.status, "pending")
            )
          )
      ) !== 1
    )
      throw new Error("PARTNERSHIP_REQUEST_NOT_FOUND");
    const partnershipResult = await tx
      .insert(partnerships)
      .values({ userAId: request.requesterId, userBId: request.recipientId });
    const partnershipId = Number(partnershipResult[0].insertId);
    const requester = participants.get(request.requesterId);
    const recipient = participants.get(request.recipientId);
    const teamResult = await tx.insert(teams).values({
      partnershipId,
      createdById: userId,
      name: boundedTeamName(requester?.name, recipient?.name),
    });
    const teamId = Number(teamResult[0].insertId);
    await tx.insert(teamMembers).values([
      { teamId, userId: request.requesterId, role: "member" },
      { teamId, userId: request.recipientId, role: "owner" },
    ]);
    await notifyLockedUser(
      tx,
      requester,
      "partnership_accepted",
      "Partnership accepted",
      "Your research partner accepted the invitation.",
      "/dashboard"
    );
    return { teamId, partnershipId };
  });
}
export async function rejectPartnership(userId: number, requestId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db
    .update(partnershipRequests)
    .set({ status: "rejected", updatedAt: new Date() })
    .where(
      and(
        eq(partnershipRequests.id, requestId),
        eq(partnershipRequests.recipientId, userId),
        eq(partnershipRequests.status, "pending")
      )
    );
  return { changed: Number(result[0].affectedRows || 0) > 0 };
}
export async function listTeams(
  userId: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  const rows = await db
    .select({ team: teams })
    .from(teamMembers)
    .innerJoin(teams, eq(teamMembers.teamId, teams.id))
    .where(eq(teamMembers.userId, userId))
    .orderBy(desc(teams.createdAt), desc(teams.id))
    .limit(page.limit)
    .offset(page.offset);
  // Generated titles contain historical display names. Do not keep disclosing
  // a retired identity through a surviving teammate's room title.
  return rows.map(row => ({
    ...row.team,
    name: `Research team ${row.team.id}`,
  }));
}
export async function isTeamMember(userId: number, teamId: number) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return Boolean(
    (
      await db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))
        )
        .limit(1)
    )[0]
  );
}
async function teamAccessState(
  db: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number,
  teamId: number
) {
  const members = await db
    .select({
      id: users.id,
      email: users.email,
      consent: users.aiProcessingConsent,
    })
    .from(teamMembers)
    .innerJoin(users, eq(teamMembers.userId, users.id))
    .where(eq(teamMembers.teamId, teamId));
  if (!members.some(row => row.id === userId && row.email))
    throw new Error("TEAM_ACCESS_DENIED");
  const historical = await db
    .select({
      id: users.id,
      email: users.email,
      consent: users.aiProcessingConsent,
    })
    .from(teamConciergeMessages)
    .innerJoin(users, eq(teamConciergeMessages.userId, users.id))
    .where(eq(teamConciergeMessages.teamId, teamId));
  const participants = new Map(
    [...members, ...historical].map(row => [row.id, row])
  );
  for (const id of participants.keys())
    if (id !== userId) await assertNotBlockedWithDb(db, userId, id);
  return {
    allConsented:
      members.length === 2 &&
      members.every(row => row.email) &&
      [...participants.values()].every(row => row.consent),
    memberCount: members.length,
    consentingCount: members.filter(row => row.consent).length,
  };
}
export async function getTeamConsentStatus(userId: number, teamId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return teamAccessState(db, userId, teamId);
}
export async function assertTeamAccess(
  userId: number,
  teamId: number,
  options: { requireConsent?: boolean } = {}
) {
  const status = await getTeamConsentStatus(userId, teamId);
  if (options.requireConsent && status.memberCount !== 2)
    throw new Error("TEAM_TWO_MEMBERS_REQUIRED");
  if (options.requireConsent && !status.allConsented)
    throw new Error("TEAM_AI_CONSENT_REQUIRED");
}
export async function listTeamMessages(
  teamId: number,
  userId?: number,
  options: { limit?: number; offset?: number } = {}
) {
  const page = pageBounds(options, 100);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  if (userId !== undefined) await assertTeamAccess(userId, teamId);
  const rows = await db
    .select({ message: teamConciergeMessages, user: INTERNAL_USER_PROJECTION })
    .from(teamConciergeMessages)
    .innerJoin(users, eq(teamConciergeMessages.userId, users.id))
    .where(eq(teamConciergeMessages.teamId, teamId))
    .orderBy(
      desc(teamConciergeMessages.createdAt),
      desc(teamConciergeMessages.id)
    )
    .limit(page.limit)
    .offset(page.offset);
  return rows.map(row => ({ ...row, user: publicIdentity(row.user) }));
}
export async function listTeamInferenceHistory(
  userId: number,
  teamId: number,
  limit = 8
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  await assertTeamAccess(userId, teamId, { requireConsent: true });
  const page = pageBounds({ limit }, 8);
  const rows = await db
    .select({
      role: teamConciergeMessages.role,
      content: teamConciergeMessages.content,
      userId: teamConciergeMessages.userId,
    })
    .from(teamConciergeMessages)
    .where(eq(teamConciergeMessages.teamId, teamId))
    .orderBy(
      desc(teamConciergeMessages.createdAt),
      desc(teamConciergeMessages.id)
    )
    .limit(page.limit);
  return rows.reverse();
}
export async function addTeamConciergeTurn(
  teamId: number,
  userId: number,
  userText: string,
  assistantText: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(
    async tx => {
      const members = await tx
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId));
      if (!members.some(row => row.userId === userId))
        throw new Error("TEAM_ACCESS_DENIED");
      const history = await tx
        .select({ userId: teamConciergeMessages.userId })
        .from(teamConciergeMessages)
        .where(eq(teamConciergeMessages.teamId, teamId));
      for (const id of [
        ...new Set([...members, ...history].map(row => row.userId)),
      ].sort((a, b) => a - b))
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, id))
          .limit(1)
          .for("update");
      const status = await teamAccessState(tx, userId, teamId);
      if (status.memberCount !== 2)
        throw new Error("TEAM_TWO_MEMBERS_REQUIRED");
      if (!status.allConsented) throw new Error("TEAM_AI_CONSENT_REQUIRED");
      await assertStorageGrowth(
        tx,
        "teamConciergeMessages",
        userId,
        2,
        payloadBytes(userText, assistantText, "user", "assistant")
      );
      await tx.insert(teamConciergeMessages).values([
        { teamId, userId, role: "user", content: userText },
        { teamId, userId, role: "assistant", content: assistantText },
      ]);
    },
    { isolationLevel: "read committed" }
  );
}

export function testerEligibility(
  planTier?: string | null,
  emailVerifiedAt?: Date | null,
  betaInviteId?: number | null
) {
  if (!emailVerifiedAt)
    return { eligible: false, reason: "EMAIL_NOT_VERIFIED" };
  if (!betaInviteId) return { eligible: false, reason: "INVITE_CODE_REQUIRED" };
  return { eligible: true, reason: null };
}
export async function getTesterRegistration(userId: number) {
  const db = await getDb();
  if (!db) return null;
  return (
    (
      await db
        .select()
        .from(testerRegistrations)
        .where(eq(testerRegistrations.userId, userId))
        .limit(1)
    )[0] || null
  );
}
export async function registerTester(
  userId: number,
  input: {
    track: "alpha" | "beta";
    interests: string;
    device: string;
    availability: string;
    consent: boolean;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const user = await getUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  const eligibility = testerEligibility(
    user.planTier,
    user.emailVerifiedAt,
    user.betaInviteId
  );
  if (!eligibility.eligible)
    throw new Error(eligibility.reason || "TESTER_NOT_ELIGIBLE");
  if (!input.consent) throw new Error("TESTER_CONSENT_REQUIRED");
  const existing = await getTesterRegistration(userId);
  if (existing) throw new Error("TESTER_ALREADY_REGISTERED");
  const result = await db
    .insert(testerRegistrations)
    .values({ userId, ...input });
  return {
    id: Number(result[0].insertId),
    status: "waitlist" as const,
    track: input.track,
  };
}
