import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  storageBudgetGlobals,
  withStorageBudgetQueries,
  clearStorageTestEnvironment,
} from "./storage-budget-compat";
import {
  expression,
  tagged,
  makeDb,
  reset,
  schema,
  state,
} from "./db-beta-mock";
vi.mock("../drizzle/schema", () => ({
  ...schema,
  paperAnnotationOperations: new Proxy(
    { $name: "paperAnnotationOperations" },
    {
      get: (target, key: string) =>
        key === "$name"
          ? target.$name
          : { table: "paperAnnotationOperations", key },
    }
  ),
}));
vi.mock("drizzle-orm", () => ({
  eq: (...a: any[]) => expression("eq", ...a),
  and: (...a: any[]) => expression("and", ...a),
  or: (...a: any[]) => expression("or", ...a),
  gte: (...a: any[]) => expression("gte", ...a),
  gt: (...a: any[]) => expression("gt", ...a),
  isNull: (...a: any[]) => expression("isNull", ...a),
  desc: (a: any) => a,
  sql: tagged,
}));
vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() =>
    withStorageBudgetQueries(
      makeExtendedDb(state),
      () => state.rows,
      () => state.operations
    )
  ),
}));
vi.mock("mysql2/promise", () => ({
  createPool: vi.fn(() => ({ testPool: true })),
}));
import {
  loadIntegratedSource,
  makeExtendedDb,
} from "./tests-integration-fix-runtime.mjs";
import { createPool as mockedCreatePool } from "mysql2/promise";
import { drizzle as mockedDrizzle } from "drizzle-orm/mysql2";
import * as mockedSchema from "../drizzle/schema";
// Only the VM process has a synthetic DSN; real getDb and transaction bodies
// run unchanged against the mocked driver. The host environment stays empty.
const storageGlobals = {
  ...mockedSchema,
  ...Object.fromEntries(
    [
      "eq",
      "and",
      "or",
      "gte",
      "gt",
      "isNull",
      "inArray",
      "notInArray",
      "like",
    ].map(op => [op, (...args: unknown[]) => expression(op, ...args)])
  ),
  desc: (column: unknown) => expression("desc", column),
  sql: tagged,
  ENV: {},
  drizzle: mockedDrizzle,
  createPool: mockedCreatePool,
};
const db: typeof import("./db") = loadIntegratedSource(
  "./db.ts",
  { ...storageGlobals, ...storageBudgetGlobals(storageGlobals) },
  { DATABASE_URL: "mysql://mock-only.invalid/test" }
);
import { createPool } from "mysql2/promise";
const draft = {
  id: 7,
  title: "Work",
  body: "Research",
  focus: "Science",
  tags: [],
};
const testHash = "synthetic-test-hash";
function user(id = 1, coins = 1) {
  return {
    id,
    name: "Student",
    email: `student${id}@example.invalid`,
    openId: `test-${id}`,
    coins,
    focus: "Science",
    aiCredits: 1,
    sessionVersion: 2,
    planTier: "free",
    premium: false,
    emailVerifiedAt: null,
    aiProcessingConsent: true,
  };
}
beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  reset();
  state.rows.paperAnnotationOperations = [];
  expect(process.env.DATABASE_URL).toBe("");
  state.rows.users.push(user());
  state.rows.articles.push({
    ...draft,
    tags: "[]",
    authorId: 1,
    status: "draft",
    moderationHidden: false,
  });
});
describe("beta DB integrity (mocked; never opens a database)", () => {
  it("creates a bounded pool with expiring idle connections", async () => {
    await db.getDb();
    expect(createPool).toHaveBeenCalled();
    const config = vi.mocked(createPool).mock.calls[0]?.[0] as any;
    expect(config.maxIdle).toBeLessThan(config.connectionLimit);
    expect(config.idleTimeout).toBe(240000);
  });
  it("denies saving another owner draft before creating a revision", async () => {
    state.rows.users.push(user(2));
    await expect(db.saveDraft(2, draft)).rejects.toThrow("ARTICLE_NOT_FOUND");
    expect(state.rows.articleRevisions).toHaveLength(0);
    expect(state.rows.articles[0].authorId).toBe(1);
  });
  it("never demotes a published article during stale autosave", async () => {
    state.rows.articles[0].status = "published";
    await expect(db.saveDraft(1, draft)).rejects.toThrow(
      "ARTICLE_ALREADY_PUBLISHED"
    );
    expect(state.rows.articles[0].status).toBe("published");
    expect(state.rows.articleRevisions).toHaveLength(0);
  });
  it("publishes the same draft exactly once even with concurrent retries", async () => {
    const results = await Promise.all([
      db.publishArticle(1, draft),
      db.publishArticle(1, draft),
    ]);
    expect(results.map(r => r.articleId)).toEqual([7, 7]);
    expect(state.rows.users[0].coins).toBe(0);
    expect(state.rows.coinTransactions).toHaveLength(1);
    expect(
      state.operations.filter(o => o.kind === "lock").map(o => o.table)
    ).toContain("articles");
  });
  it("denies another owner publication without charging coins", async () => {
    state.rows.users.push(user(2));
    await expect(db.publishArticle(2, draft)).rejects.toThrow(
      "ARTICLE_NOT_FOUND"
    );
    expect(state.rows.users[1].coins).toBe(1);
    expect(state.rows.coinTransactions).toHaveLength(0);
  });
  it("checks conditional debit affectedRows and rolls back publication", async () => {
    state.affectedOverride = 0;
    await expect(db.publishArticle(1, draft)).rejects.toThrow();
    expect(state.rows.articles[0].status).toBe("draft");
    expect(state.rows.users[0].coins).toBe(1);
    expect(state.rows.coinTransactions).toHaveLength(0);
  });
  it.each(["expired", "wrong-user", "consumed"])(
    "rejects %s reset token without changing password or verification",
    async kind => {
      state.rows.passwordResetTokens.push({
        id: 5,
        userId: kind === "wrong-user" ? 2 : 1,
        expiresAt: new Date(Date.now() + (kind === "expired" ? -1000 : 60000)),
        consumedAt: kind === "consumed" ? new Date() : null,
      });
      await expect(
        db.consumePasswordResetToken(5, 1, testHash)
      ).rejects.toThrow();
      expect(state.rows.users[0].passwordHash).toBeUndefined();
      expect(state.rows.users[0].emailVerifiedAt).toBeNull();
    }
  );
  it("consumes reset once, invalidates sessions, and does not verify email", async () => {
    state.rows.passwordResetTokens.push({
      id: 5,
      userId: 1,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    await db.consumePasswordResetToken(5, 1, testHash);
    await expect(
      db.consumePasswordResetToken(5, 1, testHash)
    ).rejects.toThrow();
    expect(state.rows.users[0].sessionVersion).toBe(3);
    expect(state.rows.users[0].emailVerifiedAt).toBeNull();
  });
  it("requires a valid bound verification link and consumes it once", async () => {
    state.rows.emailVerificationTokens.push({
      id: 8,
      userId: 2,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    await expect(db.markEmailVerified(1, 8)).rejects.toThrow();
    state.rows.emailVerificationTokens[0].userId = 1;
    await db.markEmailVerified(1, 8);
    await expect(db.markEmailVerified(1, 8)).rejects.toThrow();
    expect(state.rows.users[0].emailVerifiedAt).toBeInstanceOf(Date);
  });
  it("refuses silent verification without a link", async () => {
    await expect(db.markEmailVerifiedWithoutToken(1)).rejects.toThrow();
    expect(state.rows.users[0].emailVerifiedAt).toBeNull();
  });
  it("self projection allows own display/consent/credits but never secrets or future internals", () => {
    const safe = db.safeSelfUser({
      ...user(),
      passwordHash: testHash,
      stripeCustomerId: "synthetic-billing",
      sessionVersion: 4,
      newSecret: "internal",
    } as any);
    expect(safe).toMatchObject({
      id: 1,
      email: "student1@example.invalid",
      coins: 1,
    });
    for (const key of [
      "passwordHash",
      "openId",
      "stripeCustomerId",
      "sessionVersion",
      "newSecret",
    ])
      expect(safe).not.toHaveProperty(key);
  });
  it("team message projection never exposes private author fields", async () => {
    state.rows.users[0].passwordHash = testHash;
    state.rows.teamConciergeMessages.push({
      id: 1,
      userId: 1,
      teamId: 3,
      content: "Own work",
      role: "user",
    });
    const rows = await db.listTeamMessages(3);
    expect(rows[0].user).toMatchObject({ id: 1, name: "Student" });
    expect(rows[0].user).not.toHaveProperty("passwordHash");
    expect(rows[0].user).not.toHaveProperty("email");
  });
  it("rejects arbitrary event names and text-bearing metadata", async () => {
    await expect(
      db.recordEvent(1, "user_custom", { text: "private" })
    ).rejects.toThrow();
    await expect(
      db.recordEvent(1, "onboarding_completed", { text: "private" })
    ).rejects.toThrow();
    expect(state.rows.productEvents).toHaveLength(0);
  });
  it("consent records its durable version and timestamp", async () => {
    await db.setAiProcessingConsent(1, true);
    expect(state.rows.users[0].aiConsentVersion).toBeTruthy();
    expect(state.rows.users[0].aiConsentAt).toBeInstanceOf(Date);
  });
  it("export labels all owner scoped records correctly without caps or billing internals", async () => {
    state.rows.researchNotes.push(
      { id: 1, userId: 1, content: "notes" },
      { id: 2, userId: 2, content: "other" }
    );
    state.rows.savedPapers.push({ id: 1, userId: 1, title: "Paper" });
    state.rows.coinTransactions = Array.from({ length: 35 }, (_, i) => ({
      id: i,
      userId: 1,
      amount: 1,
    }));
    state.rows.purchases.push({
      id: 1,
      userId: 1,
      amountCents: 200,
      stripeSessionId: "synthetic-only",
    });
    const data = await db.exportProfile(1);
    expect(data.savedPapers[0].title).toBe("Paper");
    expect(data.transactions).toHaveLength(35);
    expect(data.notes).toHaveLength(1);
    expect(data.annotations).toEqual([]);
    expect(data.revisions).toEqual([]);
    expect(data.purchases[0]).not.toHaveProperty("stripeSessionId");
    expect(data.retentionNote).toBeTruthy();
  });
  it("retirement preserves collaborator content, finances and consumed invite tombstone", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    state.rows.feedback.push({
      id: 9,
      articleId: 7,
      authorId: 2,
      body: "partner contribution",
    });
    state.rows.teamMembers.push(
      { id: 1, userId: 1, teamId: 3 },
      { id: 2, userId: 2, teamId: 3 }
    );
    state.rows.teams.push({ id: 3, partnershipId: 4, createdById: 1 });
    state.rows.partnerships.push({ id: 4, userAId: 1, userBId: 2 });
    state.rows.teamConciergeMessages.push({
      id: 1,
      teamId: 3,
      userId: 2,
      content: "partner work",
    });
    state.rows.betaInvites.push({ id: 1, usedBy: 1, usedAt: new Date() });
    state.rows.coinTransactions.push({ id: 1, userId: 1, amount: -1 });
    await db.deleteAccount(1);
    expect(state.rows.users[0]).toMatchObject({
      name: "Deleted student",
      email: null,
      passwordHash: null,
      sessionVersion: 3,
    });
    expect(state.rows.feedback).toHaveLength(1);
    expect(state.rows.teamConciergeMessages).toHaveLength(1);
    expect(state.rows.teams).toHaveLength(1);
    expect(state.rows.betaInvites[0].usedBy).toBe(1);
    expect(state.rows.betaInvites[0].usedAt).toBeTruthy();
    expect(state.rows.coinTransactions).toHaveLength(1);
  });
  it("client-key retries create one draft and inconsistent ID/key cannot change another draft", async () => {
    const input = { ...draft, id: undefined, clientDraftId: "client-key-1" };
    const [a, b] = await Promise.all([
      db.saveDraft(1, input),
      db.saveDraft(1, input),
    ]);
    expect(a).toBe(b);
    expect(state.rows.articles).toHaveLength(2);
    await expect(
      db.saveDraft(1, { ...draft, clientDraftId: "client-key-1" })
    ).rejects.toThrow("DRAFT_KEY_MISMATCH");
  });
  it("lost direct publish response retries using client key charge once", async () => {
    const input = { ...draft, id: undefined, clientDraftId: "publish-key-1" };
    const [a, b] = await Promise.all([
      db.publishArticle(1, input),
      db.publishArticle(1, input),
    ]);
    expect(a.articleId).toBe(b.articleId);
    expect(state.rows.coinTransactions).toHaveLength(1);
  });
  it("concurrent different publications cannot overspend one coin", async () => {
    state.rows.articles.push({ ...state.rows.articles[0], id: 8 });
    const result = await Promise.allSettled([
      db.publishArticle(1, draft),
      db.publishArticle(1, { ...draft, id: 8 }),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(state.rows.users[0].coins).toBe(0);
  });
  it("concurrent AI reservations do not overspend a credit", async () => {
    Object.assign(state.rows.users[0], {
      premium: true,
      planTier: "nebula",
      aiCreditsResetAt: new Date(Date.now() + 60000),
    });
    const result = await Promise.allSettled([
      db.consumeAiCredit(1),
      db.consumeAiCredit(1),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(state.rows.users[0].aiCredits).toBe(0);
  });
  it("beta signup requires an unused invite and atomically creates unverified account", async () => {
    const input = {
      openId: "test-new",
      email: "new@example.invalid",
      passwordHash: testHash,
      ageConfirmedAt: new Date(),
      termsAcceptedAt: new Date(),
    };
    await expect(db.createEmailUserWithInvite(input)).rejects.toThrow(
      "INVITE_CODE_REQUIRED"
    );
    state.rows.betaInvites.push({
      id: 6,
      codeHash: "synthetic-invite-hash",
      usedBy: null,
      usedAt: null,
    });
    const id = await db.createEmailUserWithInvite(
      input,
      "synthetic-invite-hash"
    );
    expect(typeof id).toBe("number");
    expect(state.rows.users.find(r => r.id === id)).toMatchObject({
      emailVerifiedAt: null,
      betaInviteId: 6,
      premium: true,
      planTier: "supernova",
      aiCredits: 300,
    });
    expect(state.rows.betaInvites[0].usedBy).toBe(id);
    await expect(
      db.createEmailUserWithInvite(
        { ...input, email: "second@example.invalid", openId: "test-second" },
        "synthetic-invite-hash"
      )
    ).rejects.toThrow("BETA_CODE_INVALID_OR_USED");
  });
  it("invite binding affectedRows failure rolls back new account", async () => {
    state.rows.betaInvites.push({
      id: 6,
      codeHash: "synthetic-invite-hash",
      usedBy: null,
      usedAt: null,
    });
    state.affectedOverride = 0;
    await expect(
      db.createEmailUserWithInvite(
        {
          openId: "test-new",
          email: "new@example.invalid",
          passwordHash: testHash,
          ageConfirmedAt: new Date(),
          termsAcceptedAt: new Date(),
        },
        "synthetic-invite-hash"
      )
    ).rejects.toThrow();
    expect(state.rows.users).toHaveLength(1);
    expect(state.rows.betaInvites[0].usedBy).toBeNull();
  });
  it("existing verified account and consumed invite are never modified by signup", async () => {
    state.rows.users[0].emailVerifiedAt = new Date();
    state.rows.platformSettings.push({ key: "release_phase", value: "public" });
    const snapshot = structuredClone(state.rows.users[0]);
    await expect(
      db.createEmailUserWithInvite({
        openId: "new-id",
        email: " STUDENT1@example.invalid ",
        passwordHash: testHash,
        ageConfirmedAt: new Date(),
        termsAcceptedAt: new Date(),
      })
    ).rejects.toThrow("EMAIL_ALREADY_REGISTERED");
    expect(state.rows.users[0]).toEqual(snapshot);
  });
  it("public phase signup without invite does not invent beta entitlement", async () => {
    state.rows.platformSettings.push({ key: "release_phase", value: "public" });
    const id = await db.createEmailUserWithInvite({
      openId: "public-new",
      email: "public@example.invalid",
      passwordHash: testHash,
      ageConfirmedAt: new Date(),
      termsAcceptedAt: new Date(),
    });
    const created = state.rows.users.find(r => r.id === id);
    expect(created.betaInviteId).toBeNull();
    expect(created.premium).not.toBe(true);
    expect(created.emailVerifiedAt).toBeNull();
  });
  it("no-contact works in either direction and suppresses request notifications", async () => {
    state.rows.users.push(user(2));
    state.rows.blockedUsers.push({ id: 1, blockerId: 2, blockedId: 1 });
    await expect(db.requestPartnership(1, 2)).rejects.toThrow(
      "NO_CONTACT_RESTRICTED"
    );
    await expect(db.assertNotBlocked(2, 1)).rejects.toThrow(
      "NO_CONTACT_RESTRICTED"
    );
    expect(state.rows.partnershipRequests).toHaveLength(0);
    expect(state.rows.notifications).toHaveLength(0);
  });
  it("reverse duplicate partnership requests serialize to one pending request", async () => {
    state.rows.users.push(user(2));
    const result = await Promise.allSettled([
      db.requestPartnership(1, 2),
      db.requestPartnership(2, 1),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(state.rows.partnershipRequests).toHaveLength(1);
    expect(state.rows.notifications).toHaveLength(1);
  });
  it("concurrent requests respect the free account reserved partnership limit", async () => {
    for (const id of [2, 3, 4, 5]) state.rows.users.push(user(id));
    state.rows.partnerships.push(
      { id: 1, userAId: 1, userBId: 4 },
      { id: 2, userAId: 1, userBId: 5 }
    );
    // A partnership occupies capacity only while both original members stay active.
    state.rows.teams.push(
      { id: 10, partnershipId: 1 },
      { id: 11, partnershipId: 2 }
    );
    state.rows.teamMembers.push(
      { id: 10, teamId: 10, userId: 1 },
      { id: 11, teamId: 10, userId: 4 },
      { id: 12, teamId: 11, userId: 1 },
      { id: 13, teamId: 11, userId: 5 }
    );
    const result = await Promise.allSettled([
      db.requestPartnership(1, 2),
      db.requestPartnership(1, 3),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(state.rows.partnershipRequests).toHaveLength(1);
  });
  it("blocked acceptance creates no team and no notification", async () => {
    state.rows.users.push(user(2));
    state.rows.partnershipRequests.push({
      id: 1,
      requesterId: 1,
      recipientId: 2,
      status: "pending",
    });
    state.rows.blockedUsers.push({ id: 1, blockerId: 1, blockedId: 2 });
    await expect(db.acceptPartnership(2, 1)).rejects.toThrow(
      "NO_CONTACT_RESTRICTED"
    );
    expect(state.rows.teams).toHaveLength(0);
    expect(state.rows.notifications).toHaveLength(0);
  });
  it("concurrent acceptance produces exactly one two-person team", async () => {
    state.rows.users.push(user(2));
    state.rows.partnershipRequests.push({
      id: 1,
      requesterId: 1,
      recipientId: 2,
      status: "pending",
    });
    const results = await Promise.allSettled([
      db.acceptPartnership(2, 1),
      db.acceptPartnership(2, 1),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(state.rows.teams).toHaveLength(1);
    expect(state.rows.teamMembers).toHaveLength(2);
  });
  it("team consent exposes only safe counts and membership/block checks", async () => {
    state.rows.users.push({ ...user(2), aiProcessingConsent: false });
    state.rows.teamMembers.push(
      { id: 1, userId: 1, teamId: 3 },
      { id: 2, userId: 2, teamId: 3 }
    );
    expect(await db.getTeamConsentStatus(1, 3)).toEqual({
      allConsented: false,
      memberCount: 2,
      consentingCount: 1,
    });
    await expect(
      db.assertTeamAccess(1, 3, { requireConsent: true })
    ).rejects.toThrow("TEAM_AI_CONSENT_REQUIRED");
    await expect(db.assertTeamAccess(8, 3)).rejects.toThrow(
      "TEAM_ACCESS_DENIED"
    );
    state.rows.blockedUsers.push({ id: 1, blockerId: 2, blockedId: 1 });
    await expect(db.assertTeamAccess(1, 3)).rejects.toThrow(
      "NO_CONTACT_RESTRICTED"
    );
  });
  it("historical content author consent is required even after leaving a team", async () => {
    state.rows.users.push({ ...user(2), aiProcessingConsent: false });
    state.rows.users.push(user(3));
    state.rows.teamMembers.push(
      { id: 1, userId: 1, teamId: 3 },
      { id: 2, userId: 3, teamId: 3 }
    );
    state.rows.teamConciergeMessages.push({
      id: 1,
      userId: 2,
      teamId: 3,
      role: "user",
      content: "past work",
    });
    await expect(db.addTeamConciergeTurn(3, 1, "new", "reply")).rejects.toThrow(
      "TEAM_AI_CONSENT_REQUIRED"
    );
    expect(state.rows.teamConciergeMessages).toHaveLength(1);
  });
  it("human approval rewards pending feedback exactly once and records reason", async () => {
    state.rows.feedback.push({
      id: 9,
      authorId: 1,
      articleId: 7,
      body: "Thoughtful feedback",
      status: "pending",
      rewardedAt: null,
      rewardAmount: 0,
    });
    const results = await Promise.all([
      db.reviewPendingFeedback(
        9,
        "approved",
        "Specific evidence and helpful question"
      ),
      db.reviewPendingFeedback(9, "approved", "duplicate review"),
    ]);
    expect(results.filter(r => r.changed)).toHaveLength(1);
    expect(state.rows.users[0].coins).toBe(4);
    expect(state.rows.coinTransactions).toHaveLength(1);
    expect(state.rows.feedback[0].aiReason).toContain("Human review");
  });
  it("appeal requeues rejection without rewarding and records a moderation report", async () => {
    state.rows.feedback.push({
      id: 9,
      authorId: 1,
      articleId: 7,
      body: "Feedback",
      status: "rejected",
      rewardedAt: null,
      rewardAmount: 0,
      aiReason: "Needs explanation",
    });
    await db.appealFeedback(1, 9, "Explanation for review");
    await expect(db.appealFeedback(1, 9, "second")).rejects.toThrow(
      "FEEDBACK_NOT_REJECTED"
    );
    expect(state.rows.moderationReports).toHaveLength(1);
    expect(state.rows.users[0].coins).toBe(1);
    await db.reviewPendingFeedback(9, "approved", "Constructive after review");
    expect(state.rows.users[0].coins).toBe(4);
    expect(state.rows.moderationReports[0].status).toBe("resolved");
  });
  it("cannot appeal another owner feedback", async () => {
    state.rows.users.push(user(2));
    state.rows.feedback.push({ id: 9, authorId: 2, status: "rejected" });
    await expect(db.appealFeedback(1, 9, "appeal")).rejects.toThrow(
      "FEEDBACK_NOT_FOUND"
    );
    expect(state.rows.moderationReports).toHaveLength(0);
  });
  it("annotation underline persists and legacy rows default to highlight", async () => {
    state.rows.savedPapers.push({ id: 4, userId: 1 });
    state.rows.paperAnnotations.push({
      id: 1,
      userId: 1,
      paperId: 4,
      quote: "old",
      createdAt: new Date("2025-01-01"),
    });
    await db.addPaperAnnotation(1, 4, {
      quote: "new",
      color: "yellow",
      style: "underline",
    });
    expect((await db.listPaperAnnotations(1, 4)).map(r => r.style)).toEqual([
      "underline",
      "highlight",
    ]);
    expect((await db.listPaperAnnotations(1, 4)).map(r => r.quote)).toEqual([
      "new",
      "old",
    ]);
  });
  it("owner metrics use predefined names without returning metadata or arbitrary events", async () => {
    state.rows.productEvents.push(
      {
        userId: 1,
        name: "draft_saved",
        createdAt: new Date(),
        metadata: '{"private":"ignored"}',
      },
      { userId: 2, name: "arbitrary", createdAt: new Date() }
    );
    const metrics = await db.getActivationMetrics(7);
    expect(metrics.events.find(r => r.name === "draft_saved")).toMatchObject({
      count: 1,
      users: 1,
    });
    expect(metrics.events.some(r => r.name === ("arbitrary" as any))).toBe(
      false
    );
    expect(JSON.stringify(metrics)).not.toContain("private");
  });
  it("pending focus manual decisions are safe and rejection leaves the queue", async () => {
    Object.assign(state.rows.users[0], {
      focus: "Science",
      focusValidated: false,
    });
    expect(await db.listPendingFocus()).toHaveLength(1);
    const reviewed = await db.reviewFocus(
      1,
      false,
      "Please narrow your question"
    );
    expect(reviewed.focusValidationNote).toContain("Human review (rejected)");
    expect(reviewed).not.toHaveProperty("openId");
    expect(await db.listPendingFocus()).toHaveLength(0);
  });
  it("private retirement deletes own drafts and paper work but not another owner records", async () => {
    state.rows.articles.push({ ...state.rows.articles[0], id: 8, authorId: 2 });
    for (const name of [
      "articleRevisions",
      "savedPapers",
      "paperAnnotations",
      "researchNotes",
      "conciergeMessages",
      "passwordResetTokens",
      "emailVerificationTokens",
      "productEvents",
    ])
      state.rows[name].push(
        { id: 1, userId: 1, authorId: 1, articleId: 7 },
        { id: 2, userId: 2, authorId: 2, articleId: 8 }
      );
    await db.deleteAccount(1);
    expect(state.rows.articles.map(r => r.authorId)).toEqual([2]);
    for (const name of [
      "articleRevisions",
      "savedPapers",
      "paperAnnotations",
      "researchNotes",
      "conciergeMessages",
      "passwordResetTokens",
      "emailVerificationTokens",
      "productEvents",
    ])
      expect(state.rows[name]).toHaveLength(1);
  });
  it("activation requires separately opted-in beta metrics consent and enum-only source", async () => {
    await db.recordEvent(1, "studio_opened");
    expect(state.rows.productEvents).toHaveLength(0);
    await db.updateProfile(1, { betaMetricsConsent: true });
    await db.recordEvent(1, "studio_opened", { source: "studio" });
    expect(state.rows.productEvents).toHaveLength(1);
    await expect(
      db.recordEvent(1, "draft_saved", { source: "private research text" })
    ).rejects.toThrow("EVENT_METADATA_INVALID");
    expect(db.safeSelfUser(state.rows.users[0])).toHaveProperty(
      "betaMetricsConsent",
      true
    );
  });
  it("pending feedback stores without coins and excludes blocked/no-contact authors", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    const result = await db.addPendingFeedback(
      2,
      7,
      "A specific question",
      "Manual review required"
    );
    expect(result.status).toBe("pending");
    expect(state.rows.users[1].coins).toBe(1);
    expect(state.rows.feedback[0].rewardAmount).toBe(0);
    expect(state.rows.coinTransactions).toHaveLength(0);
    state.rows.blockedUsers.push({ id: 1, blockerId: 1, blockedId: 2 });
    await expect(
      db.addPendingFeedback(2, 7, "Another question", "Manual")
    ).rejects.toThrow("NO_CONTACT_RESTRICTED");
    expect(state.rows.feedback).toHaveLength(1);
  });
  it("a previously rewarded feedback cannot earn another appeal reward", async () => {
    state.rows.feedback.push({
      id: 9,
      authorId: 1,
      articleId: 7,
      status: "rejected",
      rewardedAt: new Date(),
      rewardAmount: 3,
    });
    await db.appealFeedback(1, 9, "Please review");
    await db.reviewPendingFeedback(9, "approved", "Previously rewarded");
    expect(state.rows.users[0].coins).toBe(1);
    expect(state.rows.coinTransactions).toHaveLength(0);
  });
  it("safe purchase responses omit checkout and billing internals", async () => {
    state.rows.purchases.push({
      id: 1,
      userId: 1,
      amountCents: 200,
      stripeSessionId: "synthetic-only",
      checkoutIdempotencyKey: "synthetic-only",
      stripeSubscriptionId: "synthetic-only",
    });
    const [row] = await db.listPurchases(1);
    expect(row.amountCents).toBe(200);
    for (const key of [
      "stripeSessionId",
      "checkoutIdempotencyKey",
      "stripeSubscriptionId",
    ])
      expect(row).not.toHaveProperty(key);
  });
  it("related notification helper suppresses blocked actor and honors preferences", async () => {
    state.rows.users.push(user(2));
    state.rows.blockedUsers.push({ id: 1, blockerId: 2, blockedId: 1 });
    await db.notify(
      1,
      "feedback",
      "Review",
      "Review available",
      "/dashboard",
      2
    );
    expect(state.rows.notifications).toHaveLength(0);
    state.rows.blockedUsers = [];
    state.rows.users[0].notificationsEnabled = false;
    await db.notify(
      1,
      "feedback",
      "Review",
      "Review available",
      "/dashboard",
      2
    );
    expect(state.rows.notifications).toHaveLength(0);
  });
  it("reset and verification conditional consumption failures cannot modify the account", async () => {
    state.rows.passwordResetTokens.push({
      id: 5,
      userId: 1,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    state.affectedOverride = 0;
    await expect(db.consumePasswordResetToken(5, 1, testHash)).rejects.toThrow(
      "RESET_LINK_INVALID"
    );
    expect(state.rows.users[0].sessionVersion).toBe(2);
    state.rows.emailVerificationTokens.push({
      id: 8,
      userId: 1,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    state.affectedOverride = 0;
    await expect(db.markEmailVerified(1, 8)).rejects.toThrow(
      "VERIFICATION_LINK_INVALID"
    );
    expect(state.rows.users[0].emailVerifiedAt).toBeNull();
  });
});

describe("locking and allowlist edge regressions", () => {
  it("request and block lock the same users in ascending order regardless of actor", async () => {
    state.rows.users.push(user(2));
    await db.requestPartnership(2, 1);
    expect(
      state.operations
        .filter(o => o.kind === "lock" && o.table === "users")
        .map(o => o.ids[0])
    ).toEqual([1, 2]);
    state.operations = [];
    await db.blockUser(2, 1);
    expect(
      state.operations
        .filter(o => o.kind === "lock" && o.table === "users")
        .map(o => o.ids[0])
    ).toEqual([1, 2]);
  });
  it("self allowlist preserves null and undefined auth state", () => {
    expect(db.safeSelfUser(null)).toBeNull();
    expect(db.safeSelfUser(undefined)).toBeUndefined();
  });
  it("metadata serialization cannot invoke inherited toJSON with private text", async () => {
    state.rows.users[0].betaMetricsConsent = true;
    const metadata = Object.assign(
      Object.create({ toJSON: () => ({ text: "private research" }) }),
      { source: "studio" }
    );
    await db.recordEvent(1, "studio_opened", metadata);
    expect(JSON.parse(state.rows.productEvents[0].metadata)).toEqual({
      source: "studio",
    });
  });
  it("retirement never deletes another author revision even on an anomalous private draft", async () => {
    state.rows.articleRevisions.push({
      id: 1,
      authorId: 2,
      articleId: 7,
      body: "other contribution",
    });
    await db.deleteAccount(1);
    expect(state.rows.articleRevisions[0].authorId).toBe(2);
    expect(state.rows.articles[0].id).toBe(7);
    expect(state.rows.users[0].email).toBeNull();
  });
});

describe("retirement persistence boundaries", () => {
  it("retired sessions cannot recreate private research or opt back into processing", async () => {
    state.rows.users[0].betaMetricsConsent = true;
    await db.deleteAccount(1);
    await expect(
      db.savePaper(1, {
        source: "arxiv",
        externalId: "test",
        title: "Test",
        authors: "Test",
        abstract: "Test",
        year: null,
        url: "https://example.invalid",
        pdfUrl: null,
      })
    ).rejects.toThrow("USER_NOT_FOUND");
    await expect(db.addConciergeTurn(1, "test", "test")).rejects.toThrow(
      "USER_NOT_FOUND"
    );
    await expect(db.setAiProcessingConsent(1, true)).rejects.toThrow(
      "USER_NOT_FOUND"
    );
    await expect(db.updateProfile(1, { name: "Restored" })).rejects.toThrow(
      "USER_NOT_FOUND"
    );
    await db.recordEvent(1, "studio_opened");
    expect(state.rows.productEvents).toHaveLength(0);
    expect(state.rows.savedPapers).toHaveLength(0);
    expect(state.rows.users[0].betaMetricsConsent).toBe(false);
    expect(state.rows.users[0].name).toBe("Deleted student");
  });
  it("zero-allowance exhaustion preserves its new monthly reset timestamp", async () => {
    state.rows.users[0].aiCredits = 0;
    state.rows.users[0].aiCreditsResetAt = null;
    await expect(db.consumeAiCredit(1)).rejects.toThrow("AI_CREDITS_EXHAUSTED");
    const resetAt = state.rows.users[0].aiCreditsResetAt;
    expect(resetAt).toBeInstanceOf(Date);
    await expect(db.consumeAiCredit(1)).rejects.toThrow("AI_CREDITS_EXHAUSTED");
    expect(state.rows.users[0].aiCreditsResetAt).toEqual(resetAt);
  });
});

const { setArticleVisibility }: typeof import("./betaModeration") =
  loadIntegratedSource("./betaModeration.ts", {
    ...mockedSchema,
    getDb: db.getDb,
    notifyLockedUser: db.notifyLockedUser,
    eq: (...args: unknown[]) => expression("eq", ...args),
    and: (...args: unknown[]) => expression("and", ...args),
  });

describe("late private writes and decision notification boundaries", () => {
  it.each(["reset", "verification", "blocker", "report"])(
    "rejects a late retired %s write without recreating private rows",
    async kind => {
      await db.deleteAccount(1);
      const operations: Record<string, () => Promise<unknown>> = {
        reset: () =>
          db.createPasswordResetToken(
            1,
            "late-reset",
            new Date(Date.now() + 60000)
          ),
        verification: () =>
          db.createEmailVerificationToken(
            1,
            "late-verification",
            new Date(Date.now() + 60000)
          ),
        blocker: () =>
          db.submitBetaFeedback(1, {
            task: "save",
            blocker: "Private blocker",
            severity: "high",
            followUp: false,
          }),
        report: () =>
          db.createReport(1, {
            targetType: "article",
            targetId: 7,
            reason: "other",
            details: "Private report",
          }),
      };
      await expect(operations[kind]()).rejects.toThrow("USER_NOT_FOUND");
      for (const name of [
        "passwordResetTokens",
        "emailVerificationTokens",
        "betaFeedback",
        "moderationReports",
      ])
        expect(state.rows[name]).toHaveLength(0);
    }
  );
  it("delivers generic focus decisions in the same transaction, once per unchanged decision", async () => {
    Object.assign(state.rows.users[0], {
      focus: "Science",
      focusValidated: false,
    });
    const snapshot = { expectedFocus: "Science", expectedStatus: "" };
    await db.reviewFocus(1, true, "Private reviewer reasoning", snapshot);
    await expect(
      db.reviewFocus(1, true, "Private reviewer reasoning", snapshot)
    ).rejects.toThrow("FOCUS_REVIEW_CONFLICT");
    expect(state.rows.notifications).toHaveLength(1);
    expect(state.rows.notifications[0]).toMatchObject({
      userId: 1,
      type: "focus_review",
      href: "/dashboard",
    });
    expect(JSON.stringify(state.rows.notifications)).not.toContain(
      "Private reviewer reasoning"
    );
  });
  it.each([false, true])(
    "human feedback decisions notify active students and suppress blocked peer contact (disabled=%s)",
    async disabled => {
      state.rows.users.push({ ...user(2), notificationsEnabled: !disabled });
      state.rows.articles[0].status = "published";
      const item = await db.addPendingFeedback(
        2,
        7,
        "Specific feedback question",
        "pending"
      );
      state.rows.blockedUsers.push({ id: 1, blockerId: 1, blockedId: 2 });
      await db.reviewPendingFeedback(
        item.id,
        "approved",
        "Private decision reason"
      );
      await db.reviewPendingFeedback(item.id, "approved", "Repeated decision");
      expect(state.rows.notifications.filter(r => r.userId === 1)).toHaveLength(
        0
      );
      expect(
        state.rows.notifications.filter(
          r => r.userId === 2 && r.type === "feedback_review"
        )
      ).toHaveLength(disabled ? 0 : 1);
      expect(JSON.stringify(state.rows.notifications)).not.toContain(
        "Private decision reason"
      );
      const locks = state.operations
        .filter(o => o.kind === "lock" && o.table === "users")
        .map(o => o.ids[0]);
      expect(locks.slice(-2)).toEqual([1, 2]);
    }
  );
  it("approved feedback notifies the active article author only once without exposing review text", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    const item = await db.addPendingFeedback(
      2,
      7,
      "Specific feedback question",
      "pending"
    );
    await db.reviewPendingFeedback(
      item.id,
      "approved",
      "Private decision reason"
    );
    await db.reviewPendingFeedback(item.id, "approved", "Repeat");
    expect(
      state.rows.notifications.filter(
        r => r.userId === 1 && r.type === "feedback"
      )
    ).toHaveLength(1);
    expect(
      state.rows.notifications.filter(
        r => r.userId === 2 && r.type === "feedback_review"
      )
    ).toHaveLength(1);
  });
  it("retired feedback author receives neither decision notification nor reward", async () => {
    state.rows.articles[0].status = "published";
    state.rows.feedback.push({
      id: 9,
      authorId: 1,
      articleId: 7,
      status: "pending",
      rewardedAt: null,
    });
    await db.deleteAccount(1);
    await db.reviewPendingFeedback(
      9,
      "approved",
      "Retained shared feedback review"
    );
    expect(state.rows.notifications).toHaveLength(0);
    expect(state.rows.users[0].coins).toBe(0);
    expect(state.rows.coinTransactions).toHaveLength(0);
  });
  it.each(["disabled", "retired"])(
    "visibility changes respect %s notification state and lock user before article",
    async kind => {
      state.rows.articles[0].status = "published";
      if (kind === "retired") await db.deleteAccount(1);
      else state.rows.users[0].notificationsEnabled = false;
      state.operations = [];
      await setArticleVisibility(7, true, "Private moderation explanation");
      expect(state.rows.notifications).toHaveLength(0);
      expect(state.rows.articles[0].moderationHidden).toBe(true);
      expect(
        state.operations
          .filter(o => o.kind === "lock")
          .map(o => o.table)
          .slice(0, 2)
      ).toEqual(["users", "articles"]);
    }
  );
  it("visibility changes create generic notifications once for active opted-in authors", async () => {
    state.rows.articles[0].status = "published";
    await setArticleVisibility(7, true, "Private moderation explanation");
    await setArticleVisibility(7, true, "Private moderation explanation");
    expect(state.rows.notifications).toHaveLength(1);
    expect(JSON.stringify(state.rows.notifications)).not.toContain(
      "Private moderation explanation"
    );
  });
  it("notification insert failure rolls back the focus decision", async () => {
    Object.assign(state.rows.users[0], {
      focus: "Science",
      focusValidated: false,
    });
    state.failInsertTable = "notifications";
    await expect(
      db.reviewFocus(1, true, "Approved after review")
    ).rejects.toThrow("TEST_INSERT_FAILURE");
    expect(state.rows.users[0].focusValidated).toBe(false);
    expect(state.rows.notifications).toHaveLength(0);
  });
});

describe("feedback submission retry identity", () => {
  it.each(["pending", "approved", "rejected"])(
    "concurrent identical %s submissions create one row and at most one reward",
    async status => {
      state.rows.users.push(user(2));
      state.rows.articles[0].status = "published";
      const submit = () =>
        status === "pending"
          ? db.addPendingFeedback(
              2,
              7,
              "  Explain the method.\r\nCafé evidence.  ",
              "Original pending reason"
            )
          : db.addFeedback(2, 7, "  Explain the method.\r\nCafé evidence.  ", {
              approved: status === "approved",
              score: 80,
              reason: "Original decision",
            });
      const results = await Promise.all([submit(), submit(), submit()]);
      expect(new Set(results.map(r => r.id)).size).toBe(1);
      expect(state.rows.feedback).toHaveLength(1);
      expect(state.rows.feedback[0].submissionHash).toMatch(/^[a-f0-9]{64}$/);
      expect(state.rows.users[1].coins).toBe(status === "approved" ? 4 : 1);
      expect(state.rows.coinTransactions).toHaveLength(
        status === "approved" ? 1 : 0
      );
      const retry = await db.addPendingFeedback(
        2,
        7,
        "Explain the method.\nCafe\u0301 evidence.",
        "Changed retry reason"
      );
      expect(retry.id).toBe(results[0].id);
      expect(retry.status).toBe(status);
      expect(retry.reason).toBe(results[0].reason);
      expect(retry.coins).toBe(results[0].coins);
    }
  );
  it("pending retry after approval returns the original decided item without another reward", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    const first = await db.addPendingFeedback(
      2,
      7,
      "Evidence question",
      "pending"
    );
    await db.reviewPendingFeedback(first.id, "approved", "Useful question");
    const retry = await db.addFeedback(2, 7, "Evidence question", {
      approved: true,
      score: 99,
      reason: "New AI reason",
    });
    expect(retry).toMatchObject({ id: first.id, status: "approved", coins: 4 });
    expect(retry.reason).toContain("Human review");
    expect(state.rows.feedback).toHaveLength(1);
    expect(state.rows.coinTransactions).toHaveLength(1);
  });
  it("legacy null-hash feedback is reused without rewriting it or its reward", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    state.rows.feedback.push({
      id: 9,
      authorId: 2,
      articleId: 7,
      body: " Legacy evidence question ",
      submissionHash: null,
      status: "approved",
      aiReason: "Legacy reason",
      rewardedAt: new Date(),
      rewardAmount: 3,
    });
    const retry = await db.addFeedback(2, 7, "Legacy evidence question", {
      approved: true,
      score: 99,
      reason: "Retry reason",
    });
    expect(retry).toMatchObject({
      id: 9,
      status: "approved",
      reason: "Legacy reason",
      coins: 1,
    });
    expect(state.rows.feedback).toHaveLength(1);
    expect(state.rows.feedback[0].submissionHash).toBeNull();
    expect(state.rows.coinTransactions).toHaveLength(0);
  });
  it("changed body or article remains a distinct submission", async () => {
    state.rows.users.push(user(2));
    state.rows.articles[0].status = "published";
    state.rows.articles.push({ ...state.rows.articles[0], id: 8 });
    await db.addPendingFeedback(2, 7, "Question one", "pending");
    await db.addPendingFeedback(2, 7, "Question two", "pending");
    await db.addPendingFeedback(2, 8, "Question one", "pending");
    expect(state.rows.feedback).toHaveLength(3);
    expect(new Set(state.rows.feedback.map(r => r.submissionHash)).size).toBe(
      3
    );
  });
});

afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllEnvs();
});
