import { and, eq, gte, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  articles,
  articleReactions,
  articleRevisions,
  betaFeedback,
  conciergeMessages,
  feedback,
  moderationReports,
  notifications,
  paperAnnotations,
  paperAnnotationOperations,
  partnershipRequests,
  productEvents,
  purchases,
  researchNotes,
  savedPapers,
  teamConciergeMessages,
} from "../drizzle/schema";

// Beta infrastructure fair-use safeguards, not paid-plan entitlements. Each
// retained group is finite; no research/history/accounting is automatically
// deleted. Independent groups keep a full research shelf from blocking recovery,
// moderation or billing reconciliation. Existing over-cap data is left intact.
const MiB = 1024 * 1024;
export const STORAGE_POLICY = {
  articles: { records: 2_000, bytes: 16 * MiB, hourly: 120 },
  articleReactions: { records: 10_000, bytes: 2 * MiB, hourly: 600 },
  articleRevisions: { records: 5_000, bytes: 64 * MiB, hourly: 120 },
  savedPapers: { records: 2_000, bytes: 16 * MiB, hourly: 120 },
  researchNotes: { records: 2_000, bytes: 32 * MiB, hourly: 120 },
  paperAnnotations: { records: 20_000, bytes: 16 * MiB, hourly: 240 },
  // Global retained tombstone budget is separate from the unchanged 100k per-paper
  // sequence. Deleting a mark does not release its operation identity allocation.
  paperAnnotationOperations: { records: 100_000, bytes: 16 * MiB, hourly: 240 },
  feedback: { records: 2_000, bytes: 8 * MiB, hourly: 30 },
  betaFeedback: { records: 500, bytes: 2 * MiB, hourly: 20 },
  moderationReports: { records: 500, bytes: 2 * MiB, hourly: 20 },
  productEvents: { records: 5_000, bytes: MiB, hourly: 120 },
  notifications: { records: 5_000, bytes: 4 * MiB, hourly: 120 },
  // User-issued reservations only. Stripe settlement/renewal/refund processing
  // must always be able to append authoritative accounting evidence.
  purchases: { records: 2_000, bytes: 4 * MiB, hourly: 10 },
  partnershipRequests: { records: 2_000, bytes: MiB, hourly: 30 },
  conciergeMessages: { records: 2_000, bytes: 8 * MiB, hourly: 120 },
  teamConciergeMessages: { records: 2_000, bytes: 8 * MiB, hourly: 120 },
} as const;
export type StorageGroup = keyof typeof STORAGE_POLICY;

// Fixed payload columns are included as well as unbounded text. OCTET_LENGTH is
// the stored UTF-8 byte length (not JS UTF-16 units or database character count).
const groups = {
  articles: {
    table: articles,
    owner: articles.authorId,
    id: articles.id,
    time: articles.createdAt,
    text: [
      articles.title,
      articles.abstract,
      articles.body,
      articles.focus,
      articles.tags,
      articles.clientDraftId,
      articles.moderationReason,
    ],
  },
  articleReactions: {
    table: articleReactions,
    owner: articleReactions.userId,
    id: articleReactions.id,
    time: articleReactions.createdAt,
    text: [articleReactions.reactionKey],
  },
  articleRevisions: {
    table: articleRevisions,
    owner: articleRevisions.authorId,
    id: articleRevisions.id,
    time: articleRevisions.createdAt,
    text: [
      articleRevisions.title,
      articleRevisions.abstract,
      articleRevisions.body,
      articleRevisions.focus,
      articleRevisions.tags,
    ],
  },
  savedPapers: {
    table: savedPapers,
    owner: savedPapers.userId,
    id: savedPapers.id,
    time: savedPapers.updatedAt,
    text: [
      savedPapers.source,
      savedPapers.externalId,
      savedPapers.title,
      savedPapers.authors,
      savedPapers.abstract,
      savedPapers.url,
      savedPapers.pdfUrl,
    ],
  },
  researchNotes: {
    table: researchNotes,
    owner: researchNotes.userId,
    id: researchNotes.id,
    time: researchNotes.updatedAt,
    text: [researchNotes.content],
  },
  paperAnnotations: {
    table: paperAnnotations,
    owner: paperAnnotations.userId,
    id: paperAnnotations.id,
    time: paperAnnotations.createdAt,
    text: [
      paperAnnotations.quote,
      paperAnnotations.note,
      paperAnnotations.color,
      paperAnnotations.style,
    ],
  },
  paperAnnotationOperations: {
    table: paperAnnotationOperations,
    owner: paperAnnotationOperations.userId,
    id: paperAnnotationOperations.operationId,
    time: paperAnnotationOperations.createdAt,
    text: [
      paperAnnotationOperations.operationId,
      paperAnnotationOperations.requestFingerprint,
    ],
  },
  feedback: {
    table: feedback,
    owner: feedback.authorId,
    id: feedback.id,
    time: feedback.createdAt,
    text: [feedback.body, feedback.aiReason, feedback.submissionHash],
  },
  betaFeedback: {
    table: betaFeedback,
    owner: betaFeedback.userId,
    id: betaFeedback.id,
    time: betaFeedback.createdAt,
    text: [
      betaFeedback.task,
      betaFeedback.blocker,
      betaFeedback.details,
      betaFeedback.severity,
    ],
  },
  moderationReports: {
    table: moderationReports,
    owner: moderationReports.reporterId,
    id: moderationReports.id,
    time: moderationReports.createdAt,
    text: [
      moderationReports.targetType,
      moderationReports.reason,
      moderationReports.details,
      moderationReports.evidence,
      moderationReports.reviewerNote,
    ],
  },
  productEvents: {
    table: productEvents,
    owner: productEvents.userId,
    id: productEvents.id,
    time: productEvents.createdAt,
    text: [productEvents.name, productEvents.metadata],
  },
  notifications: {
    table: notifications,
    owner: notifications.userId,
    id: notifications.id,
    time: notifications.createdAt,
    text: [
      notifications.type,
      notifications.title,
      notifications.body,
      notifications.href,
    ],
  },
  purchases: {
    table: purchases,
    owner: purchases.userId,
    id: purchases.id,
    time: purchases.createdAt,
    text: [
      purchases.kind,
      purchases.planTier,
      purchases.checkoutIdempotencyKey,
      purchases.stripeSessionId,
      purchases.stripeSubscriptionId,
      purchases.stripeCheckoutUrl,
    ],
  },
  partnershipRequests: {
    table: partnershipRequests,
    owner: partnershipRequests.requesterId,
    id: partnershipRequests.id,
    time: partnershipRequests.createdAt,
    text: [],
  },
  conciergeMessages: {
    table: conciergeMessages,
    owner: conciergeMessages.userId,
    id: conciergeMessages.id,
    time: conciergeMessages.createdAt,
    text: [conciergeMessages.role, conciergeMessages.content],
  },
  teamConciergeMessages: {
    table: teamConciergeMessages,
    owner: teamConciergeMessages.userId,
    id: teamConciergeMessages.id,
    time: teamConciergeMessages.createdAt,
    text: [teamConciergeMessages.role, teamConciergeMessages.content],
  },
};

export function storageError(
  message:
    "STORAGE_LIMIT_REACHED" | "WRITE_RATE_LIMITED" | "STORAGE_CHECK_UNAVAILABLE"
): never {
  throw new TRPCError({
    code:
      message === "WRITE_RATE_LIMITED"
        ? "TOO_MANY_REQUESTS"
        : "PRECONDITION_FAILED",
    message,
  });
}
export function payloadBytes(...values: unknown[]): number {
  let size = 0;
  for (const value of values) {
    if (value == null) continue;
    if (typeof value !== "string") storageError("STORAGE_CHECK_UNAVAILABLE");
    size += Buffer.byteLength(value, "utf8");
    if (!Number.isSafeInteger(size)) storageError("STORAGE_CHECK_UNAVAILABLE");
  }
  return size;
}
export function storageByteProjection(group: StorageGroup) {
  const terms = groups[group].text.map(
    column => sql<number>`coalesce(octet_length(${column}), 0)`
  );
  return terms.length
    ? sql<number>`${sql.join(terms, sql` + `)}`
    : sql<number>`0`;
}
function measuredNumber(value: unknown): number {
  // mysql2 may return SQL arithmetic as a decimal string. Reject null, booleans,
  // fractions, exponents, negative values and overflow rather than treating as 0.
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    storageError("STORAGE_CHECK_UNAVAILABLE");
  return value;
}
export function measuredStorageBytes(value: unknown) {
  return measuredNumber(value);
}

// Callers MUST hold the existing account mutex first, in ascending user-ID order
// for peer operations. Never use snapshot SUM/COUNT after waiting for that lock:
// TiDB REPEATABLE READ snapshots can predate the previous writer's commit. These
// are bounded current/locking reads of scalar lengths/timestamps, never bodies.
// tx is deliberately structural to work with the existing Drizzle transaction.
export async function assertStorageGrowth(
  tx: any,
  group: StorageGroup,
  userId: number,
  records: number,
  bytes: number,
  options: { recentRows?: number; now?: Date } = {}
) {
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !Number.isSafeInteger(records) ||
    records < 0 ||
    !Number.isSafeInteger(bytes) ||
    (records > 0 && bytes < 0)
  )
    storageError("STORAGE_CHECK_UNAVAILABLE");
  // Replay/no-op/decreasing updates cannot consume retained capacity; over-cap
  // legacy rows need not be scanned to permit a strictly non-growing edit.
  if (records === 0 && bytes <= 0) return;
  const policy = STORAGE_POLICY[group],
    definition = groups[group];
  const predicate =
    group === "partnershipRequests"
      ? or(
          eq(partnershipRequests.requesterId, userId),
          eq(partnershipRequests.recipientId, userId)
        )
      : eq(definition.owner, userId);
  try {
    const rows = await tx
      .select({
        storageId: definition.id,
        storageBytes: storageByteProjection(group),
      })
      .from(definition.table)
      .where(predicate)
      .orderBy(definition.id)
      .limit(policy.records + 1)
      .for("update");
    if (!Array.isArray(rows)) storageError("STORAGE_CHECK_UNAVAILABLE");
    if (rows.length + records > policy.records)
      storageError("STORAGE_LIMIT_REACHED");
    let total = 0;
    for (const row of rows) {
      total += measuredNumber(row.storageBytes);
      if (!Number.isSafeInteger(total))
        storageError("STORAGE_CHECK_UNAVAILABLE");
    }
    if (total + bytes > policy.bytes) storageError("STORAGE_LIMIT_REACHED");
    const recentRows = options.recentRows ?? records;
    if (!Number.isSafeInteger(recentRows) || recentRows < 0)
      storageError("STORAGE_CHECK_UNAVAILABLE");
    if (recentRows) {
      const now = options.now ?? new Date();
      if (!Number.isFinite(now.getTime()))
        storageError("STORAGE_CHECK_UNAVAILABLE");
      const recent = await tx
        .select({ storageId: definition.id })
        .from(definition.table)
        .where(
          and(
            predicate,
            gte(definition.time, new Date(now.getTime() - 3_600_000))
          )
        )
        .orderBy(definition.id)
        .limit(policy.hourly + 1)
        .for("update");
      if (!Array.isArray(recent)) storageError("STORAGE_CHECK_UNAVAILABLE");
      if (recent.length + recentRows > policy.hourly)
        storageError("WRITE_RATE_LIMITED");
    }
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    // Never expose SQL/provider/driver details, nor silently accept bad measures.
    storageError("STORAGE_CHECK_UNAVAILABLE");
  }
}

export async function optionalStorageGrowth(
  tx: any,
  group: "notifications" | "productEvents",
  userId: number,
  bytes: number
) {
  try {
    await assertStorageGrowth(tx, group, userId, 1, bytes);
    return true;
  } catch (error) {
    if (
      error instanceof TRPCError &&
      ["STORAGE_LIMIT_REACHED", "WRITE_RATE_LIMITED"].includes(error.message)
    )
      return false;
    throw error;
  }
}
export async function assertCheckoutStorage(
  tx: any,
  userId: number,
  bytes: number
) {
  await assertStorageGrowth(tx, "purchases", userId, 1, bytes);
  // Across ALL kinds, bound unresolved/abandoned attempts. Never delete financial
  // evidence; an existing idempotency key is checked before this guard.
  try {
    const rows = await tx
      .select({ id: purchases.id })
      .from(purchases)
      .where(
        and(eq(purchases.userId, userId), eq(purchases.status, "processing"))
      )
      .orderBy(purchases.id)
      .limit(51)
      .for("update");
    if (!Array.isArray(rows)) storageError("STORAGE_CHECK_UNAVAILABLE");
    if (rows.length >= 50) storageError("STORAGE_LIMIT_REACHED");
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    storageError("STORAGE_CHECK_UNAVAILABLE");
  }
}
