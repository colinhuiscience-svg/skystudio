import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  getArticleById: vi.fn(),
  getSavedPaper: vi.fn(),
  addPendingFeedback: vi.fn(),
  addFeedback: vi.fn(),
  preflightFeedbackStorage: vi.fn(),
  updateProfile: vi.fn(),
  recordEvent: vi.fn(),
  safeSelfUser: vi.fn(
    (user: any) => user && { id: user.id, focus: user.focus }
  ),
  assertTeamAccess: vi.fn(),
  assertNotBlocked: vi.fn(),
  getTeamConsentStatus: vi.fn(),
  listTeamMessages: vi.fn(),
  listTeamInferenceHistory: vi.fn(),
  listConciergeMessages: vi.fn(),
  listConciergeInferenceHistory: vi.fn(),
  consumeAiCredit: vi.fn(),
  refundAiCredit: vi.fn(),
  addTeamConciergeTurn: vi.fn(),
  addConciergeTurn: vi.fn(),
  evaluateFocus: vi.fn(),
  reviewFeedback: vi.fn(),
  conciergeReply: vi.fn(),
}));
vi.mock("./db", () => ({ ...mocks, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./ai", () => ({
  evaluateFocus: mocks.evaluateFocus,
  reviewFeedback: mocks.reviewFeedback,
  conciergeReply: mocks.conciergeReply,
}));
vi.mock("./beta", () => ({}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
import { appRouter } from "./routers";

const userFixture = (id: number) => ({
  id,
  name: `Synthetic ${id}`,
  openId: `email:synthetic-${id}`,
  loginMethod: "email",
  passwordHash: "synthetic-only",
  email: `synthetic-${id}@example.test`,
  emailVerifiedAt: new Date("2026-01-01"),
  sessionVersion: 7,
  role: "user",
  aiProcessingConsent: true,
  premium: true,
  planTier: "nebula",
});
let users: Map<number, any>;
let article: any;
let paper: any;
let teamDenial: string | undefined;
const refundContext = {
  resetAt: new Date("2027-01-01"),
  premium: true,
  planTier: "nebula",
};
const caller = () =>
  appRouter.createCaller({
    user: { ...userFixture(1) } as never,
    req: { headers: {} } as never,
    res: {} as never,
  });

// Simulates acquiring a previously occupied Qwen slot. No network or shared DB.
function queued(
  model: ReturnType<typeof vi.fn>,
  guardIndex: number,
  result: unknown
) {
  let acquired!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => {
    acquired = resolve;
  });
  const slot = new Promise<void>(resolve => {
    release = resolve;
  });
  const dispatch = vi.fn();
  model.mockImplementation(async (...args: unknown[]) => {
    const guard = args[guardIndex];
    acquired();
    await slot;
    if (typeof guard !== "function") throw new Error("MISSING_DISPATCH_GUARD");
    await guard(new AbortController().signal);
    dispatch();
    return result;
  });
  return { entered, release, dispatch };
}
const noPrivateWrites = () => {
  expect(mocks.updateProfile).not.toHaveBeenCalled();
  expect(mocks.addPendingFeedback).not.toHaveBeenCalled();
  expect(mocks.addFeedback).not.toHaveBeenCalled();
  expect(mocks.addConciergeTurn).not.toHaveBeenCalled();
  expect(mocks.addTeamConciergeTurn).not.toHaveBeenCalled();
};
beforeEach(() => {
  vi.resetAllMocks();
  users = new Map([
    [1, userFixture(1)],
    [2, userFixture(2)],
    [3, userFixture(3)],
  ]);
  article = {
    id: 4,
    authorId: 2,
    status: "published",
    moderationHidden: false,
    title: "Synthetic study",
    excerpt: "Synthetic abstract",
    body: "Synthetic article",
  };
  paper = {
    id: 8,
    userId: 1,
    title: "Synthetic paper",
    authors: "Synthetic author",
    abstract: "Synthetic abstract",
  };
  teamDenial = undefined;
  mocks.getUserById.mockImplementation(
    async (id: number) => users.get(id) && { ...users.get(id) }
  );
  mocks.getArticleById.mockImplementation(
    async () => article && { ...article }
  );
  mocks.preflightFeedbackStorage.mockResolvedValue(null);
  mocks.getSavedPaper.mockImplementation(async () => paper && { ...paper });
  mocks.assertTeamAccess.mockImplementation(async () => {
    if (teamDenial) throw new Error(teamDenial);
  });
  mocks.assertNotBlocked.mockResolvedValue(undefined);
  mocks.getTeamConsentStatus.mockResolvedValue({
    allConsented: true,
    memberCount: 2,
    consentingCount: 2,
  });
  mocks.listTeamInferenceHistory.mockResolvedValue([
    { userId: 3, role: "user", content: "Synthetic historical contribution" },
    { userId: 3, role: "assistant", content: "Synthetic historical reply" },
  ]);
  mocks.listConciergeInferenceHistory.mockResolvedValue([
    { role: "user", content: "Synthetic personal history" },
    { role: "assistant", content: "Synthetic personal reply" },
  ]);
  mocks.listTeamMessages.mockResolvedValue([
    {
      message: {
        userId: 3,
        role: "user",
        content: "Synthetic historical contribution",
      },
    },
  ]);
  mocks.listConciergeMessages.mockResolvedValue([
    { role: "user", content: "Synthetic personal history" },
  ]);
  mocks.consumeAiCredit.mockResolvedValue({
    creditsRemaining: 99,
    resetAt: refundContext.resetAt,
    refundContext,
  });
  mocks.refundAiCredit.mockResolvedValue(true);
  mocks.addPendingFeedback.mockResolvedValue({
    id: 9,
    status: "pending",
    reward: 0,
  });
  mocks.addFeedback.mockResolvedValue({ id: 9, status: "approved", reward: 3 });
  mocks.updateProfile.mockImplementation(async (_id, values) => ({
    ...users.get(1),
    ...values,
  }));
  mocks.safeSelfUser.mockImplementation(
    user => user && { id: user.id, focus: user.focus }
  );
});

describe("fresh authorization after Qwen queue acquisition", () => {
  it("keeps DATABASE_URL empty for all synthetic tests", () => {
    expect(process.env.DATABASE_URL).toBe("");
  });
  it.each([
    [
      "withdrawal",
      (user: any) => {
        user.aiProcessingConsent = false;
      },
      "AI_CONSENT_REQUIRED",
    ],
    [
      "retirement",
      (user: any) => {
        user.email = null;
        user.loginMethod = null;
      },
      "USER_NOT_FOUND",
    ],
    [
      "session revocation",
      (user: any) => {
        user.sessionVersion++;
      },
      "SESSION_REVOKED",
    ],
    [
      "verification loss",
      (user: any) => {
        user.emailVerifiedAt = null;
      },
      "EMAIL_NOT_VERIFIED",
    ],
    [
      "non-email identity",
      (user: any) => {
        user.loginMethod = "oauth";
      },
      "EMAIL_LOGIN_REQUIRED",
    ],
  ] as const)(
    "denies queued personal Concierge on sender %s and returns only its reservation",
    async (_name, change, code) => {
      const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
      const outcome = caller()
        .concierge.send({ prompt: "Synthetic question" })
        .then(
          value => value,
          error => error
        );
      await queue.entered;
      change(users.get(1));
      if (_name === "retirement") mocks.refundAiCredit.mockResolvedValue(false);
      queue.release();
      expect(await outcome).toMatchObject({
        code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/),
        message: code,
      });
      expect(queue.dispatch).not.toHaveBeenCalled();
      expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      noPrivateWrites();
    }
  );
  it("does not turn queued focus withdrawal into a manual write", async () => {
    const queue = queued(mocks.evaluateFocus, 1, {
      valid: true,
      normalizedFocus: "Robotics",
      reason: "Synthetic",
    });
    const outcome = caller()
      .focus.validate({ focus: "Robotics" })
      .catch(error => error);
    await queue.entered;
    users.get(1).aiProcessingConsent = false;
    queue.release();
    expect(await outcome).toMatchObject({
      code: "FORBIDDEN",
      message: "AI_CONSENT_REQUIRED",
    });
    expect(queue.dispatch).not.toHaveBeenCalled();
    noPrivateWrites();
    expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
  });
  it.each(["withdrawal", "retirement"])(
    "denies queued feedback when its author changes: %s",
    async change => {
      const queue = queued(mocks.reviewFeedback, 2, {
        approved: true,
        score: 80,
        reason: "Synthetic",
      });
      const outcome = caller()
        .feedback.submit({
          articleId: 4,
          body: "Please test this synthetic measurement against a baseline.",
        })
        .catch(error => error);
      await queue.entered;
      if (change === "withdrawal") users.get(2).aiProcessingConsent = false;
      else users.get(2).email = null;
      queue.release();
      expect(await outcome).toBeInstanceOf(TRPCError);
      expect(queue.dispatch).not.toHaveBeenCalled();
      expect(mocks.getArticleById).toHaveBeenCalledWith(4, 1);
      noPrivateWrites();
      expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
      expect(mocks.refundAiCredit).not.toHaveBeenCalled();
    }
  );
  it.each(["hidden", "blocked", "unpublished"])(
    "denies queued feedback after article authorization changes: %s",
    async change => {
      const queue = queued(mocks.reviewFeedback, 2, {
        approved: true,
        score: 80,
        reason: "Synthetic",
      });
      const outcome = caller()
        .feedback.submit({
          articleId: 4,
          body: "Please test this synthetic measurement against a baseline.",
        })
        .catch(error => error);
      await queue.entered;
      if (change === "hidden") article.moderationHidden = true;
      else if (change === "unpublished") article.status = "draft";
      else article = undefined; // Viewer-aware DB lookup hides blocked authors.
      queue.release();
      expect(await outcome).toMatchObject({
        code: "FORBIDDEN",
        message: "ARTICLE_NOT_FOUND",
      });
      expect(queue.dispatch).not.toHaveBeenCalled();
      noPrivateWrites();
    }
  );
  it.each(["removed", "reassigned"])(
    "denies queued tutor after saved paper is %s and refunds exactly once",
    async change => {
      const queue = queued(mocks.conciergeReply, 2, "Synthetic answer");
      const outcome = caller()
        .research.tutor({
          paperId: 8,
          quote: "Synthetic passage",
          question: "What does this mean?",
        })
        .catch(error => error);
      await queue.entered;
      if (change === "removed") paper = undefined;
      else paper.userId = 2;
      queue.release();
      expect(await outcome).toMatchObject({
        code: "FORBIDDEN",
        message: "PAPER_NOT_FOUND",
      });
      expect(queue.dispatch).not.toHaveBeenCalled();
      expect(mocks.getSavedPaper).toHaveBeenCalledTimes(2);
      expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      noPrivateWrites();
    }
  );
  it.each([
    "NO_CONTACT_RESTRICTED",
    "TEAM_ACCESS_DENIED",
    "TEAM_AI_CONSENT_REQUIRED",
  ])(
    "denies queued team %s without hiding the denial as provider failure",
    async code => {
      const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
      const outcome = caller()
        .teams.send({ teamId: 5, prompt: "Synthetic question" })
        .catch(error => error);
      await queue.entered;
      teamDenial = code;
      queue.release();
      expect(await outcome).toMatchObject({ code: "FORBIDDEN", message: code });
      expect(mocks.assertTeamAccess).toHaveBeenCalledWith(1, 5, {
        requireConsent: true,
      });
      expect(queue.dispatch).not.toHaveBeenCalled();
      expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      noPrivateWrites();
    }
  );
  it.each(["withdrawal", "retirement", "block"])(
    "rechecks represented historical team author on %s",
    async change => {
      const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
      const outcome = caller()
        .teams.send({ teamId: 5, prompt: "Synthetic question" })
        .catch(error => error);
      await queue.entered;
      if (change === "withdrawal") users.get(3).aiProcessingConsent = false;
      else if (change === "retirement") users.get(3).email = null;
      else
        mocks.assertNotBlocked.mockRejectedValue(
          new Error("NO_CONTACT_RESTRICTED")
        );
      queue.release();
      expect(await outcome).toBeInstanceOf(TRPCError);
      expect(queue.dispatch).not.toHaveBeenCalled();
      expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
      expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      noPrivateWrites();
    }
  );
  it("rechecks the sender's team plan after waiting without a second credit reservation", async () => {
    const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
    const outcome = caller()
      .teams.send({ teamId: 5, prompt: "Synthetic question" })
      .catch(error => error);
    await queue.entered;
    users.get(1).planTier = "wisp";
    mocks.refundAiCredit.mockResolvedValue(false); // DB declines a stale-period/plan refund.
    queue.release();
    expect(await outcome).toMatchObject({
      code: "FORBIDDEN",
      message: "TEAM_CONCIERGE_CREDITS_REQUIRED",
    });
    expect(queue.dispatch).not.toHaveBeenCalled();
    expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
    expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
    noPrivateWrites();
  });
  it("retains the personal success contract and charges once", async () => {
    const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
    const outcome = caller().concierge.send({ prompt: "Synthetic question" });
    await queue.entered;
    queue.release();
    expect(await outcome).toEqual({
      reply: "Synthetic reply",
      creditsRemaining: 99,
      resetAt: refundContext.resetAt,
    });
    expect(queue.dispatch).toHaveBeenCalledTimes(1);
    expect(mocks.addConciergeTurn).toHaveBeenCalledTimes(1);
    expect(mocks.addConciergeTurn).toHaveBeenCalledWith(
      1,
      "Synthetic question",
      "Synthetic reply"
    );
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
  });
  it.each(["focus", "feedback", "tutor", "team"])(
    "rechecks active sender on every queued %s dispatch",
    async route => {
      const model =
        route === "focus"
          ? mocks.evaluateFocus
          : route === "feedback"
            ? mocks.reviewFeedback
            : mocks.conciergeReply;
      const queue = queued(model, route === "focus" ? 1 : 2, "Not dispatched");
      const api = caller();
      const task =
        route === "focus"
          ? api.focus.validate({ focus: "Robotics" })
          : route === "feedback"
            ? api.feedback.submit({
                articleId: 4,
                body: "Please test this synthetic measurement against a baseline.",
              })
            : route === "tutor"
              ? api.research.tutor({
                  paperId: 8,
                  quote: "Synthetic passage",
                  question: "Explain?",
                })
              : api.teams.send({ teamId: 5, prompt: "Synthetic question" });
      const outcome = task.catch(error => error);
      await queue.entered;
      users.get(1).email = null;
      mocks.refundAiCredit.mockResolvedValue(false);
      queue.release();
      expect(await outcome).toMatchObject({
        code: "UNAUTHORIZED",
        message: "USER_NOT_FOUND",
      });
      expect(queue.dispatch).not.toHaveBeenCalled();
      noPrivateWrites();
      if (route === "focus" || route === "feedback") {
        expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
        expect(mocks.refundAiCredit).not.toHaveBeenCalled();
      } else {
        expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
        expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
        expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      }
    }
  );
  it("denies queued feedback when the currently visible article has a different author", async () => {
    const queue = queued(mocks.reviewFeedback, 2, {
      approved: true,
      score: 80,
      reason: "Synthetic",
    });
    const outcome = caller()
      .feedback.submit({
        articleId: 4,
        body: "Please test this synthetic measurement against a baseline.",
      })
      .catch(error => error);
    await queue.entered;
    article.authorId = 3;
    queue.release();
    expect(await outcome).toMatchObject({
      code: "FORBIDDEN",
      message: "ARTICLE_NOT_FOUND",
    });
    expect(queue.dispatch).not.toHaveBeenCalled();
    noPrivateWrites();
  });
  it("fails closed on a guard database error without exposing it or saving manual focus", async () => {
    const queue = queued(mocks.evaluateFocus, 1, { valid: true });
    const outcome = caller()
      .focus.validate({ focus: "Robotics" })
      .catch(error => error);
    await queue.entered;
    mocks.getUserById.mockRejectedValue(
      new Error("synthetic confidential driver detail")
    );
    queue.release();
    expect(await outcome).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "AI_AUTHORIZATION_UNAVAILABLE",
    });
    expect(queue.dispatch).not.toHaveBeenCalled();
    noPrivateWrites();
  });
  it("preserves queued block denial even if its exact-context refund fails", async () => {
    const queue = queued(mocks.conciergeReply, 2, "Synthetic reply");
    const outcome = caller()
      .teams.send({ teamId: 5, prompt: "Synthetic question" })
      .catch(error => error);
    await queue.entered;
    teamDenial = "NO_CONTACT_RESTRICTED";
    mocks.refundAiCredit.mockRejectedValue(
      new Error("Synthetic database offline")
    );
    queue.release();
    expect(await outcome).toMatchObject({
      code: "FORBIDDEN",
      message: "NO_CONTACT_RESTRICTED",
    });
    expect(queue.dispatch).not.toHaveBeenCalled();
    expect(mocks.consumeAiCredit).toHaveBeenCalledTimes(1);
    expect(mocks.refundAiCredit).toHaveBeenCalledTimes(1);
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
    noPrivateWrites();
  });
});

describe("manual fallback is not an authorization bypass", () => {
  it("still allows explicit manual focus and authorized provider-unavailable feedback", async () => {
    users.get(1).aiProcessingConsent = false;
    expect(
      await caller().focus.validate({ focus: "Robotics", mode: "manual" })
    ).toMatchObject({ pending: true, valid: false });
    expect(mocks.evaluateFocus).not.toHaveBeenCalled();
    users.get(1).aiProcessingConsent = true;
    mocks.reviewFeedback.mockRejectedValue(new Error("Qwen unavailable"));
    expect(
      await caller().feedback.submit({
        articleId: 4,
        body: "Please test this synthetic measurement against a baseline.",
      })
    ).toMatchObject({ status: "pending" });
    expect(mocks.addPendingFeedback).toHaveBeenCalledTimes(1);
    expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
  });
  it("retains automatic focus's manual fallback for a currently authorized user", async () => {
    mocks.evaluateFocus.mockRejectedValue(
      new Error("Synthetic Qwen unavailable")
    );
    expect(await caller().focus.validate({ focus: "Robotics" })).toMatchObject({
      pending: true,
      valid: false,
      normalizedFocus: "Robotics",
    });
    expect(mocks.updateProfile).toHaveBeenCalledTimes(1);
    expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
  });
  it("rechecks sender authorization before a focus provider failure can write pending state", async () => {
    mocks.evaluateFocus.mockImplementation(async () => {
      users.get(1).email = null;
      throw new Error("Qwen unavailable");
    });
    await expect(
      caller().focus.validate({ focus: "Robotics" })
    ).rejects.toThrow("USER_NOT_FOUND");
    noPrivateWrites();
  });
  it("rechecks article access before a feedback provider failure can write pending state", async () => {
    mocks.reviewFeedback.mockImplementation(async () => {
      article = undefined;
      throw new Error("Qwen unavailable");
    });
    await expect(
      caller().feedback.submit({
        articleId: 4,
        body: "Please test this synthetic measurement against a baseline.",
      })
    ).rejects.toThrow("ARTICLE_NOT_FOUND");
    noPrivateWrites();
  });
});

describe("readiness storage admission at model boundaries", () => {
  it("denies feedback growth before Qwen and human-fallback persistence", async () => {
    mocks.preflightFeedbackStorage.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "STORAGE_LIMIT_REACHED",
      })
    );
    await expect(
      caller().feedback.submit({
        articleId: 4,
        body: "Synthetic constructive feedback with enough detail",
      })
    ).rejects.toThrow("STORAGE_LIMIT_REACHED");
    expect(mocks.reviewFeedback).not.toHaveBeenCalled();
    expect(mocks.addPendingFeedback).not.toHaveBeenCalled();
    expect(mocks.addFeedback).not.toHaveBeenCalled();
  });
  it("replays already saved feedback without inference or duplicate rewards", async () => {
    const result = { id: 9, status: "approved", reward: 3 };
    mocks.preflightFeedbackStorage.mockResolvedValue(result);
    await expect(
      caller().feedback.submit({
        articleId: 4,
        body: "Synthetic constructive feedback with enough detail",
      })
    ).resolves.toEqual(result);
    expect(mocks.reviewFeedback).not.toHaveBeenCalled();
    expect(mocks.addPendingFeedback).not.toHaveBeenCalled();
    expect(mocks.addFeedback).not.toHaveBeenCalled();
  });
  it("preflights personal stored turns before debit and model dispatch", async () => {
    mocks.consumeAiCredit.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "STORAGE_LIMIT_REACHED",
      })
    );
    await expect(
      caller().concierge.send({ prompt: "Synthetic question" })
    ).rejects.toThrow("STORAGE_LIMIT_REACHED");
    expect(mocks.consumeAiCredit).toHaveBeenCalledWith(1, {
      storage: "personal",
    });
    expect(mocks.conciergeReply).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
  });
  it("preflights shared stored turns before debit and model dispatch", async () => {
    mocks.consumeAiCredit.mockRejectedValue(
      new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "WRITE_RATE_LIMITED",
      })
    );
    await expect(
      caller().teams.send({ teamId: 6, prompt: "Synthetic question" })
    ).rejects.toThrow("WRITE_RATE_LIMITED");
    expect(mocks.consumeAiCredit).toHaveBeenCalledWith(1, { storage: "team" });
    expect(mocks.conciergeReply).not.toHaveBeenCalled();
    expect(mocks.refundAiCredit).not.toHaveBeenCalled();
  });
  it("keeps a final capacity denial actionable after an exact-context refund attempt", async () => {
    mocks.conciergeReply.mockResolvedValue("Complete synthetic guidance");
    mocks.addConciergeTurn.mockRejectedValue(
      new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "STORAGE_LIMIT_REACHED",
      })
    );
    await expect(
      caller().concierge.send({ prompt: "Synthetic question" })
    ).rejects.toThrow("STORAGE_LIMIT_REACHED");
    expect(mocks.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
  });
});
