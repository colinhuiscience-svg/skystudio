import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
const mock = vi.hoisted(() => ({
  listUserDrafts: vi.fn(),
  listOwnFeedback: vi.fn(),
  listConciergeMessages: vi.fn(),
  listSavedPapers: vi.fn(),
  listPaperAnnotations: vi.fn(),
  listPurchases: vi.fn(),
  listArticleFeedbackPage: vi.fn(),
  getArticleById: vi.fn(),
  listTeamMessages: vi.fn(),
  listPendingFeedback: vi.fn(),
  listPendingFocus: vi.fn(),
  listBetaBlockers: vi.fn(),
  assertTeamAccess: vi.fn(),
  isOwnerRequest: vi.fn(),
}));
vi.mock("./db", () => ({ ...mock, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./beta", () => ({
  ...mock,
  getPhase: vi.fn(),
  enforceOwnerThrottle: vi.fn(),
  isOwnerCode: vi.fn(),
  redeemBetaCode: vi.fn(),
  setPhase: vi.fn(),
  signOwnerSession: vi.fn(),
  clearOwnerSession: vi.fn(),
}));
vi.mock("./ai", () => ({
  conciergeReply: vi.fn(),
  evaluateFocus: vi.fn(),
  reviewFeedback: vi.fn(),
}));
vi.mock("./emailAuth", () => ({
  loginWithEmail: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  resendVerificationEmail: vi.fn(),
  signupWithEmail: vi.fn(),
  verifyEmail: vi.fn(),
}));
vi.mock("./stripe", () => ({
  createBillingPortalSession: vi.fn(),
  createCheckoutSession: vi.fn(),
  PRODUCTS: {},
}));
vi.mock("./research", () => ({ searchResearch: vi.fn() }));
vi.mock("./betaModeration", () => ({
  setArticleVisibility: vi.fn(),
  triageBetaBlocker: vi.fn(),
}));
vi.mock("./_core/systemRouter", async () => {
  const { router } = await import("./_core/trpc");
  return { systemRouter: router({}) };
});
import { appRouter } from "./routers";
import { publicErrorMessage } from "./_core/trpc";
const caller = (authenticated = true) =>
  appRouter.createCaller({
    user: authenticated ? { id: 7 } : null,
    req: { headers: {} },
    res: {},
  } as any);

beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetAllMocks();
  mock.isOwnerRequest.mockResolvedValue(true);
  for (const fn of Object.values(mock))
    if (fn !== mock.isOwnerRequest) fn.mockResolvedValue([]);
});

const routes = [
  {
    name: "drafts",
    read: mock.listUserDrafts,
    run: () => caller().articles.draftsPage({ limit: 2, cursor: 10 }),
    args: [7, { limit: 3, offset: 10 }],
  },
  {
    name: "feedback",
    read: mock.listOwnFeedback,
    run: () => caller().feedback.minePage({ limit: 2, cursor: 10 }),
    args: [7, { limit: 3, offset: 10 }],
  },
  {
    name: "concierge",
    read: mock.listConciergeMessages,
    run: () => caller().concierge.historyPage({ limit: 2, cursor: 10 }),
    args: [7, { limit: 3, offset: 10 }],
  },
  {
    name: "papers",
    read: mock.listSavedPapers,
    run: () => caller().research.libraryPage({ limit: 2, cursor: 10 }),
    args: [7, { limit: 3, offset: 10 }],
  },
  {
    name: "marks",
    read: mock.listPaperAnnotations,
    run: () =>
      caller().research.annotationsPage({ paperId: 8, limit: 2, cursor: 10 }),
    args: [7, 8, { limit: 3, offset: 10 }],
  },
  {
    name: "team",
    read: mock.listTeamMessages,
    run: () => caller().teams.messagesPage({ teamId: 8, limit: 2, cursor: 10 }),
    args: [8, 7, { limit: 3, offset: 10 }],
  },
  {
    name: "owner feedback",
    read: mock.listPendingFeedback,
    run: () => caller().owner.pendingFeedbackPage({ limit: 2, cursor: 10 }),
    args: [{ limit: 3, offset: 10 }],
  },
  {
    name: "owner focuses",
    read: mock.listPendingFocus,
    run: () => caller().owner.pendingFocusPage({ limit: 2, cursor: 10 }),
    args: [{ limit: 3, offset: 10 }],
  },
  {
    name: "owner blockers",
    read: mock.listBetaBlockers,
    run: () => caller().owner.blockersPage({ limit: 2, cursor: 10 }),
    args: [{ limit: 3, offset: 10 }],
  },
];
describe("bounded real-router history endpoints", () => {
  it.each(routes)(
    "$name requests a bounded sentinel and keeps continuation",
    async ({ read, run, args }) => {
      read.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
      expect(await run()).toEqual({
        items: [{ id: 1 }, { id: 2 }],
        nextCursor: 12,
      });
      expect(read).toHaveBeenCalledWith(...args);
      read.mockResolvedValue([{ id: 4 }]);
      expect(await run()).toEqual({ items: [{ id: 4 }], nextCursor: null });
    }
  );
  it("defaults to a bounded first page and denies oversized/invalid pagination before DB", async () => {
    await caller().articles.draftsPage({});
    expect(mock.listUserDrafts).toHaveBeenCalledWith(7, {
      limit: 31,
      offset: 0,
    });
    mock.listUserDrafts.mockClear();
    for (const bad of [
      { limit: 101 },
      { cursor: -1 },
      { cursor: 1.5 },
      { cursor: Number.MAX_SAFE_INTEGER },
    ])
      await expect(caller().articles.draftsPage(bad)).rejects.toThrow();
    expect(mock.listUserDrafts).not.toHaveBeenCalled();
  });
  it("denies anonymous research history before reads", async () => {
    await expect(caller(false).research.libraryPage({})).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(mock.listSavedPapers).not.toHaveBeenCalled();
  });
  it("checks current team permission before returning any shared content", async () => {
    mock.assertTeamAccess.mockRejectedValue(new Error("TEAM_ACCESS_DENIED"));
    await expect(caller().teams.messagesPage({ teamId: 8 })).rejects.toThrow(
      "TEAM_ACCESS_DENIED"
    );
    expect(mock.listTeamMessages).not.toHaveBeenCalled();
  });
  it.each(["pendingFeedbackPage", "pendingFocusPage", "blockersPage"] as const)(
    "%s denies non-owners before queue reads",
    async name => {
      mock.isOwnerRequest.mockResolvedValue(false);
      await expect(caller().owner[name]({})).rejects.toThrow(
        "OWNER_ACCESS_REQUIRED"
      );
      expect(mock.listPendingFeedback).not.toHaveBeenCalled();
      expect(mock.listPendingFocus).not.toHaveBeenCalled();
      expect(mock.listBetaBlockers).not.toHaveBeenCalled();
    }
  );
  it("projects purchase history without private provider IDs", async () => {
    mock.listPurchases.mockResolvedValue([
      {
        id: 5,
        kind: "donation",
        stripeSessionId: "private",
        stripeSubscriptionId: "private",
        amountCents: 100,
      },
    ]);
    const result = await caller().profile.purchasesPage({
      limit: 2,
      cursor: 10,
    });
    expect(mock.listPurchases).toHaveBeenCalledWith(7, {
      limit: 3,
      offset: 10,
    });
    expect(result.nextCursor).toBe(null);
    expect(result.items[0]).not.toHaveProperty("stripeSessionId");
    expect(result.items[0]).not.toHaveProperty("stripeSubscriptionId");
  });
  it.each([
    "STORAGE_LIMIT_REACHED",
    "WRITE_RATE_LIMITED",
    "STORAGE_CHECK_UNAVAILABLE",
  ])("keeps only reviewed quota code %s public", message => {
    expect(
      publicErrorMessage(
        new TRPCError({ code: "PRECONDITION_FAILED", message })
      )
    ).toBe(message);
    expect(
      publicErrorMessage(
        new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `${message}: private SQL`,
        })
      )
    ).toBe("PRECONDITION_FAILED");
  });
});

describe("public feedback rationale privacy", () => {
  const item = {
    id: 11,
    body: "Constructive feedback",
    aiReason: "PRIVATE APPEAL EVIDENCE",
    reward: 3,
  };
  it("keeps pagination and reward while omitting internal reviewer text", async () => {
    mock.listArticleFeedbackPage.mockResolvedValue({
      items: [item],
      total: 8,
      nextOffset: 1,
    });
    const result = await caller(false).articles.feedbackPage({
      articleId: 9,
      limit: 1,
    });
    expect(result).toMatchObject({
      total: 8,
      nextOffset: 1,
      items: [{ id: 11, reward: 3, aiReason: "Approved for publication." }],
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE APPEAL");
  });
  it("omits private rationale from embedded public article feedback too", async () => {
    mock.getArticleById.mockResolvedValue({
      id: 9,
      body: "Published work",
      feedback: [item],
      feedbackTotal: 1,
    });
    const result = await caller(false).articles.byId({ id: 9 });
    expect(result?.feedback[0]).toMatchObject({
      id: 11,
      reward: 3,
      aiReason: "Approved for publication.",
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE APPEAL");
  });
  it("keeps the original reason in the writer's protected history", async () => {
    mock.listOwnFeedback.mockResolvedValue([item]);
    const result = await caller().feedback.minePage({});
    expect(result.items[0].aiReason).toBe("PRIVATE APPEAL EVIDENCE");
  });
});
