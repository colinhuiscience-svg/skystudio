import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expression,
  tagged,
  makeDb,
  reset,
  schema,
  state,
} from "./db-beta-mock";
const mocks = vi.hoisted(() => ({
  getUserBillingState: vi.fn(),
  reserveCheckoutAttempt: vi.fn(),
  getDb: vi.fn(),
  getUserById: vi.fn(),
  getArticleById: vi.fn(),
  safeSelfUser: vi.fn(),
  revokeAllSessions: vi.fn(),
  saveDraft: vi.fn(),
  publishArticle: vi.fn(),
  recordEvent: vi.fn(),
  reviewFocus: vi.fn(),
  resolveReport: vi.fn(),
  listPublishedArticles: vi.fn(),
  listUserPublishedArticles: vi.fn(),
  listArticleFeedbackPage: vi.fn(),
  listReports: vi.fn(),
  listPendingFeedback: vi.fn(),
  listPendingFocus: vi.fn(),
  listBetaBlockers: vi.fn(),
  listStripeEvents: vi.fn(),
  listConciergeMessages: vi.fn(),
  listConciergeInferenceHistory: vi.fn(),
  listTeamMessages: vi.fn(),
  listTeamInferenceHistory: vi.fn(),
  consumeAiCredit: vi.fn(),
  refundAiCredit: vi.fn(),
  addConciergeTurn: vi.fn(),
  addTeamConciergeTurn: vi.fn(),
  assertTeamAccess: vi.fn(),
  getTeamConsentStatus: vi.fn(),
  assertNotBlocked: vi.fn(),
  leaveTeam: vi.fn(),
  getSavedPaper: vi.fn(),
  savePaper: vi.fn(),
  createPendingPurchase: vi.fn(),
  notifyLockedUser: vi.fn(),
  conciergeReply: vi.fn(),
  createCheckoutSession: vi.fn(),
  createBillingPortalSession: vi.fn(),
  preflightCheckout: vi.fn(),
  signSession: vi.fn(),
  verifySession: vi.fn(),
}));
vi.mock("./db", () => ({ ...mocks, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./ai", () => ({
  conciergeReply: mocks.conciergeReply,
  evaluateFocus: vi.fn(),
  reviewFeedback: vi.fn(),
}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./research", () => ({}));
vi.mock("./_core/sdk", () => ({
  sdk: { signSession: mocks.signSession, verifySession: mocks.verifySession },
}));
vi.mock("./_core/systemRouter", async () => {
  const { router } = await import("./_core/trpc");
  return { systemRouter: router({}) };
});
vi.mock("../drizzle/schema", () => schema);
vi.mock("drizzle-orm", () => ({
  eq: (...a: any[]) => expression("eq", ...a),
  and: (...a: any[]) => expression("and", ...a),
  gte: (...a: any[]) => expression("gte", ...a),
  isNull: (...a: any[]) => expression("isNull", ...a),
  isNotNull: (...a: any[]) => expression("isNotNull", ...a),
  desc: (v: any) => v,
  sql: tagged,
}));
vi.mock("./stripe", () => ({
  preflightCheckout: mocks.preflightCheckout,
  createCheckoutSession: mocks.createCheckoutSession,
  createBillingPortalSession: mocks.createBillingPortalSession,
  PRODUCTS: {
    coin10: { kind: "coin_pack", amountCents: 200, coins: 10 },
    coin30: { kind: "coin_pack", amountCents: 500, coins: 30 },
    coin75: { kind: "coin_pack", amountCents: 1000, coins: 75 },
    wisp: { kind: "premium", planTier: "wisp", amountCents: 300, coins: 30 },
    nebula: {
      kind: "premium",
      planTier: "nebula",
      amountCents: 800,
      coins: 75,
    },
    supernova: {
      kind: "premium",
      planTier: "supernova",
      amountCents: 1800,
      coins: 150,
    },
  },
}));
import { appRouter } from "./routers";
import {
  OWNER_COOKIE,
  signOwnerSession,
  redeemBetaCode,
  hashBetaCode,
} from "./beta";
import { triageBetaBlocker } from "./betaModeration";
import { COOKIE_NAME } from "../shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
const origin = "https://sky-studio.manus.space";
const attemptId = "11111111-1111-4111-8111-111111111111";
const resetAt = new Date("2027-01-01");
const refundContext = { resetAt, premium: true, planTier: "nebula" };
let user: any;
let paper: any;
const context = (signed: any = user, owner = true) =>
  ({
    user: signed && { ...signed },
    req: {
      protocol: "https",
      headers: {
        origin,
        cookie: owner ? `${OWNER_COOKIE}=synthetic-owner` : "",
      },
      socket: { remoteAddress: "synthetic-peer" },
    },
    res: { clearCookie: vi.fn(), cookie: vi.fn() },
  }) as any;
const caller = () => appRouter.createCaller(context());
const draft = {
  id: 7,
  title: "A question",
  body: "Observations",
  focus: "Astronomy",
  tags: [],
};
const savedPaper = {
  source: "arxiv",
  externalId: "test",
  title: "Study",
  authors: "Author",
  abstract: "Abstract",
  year: 2026,
  url: "https://arxiv.org/abs/1234.56789",
  pdfUrl: null,
};
beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetAllMocks();
  reset();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("ROUTERS_FIX_AUDIT_FORBIDS_NETWORK");
    })
  );
  mocks.getDb.mockResolvedValue(makeDb());
  user = {
    id: 1,
    name: "Synthetic",
    email: "synthetic@example.invalid",
    loginMethod: "email",
    passwordHash: "mock-only",
    emailVerifiedAt: new Date("2026-01-01"),
    sessionVersion: 7,
    aiProcessingConsent: true,
    premium: true,
    planTier: "nebula",
    aiCredits: 2,
    focus: "Astronomy",
    focusValidated: false,
    stripeCustomerId: "cus_authoritative",
    stripeSubscriptionId: null,
    betaInviteId: null,
  };
  paper = {
    id: 8,
    userId: 1,
    title: "Study",
    authors: "Author",
    abstract: "Context",
  };
  mocks.getUserById.mockImplementation(async (id: number) =>
    id === 1 ? { ...user } : { ...user, id }
  );
  mocks.getUserBillingState.mockImplementation(async () => ({ ...user }));
  mocks.reserveCheckoutAttempt.mockImplementation(async () => ({
    idempotencyKey: "scoped-integration-key",
    sessionId: null,
    url: null,
    email: user.email,
    customerId: user.stripeCustomerId,
  }));
  mocks.getArticleById.mockResolvedValue(undefined);
  mocks.getSavedPaper.mockImplementation(async () => ({ ...paper }));
  mocks.safeSelfUser.mockImplementation(v => v);
  mocks.saveDraft.mockResolvedValue(7);
  mocks.publishArticle.mockResolvedValue({ articleId: 7, coins: 9 });
  mocks.listConciergeInferenceHistory.mockResolvedValue([]);
  mocks.listTeamInferenceHistory.mockResolvedValue([]);
  mocks.listConciergeMessages.mockResolvedValue([
    { role: "user", content: "Preserved display history" },
  ]);
  mocks.listTeamMessages.mockResolvedValue([]);
  mocks.getTeamConsentStatus.mockResolvedValue({
    memberCount: 2,
    allConsented: true,
  });
  mocks.consumeAiCredit.mockResolvedValue({
    creditsRemaining: 1,
    resetAt,
    refundContext,
  });
  mocks.refundAiCredit.mockResolvedValue(true);
  mocks.conciergeReply.mockImplementation(async (_history, _prompt, guard) => {
    await guard(new AbortController().signal);
    return "Complete synthetic reply";
  });
  mocks.createCheckoutSession.mockResolvedValue({
    sessionId: "cs_synthetic",
    url: "https://checkout.example.invalid/synthetic",
  });
  mocks.createBillingPortalSession.mockResolvedValue({
    url: "https://portal.example.invalid/synthetic",
  });
  mocks.verifySession.mockImplementation(async token =>
    token === "synthetic-owner" ? { openId: "owner:sky-studio" } : null
  );
  mocks.signSession.mockResolvedValue("synthetic-owner");
  for (const fn of [
    mocks.listPublishedArticles,
    mocks.listUserPublishedArticles,
    mocks.listReports,
    mocks.listPendingFeedback,
    mocks.listPendingFocus,
    mocks.listBetaBlockers,
  ])
    fn.mockResolvedValue([]);
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ROUTERS-FIX-AUDIT owner/session lifecycle", () => {
  it("OWNER-01 logout clears both identities only after revocation succeeds", async () => {
    const ctx = context();
    await appRouter.createCaller(ctx).auth.logout();
    expect(mocks.revokeAllSessions).toHaveBeenCalledWith(1);
    expect(ctx.res.clearCookie).toHaveBeenCalledWith(
      COOKIE_NAME,
      expect.any(Object)
    );
    expect(ctx.res.clearCookie).toHaveBeenCalledWith(
      OWNER_COOKIE,
      getSessionCookieOptions(ctx.req)
    );
    mocks.revokeAllSessions.mockRejectedValueOnce(
      new Error("synthetic unavailable")
    );
    const failed = context();
    await expect(
      appRouter.createCaller(failed).auth.logout()
    ).rejects.toThrow();
    expect(failed.res.clearCookie).not.toHaveBeenCalled();
  });
  it("OWNER-01 code-only owner lock is idempotent and matches issuance cookie identity", async () => {
    const ctx = context(null);
    await signOwnerSession(ctx.res, ctx.req);
    await expect(appRouter.createCaller(ctx).owner.lock()).resolves.toEqual({
      success: true,
    });
    const issued = ctx.res.cookie.mock.calls[0][2];
    const { maxAge, ...options } = issued;
    expect(maxAge).toBe(43200000);
    expect(ctx.res.clearCookie).toHaveBeenCalledWith(OWNER_COOKIE, options);
    expect(mocks.revokeAllSessions).not.toHaveBeenCalled();
  });
  it("OWNER-02 report paging sends status BEFORE the DB limit and queue remains open-only", async () => {
    mocks.listReports.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(
      await caller().owner.reportsPage({
        status: "closed",
        limit: 2,
        offset: 10,
      })
    ).toEqual({ items: [{ id: 1 }, { id: 2 }], nextOffset: 12 });
    expect(mocks.listReports).toHaveBeenCalledWith(3, {
      status: "closed",
      offset: 10,
    });
    await caller().owner.reviewQueue();
    expect(mocks.listReports).toHaveBeenCalledWith(100, { status: "open" });
  });
  it("OWNER-03 expected focus and pending-note snapshot survive RPC parsing and conflict remains typed", async () => {
    const input = {
      userId: 1,
      approved: true,
      reason: "Reviewed the current topic",
      expectedFocus: "Astronomy",
      expectedStatus: "PENDING_MANUAL_REVIEW: staged",
    };
    await caller().owner.reviewFocus(input);
    expect(mocks.reviewFocus).toHaveBeenCalledWith(1, true, input.reason, {
      expectedFocus: input.expectedFocus,
      expectedStatus: input.expectedStatus,
    });
    mocks.reviewFocus.mockRejectedValueOnce(new Error("FOCUS_REVIEW_CONFLICT"));
    await expect(caller().owner.reviewFocus(input)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "FOCUS_REVIEW_CONFLICT",
    });
  });
  it("private owner endpoints deny ordinary admin before any DB action", async () => {
    const api = appRouter.createCaller(
      context({ ...user, role: "admin" }, false)
    );
    await expect(api.owner.reportsPage({})).rejects.toThrow(
      "OWNER_ACCESS_REQUIRED"
    );
    await expect(
      api.owner.reviewFocus({
        userId: 1,
        approved: true,
        reason: "Review reason long enough",
      })
    ).rejects.toThrow("OWNER_ACCESS_REQUIRED");
    expect(mocks.listReports).not.toHaveBeenCalled();
    expect(mocks.reviewFocus).not.toHaveBeenCalled();
  });
  it("OWNER-05 reports return authoritative unchanged state without inventing success", async () => {
    mocks.resolveReport.mockResolvedValue({
      changed: false,
      status: "resolved",
    });
    expect(
      await caller().owner.resolveReport({
        id: 9,
        status: "resolved",
        reviewerNote: "Reviewed carefully",
      })
    ).toEqual({ changed: false, status: "resolved" });
    mocks.resolveReport.mockRejectedValueOnce(new Error("REPORT_NOT_FOUND"));
    await expect(
      caller().owner.resolveReport({
        id: 987,
        status: "resolved",
        reviewerNote: "Reviewed carefully",
      })
    ).rejects.toThrow("REPORT_NOT_FOUND");
  });
  it("OWNER-06 closed, unchanged, missing blockers report current state; no false triage", async () => {
    state.rows.betaFeedback.push(
      { id: 9, status: "closed" },
      { id: 10, status: "triaged" },
      { id: 11, status: "open" }
    );
    expect(await triageBetaBlocker(9, "triaged")).toEqual({
      changed: false,
      status: "closed",
      found: true,
    });
    expect(await triageBetaBlocker(10, "triaged")).toEqual({
      changed: false,
      status: "triaged",
      found: true,
    });
    expect(await triageBetaBlocker(999, "closed")).toEqual({
      changed: false,
      status: null,
      found: false,
    });
    expect(await triageBetaBlocker(11, "triaged")).toEqual({
      changed: true,
      status: "triaged",
      found: true,
    });
  });
});

describe("ROUTERS-FIX-AUDIT drafts/publication/discovery/storage", () => {
  it("R07 optional expected revision preserves explicit null and legacy numeric save contract", async () => {
    expect(
      await caller().articles.saveDraft({ ...draft, expectedRevisionId: null })
    ).toBe(7);
    expect(mocks.saveDraft.mock.calls[0][1].expectedRevisionId).toBeNull();
    await caller().articles.saveDraft(draft);
    expect(mocks.saveDraft.mock.calls[1][1]).not.toHaveProperty(
      "expectedRevisionId"
    );
    mocks.saveDraft.mockRejectedValueOnce(new Error("DRAFT_CONFLICT"));
    await expect(
      caller().articles.saveDraft({ ...draft, expectedRevisionId: 44 })
    ).rejects.toMatchObject({ code: "CONFLICT", message: "DRAFT_CONFLICT" });
  });
  it("R11 missing saved focus denies before publication but pending focus and acknowledgements survive", async () => {
    user.focus = null;
    await expect(caller().articles.publish(draft)).rejects.toThrow(
      "FOCUS_REQUIRED"
    );
    expect(mocks.publishArticle).not.toHaveBeenCalled();
    user.focus = "Astronomy";
    user.focusValidated = false;
    await caller().articles.publish(draft);
    user.focus = null;
    mocks.getArticleById.mockResolvedValue({
      id: 7,
      authorId: 1,
      status: "published",
    });
    await expect(caller().articles.publish(draft)).resolves.toMatchObject({
      articleId: 7,
    });
    // Client-ID-only acknowledgements require the DB's locked prerequisite, not a guessed preflight.
    await expect(
      caller().articles.publish({
        ...draft,
        id: undefined,
        clientDraftId: attemptId,
      })
    ).resolves.toMatchObject({ articleId: 7 });
  });
  it("D08 discovery filters are passed before paging; All work is a legitimate focus, not a sentinel", async () => {
    mocks.listPublishedArticles.mockResolvedValue([
      { id: 1 },
      { id: 2 },
      { id: 3 },
    ]);
    expect(
      await caller().articles.listPage({
        limit: 2,
        offset: 20,
        search: "older study",
        focus: "All work",
        sort: "discussed",
      })
    ).toEqual({ items: [{ id: 1 }, { id: 2 }], nextOffset: 22 });
    expect(mocks.listPublishedArticles).toHaveBeenCalledWith(1, {
      limit: 3,
      offset: 20,
      search: "older study",
      focus: "All work",
      sort: "discussed",
    });
    await caller().articles.listPage({ focus: null });
    expect(mocks.listPublishedArticles.mock.calls[1][1].focus).toBeNull();
    expect(await caller().articles.list()).toHaveLength(3);
  });
  it("D07 published shelf is owner-scoped with a continuation independent of mixed drafts", async () => {
    mocks.listUserPublishedArticles.mockResolvedValue([{ id: 201 }]);
    expect(
      await caller().articles.publishedPage({ limit: 2, offset: 200 })
    ).toEqual({ items: [{ id: 201 }], nextOffset: null });
    expect(mocks.listUserPublishedArticles).toHaveBeenCalledWith(1, {
      limit: 3,
      offset: 200,
    });
  });
  it("D09 exact feedback totals and visibility-aware continuation are preserved", async () => {
    const envelope = { items: [{ id: 100 }], total: 101, nextOffset: 1 };
    mocks.listArticleFeedbackPage.mockResolvedValue(envelope);
    expect(
      await caller().articles.feedbackPage({ articleId: 7, limit: 1 })
    ).toEqual({
      ...envelope,
      items: [{ id: 100, aiReason: "Approved for publication." }],
    });
    expect(mocks.listArticleFeedbackPage).toHaveBeenCalledWith(1, 7, {
      limit: 1,
      offset: 0,
    });
  });
  it.each([
    { year: 2147483648 },
    { year: -2147483649 },
    { url: "https://example.invalid/" + "x".repeat(65536) },
    { pdfUrl: "https://example.invalid/" + "x".repeat(65536) },
  ])("T8 storage incompatible metadata rejects before save: %j", async bad => {
    await expect(
      caller().research.save({ ...savedPaper, ...bad } as any)
    ).rejects.toThrow();
    expect(mocks.savePaper).not.toHaveBeenCalled();
  });
  it("T8 signed-INT boundaries, null year and established HTTP ArXiv URLs remain compatible", async () => {
    for (const year of [-2147483648, 2147483647, null])
      await caller().research.save({
        ...savedPaper,
        year,
        url: "http://arxiv.org/abs/1234.56789",
      });
    expect(mocks.savePaper).toHaveBeenCalledTimes(3);
  });
});

describe("ROUTERS-FIX-AUDIT Qwen bounded context and accounting", () => {
  it("QWEN-02 personal inference loads only eight recent entries; display history remains separate", async () => {
    const bounded = [
      { role: "user", content: "Recent" },
      { role: "assistant", content: "Answer" },
    ];
    mocks.listConciergeInferenceHistory.mockResolvedValue(bounded);
    await caller().concierge.send({ prompt: "Small follow-up" });
    expect(mocks.listConciergeInferenceHistory).toHaveBeenCalledWith(1, 8);
    expect(mocks.listConciergeMessages).not.toHaveBeenCalled();
    expect(mocks.conciergeReply.mock.calls[0][0]).toEqual(bounded);
    expect(await caller().concierge.history()).toEqual([
      { role: "user", content: "Preserved display history" },
    ]);
  });
  it.each(["personal", "tutor", "team"])(
    "QWEN-07 %s refund reports returned / declined / unknown truthfully",
    async route => {
      mocks.conciergeReply.mockRejectedValue(
        new Error("synthetic private provider detail")
      );
      const send = () =>
        route === "personal"
          ? caller().concierge.send({ prompt: "Question" })
          : route === "tutor"
            ? caller().research.tutor({
                paperId: 8,
                quote: "Passage",
                question: "Why?",
              })
            : caller().teams.send({ teamId: 5, prompt: "Question" });
      await expect(send()).rejects.toMatchObject({
        message: "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED",
      });
      mocks.refundAiCredit.mockResolvedValue(false);
      const declined = await send().catch(e => e);
      expect(declined.message).toBe(
        "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED"
      );
      expect(declined.message).not.toMatch(
        /credit was returned|private provider/
      );
      mocks.refundAiCredit.mockRejectedValue(
        new Error("synthetic private SQL")
      );
      const unknown = await send().catch(e => e);
      expect(unknown.message).toBe(
        "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN"
      );
      expect(unknown.message).not.toMatch(/credit was returned|private SQL/);
    }
  );
  it("QWEN-03 maximum paper selection and question are intact; optional context fits BEFORE debit", async () => {
    paper = {
      id: 8,
      userId: 1,
      title: "T".repeat(500),
      authors: "A".repeat(2000),
      abstract: "B".repeat(10000),
    };
    const quote = "中".repeat(5000),
      question = "?".repeat(1500);
    await caller().research.tutor({ paperId: 8, quote, question });
    const prompt = mocks.conciergeReply.mock.calls[0][1];
    expect(prompt.length).toBeLessThanOrEqual(16000);
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(48000);
    expect(prompt).toContain(`Selected passage: ${quote}`);
    expect(prompt).toContain(`Tutor question: ${question}`);
    expect(mocks.consumeAiCredit).toHaveBeenCalledOnce();
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
  });
  it("QWEN-03 optional metadata is read and budgeted before the reservation begins", async () => {
    let abstractRead = false;
    mocks.getSavedPaper.mockResolvedValue({
      id: 8,
      userId: 1,
      title: "Title",
      authors: "Author",
      get abstract() {
        abstractRead = true;
        return "🧪".repeat(5000);
      },
    });
    mocks.consumeAiCredit.mockImplementation(async () => {
      expect(abstractRead).toBe(true);
      return { creditsRemaining: 1, resetAt, refundContext };
    });
    await caller().research.tutor({
      paperId: 8,
      quote: "Q".repeat(5000),
      question: "?".repeat(1500),
    });
    const prompt = mocks.conciergeReply.mock.calls[0][1];
    expect(prompt.length).toBeLessThanOrEqual(16000);
    expect(prompt).not.toMatch(/[\uD800-\uDBFF]\nSelected passage/);
  });
  it("precise queued authorization denial survives a failed refund without private writes", async () => {
    mocks.conciergeReply.mockImplementation(async (_h, _p, guard) => {
      user.sessionVersion++;
      await guard(new AbortController().signal);
      return "must not persist";
    });
    mocks.refundAiCredit.mockRejectedValue(
      new Error("synthetic DB unavailable")
    );
    await expect(
      caller().concierge.send({ prompt: "Question" })
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_REVOKED",
    });
    expect(mocks.addConciergeTurn).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
  });
});

describe("ROUTERS-FIX-AUDIT team lifecycle and consent", () => {
  it("T04 one-member send denies before debit while preserved room history remains readable", async () => {
    mocks.getTeamConsentStatus.mockResolvedValue({
      memberCount: 1,
      allConsented: true,
    });
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Question" })
    ).rejects.toThrow("TEAM_AI_CONSENT_REQUIRED");
    expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
    expect(mocks.conciergeReply).not.toHaveBeenCalled();
    await expect(caller().teams.messages({ teamId: 5 })).resolves.toEqual([]);
  });
  it("T04 member leaving during provider execution prevents a final write and refunds only the sender", async () => {
    mocks.conciergeReply.mockImplementation(async (_h, _p, guard) => {
      await guard(new AbortController().signal);
      mocks.getTeamConsentStatus.mockResolvedValue({
        memberCount: 1,
        allConsented: true,
      });
      return "Must not persist";
    });
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Question" })
    ).rejects.toThrow("TEAM_AI_CONSENT_REQUIRED");
    expect(mocks.addTeamConciergeTurn).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
  });
  it("T03 leave delegates exactly one user's membership lifecycle and does not delete shared data", async () => {
    expect(await caller().teams.leave({ teamId: 5 })).toEqual({ left: true });
    expect(mocks.leaveTeam).toHaveBeenCalledWith(1, 5);
    mocks.leaveTeam.mockRejectedValueOnce(new Error("TEAM_ACCESS_DENIED"));
    await expect(caller().teams.leave({ teamId: 5 })).rejects.toThrow(
      "TEAM_ACCESS_DENIED"
    );
  });
  it("T11 beta-only last credit funds one dispatch without creating new credits", async () => {
    Object.assign(user, {
      premium: false,
      planTier: "free",
      betaInviteId: 9,
      aiCredits: 1,
    });
    mocks.consumeAiCredit.mockImplementation(async () => {
      user.aiCredits = 0;
      return { creditsRemaining: 0, resetAt, refundContext };
    });
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Beta question" })
    ).resolves.toMatchObject({ creditsRemaining: 0 });
    expect(mocks.consumeAiCredit).toHaveBeenCalledOnce();
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Another question" })
    ).rejects.toThrow("TEAM_CONCIERGE_CREDITS_REQUIRED");
  });
  it("T11 last-beta-credit exception cannot authorize a changed period while queued", async () => {
    Object.assign(user, {
      premium: false,
      planTier: "free",
      betaInviteId: 9,
      aiCredits: 1,
      aiCreditsResetAt: resetAt,
    });
    mocks.consumeAiCredit.mockImplementation(async () => {
      user.aiCredits = 0;
      return { creditsRemaining: 0, resetAt, refundContext };
    });
    mocks.conciergeReply.mockImplementation(async (_h, _p, guard) => {
      user.aiCreditsResetAt = null;
      await guard(new AbortController().signal);
      return "forbidden";
    });
    mocks.refundAiCredit.mockResolvedValue(false);
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Question" })
    ).rejects.toThrow("TEAM_CONCIERGE_CREDITS_REQUIRED");
    expect(mocks.addTeamConciergeTurn).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
  });
  it("QWEN-02 bounded captured team writer loses consent while queued: no dispatch or persistence", async () => {
    mocks.listTeamInferenceHistory.mockResolvedValue([
      { userId: 3, role: "user", content: "Preserved writer" },
    ]);
    mocks.conciergeReply.mockImplementation(async (_h, _p, guard) => {
      mocks.getUserById.mockImplementation(async id =>
        id === 3 ? { ...user, id: 3, aiProcessingConsent: false } : { ...user }
      );
      await guard(new AbortController().signal);
      return "forbidden";
    });
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Question" })
    ).rejects.toThrow("TEAM_AI_CONSENT_REQUIRED");
    expect(mocks.listTeamInferenceHistory).toHaveBeenCalledWith(1, 5, 8);
    expect(mocks.listTeamMessages).not.toHaveBeenCalled();
    expect(mocks.addTeamConciergeTurn).not.toHaveBeenCalled();
  });
});

describe("ROUTERS-FIX-AUDIT authoritative billing preflight", () => {
  it("B04 active subscription in fresh DB binding rejects even when context falsely says unbound", async () => {
    const ctx = context();
    user.stripeSubscriptionId = "sub_fresh";
    await expect(
      appRouter
        .createCaller(ctx)
        .payments.checkout({ productId: "supernova", origin, attemptId })
    ).rejects.toThrow("SUBSCRIPTION_MANAGEMENT_REQUIRED");
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    expect(mocks.createPendingPurchase).not.toHaveBeenCalled();
  });
  it("B06 checkout, donation and portal reuse authoritative customer instead of stale context", async () => {
    const ctx = context();
    user.stripeCustomerId = "cus_fresh";
    const api = appRouter.createCaller(ctx);
    await api.payments.checkout({ productId: "coin10", origin, attemptId });
    await api.payments.donation({ amountCents: 550, origin, attemptId });
    await api.payments.portal({ origin });
    for (const [request] of mocks.createCheckoutSession.mock.calls)
      expect(request.customerId).toBe("cus_fresh");
    expect(mocks.createBillingPortalSession).toHaveBeenCalledWith({
      customerId: "cus_fresh",
      origin,
    });
    expect(mocks.createPendingPurchase.mock.calls[0].slice(0, 4)).toEqual([
      1,
      "coin_pack",
      200,
      10,
    ]);
    expect(mocks.createPendingPurchase.mock.calls[1].slice(0, 4)).toEqual([
      1,
      "donation",
      550,
      0,
    ]);
  });
  it("B04 beta premium with no Stripe subscription remains eligible to purchase recurring plan", async () => {
    Object.assign(user, {
      premium: true,
      planTier: "supernova",
      betaInviteId: 9,
      stripeSubscriptionId: null,
    });
    await expect(
      caller().payments.checkout({ productId: "nebula", origin, attemptId })
    ).resolves.toMatchObject({ sessionId: "cs_synthetic" });
  });
  it.each([
    "https://foreign.example.invalid",
    `${origin}/path`,
    "https://user@sky-studio.manus.space",
    "http://sky-studio.manus.space",
    `${origin}/?query=1`,
  ])(
    "B03 untrusted return origin %s rejects all payment routes before provider",
    async badOrigin => {
      const api = caller();
      await expect(
        api.payments.checkout({
          productId: "coin10",
          origin: badOrigin,
          attemptId,
        })
      ).rejects.toThrow();
      await expect(
        api.payments.donation({
          amountCents: 100,
          origin: badOrigin,
          attemptId,
        })
      ).rejects.toThrow();
      await expect(
        api.payments.portal({ origin: badOrigin })
      ).rejects.toThrow();
      expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
      expect(mocks.createBillingPortalSession).not.toHaveBeenCalled();
    }
  );
  it("billing denies a newly revoked session before any provider or pending purchase", async () => {
    const ctx = context();
    user.sessionVersion++;
    await expect(
      appRouter
        .createCaller(ctx)
        .payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toThrow("SESSION_REVOKED");
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });
});

describe("ROUTERS-FIX-AUDIT beta calendar boundaries", () => {
  it("QWEN-08 beta admission anniversary clamps January 31 to February and preserves invite binding", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-31T12:00:00Z"));
    state.rows.users.push({ ...user, betaInviteId: null });
    state.rows.platformSettings.push({ key: "release_phase", value: "beta" });
    const code = "synthetic-never-issued-code";
    state.rows.betaInvites.push({
      id: 9,
      codeHash: hashBetaCode(code),
      usedBy: null,
      usedAt: null,
    });
    const result = await redeemBetaCode(1, code);
    expect(result.until?.toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(state.rows.betaInvites[0].usedBy).toBe(1);
    expect(state.rows.users[0].betaInviteId).toBe(9);
  });
});

describe("readiness no-write checkout preflight", () => {
  it.each(["checkout", "donation"] as const)(
    "%s unavailable configuration never allocates a reservation",
    async kind => {
      mocks.preflightCheckout.mockImplementation(() => {
        throw new Error("BILLING_UNAVAILABLE");
      });
      const run =
        kind === "checkout"
          ? caller().payments.checkout({
              productId: "coin10",
              origin,
              attemptId,
            })
          : caller().payments.donation({ amountCents: 100, origin, attemptId });
      await expect(run).rejects.toThrow("BILLING_UNAVAILABLE");
      expect(mocks.reserveCheckoutAttempt).not.toHaveBeenCalled();
      expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
      expect(mocks.createPendingPurchase).not.toHaveBeenCalled();
    }
  );
  it("checkout storage denial cannot contact Stripe", async () => {
    const { TRPCError } = await import("@trpc/server");
    mocks.reserveCheckoutAttempt.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "STORAGE_LIMIT_REACHED",
      })
    );
    await expect(
      caller().payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toThrow("STORAGE_LIMIT_REACHED");
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    expect(mocks.createPendingPurchase).not.toHaveBeenCalled();
  });
});

describe("locked reservation billing dispatch", () => {
  it.each(["checkout", "donation"] as const)(
    "%s uses the locked reservation after an earlier customer read becomes stale",
    async kind => {
      mocks.getUserBillingState.mockResolvedValue({
        ...user,
        email: "old@example.invalid",
        stripeCustomerId: null,
      });
      mocks.reserveCheckoutAttempt.mockResolvedValue({
        idempotencyKey: "locked-key",
        sessionId: null,
        url: null,
        email: "current@example.invalid",
        customerId: "cus_locked",
      });
      const api = caller();
      if (kind === "checkout")
        await api.payments.checkout({ productId: "nebula", origin, attemptId });
      else await api.payments.donation({ amountCents: 500, origin, attemptId });
      expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({
          email: "current@example.invalid",
          customerId: "cus_locked",
          idempotencyKey: "locked-key",
        })
      );
    }
  );
});
