import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { TRPCError } from "@trpc/server";
import {
  loadIntegratedSource,
  makeExtendedDb,
} from "./tests-integration-fix-runtime.mjs";
assert.equal(process.env.DATABASE_URL, "", "DATABASE_URL must stay empty");
const { storageBudgetGlobals, withStorageBudgetQueries } = loadIntegratedSource(
  "./storage-budget-compat.ts",
  { TRPCError, loadIntegratedSource }
);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const compile = (source, globals = {}) => {
  const names = [
    ...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
  ].map(m => m[1]);
  const js = stripTypeScriptTypes(
    source.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, ""),
    { mode: "transform" }
  );
  return vm.runInNewContext(
    `${js}\n({${names.join(",")}, __setDb: value => {_db=value}})`,
    {
      console,
      process: { env: { DATABASE_URL: "" } },
      Date,
      Error,
      Buffer,
      Map,
      Set,
      Promise,
      structuredClone,
      createHash,
      randomUUID,
      fetch() {
        throw new Error("NETWORK_FORBIDDEN");
      },
      ...globals,
    }
  );
};
// Query evaluation is test-only; production quota, ordering and predicates run
// unchanged. Only the established in-memory connection acquisition is injected.
const mock = compile(
  fs.readFileSync(path.join(root, "server/db-beta-mock.ts"), "utf8")
);
const orm = Object.fromEntries(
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
  ].map(op => [op, (...args) => mock.expression(op, ...args)])
);
orm.desc = col => mock.expression("desc", col);
orm.sql = mock.tagged;
const globals = {
  ...orm,
  ...mock.schema,
  ARTICLE_REACTION_KEYS: ["support", "curious", "useful", "inspiring"],
  ARTICLE_REACTION_EMOJI: {
    support: "❤️",
    curious: "🔎",
    useful: "💡",
    inspiring: "✨",
  },
  articleReactions: new Proxy(
    { $name: "articleReactions" },
    {
      get: (target, key) =>
        key === "$name" ? target.$name : { table: "articleReactions", key },
    }
  ),
  paperAnnotationOperations: new Proxy(
    { $name: "paperAnnotationOperations" },
    {
      get: (target, key) =>
        key === "$name"
          ? target.$name
          : { table: "paperAnnotationOperations", key },
    }
  ),
  ENV: {},
  drizzle() {
    throw new Error("DRIVER_FORBIDDEN");
  },
  createPool() {
    throw new Error("POOL_FORBIDDEN");
  },
};
const db = compile(fs.readFileSync(path.join(root, "server/db.ts"), "utf8"), {
  ...globals,
  ...storageBudgetGlobals(globals),
});
const state = mock.state;
const student = (id, extra = {}) => ({
  id,
  name: `Student ${id}`,
  email: `student${id}@example.invalid`,
  passwordHash: "fixture-hash",
  loginMethod: "email",
  emailVerifiedAt: new Date("2026-01-01"),
  sessionVersion: 0,
  focus: "Science",
  focusValidated: false,
  focusValidationNote: "PENDING_MANUAL_REVIEW: initial",
  coins: 10,
  premium: false,
  planTier: "free",
  aiProcessingConsent: true,
  notificationsEnabled: false,
  ...extra,
});
const published = (id = 7, authorId = 1, extra = {}) => ({
  id,
  authorId,
  status: "published",
  moderationHidden: false,
  title: "Cloud study",
  body: "Own original research",
  abstract: "Summary",
  focus: "Science",
  tags: "[]",
  createdAt: new Date("2026-01-01"),
  publishedAt: new Date("2026-01-01"),
  ...extra,
});
const input = {
  id: 7,
  clientDraftId: "fixture-draft",
  title: "My question",
  abstract: "",
  body: "Testable observations",
  focus: "Science",
  tags: [],
};
const setupTeam = () => {
  state.rows.partnerships.push({ id: 1, userAId: 1, userBId: 2 });
  state.rows.teams.push({
    id: 1,
    partnershipId: 1,
    createdById: 2,
    name: "Two students",
  });
  state.rows.teamMembers.push(
    { id: 1, teamId: 1, userId: 1 },
    { id: 2, teamId: 1, userId: 2 }
  );
};
const reset = () => {
  mock.reset();
  db.__setDb(
    withStorageBudgetQueries(
      makeExtendedDb(state),
      () => state.rows,
      () => state.operations
    )
  );
  for (const id of [1, 2, 3, 4, 5, 6]) state.rows.users.push(student(id));
};
const cases = new Map();
const check = (name, fn) => cases.set(`database-fix-${name}`, fn);
check("AUTH-02-original-public-phase-invite", async () => {
  state.rows.platformSettings.push({ key: "release_phase", value: "public" });
  state.rows.betaInvites.push({
    id: 10,
    codeHash: "fixture-code-hash",
    usedBy: null,
    usedAt: null,
  });
  await assert.rejects(
    db.createEmailUserWithInvite(
      {
        openId: "email:new",
        email: "new@example.invalid",
        passwordHash: "hash",
        ageConfirmedAt: new Date(),
        termsAcceptedAt: new Date(),
      },
      "fixture-code-hash"
    ),
    /BETA_CLOSED/
  );
  assert.equal(state.rows.betaInvites[0].usedBy, null);
});
check("PROFILE-03-original-paid-decoration-downgrade", async () => {
  Object.assign(state.rows.users[0], {
    premium: true,
    planTier: "supernova",
    stripeSubscriptionId: "sub_fixture",
  });
  await db.updateProfile(1, {
    profileDecoration: "constellation",
    profileAccent: "gold",
  });
  state.rows.articles.push(published());
  await db.clearPremiumBySubscription("sub_fixture");
  const [article] = await db.listPublishedArticles(2);
  assert.equal(
    article.authorDecoration,
    null,
    `free account still exposes ${article.authorDecoration}/${article.authorAccent}`
  );
});
check("PROFILE-04-original-export-before-retirement", async () => {
  state.rows.betaFeedback.push({
    id: 1,
    userId: 1,
    task: "Privacy setting",
    blocker: "My own saved feedback",
  });
  state.rows.testerRegistrations.push({
    id: 1,
    userId: 1,
    interests: "My testing interests",
    device: "My device",
  });
  state.rows.productEvents.push({
    id: 1,
    userId: 1,
    name: "studio_opened",
    metadata: '{"source":"studio"}',
  });
  const exported = await db.exportProfile(1);
  await db.deleteAccount(1);
  assert.equal(state.rows.betaFeedback.length, 0);
  assert.equal(state.rows.testerRegistrations.length, 0);
  assert.equal(state.rows.productEvents.length, 0);
  assert.ok(
    JSON.stringify(exported).includes("My own saved feedback"),
    "betaFeedback omitted"
  );
  assert.ok(
    JSON.stringify(exported).includes("My testing interests"),
    "tester registrations omitted"
  );
});
check("PROFILE-07-original-retired-badges", async () => {
  Object.assign(state.rows.users[0], { donor: true, betaInviteId: 3 });
  state.rows.articles.push(published());
  await db.deleteAccount(1);
  const [article] = await db.listPublishedArticles(2);
  assert.equal(article.author, "Deleted student");
  assert.ok(!article.authorBadges.includes("Heart"));
  assert.ok(!article.authorBadges.includes("Beta tester"));
  assert.equal(state.rows.users[0].betaInviteId, 3);
});
check("T01-original-TEAM-NAME", async () => {
  state.rows.users[0].name = "A".repeat(120);
  state.rows.users[1].name = "B".repeat(120);
  const req = await db.requestPartnership(1, 2);
  await db.acceptPartnership(2, req.id);
  assert.ok(state.rows.teams[0].name.length <= 160);
});
check("T03-original-RETIRED-SLOT", async () => {
  setupTeam();
  await db.deleteAccount(2);
  assert.equal(state.rows.teams.length, 1);
  assert.equal((await db.partnershipUsage(1)).active, 0);
});
check("T04-original-ONE-MEMBER", async () => {
  setupTeam();
  state.rows.teamMembers = state.rows.teamMembers.filter(x => x.userId !== 2);
  await assert.rejects(
    db.addTeamConciergeTurn(1, 1, "new question", "synthetic reply")
  );
  assert.equal(state.rows.teamConciergeMessages.length, 0);
});
check("T06-original-BLOCKED-PENDING", async () => {
  await db.requestPartnership(1, 2);
  await db.blockUser(2, 1);
  await assert.rejects(db.acceptPartnership(2, 1), /NO_CONTACT_RESTRICTED/);
  assert.equal((await db.listPartnershipRequests(2)).length, 0);
  assert.equal((await db.partnershipUsage(2)).pending, 0);
});
check("OWNER-02-original-open-report-reachability", async () => {
  for (let i = 0; i < 100; i++)
    state.rows.moderationReports.push({
      id: 200 - i,
      status: "resolved",
      createdAt: new Date("2026-12-05"),
    });
  state.rows.moderationReports.push({
    id: 99,
    status: "open",
    createdAt: new Date("2026-11-01"),
  });
  assert.ok((await db.listReports()).some(row => row.id === 99));
});
check("OWNER-03-original-stale-second-moderator", async () => {
  await db.reviewFocus(1, true, "First reviewer approved this topic.");
  try {
    await db.reviewFocus(1, false, "Stale reviewer rejected this topic.");
  } catch (error) {
    assert.match(String(error), /CONFLICT|FOCUS_REVIEW|expectedFocus|version/i);
  }
  assert.equal(state.rows.users[0].focusValidated, true);
});
check("OWNER-05-original-report-missing", async () => {
  await assert.rejects(
    db.resolveReport(987, "resolved", "Evidence reviewed carefully."),
    /NOT_FOUND|CONFLICT/
  );
});
for (const [name, fn] of Object.entries({
  activation: () => db.getActivationMetrics(7),
  reports: () => db.listReports(),
  focus: () => db.listPendingFocus(),
  feedback: () => db.listPendingFeedback(),
  blockers: () => db.listBetaBlockers(),
  admin: () => db.listStripeEvents(),
  verification: () => db.getActiveEmailVerificationToken("fixture"),
}))
  check(`unavailable-${name}`, async () => {
    db.__setDb(null);
    await assert.rejects(fn, /UNAVAILABLE|available/i);
  });
check("D07-published-owner-page-before-cap", async () => {
  for (let id = 1; id <= 200; id++)
    state.rows.articles.push(published(id, 1, { status: "draft" }));
  state.rows.articles.push(published(201));
  assert.ok(
    (await db.listUserPublishedArticles(1, { limit: 10, offset: 0 })).some(
      row => row.id === 201
    )
  );
});
check("D08-global-search-before-page", async () => {
  for (let id = 1; id <= 201; id++)
    state.rows.articles.push(
      published(id, 2, {
        title: id === 1 ? "UniqueOlderResearch" : "Recent",
        publishedAt: new Date(2026, 0, id),
      })
    );
  const rows = await db.listPublishedArticles(1, {
    search: "UniqueOlderResearch",
    limit: 10,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 1);
});
check("D09-feedback-total-continuation", async () => {
  state.rows.articles.push(published());
  for (let id = 1; id <= 101; id++)
    state.rows.feedback.push({
      id,
      articleId: 7,
      authorId: 2,
      status: "approved",
      body: `Feedback ${id}`,
      createdAt: new Date(2026, 0, id),
    });
  const detail = await db.getArticleById(7, 1);
  assert.equal(detail.feedbackTotal, 101);
  const page = await db.listArticleFeedbackPage(1, 7, {
    limit: 100,
    offset: 0,
  });
  assert.equal(page.total, 101);
  assert.equal(page.nextOffset, 100);
  const last = await db.listArticleFeedbackPage(1, 7, {
    limit: 100,
    offset: 100,
  });
  assert.equal(last.items.length, 1);
  assert.equal(last.nextOffset, null);
});
check("R07-revision-conflict-before-overwrite", async () => {
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  state.rows.articleRevisions.push({
    ...input,
    id: 50,
    authorId: 1,
    articleId: 7,
  });
  await db.saveDraft(1, {
    ...input,
    body: "Newer manually saved research",
    expectedRevisionId: 50,
  });
  await assert.rejects(
    db.saveDraft(1, {
      ...input,
      body: "Old tab autosave queued before latest manual edit",
      expectedRevisionId: 50,
    }),
    /DRAFT_CONFLICT/
  );
  assert.equal(state.rows.articles[0].body, "Newer manually saved research");
});
check("R11-saved-focus-prerequisite", async () => {
  state.rows.users[0].focus = null;
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  await assert.rejects(
    db.publishArticle(1, { ...input, focus: "Unassigned" }),
    /FOCUS_REQUIRED/
  );
  assert.equal(state.rows.users[0].coins, 10);
  assert.equal(state.rows.coinTransactions.length, 0);
});
check("control-publication-concurrent-once", async () => {
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  const results = await Promise.all([
    db.publishArticle(1, input),
    db.publishArticle(1, input),
  ]);
  assert.equal(results[0].articleId, results[1].articleId);
  assert.equal(state.rows.users[0].coins, 9);
  assert.equal(state.rows.coinTransactions.length, 1);
});
check("control-publication-rollback", async () => {
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  state.failInsertTable = "articleRevisions";
  await assert.rejects(db.publishArticle(1, input), /TEST_INSERT_FAILURE/);
  assert.equal(state.rows.users[0].coins, 10);
  assert.equal(state.rows.articles[0].status, "draft");
});
check("control-feedback-concurrent-once", async () => {
  state.rows.articles.push(published());
  state.rows.feedback.push({
    id: 9,
    articleId: 7,
    authorId: 2,
    status: "pending",
    rewardedAt: null,
    rewardAmount: 0,
  });
  const results = await Promise.all([
    db.reviewPendingFeedback(9, "approved", "Verified useful feedback."),
    db.reviewPendingFeedback(9, "approved", "Retry same approval."),
  ]);
  assert.equal(state.rows.users[1].coins, 13);
  assert.equal(state.rows.coinTransactions.length, 1);
  assert.equal(results.filter(row => row.changed).length, 1);
});
check("control-auth-token-claims-once", async () => {
  for (const kind of ["verification", "reset"]) {
    reset();
    const table =
      kind === "verification"
        ? "emailVerificationTokens"
        : "passwordResetTokens";
    state.rows.users[0].emailVerifiedAt = null;
    state.rows[table].push({
      id: 5,
      userId: 1,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    const consume = () =>
      kind === "verification"
        ? db.markEmailVerified(1, 5)
        : db.consumePasswordResetToken(5, 1, "new-hash");
    const results = await Promise.allSettled([consume(), consume()]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.ok(state.rows[table][0].consumedAt);
    assert.equal(state.rows.users[0].sessionVersion, kind === "reset" ? 1 : 0);
  }
});

check("R07-null-base-and-legacy-compatibility", async () => {
  const fresh = {
    ...input,
    id: undefined,
    clientDraftId: "fresh-draft",
    expectedRevisionId: null,
  };
  const id = await db.saveDraft(1, fresh);
  assert.equal(state.rows.articleRevisions.length, 1);
  await assert.rejects(
    db.saveDraft(1, { ...fresh, id, body: "stale new-draft base" }),
    /DRAFT_CONFLICT/
  );
  const rev = state.rows.articleRevisions[0].id;
  await db.saveDraft(1, {
    ...fresh,
    id,
    body: "guarded next version",
    expectedRevisionId: rev,
  });
  await db.saveDraft(1, {
    ...fresh,
    id,
    body: "legacy caller still supported",
    expectedRevisionId: undefined,
  });
  assert.equal(state.rows.articles[0].body, "legacy caller still supported");
});
check("R07-same-content-retry-no-extra-revision", async () => {
  const fresh = {
    ...input,
    id: undefined,
    clientDraftId: "fresh-draft",
    expectedRevisionId: null,
  };
  const id = await db.saveDraft(1, fresh);
  assert.equal(await db.saveDraft(1, { ...fresh, id }), id);
  assert.equal(state.rows.articleRevisions.length, 1);
});
check("R11-ack-after-focus-cleared-and-pending-allowed", async () => {
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  await db.publishArticle(1, input);
  state.rows.users[0].focus = null;
  await db.publishArticle(1, input);
  assert.equal(state.rows.users[0].coins, 9);
  assert.equal(state.rows.coinTransactions.length, 1);
});
check("OWNER-03-snapshot-replacement-and-ABA-note-conflict", async () => {
  const queued = (await db.listPendingFocus())[0];
  await db.updateProfile(1, {
    focus: "Unreviewed entirely different topic",
    focusValidated: false,
    focusValidationNote: "PENDING_MANUAL_REVIEW: changed",
  });
  await assert.rejects(
    db.reviewFocus(1, true, "Reviewed original topic.", {
      expectedFocus: queued.focus,
      expectedStatus: queued.focusValidationNote || "",
    }),
    /FOCUS_REVIEW_CONFLICT/
  );
  assert.equal(state.rows.users[0].focusValidated, false);
  await db.updateProfile(1, {
    focus: queued.focus,
    focusValidated: false,
    focusValidationNote: "PENDING_MANUAL_REVIEW: changed-again",
  });
  await assert.rejects(
    db.reviewFocus(1, true, "Reviewed original topic.", {
      expectedFocus: queued.focus,
      expectedStatus: queued.focusValidationNote || "",
    }),
    /FOCUS_REVIEW_CONFLICT/
  );
});
check("OWNER-05-report-stale-closed-no-op", async () => {
  state.rows.moderationReports.push({
    id: 5,
    reporterId: 1,
    targetType: "article",
    targetId: 7,
    reason: "other",
    details: "Retained report",
    reviewerNote: null,
    createdAt: new Date("2025-01-01"),
    status: "open",
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(await db.resolveReport(5, "resolved", "First decision"))
    ),
    { changed: true, status: "resolved" }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        await db.resolveReport(5, "dismissed", "Stale second decision")
      )
    ),
    { changed: false, status: "resolved" }
  );
  assert.equal(state.rows.moderationReports[0].reviewerNote, "First decision");
});
check("OWNER-02-separate-status-pages-with-stable-ties", async () => {
  for (let id = 1; id <= 5; id++)
    state.rows.moderationReports.push({
      id,
      status: id === 3 ? "resolved" : "open",
      createdAt: new Date("2026-01-01"),
    });
  assert.deepEqual(
    Array.from(await db.listReports(2), r => r.id),
    [5, 4]
  );
  assert.deepEqual(
    Array.from(await db.listReports(2, { offset: 2 }), r => r.id),
    [2, 1]
  );
  assert.deepEqual(
    Array.from(await db.listReports(2, { status: "closed" }), r => r.id),
    [3]
  );
  assert.equal((await db.listReports(10, { status: "all" })).length, 5);
});
check(
  "PROFILE-03-self-feedback-team-projection-entitlement-and-privacy",
  async () => {
    Object.assign(state.rows.users[0], {
      premium: true,
      planTier: "supernova",
      profileDecoration: "orbit",
      profileAccent: "gold",
    });
    assert.equal(
      db.safeSelfUser(state.rows.users[0]).profileDecoration,
      "orbit"
    );
    Object.assign(state.rows.users[0], { premium: false, planTier: "free" });
    assert.equal(db.safeSelfUser(state.rows.users[0]).profileDecoration, null);
    assert.equal(state.rows.users[0].profileDecoration, "orbit");
    setupTeam();
    state.rows.teamConciergeMessages.push({
      id: 1,
      teamId: 1,
      userId: 1,
      role: "user",
      content: "Shared question",
    });
    const rows = await db.listTeamMessages(1, 2);
    assert.equal(rows[0].user.profileDecoration, null);
    assert.deepEqual(Object.keys(rows[0].user).sort(), [
      "id",
      "name",
      "profileAccent",
      "profileDecoration",
    ]);
    state.rows.articles.push(published());
    state.rows.feedback.push({
      id: 1,
      articleId: 7,
      authorId: 1,
      status: "approved",
      body: "Peer comment",
    });
    assert.equal(
      (await db.getArticleById(7, 2)).feedback[0].authorDecoration,
      null
    );
  }
);
check("PROFILE-04-export-owner-allowlists-not-reviewer-secrets", async () => {
  state.rows.betaFeedback.push(
    {
      id: 1,
      userId: 1,
      task: "own",
      blocker: "Own submission",
      reviewerSecret: "not-exported",
    },
    { id: 2, userId: 2, blocker: "peer-private" }
  );
  state.rows.testerRegistrations.push(
    {
      id: 1,
      userId: 1,
      interests: "Own interests",
      internalSecret: "not-exported",
    },
    { id: 2, userId: 2, interests: "peer-private" }
  );
  state.rows.productEvents.push(
    { id: 1, userId: 1, name: "studio_opened" },
    { id: 2, userId: 2, name: "peer-private" }
  );
  const result = await db.exportProfile(1);
  assert.equal(result.betaFeedback.length, 1);
  assert.equal(result.testerRegistrations.length, 1);
  assert.equal(result.productEvents.length, 1);
  assert.ok(!JSON.stringify(result).includes("peer-private"));
  assert.ok(!JSON.stringify(result).includes("not-exported"));
});
check("T03-leave-preserves-history-and-new-room-on-repartner", async () => {
  setupTeam();
  state.rows.teamConciergeMessages.push(
    {
      id: 1,
      userId: 1,
      teamId: 1,
      role: "user",
      content: "Former shared question",
    },
    {
      id: 2,
      userId: 2,
      teamId: 1,
      role: "assistant",
      content: "Retained collaborator text",
    }
  );
  await db.leaveTeam(1, 1);
  assert.equal(state.rows.teams.length, 1);
  assert.equal(state.rows.partnerships.length, 1);
  assert.equal(state.rows.teamConciergeMessages.length, 2);
  assert.equal((await db.partnershipUsage(1)).active, 0);
  assert.equal((await db.partnershipUsage(2)).active, 0);
  await assert.rejects(db.listTeamMessages(1, 1), /TEAM_ACCESS_DENIED/);
  assert.equal((await db.listTeamMessages(1, 2)).length, 2);
  await assert.rejects(db.leaveTeam(3, 1), /TEAM_ACCESS_DENIED/);
  const req = await db.requestPartnership(1, 2);
  const joined = await db.acceptPartnership(2, req.id);
  assert.notEqual(joined.teamId, 1);
  assert.equal(state.rows.teams.length, 2);
  assert.equal(
    state.rows.teamConciergeMessages.filter(r => r.teamId === joined.teamId)
      .length,
    0
  );
  assert.equal((await db.partnershipUsage(1)).active, 1);
});
check("T04-preflight-exact-two-and-historical-consent", async () => {
  setupTeam();
  state.rows.teamMembers = state.rows.teamMembers.filter(r => r.userId !== 2);
  await assert.rejects(
    db.assertTeamAccess(1, 1, { requireConsent: true }),
    /TEAM_TWO_MEMBERS_REQUIRED/
  );
  state.rows.teamMembers.push({ id: 2, teamId: 1, userId: 2 });
  state.rows.teamConciergeMessages.push({
    id: 1,
    teamId: 1,
    userId: 3,
    role: "user",
    content: "Prior contribution",
  });
  state.rows.users[2].aiProcessingConsent = false;
  await assert.rejects(
    db.addTeamConciergeTurn(1, 1, "question", "reply"),
    /TEAM_AI_CONSENT_REQUIRED/
  );
  await db.blockUser(1, 3);
  await assert.rejects(db.listTeamMessages(1, 1), /NO_CONTACT_RESTRICTED/);
});
check("T01-unicode-team-name-no-split-or-user-change", async () => {
  state.rows.users[0].name = "😀".repeat(60);
  state.rows.users[1].name = "研究".repeat(60);
  const req = await db.requestPartnership(1, 2);
  await db.acceptPartnership(2, req.id);
  const name = state.rows.teams[0].name;
  assert.ok(name.length <= 160);
  assert.ok(!/[\uD800-\uDBFF]$/.test(name.split(" + ")[0]));
  assert.equal(state.rows.users[0].name, "😀".repeat(60));
});
check("T06-preexisting-blocks-and-retired-pending-not-reserved", async () => {
  state.rows.partnershipRequests.push(
    { id: 1, requesterId: 1, recipientId: 2, status: "pending" },
    { id: 2, requesterId: 3, recipientId: 1, status: "pending" }
  );
  state.rows.blockedUsers.push({ id: 1, blockerId: 2, blockedId: 1 });
  state.rows.users[2].email = null;
  assert.equal((await db.listSentPartnershipRequests(1)).length, 0);
  assert.equal((await db.listPartnershipRequests(1)).length, 0);
  assert.equal((await db.partnershipUsage(1)).pending, 0);
});
check(
  "D08-block-before-page-focus-null-sentinel-and-global-discussion",
  async () => {
    state.rows.articles.push(
      published(1, 2, {
        title: "older discussed",
        publishedAt: new Date("2025-01-01"),
        focus: "All work",
      }),
      published(2, 3, {
        title: "new visible",
        publishedAt: new Date("2026-01-01"),
        focus: "Biology",
      }),
      published(3, 4, {
        title: "blocked newest",
        publishedAt: new Date("2027-01-01"),
      })
    );
    await db.blockUser(1, 4);
    for (let id = 1; id <= 10; id++)
      state.rows.feedback.push({
        id,
        articleId: 1,
        authorId: 2,
        status: "approved",
      });
    assert.equal((await db.listPublishedArticles(1, { limit: 1 }))[0].id, 2);
    assert.equal(
      (await db.listPublishedArticles(1, { limit: 1, sort: "discussed" }))[0]
        .id,
      1
    );
    assert.equal(
      (await db.listPublishedArticles(1, { focus: "All work" })).length,
      1
    );
    assert.equal(
      (await db.listPublishedArticles(1, { focus: null })).length,
      2
    );
  }
);
check(
  "D09-block-filter-before-feedback-page-and-hidden-peer-denial",
  async () => {
    state.rows.articles.push(published());
    await db.blockUser(1, 3);
    for (let id = 1; id <= 101; id++)
      state.rows.feedback.push({
        id,
        articleId: 7,
        authorId: 3,
        status: "approved",
        createdAt: new Date("2027-01-01"),
      });
    state.rows.feedback.push({
      id: 102,
      articleId: 7,
      authorId: 2,
      status: "approved",
      body: "Older visible",
      createdAt: new Date("2026-01-01"),
    });
    const page = await db.listArticleFeedbackPage(1, 7, { limit: 1 });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].id, 102);
    state.rows.articles[0].moderationHidden = true;
    await assert.rejects(
      db.listArticleFeedbackPage(2, 7, { limit: 1 }),
      /ARTICLE_NOT_FOUND/
    );
    assert.equal(
      (await db.listArticleFeedbackPage(1, 7, { limit: 1 })).items.length,
      1
    );
  }
);
check("inference-recent-bounded-chronological-owner-scope", async () => {
  setupTeam();
  for (let id = 1; id <= 20; id++) {
    const message = {
      id,
      userId: 1,
      role: id % 2 ? "user" : "assistant",
      content: `Turn ${id}`,
      createdAt: new Date("2026-01-01"),
    };
    state.rows.conciergeMessages.push(message);
    state.rows.teamConciergeMessages.push({ ...message, teamId: 1 });
  }
  state.rows.conciergeMessages.push({
    id: 21,
    userId: 2,
    role: "user",
    content: "peer-private",
    createdAt: new Date("2027-01-01"),
  });
  for (const [kind, history] of [
    ["personal", await db.listConciergeInferenceHistory(1)],
    ["team", await db.listTeamInferenceHistory(1, 1)],
  ]) {
    assert.equal(history.length, 8);
    assert.equal(history[0].content, "Turn 13");
    assert.equal(history[7].content, "Turn 20");
    assert.deepEqual(
      Object.keys(history[0]).sort(),
      kind === "team" ? ["content", "role", "userId"] : ["content", "role"]
    );
    if (kind === "team")
      assert.ok(
        history.every(row => row.userId === 1),
        "Every captured writer, including assistant rows, stays attributed"
      );
  }
  assert.equal((await db.listConciergeMessages(1)).length, 20);
  assert.equal((await db.listTeamMessages(1, 1)).length, 20);
  await assert.rejects(db.listTeamInferenceHistory(3, 1), /TEAM_ACCESS_DENIED/);
});
check("control-ownership-key-and-stale-save-after-publication", async () => {
  state.rows.articles.push({
    ...published(),
    status: "draft",
    clientDraftId: input.clientDraftId,
  });
  await assert.rejects(db.saveDraft(2, input), /ARTICLE_NOT_FOUND/);
  await assert.rejects(db.publishArticle(2, input), /ARTICLE_NOT_FOUND/);
  await assert.rejects(
    db.saveDraft(1, { ...input, clientDraftId: "wrong-key" }),
    /DRAFT_KEY_MISMATCH/
  );
  await db.publishArticle(1, input);
  await assert.rejects(
    db.saveDraft(1, { ...input, body: "stale" }),
    /ARTICLE_ALREADY_PUBLISHED/
  );
  assert.equal(state.rows.users[0].coins, 9);
  assert.equal(state.rows.articles[0].body, input.body);
});
check("control-token-insertion-rollback", async () => {
  state.rows.users[0].emailVerifiedAt = null;
  for (const [table, create] of [
    [
      "emailVerificationTokens",
      () =>
        db.createEmailVerificationToken(
          1,
          "new-hash",
          new Date(Date.now() + 60000)
        ),
    ],
    [
      "passwordResetTokens",
      () =>
        db.createPasswordResetToken(
          1,
          "new-hash",
          new Date(Date.now() + 60000)
        ),
    ],
  ]) {
    state.rows[table].push({
      id: 5,
      userId: 1,
      expiresAt: new Date(Date.now() + 60000),
      consumedAt: null,
    });
    state.failInsertTable = table;
    await assert.rejects(create(), /TEST_INSERT_FAILURE/);
    assert.equal(state.rows[table][0].consumedAt, null);
  }
});

// These original DB assertion bodies are copied verbatim from research-repro.mjs.
// The reset fixture now includes the saved focus required by R11; assertions are unchanged.
const seed = () => ({
  id: 7,
  clientDraftId: "c77cfd80-25ec-4e2d-b751-2f8dfffe28bb",
  title: "Original title",
  abstract: "Original abstract",
  body: "Original notes",
  focus: "Science",
  tags: "[]",
});
const resetDB = (coins = 10) => {
  reset();
  state.rows.users[0].coins = coins;
  state.rows.articles.push({
    ...seed(),
    authorId: 1,
    status: "draft",
    moderationHidden: false,
  });
};
const originalInput = {
  title: "My question",
  abstract: "",
  body: "Testable observations",
  focus: "Science",
  tags: [],
};
check("original-research-db-exactly-one-coin-concurrent-retries", async () => {
  resetDB(1);
  const results = await Promise.all([
    db.publishArticle(1, { ...originalInput, id: 7 }),
    db.publishArticle(1, { ...originalInput, id: 7 }),
  ]);
  assert.equal(results[0].articleId, results[1].articleId);
  assert.equal(mock.state.rows.users[0].coins, 0);
  assert.equal(mock.state.rows.coinTransactions.length, 1);
});
check("original-research-db-ownership-draft-publish-revisions", async () => {
  resetDB();
  await assert.rejects(
    db.saveDraft(2, { ...originalInput, id: 7 }),
    /ARTICLE_NOT_FOUND/
  );
  await assert.rejects(
    db.publishArticle(2, { ...originalInput, id: 7 }),
    /ARTICLE_NOT_FOUND/
  );
  assert.equal(mock.state.rows.articleRevisions.length, 0);
  assert.equal(mock.state.rows.coinTransactions.length, 0);
});
check("original-research-db-stale-save-never-demotes-publication", async () => {
  resetDB();
  await db.publishArticle(1, { ...originalInput, id: 7 });
  await assert.rejects(
    db.saveDraft(1, { ...originalInput, id: 7, body: "Old stale edits" }),
    /ARTICLE_ALREADY_PUBLISHED/
  );
  assert.equal(mock.state.rows.articles[0].body, originalInput.body);
  assert.equal(mock.state.rows.articles[0].status, "published");
});
check("original-research-db-key-mismatch-protects-draft-identity", async () => {
  resetDB();
  await assert.rejects(
    db.saveDraft(1, {
      ...originalInput,
      id: 7,
      clientDraftId: "different-key",
    }),
    /DRAFT_KEY_MISMATCH/
  );
  assert.equal(mock.state.rows.articles[0].body, "Original notes");
});
check(
  "original-research-db-publication-rollback-on-revision-failure",
  async () => {
    resetDB(1);
    mock.state.failInsertTable = "articleRevisions";
    await assert.rejects(
      db.publishArticle(1, { ...originalInput, id: 7 }),
      /TEST_INSERT_FAILURE/
    );
    assert.equal(mock.state.rows.users[0].coins, 1);
    assert.equal(mock.state.rows.articles[0].status, "draft");
    assert.equal(mock.state.rows.coinTransactions.length, 0);
  }
);
check(
  "original-research-db-feedback-nfc-retries-and-human-reward-once",
  async () => {
    resetDB();
    mock.state.rows.articles[0].status = "published";
    const first = await db.addPendingFeedback(
      2,
      7,
      "  Explain baseline.\r\nCafé evidence.  ",
      "Pending human review"
    );
    const retry = await db.addPendingFeedback(
      2,
      7,
      "Explain baseline.\nCafe\u0301 evidence.",
      "Duplicate"
    );
    assert.equal(first.id, retry.id);
    assert.equal(mock.state.rows.feedback.length, 1);
    assert.equal(mock.state.rows.users[1].coins, 10);
    await Promise.all([
      db.reviewPendingFeedback(first.id, "approved", "Specific next test"),
      db.reviewPendingFeedback(first.id, "approved", "Repeated"),
    ]);
    assert.equal(mock.state.rows.users[1].coins, 13);
    assert.equal(mock.state.rows.coinTransactions.length, 1);
    const late = await db.addFeedback(
      2,
      7,
      "Explain baseline.\nCafé evidence.",
      { approved: true, score: 99, reason: "Duplicate AI review" }
    );
    assert.equal(late.id, first.id);
    assert.equal(mock.state.rows.coinTransactions.length, 1);
  }
);
check("original-research-db-blocked-or-hidden-feedback-denied", async () => {
  resetDB();
  mock.state.rows.articles[0].status = "published";
  mock.state.rows.articles[0].moderationHidden = true;
  await assert.rejects(
    db.addPendingFeedback(2, 7, "Useful next test", "Human review"),
    /ARTICLE_NOT_FOUND/
  );
  mock.state.rows.articles[0].moderationHidden = false;
  mock.state.rows.blockedUsers.push({ id: 1, blockerId: 1, blockedId: 2 });
  await assert.rejects(
    db.addPendingFeedback(2, 7, "Useful next test", "Human review"),
    /NO_CONTACT_RESTRICTED/
  );
  assert.equal(mock.state.rows.feedback.length, 0);
});
check(
  "original-research-db-long-unicode-and-empty-drafts-are-persistable",
  async () => {
    resetDB();
    const unicode = {
      ...originalInput,
      id: 7,
      title: "🧪".repeat(120),
      abstract: "ع".repeat(3000),
      body: "🧪".repeat(50000),
      tags: ["تجربة", "evidence"],
    };
    await db.saveDraft(1, unicode);
    assert.equal(mock.state.rows.articles[0].body.length, 100000);
    await db.saveDraft(1, {
      ...originalInput,
      id: 7,
      title: "",
      abstract: "",
      body: "",
    });
    assert.equal(mock.state.rows.articles[0].body, "");
  }
);

if (process.argv[2]?.includes("pending-original")) {
  const draftSession = compile(
    fs.readFileSync(path.join(root, "client/src/lib/draftSession.ts"), "utf8")
  );
  const ticks = async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  };
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((r, j) => {
      resolve = r;
      reject = j;
    });
    return { resolve, reject, promise };
  };
  check(
    "pending-original-cross-editor-delayed-autosave-does-not-overwrite-newer-save",
    async () => {
      resetDB();
      const gate = deferred();
      const older = new draftSession.DraftSession(
        async value => {
          await gate.promise;
          return db.saveDraft(1, value);
        },
        value => db.publishArticle(1, value),
        7,
        seed().clientDraftId
      );
      const newer = new draftSession.DraftSession(
        value => db.saveDraft(1, value),
        value => db.publishArticle(1, value),
        7,
        seed().clientDraftId
      );
      const pending = older.save({
        ...originalInput,
        body: "Old tab autosave queued before latest manual edit",
      });
      await ticks();
      await newer.save({
        ...originalInput,
        body: "Newer manually saved research",
      });
      gate.resolve();
      await pending.catch(error =>
        assert.match(error.message, /CONFLICT|STALE|VERSION/)
      );
      assert.equal(
        mock.state.rows.articles[0].body,
        "Newer manually saved research",
        "A delayed stale autosave from another DraftSession must not overwrite a newer explicit save without a conflict"
      );
    }
  );
}

check("control-concurrent-reciprocal-request-accept-once", async () => {
  const requested = await Promise.allSettled([
    db.requestPartnership(1, 2),
    db.requestPartnership(2, 1),
  ]);
  assert.equal(requested.filter(row => row.status === "fulfilled").length, 1);
  const request = state.rows.partnershipRequests[0];
  const accepted = await Promise.allSettled([
    db.acceptPartnership(request.recipientId, request.id),
    db.acceptPartnership(request.recipientId, request.id),
  ]);
  assert.equal(accepted.filter(row => row.status === "fulfilled").length, 1);
  assert.equal(state.rows.teams.length, 1);
  assert.equal(state.rows.teamMembers.length, 2);
});
check("control-team-notification-failure-rolls-back", async () => {
  state.rows.users[1].notificationsEnabled = true;
  state.failInsertTable = "notifications";
  await assert.rejects(db.requestPartnership(1, 2), /TEST_INSERT_FAILURE/);
  assert.equal(state.rows.partnershipRequests.length, 0);
  state.failInsertTable = null;
  const request = await db.requestPartnership(1, 2);
  state.rows.users[0].notificationsEnabled = true;
  state.failInsertTable = "notifications";
  await assert.rejects(
    db.acceptPartnership(2, request.id),
    /TEST_INSERT_FAILURE/
  );
  assert.equal(state.rows.teams.length, 0);
  assert.equal(state.rows.partnershipRequests[0].status, "pending");
});
check("T04-leave-between-preflight-and-final-turn-denied", async () => {
  setupTeam();
  await db.assertTeamAccess(1, 1, { requireConsent: true });
  await db.leaveTeam(2, 1);
  await assert.rejects(
    db.addTeamConciergeTurn(1, 1, "new question", "synthetic reply"),
    /TEAM_TWO_MEMBERS_REQUIRED/
  );
  assert.equal(state.rows.teamConciergeMessages.length, 0);
});

let failed = 0,
  passed = 0;
const filter = process.argv[2];
for (const [name, fn] of cases) {
  if (filter && !name.includes(filter)) continue;
  reset();
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${error.stack}`);
  }
}
console.log(
  `database-fix: ${passed} passed, ${failed} failed; DATABASE_URL empty; all DB/services mocked; no dependency-directory reads`
);
process.exitCode = failed ? 1 : 0;
