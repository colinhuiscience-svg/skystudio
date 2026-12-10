import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearStorageTestEnvironment } from "./storage-budget-compat";

const storage = vi.hoisted(() => ({
  db: null as any,
  state: null as any,
  reset: null as any,
}));

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  getArticleById: vi.fn(),
  preflightFeedbackStorage: vi.fn(),
  addPendingFeedback: vi.fn(),
  addFeedback: vi.fn(),
  updateProfile: vi.fn(),
  safeSelfUser: vi.fn((u: any) =>
    u
      ? { id: u.id, name: u.name, aiProcessingConsent: u.aiProcessingConsent }
      : null
  ),
  assertTeamAccess: vi.fn(),
  listTeamMessages: vi.fn(),
  consumeAiCredit: vi.fn(),
  getTeamConsentStatus: vi.fn(),
  isTeamMember: vi.fn().mockResolvedValue(true),
  refundAiCredit: vi.fn(),
  addTeamConciergeTurn: vi.fn(),
  listPendingFeedback: vi.fn(),
  listPendingFocus: vi.fn(),
  listReports: vi.fn(),
  listBetaBlockers: vi.fn(),
  getActivationMetrics: vi.fn(),
  reviewFeedback: vi.fn(),
  conciergeReply: vi.fn(),
  evaluateFocus: vi.fn(),
  isOwnerRequest: vi.fn(),
  getPhase: vi.fn(),
}));
vi.mock("./db", async () => {
  const fake = await import("./db-beta-mock");
  const { loadIntegratedSource, makeExtendedDb } =
    await import("./tests-integration-fix-runtime.mjs");
  const { storageBudgetGlobals, withStorageBudgetQueries } =
    await import("./storage-budget-compat");
  const globals = {
    ...fake.schema,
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
        "desc",
      ].map(op => [op, (...args: unknown[]) => fake.expression(op, ...args)])
    ),
    sql: fake.tagged,
    ENV: {},
    createPool: () => ({}),
    drizzle: () =>
      withStorageBudgetQueries(
        makeExtendedDb(fake.state),
        () => fake.state.rows,
        () => fake.state.operations
      ),
  };
  storage.state = fake.state;
  storage.reset = fake.reset;
  storage.db = loadIntegratedSource(
    "./db.ts",
    { ...globals, ...storageBudgetGlobals(globals) },
    { DATABASE_URL: "mysql://mock-only.invalid/test" }
  );
  return {
    ...mocks,
    ACTIVATION_EVENT_SOURCES: [
      "studio",
      "manual",
      "autosave",
      "onboarding",
      "paper_desk",
      "composer",
      "peer_feedback",
    ],
  };
});
vi.mock("./ai", () => ({
  reviewFeedback: mocks.reviewFeedback,
  conciergeReply: mocks.conciergeReply,
  evaluateFocus: mocks.evaluateFocus,
}));
vi.mock("./beta", () => ({
  isOwnerRequest: mocks.isOwnerRequest,
  getPhase: mocks.getPhase,
}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
import { appRouter } from "./routers";
const caller = (
  user: any = {
    id: 1,
    name: "Student",
    role: "user",
    passwordHash: "private-test-hash",
    stripeCustomerId: "private-test-billing",
    sessionVersion: 7,
  }
) =>
  appRouter.createCaller({
    user,
    req: { headers: {} } as never,
    res: {} as never,
  });
beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  storage.reset();
  storage.state.rows.paperAnnotationOperations = [];
  vi.clearAllMocks();
  mocks.preflightFeedbackStorage.mockImplementation(
    async (userId: number, articleId: number, body: string) => {
      const currentUser = await mocks.getUserById(userId);
      storage.state.rows.users = currentUser
        ? [{ ...currentUser, coins: 10 }]
        : [];
      return storage.db.preflightFeedbackStorage(userId, articleId, body);
    }
  );
  mocks.isOwnerRequest.mockResolvedValue(false);
  mocks.getPhase.mockResolvedValue("beta");
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllEnvs();
});
const admittedUser = (id: number, aiProcessingConsent: boolean) => ({
  id,
  email: `student-${id}@example.test`,
  loginMethod: "email",
  passwordHash: "synthetic-only",
  emailVerifiedAt: new Date("2026-01-01"),
  sessionVersion: 7,
  aiProcessingConsent,
});

describe("beta API privacy and consent", () => {
  it("never returns authentication secrets through auth.me", async () => {
    const result = await caller().auth.me();
    expect(result).toMatchObject({ id: 1, name: "Student" });
    expect(result).not.toHaveProperty("passwordHash");
    expect(result).not.toHaveProperty("stripeCustomerId");
    expect(result).not.toHaveProperty("sessionVersion");
  });
  it("does not call a model for an anonymous Concierge preview", async () => {
    await expect(
      caller(null).concierge.preview({ prompt: "hello" })
    ).rejects.toThrow();
    expect(mocks.conciergeReply).not.toHaveBeenCalled();
  });
  it("saves focus pending human review rather than fabricate AI validation without consent", async () => {
    mocks.getUserById.mockResolvedValue(admittedUser(1, false));
    mocks.updateProfile.mockResolvedValue({
      id: 1,
      focus: "Robotics",
      focusValidated: false,
    });
    const result = await caller().focus.validate({ focus: "Robotics" });
    expect(result.valid).toBe(false);
    expect(result).toHaveProperty("pending", true);
    expect(mocks.evaluateFocus).not.toHaveBeenCalled();
    expect(mocks.updateProfile).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ focus: "Robotics", focusValidated: false })
    );
  });
  it("does not send another author's article to AI without the author's consent", async () => {
    mocks.getArticleById.mockResolvedValue({
      id: 3,
      authorId: 2,
      status: "published",
      moderationHidden: false,
      title: "Study",
      body: "Private to model",
      excerpt: "Abstract",
    });
    mocks.getUserById.mockImplementation(async (id: number) =>
      admittedUser(id, id === 1)
    );
    mocks.addPendingFeedback.mockResolvedValue({
      id: 9,
      status: "pending",
      coins: 10,
    });
    await caller().feedback.submit({
      articleId: 3,
      body: "Check the measurement baseline before repeating this test.",
    });
    expect(mocks.reviewFeedback).not.toHaveBeenCalled();
    expect(mocks.preflightFeedbackStorage).toHaveBeenCalledWith(
      1,
      3,
      "Check the measurement baseline before repeating this test."
    );
    expect(mocks.addPendingFeedback).toHaveBeenCalled();
  });
  it("real feedback capacity denial prevents inference and pending insertion", async () => {
    mocks.getUserById.mockImplementation(async (id: number) =>
      admittedUser(id, true)
    );
    mocks.getArticleById.mockResolvedValue({
      id: 3,
      authorId: 2,
      status: "published",
      moderationHidden: false,
      title: "Study",
      body: "Research",
    });
    storage.state.rows.feedback = Array.from({ length: 2_000 }, (_, id) => ({
      id: id + 1,
      articleId: 3,
      authorId: 1,
      body: "retained feedback",
      createdAt: new Date("2025-01-01"),
    }));
    await expect(
      caller().feedback.submit({
        articleId: 3,
        body: "Compare the baseline before repeating the measurement.",
      })
    ).rejects.toMatchObject({
      message: "STORAGE_LIMIT_REACHED",
      code: "PRECONDITION_FAILED",
    });
    expect(mocks.reviewFeedback).not.toHaveBeenCalled();
    expect(mocks.addPendingFeedback).not.toHaveBeenCalled();
    expect(storage.state.rows.feedback).toHaveLength(2_000);
  });
  it("requires all team participants' consent before any credit consumption or model request", async () => {
    mocks.getUserById.mockResolvedValue({
      ...admittedUser(1, true),
      premium: true,
      planTier: "nebula",
    });
    mocks.assertTeamAccess.mockRejectedValue(
      new Error("TEAM_AI_CONSENT_REQUIRED")
    );
    mocks.listTeamMessages.mockResolvedValue([]);
    mocks.consumeAiCredit.mockResolvedValue({
      creditsRemaining: 99,
      resetAt: new Date(),
    });
    mocks.conciergeReply.mockResolvedValue("One clarifying question.");
    await expect(
      caller().teams.send({ teamId: 5, prompt: "Explain this measurement" })
    ).rejects.toThrow("TEAM_AI_CONSENT_REQUIRED");
    expect(mocks.consumeAiCredit).not.toHaveBeenCalled();
    expect(mocks.conciergeReply).not.toHaveBeenCalled();
  });
  it("denies owner review queue access without an owner session", async () => {
    await expect(caller(null).owner.reviewQueue()).rejects.toThrow(
      "OWNER_ACCESS_REQUIRED"
    );
    expect(mocks.listPendingFeedback).not.toHaveBeenCalled();
  });
});
