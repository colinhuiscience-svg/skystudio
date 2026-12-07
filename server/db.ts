import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { articles, articleRevisions, betaFeedback, betaInvites, blockedUsers, coinTransactions, conciergeMessages, emailVerificationTokens, feedback, InsertUser, moderationReports, notifications, paperAnnotations, passwordResetTokens, partnershipRequests, partnerships, productEvents, purchases, researchNotes, savedPapers, stripeEvents, teamConciergeMessages, teamMembers, teams, testerRegistrations, users } from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;
type PlanTier = "wisp" | "nebula" | "supernova";
export const PLAN_ALLOWANCES: Record<PlanTier, { monthlyCoins: number; aiCredits: number }> = {
  wisp: { monthlyCoins: 30, aiCredits: 0 },
  nebula: { monthlyCoins: 75, aiCredits: 100 },
  supernova: { monthlyCoins: 150, aiCredits: 300 },
};
export function canPublishWithCoins(coins: number) { return Number.isFinite(coins) && coins >= 1; }
export function canConsumeAiCredit(credits: number) { return Number.isFinite(credits) && credits >= 1; }
export function aiCreditAllowance(planTier?: string | null, premium = false) {
  if (!premium || !planTier || !(planTier in PLAN_ALLOWANCES)) return 0;
  return PLAN_ALLOWANCES[planTier as PlanTier].aiCredits;
}
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try { _db = drizzle(process.env.DATABASE_URL); } catch (error) { console.warn("[Database] Failed to connect:", error); _db = null; }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values: InsertUser = { openId: user.openId, coins: user.coins ?? 10 };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) if (user[field] !== undefined) { values[field] = user[field] ?? null; updateSet[field] = user[field] ?? null; }
  if (user.lastSignedIn !== undefined) { values.lastSignedIn = user.lastSignedIn; updateSet.lastSignedIn = user.lastSignedIn; }
  if (user.role !== undefined) { values.role = user.role; updateSet.role = user.role; }
  else if (user.openId === ENV.ownerOpenId) { values.role = "admin"; updateSet.role = "admin"; }
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb(); if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}
export async function getUserByEmail(email: string) { const db = await getDb(); if (!db) return undefined; return (await db.select().from(users).where(eq(users.email, email)).limit(1))[0]; }

export async function createPasswordResetToken(userId: number, tokenHash: string, expiresAt: Date) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(passwordResetTokens).set({ consumedAt: new Date() }).where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.consumedAt))); await db.insert(passwordResetTokens).values({ userId, tokenHash, expiresAt }); }
export async function getActivePasswordResetToken(tokenHash: string) { const db = await getDb(); if (!db) return undefined; return (await db.select().from(passwordResetTokens).where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.consumedAt))).limit(1))[0]; }
export async function consumePasswordResetToken(tokenId: number, userId: number, passwordHash: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.transaction(async tx => { await tx.update(passwordResetTokens).set({ consumedAt: new Date() }).where(and(eq(passwordResetTokens.id, tokenId), isNull(passwordResetTokens.consumedAt))); await tx.update(users).set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1`, emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }).where(eq(users.id, userId)); }); }
export async function revokeAllSessions(userId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.id, userId)); }
export async function recordEvent(userId: number, name: string, metadata?: Record<string, unknown>) { const db = await getDb(); if (!db) return; await db.insert(productEvents).values({ userId, name, metadata: metadata ? JSON.stringify(metadata) : null }); }
export async function completeOnboarding(userId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ onboardingCompletedAt: new Date() }).where(eq(users.id, userId)); return getUserById(userId); }
export async function listNotifications(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(50); }
export async function markNotificationsRead(userId: number) { const db = await getDb(); if (!db) return; await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, userId), isNull(notifications.readAt))); }
export async function notify(userId: number, type: string, title: string, body: string, href?: string) { const db = await getDb(); if (!db) return; await db.insert(notifications).values({ userId, type, title, body, href: href || null }); }
export async function submitBetaFeedback(userId: number, input: { task: string; blocker: string; severity: "low"|"medium"|"high"|"critical"; details?: string; followUp: boolean }) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const row = await db.insert(betaFeedback).values({ userId, ...input, details: input.details || null }); return Number(row[0].insertId); }
export async function createReport(reporterId: number, input: { targetType: string; targetId: number; reason: string; details?: string; evidence?: string }) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const row = await db.insert(moderationReports).values({ reporterId, ...input, details: input.details || null, evidence: input.evidence || null }); return Number(row[0].insertId); }
export async function blockUser(blockerId: number, blockedId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); if (blockerId === blockedId) throw new Error("CANNOT_BLOCK_SELF"); await db.insert(blockedUsers).values({ blockerId, blockedId }).onDuplicateKeyUpdate({ set: { blockedId } }); }
export async function listReports() { const db = await getDb(); if (!db) return []; return db.select().from(moderationReports).orderBy(desc(moderationReports.createdAt)).limit(100); }
export async function resolveReport(id: number, status: "resolved"|"dismissed", reviewerNote?: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(moderationReports).set({ status, reviewerNote: reviewerNote || null, resolvedAt: new Date() }).where(eq(moderationReports.id, id)); }
export async function createEmailUser(input: { openId: string; email: string; passwordHash: string; name?: string | null; ageConfirmedAt: Date; termsAcceptedAt: Date }) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const result = await db.insert(users).values({ openId: input.openId, email: input.email, passwordHash: input.passwordHash, name: input.name || null, loginMethod: "email", emailVerifiedAt: null, ageConfirmedAt: input.ageConfirmedAt, termsAcceptedAt: input.termsAcceptedAt, coins: 10 }); return Number(result[0].insertId); }
export async function createEmailVerificationToken(userId: number, tokenHash: string, expiresAt: Date) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(emailVerificationTokens).set({ consumedAt: new Date() }).where(and(eq(emailVerificationTokens.userId, userId), isNull(emailVerificationTokens.consumedAt))); const result = await db.insert(emailVerificationTokens).values({ userId, tokenHash, expiresAt }); return Number(result[0].insertId); }
export async function getActiveEmailVerificationToken(tokenHash: string) { const db = await getDb(); if (!db) return undefined; return (await db.select().from(emailVerificationTokens).where(and(eq(emailVerificationTokens.tokenHash, tokenHash), isNull(emailVerificationTokens.consumedAt))).limit(1))[0]; }
export async function markEmailVerified(userId: number, tokenId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.transaction(async tx => { await tx.update(emailVerificationTokens).set({ consumedAt: new Date() }).where(eq(emailVerificationTokens.id, tokenId)); await tx.update(users).set({ emailVerifiedAt: new Date(), lastSignedIn: new Date() }).where(eq(users.id, userId)); }); return getUserById(userId); }
export async function markEmailVerifiedWithoutToken(userId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ emailVerifiedAt: new Date(), lastSignedIn: new Date() }).where(eq(users.id, userId)); return getUserById(userId); }
export async function touchEmailLogin(userId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, userId)); return getUserById(userId); }
export async function getUserBadges(id: number) {
  const db = await getDb(); if (!db) return [] as string[];
  const [user, articleRows, commentRows] = await Promise.all([
    db.select({ donor: users.donor, betaInviteId: users.betaInviteId }).from(users).where(eq(users.id, id)).limit(1),
    db.select({ count: sql<number>`count(*)` }).from(articles).where(and(eq(articles.authorId, id), eq(articles.status, "published"))),
    db.select({ count: sql<number>`count(*)` }).from(feedback).where(and(eq(feedback.authorId, id), eq(feedback.status, "approved"))),
  ]);
  const badges: string[] = [];
  if (Number(articleRows[0]?.count || 0) >= 10) badges.push("10 articles");
  if (Number(commentRows[0]?.count || 0) >= 10) badges.push("10 comments");
  if (user[0]?.donor) badges.push("Heart");
  if (user[0]?.betaInviteId) badges.push("Beta tester");
  return badges;
}
export async function getUserById(id: number) { const db = await getDb(); if (!db) return undefined; const user = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0]; return user ? { ...user, badges: await getUserBadges(id) } : undefined; }

function parseTags(tags: string | null) { try { return tags ? JSON.parse(tags) as string[] : []; } catch { return tags ? tags.split(",").map(tag => tag.trim()).filter(Boolean) : []; } }
function mapArticle(row: any, feedbackCount = 0) {
  return { id: row.article.id, title: row.article.title, excerpt: row.article.abstract || row.article.body.slice(0, 180), body: row.article.body, focus: row.article.focus, tags: parseTags(row.article.tags), author: row.user?.name || "SKY student", initials: (row.user?.name || "SS").split(" ").map((part: string) => part[0]).join("").slice(0, 2).toUpperCase(), authorId: row.article.authorId, authorDecoration: row.user?.profileDecoration || null, authorAccent: row.user?.profileAccent || null, time: row.article.publishedAt || row.article.createdAt, feedback: Number(feedbackCount), score: row.article.status === "published" ? 88 : 0, status: row.article.status };
}

async function getBlockedUserIds(viewerId?: number) {
  if (!viewerId) return new Set<number>();
  const db = await getDb(); if (!db) return new Set<number>();
  const rows = await db.select({ blockedId: blockedUsers.blockedId }).from(blockedUsers).where(eq(blockedUsers.blockerId, viewerId));
  return new Set(rows.map(row => row.blockedId));
}

export async function listPublishedArticles(viewerId?: number) {
  const db = await getDb(); if (!db) return [];
  const rows = await db.select({ article: articles, user: users }).from(articles).innerJoin(users, eq(articles.authorId, users.id)).where(eq(articles.status, "published")).orderBy(desc(articles.publishedAt), desc(articles.createdAt)).limit(200);
  const blockedIds = await getBlockedUserIds(viewerId);
  const visibleRows = rows.filter(row => !blockedIds.has(row.article.authorId));
  const feedbackRows = await db.select({ articleId: feedback.articleId, authorId: feedback.authorId }).from(feedback).where(eq(feedback.status, "approved"));
  const countMap = new Map<number, number>();
  for (const item of feedbackRows) if (!blockedIds.has(item.authorId)) countMap.set(item.articleId, (countMap.get(item.articleId) || 0) + 1);
  const mapped = visibleRows.map(row => mapArticle(row, countMap.get(row.article.id) ?? 0));
  const badgeEntries = await Promise.all([...new Set(mapped.map(item => item.authorId).filter((id): id is number => typeof id === "number"))].map(async id => [id, await getUserBadges(id)] as const));
  const badgesByUser = new Map(badgeEntries);
  return mapped.map(item => ({ ...item, authorBadges: badgesByUser.get(item.authorId || 0) || [] }));
}

export async function getArticleById(id: number, viewerId?: number) {
  const db = await getDb(); if (!db) return undefined;
  const rows = await db.select({ article: articles, user: users }).from(articles).innerJoin(users, eq(articles.authorId, users.id)).where(and(eq(articles.id, id), eq(articles.status, "published"))).limit(1);
  if (!rows[0]) return undefined;
  const blockedIds = await getBlockedUserIds(viewerId);
  if (blockedIds.has(rows[0].article.authorId)) return undefined;
  const feedbackRows = await db.select({ item: feedback, user: users }).from(feedback).innerJoin(users, eq(feedback.authorId, users.id)).where(and(eq(feedback.articleId, id), eq(feedback.status, "approved"))).orderBy(desc(feedback.createdAt)).limit(100);
  const visibleFeedbackRows = feedbackRows.filter(row => !blockedIds.has(row.item.authorId));
  const authorBadges = await getUserBadges(rows[0].article.authorId);
  const feedbackWithBadges = await Promise.all(visibleFeedbackRows.map(async row => ({ id: row.item.id, author: row.user.name || "SKY student", authorDecoration: row.user.profileDecoration || null, authorAccent: row.user.profileAccent || null, authorBadges: await getUserBadges(row.item.authorId), body: row.item.body, aiReason: row.item.aiReason, reward: row.item.rewardAmount })));
  return { ...mapArticle(rows[0], visibleFeedbackRows.length), authorBadges, feedback: feedbackWithBadges };
}

export async function listUserDrafts(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(articles).where(and(eq(articles.authorId, userId), eq(articles.status, "draft"))).orderBy(desc(articles.updatedAt)); }
export async function listUserArticles(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(articles).where(eq(articles.authorId, userId)).orderBy(desc(articles.updatedAt)).limit(200); }
export async function listArticleRevisions(userId: number, articleId: number) { const db = await getDb(); if (!db) return []; return db.select().from(articleRevisions).where(and(eq(articleRevisions.authorId, userId), eq(articleRevisions.articleId, articleId))).orderBy(desc(articleRevisions.createdAt)).limit(20); }
export async function exportArticleMarkdown(userId: number, articleId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const row = (await db.select().from(articles).where(and(eq(articles.id, articleId), eq(articles.authorId, userId))).limit(1))[0]; if (!row) throw new Error("ARTICLE_NOT_FOUND"); const tags = parseTags(row.tags); return `# ${row.title}\n\n**Focus:** ${row.focus}\n\n${row.abstract ? `> ${row.abstract}\n\n` : ""}${row.body}\n\n${tags.length ? `\nTags: ${tags.map(tag => `#${tag}`).join(" ")}\n` : ""}`; }
export async function exportProfile(userId: number) { const [user, articlesOwned, notes, transactions] = await Promise.all([getUserById(userId), listUserArticles(userId), listTransactions(userId), listSavedPapers(userId)]); return { exportedAt: new Date().toISOString(), profile: user ? { id: user.id, name: user.name, email: user.email, focus: user.focus, bio: user.profileBio, planTier: user.planTier, createdAt: user.createdAt } : null, articles: articlesOwned, savedPapers: notes, transactions }; }
export async function deleteAccount(userId: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const ownedArticles = await tx.select({ id: articles.id }).from(articles).where(eq(articles.authorId, userId));
    const ownedArticleIds = ownedArticles.map(row => row.id);
    const ownedTeams = await tx.select({ id: teams.id, partnershipId: teams.partnershipId }).from(teams).innerJoin(teamMembers, eq(teamMembers.teamId, teams.id)).where(eq(teamMembers.userId, userId));
    const ownedTeamIds = [...new Set(ownedTeams.map(row => row.id))];
    const userPartnerships = await tx.select({ id: partnerships.id }).from(partnerships).where(or(eq(partnerships.userAId, userId), eq(partnerships.userBId, userId)));
    const ownedPartnershipIds = [...new Set([...ownedTeams.map(row => row.partnershipId), ...userPartnerships.map(row => row.id)])];
    if (ownedArticleIds.length) {
      await tx.delete(feedback).where(sql`${feedback.articleId} in (${sql.join(ownedArticleIds.map(id => sql`${id}`), sql`, `)})`);
      await tx.delete(articleRevisions).where(sql`${articleRevisions.articleId} in (${sql.join(ownedArticleIds.map(id => sql`${id}`), sql`, `)})`);
    }
    if (ownedTeamIds.length) {
      await tx.delete(teamConciergeMessages).where(sql`${teamConciergeMessages.teamId} in (${sql.join(ownedTeamIds.map(id => sql`${id}`), sql`, `)})`);
      await tx.delete(teamMembers).where(sql`${teamMembers.teamId} in (${sql.join(ownedTeamIds.map(id => sql`${id}`), sql`, `)})`);
      await tx.delete(teams).where(sql`${teams.id} in (${sql.join(ownedTeamIds.map(id => sql`${id}`), sql`, `)})`);
    }
    await tx.delete(teamConciergeMessages).where(eq(teamConciergeMessages.userId, userId));
    await tx.delete(teamMembers).where(eq(teamMembers.userId, userId));
    if (ownedPartnershipIds.length) await tx.delete(partnerships).where(sql`${partnerships.id} in (${sql.join(ownedPartnershipIds.map(id => sql`${id}`), sql`, `)})`);
    await tx.delete(partnershipRequests).where(or(eq(partnershipRequests.requesterId, userId), eq(partnershipRequests.recipientId, userId)));
    await tx.update(betaInvites).set({ usedBy: null, usedAt: null }).where(eq(betaInvites.usedBy, userId));
    await tx.delete(conciergeMessages).where(eq(conciergeMessages.userId, userId));
    await tx.delete(paperAnnotations).where(eq(paperAnnotations.userId, userId));
    await tx.delete(researchNotes).where(eq(researchNotes.userId, userId));
    await tx.delete(savedPapers).where(eq(savedPapers.userId, userId));
    await tx.delete(articleRevisions).where(eq(articleRevisions.authorId, userId));
    await tx.delete(feedback).where(eq(feedback.authorId, userId));
    await tx.delete(moderationReports).where(eq(moderationReports.reporterId, userId));
    await tx.delete(blockedUsers).where(or(eq(blockedUsers.blockerId, userId), eq(blockedUsers.blockedId, userId)));
    await tx.delete(notifications).where(eq(notifications.userId, userId));
    await tx.delete(betaFeedback).where(eq(betaFeedback.userId, userId));
    await tx.delete(productEvents).where(eq(productEvents.userId, userId));
    await tx.delete(coinTransactions).where(eq(coinTransactions.userId, userId));
    await tx.delete(purchases).where(eq(purchases.userId, userId));
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
    await tx.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, userId));
    if (ownedArticleIds.length) await tx.delete(articles).where(sql`${articles.id} in (${sql.join(ownedArticleIds.map(id => sql`${id}`), sql`, `)})`);
    await tx.delete(testerRegistrations).where(eq(testerRegistrations.userId, userId));
    await tx.delete(users).where(eq(users.id, userId));
  });
}

export async function saveDraft(userId: number, input: { id?: number; title: string; abstract?: string; body: string; focus: string; tags: string[] }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const values = { title: input.title || "Untitled research note", abstract: input.abstract || null, body: input.body, focus: input.focus, tags: JSON.stringify(input.tags), status: "draft" as const, updatedAt: new Date() };
  if (input.id) { await db.insert(articleRevisions).values({ articleId: input.id, authorId: userId, title: values.title, abstract: values.abstract, body: values.body, focus: values.focus, tags: values.tags }); await db.update(articles).set({ ...values, autosaveAt: new Date() }).where(and(eq(articles.id, input.id), eq(articles.authorId, userId))); return input.id; }
  const result = await db.insert(articles).values({ ...values, authorId: userId, autosaveAt: new Date() }); const id = Number(result[0].insertId); await db.insert(articleRevisions).values({ articleId: id, authorId: userId, title: values.title, abstract: values.abstract, body: values.body, focus: values.focus, tags: values.tags }); return id;
}

export async function publishArticle(userId: number, input: { id?: number; title: string; abstract?: string; body: string; focus: string; tags: string[] }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const user = (await tx.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    if (!user || !canPublishWithCoins(user.coins)) throw new Error("INSUFFICIENT_COINS");
    const now = new Date(); let articleId = input.id;
    if (articleId) await tx.update(articles).set({ title: input.title, abstract: input.abstract || null, body: input.body, focus: input.focus, tags: JSON.stringify(input.tags), status: "published", publishedAt: now, updatedAt: now }).where(and(eq(articles.id, articleId), eq(articles.authorId, userId)));
    else { const result = await tx.insert(articles).values({ authorId: userId, title: input.title, abstract: input.abstract || null, body: input.body, focus: input.focus, tags: JSON.stringify(input.tags), status: "published", publishedAt: now }); articleId = Number(result[0].insertId); }
    await tx.update(users).set({ coins: sql`${users.coins} - 1` }).where(eq(users.id, userId));
    await tx.insert(coinTransactions).values({ userId, amount: -1, kind: "publish", description: `Published “${input.title}”` });
    return { articleId, coins: user.coins - 1 };
  });
}

export async function addFeedback(userId: number, articleId: number, body: string, review: { approved: boolean; score: number; reason: string }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const row = await tx.insert(feedback).values({ articleId, authorId: userId, body, status: review.approved ? "approved" : "rejected", aiScore: review.score, aiReason: review.reason, rewardAmount: review.approved ? 3 : 0, rewardedAt: review.approved ? new Date() : null });
    if (review.approved) { await tx.update(users).set({ coins: sql`${users.coins} + 3` }).where(eq(users.id, userId)); await tx.insert(coinTransactions).values({ userId, amount: 3, kind: "feedback", description: "Useful feedback approved by the Concierge" }); }
    const current = await tx.select({ coins: users.coins }).from(users).where(eq(users.id, userId)).limit(1);
    return { id: Number(row[0].insertId), status: review.approved ? "approved" : "rejected", reason: review.reason, coins: current[0]?.coins ?? 0 };
  });
}

export async function addPendingFeedback(userId: number, articleId: number, body: string, reason: string) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const row = await db.insert(feedback).values({ articleId, authorId: userId, body, status: "pending", aiReason: reason });
  return { id: Number(row[0].insertId), status: "pending", reason, coins: (await getUserById(userId))?.coins ?? 0 };
}

export async function listConciergeMessages(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(conciergeMessages).where(eq(conciergeMessages.userId, userId)).orderBy(conciergeMessages.createdAt); }
export async function addConciergeTurn(userId: number, userText: string, assistantText: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.insert(conciergeMessages).values([{ userId, role: "user", content: userText }, { userId, role: "assistant", content: assistantText }]); }
function nextMonth() { const date = new Date(); date.setMonth(date.getMonth() + 1); return date; }
export async function consumeAiCredit(userId: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const row = (await tx.select({ aiCredits: users.aiCredits, aiCreditsResetAt: users.aiCreditsResetAt, premium: users.premium, planTier: users.planTier }).from(users).where(eq(users.id, userId)).limit(1))[0];
    if (!row) throw new Error("USER_NOT_FOUND");
    let credits = row.aiCredits;
    let resetAt = row.aiCreditsResetAt;
    if (!resetAt || resetAt <= new Date()) {
      const tier = row.premium && row.planTier !== "free" ? row.planTier as PlanTier : null;
      credits = tier && PLAN_ALLOWANCES[tier] ? PLAN_ALLOWANCES[tier].aiCredits : 0;
      resetAt = nextMonth();
    }
    if (!canConsumeAiCredit(credits)) { await tx.update(users).set({ aiCredits: credits, aiCreditsResetAt: resetAt }).where(eq(users.id, userId)); throw new Error(`AI_CREDITS_EXHAUSTED:${resetAt.toISOString()}`); }
    credits -= 1;
    await tx.update(users).set({ aiCredits: credits, aiCreditsResetAt: resetAt }).where(eq(users.id, userId));
    const monthlyAllowance = aiCreditAllowance(row.planTier, row.premium);
    return { creditsRemaining: credits, resetAt, monthlyAllowance };
  });
}
export async function refundAiCredit(userId: number) { const db = await getDb(); if (!db) return; await db.update(users).set({ aiCredits: sql`${users.aiCredits} + 1` }).where(eq(users.id, userId)); }
export async function savePaper(userId: number, input: { source: "arxiv" | "pubmed"; externalId: string; title: string; authors: string; abstract: string; year: number | null; url: string; pdfUrl: string | null }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  await db.insert(savedPapers).values({ ...input, userId }).onDuplicateKeyUpdate({ set: { title: input.title, authors: input.authors, abstract: input.abstract, year: input.year, url: input.url, pdfUrl: input.pdfUrl, updatedAt: new Date() } });
  return (await db.select().from(savedPapers).where(and(eq(savedPapers.userId, userId), eq(savedPapers.source, input.source), eq(savedPapers.externalId, input.externalId))).limit(1))[0];
}
export async function listSavedPapers(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(savedPapers).where(eq(savedPapers.userId, userId)).orderBy(desc(savedPapers.updatedAt)); }
export async function getSavedPaper(userId: number, paperId: number) { const db = await getDb(); if (!db) return undefined; return (await db.select().from(savedPapers).where(and(eq(savedPapers.id, paperId), eq(savedPapers.userId, userId))).limit(1))[0]; }
export async function listPaperAnnotations(userId: number, paperId: number) { const db = await getDb(); if (!db) return []; return db.select().from(paperAnnotations).where(and(eq(paperAnnotations.userId, userId), eq(paperAnnotations.paperId, paperId))).orderBy(desc(paperAnnotations.createdAt)); }
export async function addPaperAnnotation(userId: number, paperId: number, input: { quote: string; color: "yellow" | "green"; note?: string }) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const paper = await getSavedPaper(userId, paperId); if (!paper) throw new Error("PAPER_NOT_FOUND"); const row = await db.insert(paperAnnotations).values({ userId, paperId, quote: input.quote, color: input.color, note: input.note || null }); return Number(row[0].insertId); }
export async function deletePaperAnnotation(userId: number, annotationId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const result = await db.delete(paperAnnotations).where(and(eq(paperAnnotations.id, annotationId), eq(paperAnnotations.userId, userId))); if (!result[0].affectedRows) throw new Error("ANNOTATION_NOT_FOUND"); return { success: true }; }
export async function getResearchNote(userId: number, paperId: number) { const db = await getDb(); if (!db) return undefined; return (await db.select().from(researchNotes).where(and(eq(researchNotes.userId, userId), eq(researchNotes.paperId, paperId))).limit(1))[0]; }
export async function saveResearchNote(userId: number, paperId: number, content: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const paper = await getSavedPaper(userId, paperId); if (!paper) throw new Error("PAPER_NOT_FOUND"); await db.insert(researchNotes).values({ userId, paperId, content }).onDuplicateKeyUpdate({ set: { content, updatedAt: new Date() } }); return getResearchNote(userId, paperId); }
export async function setAiProcessingConsent(userId: number, consent: boolean) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ aiProcessingConsent: consent }).where(eq(users.id, userId)); return getUserById(userId); }
export async function listTransactions(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(coinTransactions).where(eq(coinTransactions.userId, userId)).orderBy(desc(coinTransactions.createdAt)).limit(30); }
export async function listPurchases(userId: number) { const db = await getDb(); if (!db) return []; return db.select().from(purchases).where(eq(purchases.userId, userId)).orderBy(desc(purchases.createdAt)); }
export async function createPendingPurchase(userId: number, kind: "coin_pack" | "coffee" | "premium" | "donation", amountCents: number, coinAmount: number, stripeSessionId: string, checkoutIdempotencyKey: string, stripeCheckoutUrl: string, planTier?: PlanTier) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const row = await db.insert(purchases).values({ userId, kind, amountCents, coinAmount, planTier: planTier || "free", stripeSessionId, checkoutIdempotencyKey, stripeCheckoutUrl, status: "processing" }).onDuplicateKeyUpdate({ set: { stripeSessionId, stripeCheckoutUrl, updatedAt: new Date() } }); return Number(row[0].insertId); }
export async function recordStripeEvent(eventId: string, type: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); try { await db.insert(stripeEvents).values({ id: eventId, type }); return true; } catch { return false; } }
export async function listStripeEvents() { const db = await getDb(); if (!db) return []; return db.select({ id: stripeEvents.id, type: stripeEvents.type, createdAt: stripeEvents.createdAt }).from(stripeEvents).orderBy(desc(stripeEvents.createdAt)).limit(100); }
export async function clearPremiumBySubscription(subscriptionId: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.update(users).set({ premium: false, planTier: "free", stripeSubscriptionId: null, aiCredits: 0 }).where(eq(users.stripeSubscriptionId, subscriptionId)); await db.update(purchases).set({ status: "cancelled" }).where(eq(purchases.stripeSubscriptionId, subscriptionId)); }
export async function fulfillPremiumRenewal(subscriptionId: string, eventId: string, customerId?: string) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    try { await tx.insert(stripeEvents).values({ id: eventId, type: "invoice.paid" }); } catch { return; }
    const user = (await tx.select({ id: users.id, planTier: users.planTier }).from(users).where(or(eq(users.stripeSubscriptionId, subscriptionId), customerId ? eq(users.stripeCustomerId, customerId) : eq(users.stripeSubscriptionId, subscriptionId))).limit(1))[0];
    if (!user) return;
    const tier = (user.planTier === "wisp" || user.planTier === "nebula" || user.planTier === "supernova") ? user.planTier : "nebula";
    const allowance = PLAN_ALLOWANCES[tier]; const resetAt = new Date(); resetAt.setMonth(resetAt.getMonth() + 1);
    await tx.update(users).set({ premium: true, planTier: tier, stripeSubscriptionId: subscriptionId, stripeCustomerId: customerId || undefined, coins: sql`${users.coins} + ${allowance.monthlyCoins}`, aiCredits: allowance.aiCredits, aiCreditsResetAt: resetAt }).where(eq(users.id, user.id));
    await tx.insert(coinTransactions).values({ userId: user.id, amount: allowance.monthlyCoins, kind: "premium_renewal", description: `${tier} monthly coins` });
  });
}
export async function fulfillPurchase(sessionId: string, eventId: string, type: "coin_pack" | "coffee" | "premium" | "donation", userId: number, coins: number, subscriptionId?: string, customerId?: string, amountCents = 0, planTier?: PlanTier, aiCredits = 0) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const alreadyHandled = (await tx.select({ id: stripeEvents.id }).from(stripeEvents).where(eq(stripeEvents.id, eventId)).limit(1))[0];
    if (alreadyHandled) return;
    try { await tx.insert(stripeEvents).values({ id: eventId, type: "checkout.session.completed" }); } catch { return; }
    const purchase = (await tx.select().from(purchases).where(eq(purchases.stripeSessionId, sessionId)).limit(1))[0];
    if (purchase?.status === "succeeded") return;
    if (purchase) await tx.update(purchases).set({ status: "succeeded", planTier: planTier || purchase.planTier || "free", stripeSubscriptionId: subscriptionId || null }).where(eq(purchases.id, purchase.id));
    else await tx.insert(purchases).values({ userId, kind: type, planTier: planTier || "free", amountCents, coinAmount: coins, stripeSessionId: sessionId, stripeSubscriptionId: subscriptionId || null, status: "succeeded" });
    if (type === "coin_pack" && coins > 0) { await tx.update(users).set({ coins: sql`${users.coins} + ${coins}` }).where(eq(users.id, userId)); await tx.insert(coinTransactions).values({ userId, amount: coins, kind: "purchase", description: `Purchased ${coins} coins` }); }
    if (type === "premium") { const tier = planTier || "nebula"; const allowance = PLAN_ALLOWANCES[tier]; const resetAt = new Date(); resetAt.setMonth(resetAt.getMonth() + 1); await tx.update(users).set({ premium: true, planTier: tier, stripeSubscriptionId: subscriptionId || null, stripeCustomerId: customerId || null, coins: sql`${users.coins} + ${allowance.monthlyCoins}`, aiCredits: aiCredits || allowance.aiCredits, aiCreditsResetAt: resetAt }).where(eq(users.id, userId)); await tx.insert(coinTransactions).values({ userId, amount: allowance.monthlyCoins, kind: "premium", description: `${tier} monthly coins` }); }
    else if (type === "donation") await tx.update(users).set({ donor: true, stripeCustomerId: customerId || undefined }).where(eq(users.id, userId));
    else if (customerId) await tx.update(users).set({ stripeCustomerId: customerId }).where(eq(users.id, userId));
  });
}
const PROFILE_DECORATIONS = new Set(["cloud", "constellation", "orbit"]);
const PROFILE_ACCENTS = new Set(["sky", "mint", "gold"]);
export async function updateProfile(userId: number, input: { name?: string; profileBio?: string; notificationsEnabled?: boolean; aiProcessingConsent?: boolean; focus?: string; focusValidated?: boolean; focusValidationNote?: string; profileDecoration?: string | null; profileAccent?: string | null }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const user = await getUserById(userId); if (!user) throw new Error("USER_NOT_FOUND");
  if (input.profileDecoration !== undefined || input.profileAccent !== undefined) {
    if (!user.premium || user.planTier !== "supernova") throw new Error("PROFILE_CUSTOMIZATION_PLAN_REQUIRED");
    if (input.profileDecoration !== undefined && input.profileDecoration !== null && !PROFILE_DECORATIONS.has(input.profileDecoration)) throw new Error("PROFILE_DECORATION_INVALID");
    if (input.profileAccent !== undefined && input.profileAccent !== null && !PROFILE_ACCENTS.has(input.profileAccent)) throw new Error("PROFILE_ACCENT_INVALID");
  }
  await db.update(users).set(input).where(eq(users.id, userId)); return getUserById(userId);
}

const PARTNERSHIP_LIMITS = { free: 3, wisp: 10, nebula: 20, supernova: Infinity } as const;
export function partnershipLimit(planTier?: string | null) { return PARTNERSHIP_LIMITS[(planTier || "free") as keyof typeof PARTNERSHIP_LIMITS] ?? 3; }
export async function partnershipUsage(userId: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const [active, pendingSent, pendingReceived] = await Promise.all([
    db.select({ id: partnerships.id }).from(partnerships).where(or(eq(partnerships.userAId, userId), eq(partnerships.userBId, userId))),
    db.select({ id: partnershipRequests.id }).from(partnershipRequests).where(and(eq(partnershipRequests.requesterId, userId), eq(partnershipRequests.status, "pending"))),
    db.select({ id: partnershipRequests.id }).from(partnershipRequests).where(and(eq(partnershipRequests.recipientId, userId), eq(partnershipRequests.status, "pending"))),
  ]);
  return { active: active.length, pending: pendingSent.length + pendingReceived.length };
}
export async function requestPartnership(requesterId: number, recipientId: number, articleId?: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  if (requesterId === recipientId) throw new Error("PARTNERSHIP_SELF_REQUEST");
  const requester = await getUserById(requesterId); if (!requester) throw new Error("USER_NOT_FOUND");
  const usage = await partnershipUsage(requesterId); if (usage.active + usage.pending >= partnershipLimit(requester.planTier)) throw new Error("PARTNERSHIP_LIMIT_REACHED");
  const existing = (await db.select({ id: partnerships.id }).from(partnerships).where(or(and(eq(partnerships.userAId, requesterId), eq(partnerships.userBId, recipientId)), and(eq(partnerships.userAId, recipientId), eq(partnerships.userBId, requesterId)))).limit(1))[0];
  if (existing) throw new Error("PARTNERSHIP_EXISTS");
  const pending = (await db.select({ id: partnershipRequests.id }).from(partnershipRequests).where(and(eq(partnershipRequests.requesterId, requesterId), eq(partnershipRequests.recipientId, recipientId), eq(partnershipRequests.status, "pending"))).limit(1))[0];
  if (pending) throw new Error("PARTNERSHIP_REQUEST_EXISTS");
  const result = await db.insert(partnershipRequests).values({ requesterId, recipientId, articleId: articleId || null });
  await notify(recipientId, "partnership_request", "New partnership request", "A SKY student invited you to build a research team.", "/dashboard");
  return { id: Number(result[0].insertId) };
}
export async function listPartnershipRequests(userId: number) {
  const db = await getDb(); if (!db) return [];
  const received = await db.select({ request: partnershipRequests, requester: users }).from(partnershipRequests).innerJoin(users, eq(partnershipRequests.requesterId, users.id)).where(and(eq(partnershipRequests.recipientId, userId), eq(partnershipRequests.status, "pending"))).orderBy(desc(partnershipRequests.createdAt));
  return received.map(row => ({ ...row.request, requesterName: row.requester.name || "SKY student" }));
}
export async function listSentPartnershipRequests(userId: number) {
  const db = await getDb(); if (!db) return [];
  const sent = await db.select({ request: partnershipRequests, recipient: users }).from(partnershipRequests).innerJoin(users, eq(partnershipRequests.recipientId, users.id)).where(and(eq(partnershipRequests.requesterId, userId), eq(partnershipRequests.status, "pending"))).orderBy(desc(partnershipRequests.createdAt));
  return sent.map(row => ({ ...row.request, recipientName: row.recipient.name || "SKY student" }));
}
export async function cancelPartnershipRequest(userId: number, requestId: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const result = await db.update(partnershipRequests).set({ status: "rejected", updatedAt: new Date() }).where(and(eq(partnershipRequests.id, requestId), eq(partnershipRequests.requesterId, userId), eq(partnershipRequests.status, "pending")));
  return { changed: Number(result[0].affectedRows || 0) > 0 };
}
export async function acceptPartnership(userId: number, requestId: number) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const recipient = await getUserById(userId);
  const recipientUsage = await partnershipUsage(userId);
  if (recipientUsage.active >= partnershipLimit(recipient?.planTier)) throw new Error("PARTNERSHIP_LIMIT_REACHED");
  return db.transaction(async tx => {
    const request = (await tx.select().from(partnershipRequests).where(and(eq(partnershipRequests.id, requestId), eq(partnershipRequests.recipientId, userId), eq(partnershipRequests.status, "pending"))).limit(1))[0];
    if (!request) throw new Error("PARTNERSHIP_REQUEST_NOT_FOUND");
    const partnershipResult = await tx.insert(partnerships).values({ userAId: request.requesterId, userBId: request.recipientId });
    const partnershipId = Number(partnershipResult[0].insertId);
    const requester = (await tx.select({ name: users.name }).from(users).where(eq(users.id, request.requesterId)).limit(1))[0];
    const recipient = (await tx.select({ name: users.name }).from(users).where(eq(users.id, request.recipientId)).limit(1))[0];
    const teamResult = await tx.insert(teams).values({ partnershipId, createdById: userId, name: `${requester?.name || "Researcher"} + ${recipient?.name || "Researcher"}` });
    const teamId = Number(teamResult[0].insertId);
    await tx.insert(teamMembers).values([{ teamId, userId: request.requesterId, role: "member" }, { teamId, userId: request.recipientId, role: "owner" }]);
    await tx.update(partnershipRequests).set({ status: "accepted", updatedAt: new Date() }).where(eq(partnershipRequests.id, requestId));
    await notify(request.requesterId, "partnership_accepted", "Partnership accepted", "Your research partner accepted the invitation.", "/dashboard");
    return { teamId, partnershipId };
  });
}
export async function rejectPartnership(userId: number, requestId: number) { const db = await getDb(); if (!db) throw new Error("Database is not available"); const result = await db.update(partnershipRequests).set({ status: "rejected", updatedAt: new Date() }).where(and(eq(partnershipRequests.id, requestId), eq(partnershipRequests.recipientId, userId), eq(partnershipRequests.status, "pending"))); return { changed: Number(result[0].affectedRows || 0) > 0 }; }
export async function listTeams(userId: number) { const db = await getDb(); if (!db) return []; const rows = await db.select({ team: teams }).from(teamMembers).innerJoin(teams, eq(teamMembers.teamId, teams.id)).where(eq(teamMembers.userId, userId)).orderBy(desc(teams.createdAt)); return rows.map(row => row.team); }
export async function isTeamMember(userId: number, teamId: number) { const db = await getDb(); if (!db) return false; return Boolean((await db.select({ id: teamMembers.id }).from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId))).limit(1))[0]); }
export async function listTeamMessages(teamId: number) { const db = await getDb(); if (!db) return []; return db.select({ message: teamConciergeMessages, user: users }).from(teamConciergeMessages).innerJoin(users, eq(teamConciergeMessages.userId, users.id)).where(eq(teamConciergeMessages.teamId, teamId)).orderBy(teamConciergeMessages.createdAt); }
export async function addTeamConciergeTurn(teamId: number, userId: number, userText: string, assistantText: string) { const db = await getDb(); if (!db) throw new Error("Database is not available"); await db.insert(teamConciergeMessages).values([{ teamId, userId, role: "user", content: userText }, { teamId, userId, role: "assistant", content: assistantText }]); }

export function testerEligibility(planTier?: string | null, emailVerifiedAt?: Date | null, betaInviteId?: number | null) {
  if (!emailVerifiedAt) return { eligible: false, reason: "EMAIL_NOT_VERIFIED" };
  if (!betaInviteId) return { eligible: false, reason: "INVITE_CODE_REQUIRED" };
  return { eligible: true, reason: null };
}
export async function getTesterRegistration(userId: number) {
  const db = await getDb(); if (!db) return null;
  return (await db.select().from(testerRegistrations).where(eq(testerRegistrations.userId, userId)).limit(1))[0] || null;
}
export async function registerTester(userId: number, input: { track: "alpha" | "beta"; interests: string; device: string; availability: string; consent: boolean }) {
  const db = await getDb(); if (!db) throw new Error("Database is not available");
  const user = await getUserById(userId); if (!user) throw new Error("USER_NOT_FOUND");
  const eligibility = testerEligibility(user.planTier, user.emailVerifiedAt, user.betaInviteId);
  if (!eligibility.eligible) throw new Error(eligibility.reason || "TESTER_NOT_ELIGIBLE");
  if (!input.consent) throw new Error("TESTER_CONSENT_REQUIRED");
  const existing = await getTesterRegistration(userId); if (existing) throw new Error("TESTER_ALREADY_REGISTERED");
  const result = await db.insert(testerRegistrations).values({ userId, ...input });
  return { id: Number(result[0].insertId), status: "waitlist" as const, track: input.track };
}
