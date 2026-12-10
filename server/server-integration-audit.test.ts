import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { clearStorageTestEnvironment } from "./storage-budget-compat";

// Real router, transport formatter, Stripe adapter and DB bodies; only connection
// acquisition, SQL evaluation and external services are intercepted. No live DB.
const seam = vi.hoisted(() => ({
  db: null as any,
  state: null as any,
  reset: null as any,
  memoryDb: null as any,
  billingState: vi.fn(),
  reservation: vi.fn(),
  pending: vi.fn(),
  refund: vi.fn(),
  ai: vi.fn(),
  requests: [] as { url: string; params: URLSearchParams; key?: string }[],
}));
vi.mock("./db", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const { stripTypeScriptTypes } = await import("node:module");
  const { createHash, randomUUID } = await import("node:crypto");
  const { storageBudgetGlobals, withStorageBudgetQueries } =
    await import("./storage-budget-compat");
  const { makeExtendedDb } =
    await import("./tests-integration-fix-runtime.mjs");
  const compile = (source: string, globals: Record<string, unknown> = {}) => {
    const names = [
      ...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
    ].map(m => m[1]);
    const js = stripTypeScriptTypes(
      source.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, ""),
      { mode: "transform" }
    );
    return runInNewContext(
      `${js}\n({${names.join(",")}, __setDb: value => {_db=value}})`,
      {
        console,
        process: { env: { DATABASE_URL: "" } },
        Date,
        Error,
        Map,
        Set,
        Promise,
        structuredClone,
        Buffer,
        createHash,
        randomUUID,
        URL,
        fetch() {
          throw new Error("FORBIDDEN_VM_NETWORK");
        },
        ...globals,
      }
    );
  };
  const mock = await import("./db-beta-mock");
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
      "desc",
    ].map(op => [op, (...args: any[]) => mock.expression(op, ...args)])
  );
  const storageGlobals = {
    ...orm,
    sql: mock.tagged,
    ...mock.schema,
    ENV: {},
    paperAnnotationOperations: new Proxy(
      { $name: "paperAnnotationOperations" },
      {
        get: (target, key: string) =>
          key === "$name"
            ? target.$name
            : { table: "paperAnnotationOperations", key },
      }
    ),
    drizzle() {
      throw new Error("FORBIDDEN_DRIVER");
    },
    createPool() {
      throw new Error("FORBIDDEN_POOL");
    },
  };
  seam.db = compile(readFileSync(new URL("./db.ts", import.meta.url), "utf8"), {
    ...storageGlobals,
    ...storageBudgetGlobals(storageGlobals),
  });
  seam.state = mock.state;
  seam.reset = mock.reset;
  seam.memoryDb = () =>
    withStorageBudgetQueries(
      makeExtendedDb(mock.state),
      () => mock.state.rows,
      () => mock.state.operations
    );
  return {
    ...seam.db,
    getUserBillingState: seam.billingState,
    reserveCheckoutAttempt: seam.reservation,
    createPendingPurchase: seam.pending,
    refundAiCredit: seam.refund,
  };
});
vi.mock("./ai", () => ({
  conciergeReply: seam.ai,
  evaluateFocus: vi.fn(),
  reviewFeedback: vi.fn(),
}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./research", () => ({}));
vi.mock("./beta", () => ({
  enforceOwnerThrottle: vi.fn(),
  getOwnerAnalytics: vi.fn(),
  getPhase: vi.fn(),
  isOwnerCode: vi.fn(),
  isOwnerRequest: vi.fn(),
  redeemBetaCode: vi.fn(),
  setPhase: vi.fn(),
  signOwnerSession: vi.fn(),
  clearOwnerSession: vi.fn(),
}));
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
import { createCheckoutSession } from "./stripe";
const origin = "https://sky-studio.manus.space";
const attemptId = "11111111-1111-4111-8111-111111111111";
const otherAttemptId = "22222222-2222-4222-8222-222222222222";
const student = (id: number, extra = {}) => ({
  id,
  name: "Synthetic student",
  email: `student${id}@example.invalid`,
  loginMethod: "email",
  passwordHash: "mock-only",
  emailVerifiedAt: new Date("2026-01-01"),
  sessionVersion: 7,
  aiProcessingConsent: true,
  notificationsEnabled: false,
  premium: true,
  planTier: "nebula",
  aiCredits: 3,
  coins: 10,
  aiCreditsResetAt: new Date("2099-01-01"),
  stripeCustomerId: "cus_existing",
  stripeSubscriptionId: null,
  betaInviteId: null,
  ...extra,
});
const context = (id = 1) =>
  ({
    user: { ...seam.state.rows.users.find((u: any) => u.id === id) },
    req: {
      protocol: "https",
      headers: { origin },
      socket: { remoteAddress: "offline" },
    },
    res: { clearCookie: vi.fn(), cookie: vi.fn() },
  }) as any;
const caller = (id = 1) => appRouter.createCaller(context(id));
const renderError = (e: unknown) => publicErrorMessage(e as TRPCError);
beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetAllMocks();
  seam.reset();
  seam.requests.length = 0;
  seam.db.__setDb(seam.memoryDb());
  seam.state.rows.users.push(student(1), student(2));
  seam.billingState.mockImplementation((...args) =>
    seam.db.getUserBillingState(...args)
  );
  seam.reservation.mockImplementation((...args) =>
    seam.db.reserveCheckoutAttempt(...args)
  );
  seam.pending.mockImplementation((...args) =>
    seam.db.createPendingPurchase(...args)
  );
  seam.refund.mockImplementation((...args) => seam.db.refundAiCredit(...args));
  seam.ai.mockImplementation(async (_history, _prompt, guard) => {
    await guard(new AbortController().signal);
    return "Offline answer";
  });
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_offline_never_valid");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      if (String(url) !== "https://api.stripe.com/v1/checkout/sessions")
        throw new Error("FORBIDDEN_EXTERNAL_REQUEST");
      seam.requests.push({
        url: String(url),
        params: new URLSearchParams(options.body),
        key: options.headers["idempotency-key"],
      });
      return {
        ok: true,
        json: async () => ({
          id: `cs_offline_${seam.requests.length}`,
          url: "https://checkout.stripe.com/c/pay/offline",
        }),
      };
    })
  );
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const team = () => {
  seam.state.rows.teams.push({ id: 5 });
  seam.state.rows.teamMembers.push(
    { id: 1, teamId: 5, userId: 1 },
    { id: 2, teamId: 5, userId: 2 }
  );
};
const send = (route: string) =>
  route === "personal"
    ? caller().concierge.send({ prompt: "Question" })
    : route === "tutor"
      ? caller().research.tutor({
          paperId: 8,
          quote: "Passage",
          question: "Why?",
        })
      : caller().teams.send({ teamId: 5, prompt: "Question" });

describe("server integration checkout reservation and return contract", () => {
  it("reserves and refreshes billing before adapter, with exact scoped key in provider and row", async () => {
    const result = await caller().payments.checkout({
      productId: "nebula",
      origin,
      attemptId,
    });
    expect(result.sessionId).toBe("cs_offline_1");
    expect(seam.billingState).toHaveBeenCalledWith(1);
    expect(seam.reservation).toHaveBeenCalledWith(
      1,
      "premium",
      800,
      75,
      attemptId,
      "nebula"
    );
    const row = seam.state.rows.purchases[0];
    expect(row.checkoutIdempotencyKey).toMatch(/^sky:checkout:[a-f0-9]{64}$/);
    expect(seam.requests[0].key).toBe(row.checkoutIdempotencyKey);
    expect(seam.requests[0].params.get("metadata[checkout_key]")).toBe(
      row.checkoutIdempotencyKey
    );
    expect(seam.pending.mock.calls[0][5]).toBe(row.checkoutIdempotencyKey);
    expect(seam.reservation.mock.invocationCallOrder[0]).toBeLessThan(
      seam.pending.mock.invocationCallOrder[0]
    );
    expect(seam.requests[0].params.get("customer")).toBe("cus_existing");
    expect(seam.requests[0].params.has("customer_email")).toBe(false);
    const same = await caller().payments.checkout({
      productId: "nebula",
      origin,
      attemptId,
    });
    expect(same).toEqual(result);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("refreshes stale context billing fields and denies current subscription, not beta-only premium", async () => {
    const api = caller();
    seam.state.rows.users[0].stripeSubscriptionId = "sub_current";
    await expect(
      api.payments.checkout({ productId: "nebula", origin, attemptId })
    ).rejects.toMatchObject({ message: "SUBSCRIPTION_MANAGEMENT_REQUIRED" });
    expect(fetch).not.toHaveBeenCalled();
    seam.state.rows.users[0].stripeSubscriptionId = null;
    await expect(
      api.payments.checkout({ productId: "nebula", origin, attemptId })
    ).resolves.toHaveProperty("sessionId");
  });
  it("serializes different recurring attempts before dispatch, keeping only one provider request", async () => {
    const results = await Promise.allSettled([
      caller().payments.checkout({ productId: "nebula", origin, attemptId }),
      caller().payments.checkout({
        productId: "supernova",
        origin,
        attemptId: otherAttemptId,
      }),
    ]);
    expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(fetch).toHaveBeenCalledOnce();
    const failure = results.find(
      x => x.status === "rejected"
    ) as PromiseRejectedResult;
    expect(renderError(failure.reason)).toBe("BILLING_CHECKOUT_IN_PROGRESS");
    expect(seam.state.rows.purchases).toHaveLength(1);
  });
  it("retains ambiguous reservation and refuses stale unknown session without provider dispatch", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(
      new Error("private provider detail")
    );
    await expect(
      caller().payments.checkout({ productId: "nebula", origin, attemptId })
    ).rejects.toThrow("BILLING_CHECKOUT_FAILED");
    expect(seam.state.rows.purchases).toHaveLength(1);
    expect(seam.state.rows.purchases[0].stripeSessionId ?? null).toBeNull();
    seam.state.rows.purchases[0].createdAt = new Date(Date.now() - 86400000);
    vi.mocked(fetch).mockClear();
    const failure = await caller()
      .payments.checkout({ productId: "nebula", origin, attemptId })
      .catch(e => e);
    expect(renderError(failure)).toBe("BILLING_RECONCILIATION_REQUIRED");
    expect(fetch).not.toHaveBeenCalled();
    expect(seam.state.rows.purchases).toHaveLength(1);
    await expect(
      caller().payments.checkout({
        productId: "supernova",
        origin,
        attemptId: otherAttemptId,
      })
    ).rejects.toThrow("BILLING_CHECKOUT_IN_PROGRESS");
  });
  it.each([undefined, new Date("invalid"), new Date(Date.now() + 86400000)])(
    "unknown session with malformed/future creation boundary rejects: %s",
    async createdAt => {
      await seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId);
      seam.state.rows.purchases[0].createdAt = createdAt;
      await expect(
        caller().payments.checkout({ productId: "coin10", origin, attemptId })
      ).rejects.toThrow("BILLING_RECONCILIATION_REQUIRED");
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it("does not extend unknown replay age on reservation reads; incomplete/foreign saved URL requires reconciliation", async () => {
    await seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId);
    const row = seam.state.rows.purchases[0],
      initial = row.createdAt;
    await seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId);
    expect(row.createdAt).toBe(initial);
    row.stripeSessionId = "cs_known";
    row.stripeCheckoutUrl = "https://foreign.example.invalid/pay";
    await expect(
      caller().payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toThrow("BILLING_RECONCILIATION_REQUIRED");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("donation scopes authenticated user and amount and writes exactly reserved key", async () => {
    await caller().payments.donation({ amountCents: 550, origin, attemptId });
    const row = seam.state.rows.purchases[0];
    expect(seam.reservation).toHaveBeenCalledWith(
      1,
      "donation",
      550,
      0,
      attemptId
    );
    expect(seam.requests[0].key).toBe(row.checkoutIdempotencyKey);
    expect(row.amountCents).toBe(550);
    await expect(
      caller().payments.donation({ amountCents: 600, origin, attemptId })
    ).rejects.toThrow("BILLING_ATTEMPT_CONFLICT");
    await caller(2).payments.donation({ amountCents: 550, origin, attemptId });
    expect(seam.state.rows.purchases[1].checkoutIdempotencyKey).not.toBe(
      row.checkoutIdempotencyKey
    );
  });
  it("adapter return includes only safe owning product/amount hints, never provider binding or retry ID", async () => {
    await createCheckoutSession({
      productId: "donation",
      donationAmountCents: 550,
      userId: 1,
      origin,
      idempotencyKey: "offline-key",
    });
    const params = seam.requests[0].params;
    for (const field of ["success_url", "cancel_url"]) {
      const url = new URL(params.get(field)!);
      expect(url.searchParams.get("product_id")).toBe("donation");
      expect(url.searchParams.get("amount_cents")).toBe("550");
      expect(url.searchParams.has("user_id")).toBe(false);
      expect(url.searchParams.has("attempt_id")).toBe(false);
    }
  });
  it("provider sees a durable row before dispatch; fresh unknown replay keeps the exact key", async () => {
    const dispatch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(async (url, options) => {
      expect(seam.state.rows.purchases).toHaveLength(1);
      expect(seam.state.rows.purchases[0].status).toBe("processing");
      expect(options!.headers).toHaveProperty(
        "idempotency-key",
        seam.state.rows.purchases[0].checkoutIdempotencyKey
      );
      throw new Error("private provider ambiguity");
    });
    await expect(
      caller().payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toThrow("BILLING_CHECKOUT_FAILED");
    const key = seam.state.rows.purchases[0].checkoutIdempotencyKey;
    vi.mocked(fetch).mockImplementation(dispatch);
    await caller().payments.checkout({
      productId: "coin10",
      origin,
      attemptId,
    });
    expect(seam.requests[0].key).toBe(key);
    expect(seam.state.rows.purchases).toHaveLength(1);
  });
  it("webhook-winning final-write race uses one reservation and never doubles settlement", async () => {
    seam.pending.mockImplementationOnce(async (...args) => {
      await seam.db.fulfillPurchase(
        args[4],
        "evt_offline_race",
        "premium",
        1,
        75,
        "sub_offline",
        "cus_existing",
        800,
        "nebula",
        100,
        {
          expectedAmountCents: 800,
          checkoutIdempotencyKey: args[5],
          paymentIntentId: "pi_offline",
        }
      );
      return seam.db.createPendingPurchase(...args);
    });
    await caller().payments.checkout({
      productId: "nebula",
      origin,
      attemptId,
    });
    expect(seam.state.rows.purchases).toHaveLength(1);
    expect(seam.state.rows.purchases[0].status).toBe("succeeded");
    expect(seam.state.rows.users[0].coins).toBe(85);
    await expect(
      caller().payments.checkout({ productId: "nebula", origin, attemptId })
    ).rejects.toThrow("SUBSCRIPTION_MANAGEMENT_REQUIRED");
    expect(fetch).toHaveBeenCalledOnce();
    expect(seam.state.rows.users[0].coins).toBe(85);
  });
  it("failed final write preserves unknown reservation; terminal attempt does not dispatch", async () => {
    seam.pending.mockRejectedValueOnce(new Error("private write failure"));
    const failure = await caller()
      .payments.donation({ amountCents: 550, origin, attemptId })
      .catch(e => e);
    expect(failure).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      message: "BILLING_UNAVAILABLE",
    });
    expect(seam.state.rows.purchases).toHaveLength(1);
    const row = seam.state.rows.purchases[0];
    expect(row.stripeSessionId ?? null).toBeNull();
    row.status = "failed";
    vi.mocked(fetch).mockClear();
    await expect(
      caller().payments.donation({ amountCents: 550, origin, attemptId })
    ).rejects.toThrow("BILLING_ATTEMPT_TERMINAL");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("one-hour unknown boundary refuses at cutoff, while an old safe known checkout is reused", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      await seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId);
      const row = seam.state.rows.purchases[0];
      row.createdAt = new Date(now - 3600000 + 1);
      await expect(
        seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId)
      ).resolves.toHaveProperty("idempotencyKey");
      row.createdAt = new Date(now - 3600000);
      await expect(
        seam.db.reserveCheckoutAttempt(1, "coin_pack", 200, 10, attemptId)
      ).rejects.toThrow("BILLING_RECONCILIATION_REQUIRED");
      // The rollback mock replaces snapshots, as a fresh DB read would.
      const current = seam.state.rows.purchases[0];
      current.createdAt = new Date(now - 86400000);
      current.stripeSessionId = "cs_known";
      current.stripeCheckoutUrl = "https://checkout.stripe.com/c/pay/offline";
      await expect(
        caller().payments.checkout({ productId: "coin10", origin, attemptId })
      ).resolves.toHaveProperty("sessionId", "cs_known");
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
  it("denied origin and revoked session never reserve or dispatch", async () => {
    await expect(
      caller().payments.checkout({
        productId: "coin10",
        origin: "https://foreign.example.invalid",
        attemptId,
      })
    ).rejects.toThrow("PAYMENT_ORIGIN_INVALID");
    const api = caller();
    seam.state.rows.users[0].sessionVersion++;
    await expect(
      api.payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toThrow("SESSION_REVOKED");
    expect(seam.reservation).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("actual retained purchase cap denies a new reservation before provider dispatch", async () => {
    seam.state.rows.purchases = Array.from({ length: 2_000 }, (_, index) => ({
      id: index + 1,
      userId: 1,
      kind: "coin_pack",
      status: "succeeded",
      amountCents: 200,
      coinAmount: 10,
      checkoutIdempotencyKey: `retained-${index}`,
      createdAt: new Date("2025-01-01"),
    }));
    await expect(
      caller().payments.checkout({ productId: "coin10", origin, attemptId })
    ).rejects.toMatchObject({
      message: "STORAGE_LIMIT_REACHED",
      code: "PRECONDITION_FAILED",
    });
    expect(seam.reservation).toHaveBeenCalledOnce();
    expect(seam.pending).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(seam.state.rows.purchases).toHaveLength(2_000);
    expect(seam.state.rows.users[0].coins).toBe(10);
  });
});

describe("server integration safe projection, refund accounting, formatter", () => {
  it("self adds a boolean without exposing raw billing, credential or extra fields", async () => {
    seam.state.rows.users[0].stripeSubscriptionId = "sub_private";
    const self = await caller().auth.me();
    expect(self).toHaveProperty("hasBillingSubscription", true);
    expect(self).not.toHaveProperty("stripeSubscriptionId");
    expect(self).not.toHaveProperty("stripeCustomerId");
    expect(self).not.toHaveProperty("passwordHash");
    expect(seam.db.safeSelfUser(student(1)).hasBillingSubscription).toBe(false);
    expect(seam.db.safeSelfUser(null)).toBeNull();
  });
  it("full and partial markers are projected only for owner purchases without changing financial state", async () => {
    seam.state.rows.purchases.push(
      {
        id: 1,
        userId: 1,
        kind: "coin_pack",
        amountCents: 200,
        coinAmount: 10,
        status: "cancelled",
      },
      {
        id: 2,
        userId: 1,
        kind: "donation",
        amountCents: 550,
        coinAmount: 0,
        status: "succeeded",
      },
      {
        id: 3,
        userId: 2,
        kind: "donation",
        amountCents: 900,
        status: "cancelled",
      },
      {
        id: 4,
        userId: 1,
        kind: "coin_pack",
        amountCents: 200,
        status: "cancelled",
      }
    );
    for (const [id, type] of [
      ["a", "sky.refund:1:200"],
      ["b", "sky.refund:2:50"],
      ["c", "sky.refund:3:900"],
    ])
      seam.state.rows.stripeEvents.push({
        id: "sky:refund:" + id.repeat(64),
        type,
      });
    const result = await caller().profile.purchases();
    expect(result).toHaveLength(3);
    expect(result.find(p => p.id === 1)).toMatchObject({
      refundAmountCents: 200,
      refundState: "full",
      status: "cancelled",
    });
    expect(result.find(p => p.id === 2)).toMatchObject({
      refundAmountCents: 50,
      refundState: "partial",
      status: "succeeded",
    });
    expect(result.find(p => p.id === 4)).toMatchObject({
      refundAmountCents: 0,
      refundState: "none",
      status: "cancelled",
    });
    expect(JSON.stringify(result)).not.toContain("sky:refund");
    expect(result.some(p => p.id === 3)).toBe(false);
    expect(seam.state.rows.users[0].coins).toBe(10);
  });
  it("purchase history rejects unavailable DB instead of fabricating an empty list", async () => {
    seam.db.__setDb(null);
    await expect(caller().profile.purchases()).rejects.toThrow(
      "DATABASE_UNAVAILABLE"
    );
  });
  it("malformed own refund marker is reconciliation failure, not an abandoned checkout disguise", async () => {
    seam.state.rows.purchases.push({
      id: 1,
      userId: 1,
      amountCents: 200,
      status: "cancelled",
    });
    seam.state.rows.stripeEvents.push({
      id: "sky:refund:" + "a".repeat(64),
      type: "sky.refund:1:999",
    });
    await expect(caller().profile.purchases()).rejects.toThrow(
      "BILLING_REFUND_UNRESOLVED"
    );
  });
  it.each(["personal", "tutor", "team"])(
    "%s real refund true/false/throw propagates exact whole-message tokens",
    async route => {
      team();
      seam.state.rows.savedPapers.push({
        id: 8,
        userId: 1,
        title: "Study",
        authors: "Author",
      });
      seam.ai.mockRejectedValue(
        new Error(
          "private provider CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED"
        )
      );
      const returned = await send(route).catch(e => e);
      expect(renderError(returned)).toBe(
        "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED"
      );
      expect(seam.state.rows.users[0].aiCredits).toBe(3);
      seam.refund.mockResolvedValue(false);
      const declined = await send(route).catch(e => e);
      expect(renderError(declined)).toBe(
        "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED"
      );
      expect(seam.state.rows.users[0].aiCredits).toBe(2);
      seam.refund.mockRejectedValue(new Error("private SQL driver"));
      const unknown = await send(route).catch(e => e);
      expect(renderError(unknown)).toBe(
        "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN"
      );
      expect(seam.state.rows.users[0].aiCredits).toBe(1);
    }
  );
  it.each([false, "throw"])(
    "precise session denial wins even when refund is %s",
    async outcome => {
      seam.ai.mockImplementation(async (_history, _prompt, guard) => {
        seam.state.rows.users[0].sessionVersion++;
        await guard(new AbortController().signal);
        return "never";
      });
      if (outcome === false) seam.refund.mockResolvedValue(false);
      else seam.refund.mockRejectedValue(new Error("private SQL"));
      const failure = await send("personal").catch(e => e);
      expect(renderError(failure)).toBe("SESSION_REVOKED");
      expect(failure.code).toBe("UNAUTHORIZED");
    }
  );
  it("exact-two membership denial wins over failed refund after provider queueing", async () => {
    team();
    seam.refund.mockRejectedValue(new Error("private refund SQL"));
    seam.ai.mockImplementation(async (_history, _prompt, guard) => {
      seam.state.rows.teamMembers.pop();
      await guard(new AbortController().signal);
      return "never";
    });
    const failure = await send("team").catch(e => e);
    expect(failure).toMatchObject({
      code: "FORBIDDEN",
      message: "TEAM_TWO_MEMBERS_REQUIRED",
    });
    expect(renderError(failure)).toBe("TEAM_TWO_MEMBERS_REQUIRED");
  });
  it.each(["personal", "tutor", "team"])(
    "%s producer-to-wire formatter retains all three exact refund tokens without stacks",
    async route => {
      team();
      seam.state.rows.savedPapers.push({
        id: 8,
        userId: 1,
        title: "Study",
        authors: "Author",
      });
      seam.ai.mockRejectedValue(new Error("private provider detail"));
      const path =
        route === "personal"
          ? "concierge.send"
          : route === "tutor"
            ? "research.tutor"
            : "teams.send";
      const input =
        route === "personal"
          ? { prompt: "Question" }
          : route === "tutor"
            ? { paperId: 8, quote: "Passage", question: "Why?" }
            : { teamId: 5, prompt: "Question" };
      for (const outcome of [
        "AI_CREDIT_RETURNED",
        "AI_CREDIT_NOT_RETURNED",
        "AI_CREDIT_RETURN_UNKNOWN",
      ]) {
        if (outcome === "AI_CREDIT_RETURNED")
          seam.refund.mockImplementation((...args) =>
            seam.db.refundAiCredit(...args)
          );
        else if (outcome === "AI_CREDIT_NOT_RETURNED")
          seam.refund.mockResolvedValue(false);
        else
          seam.refund.mockRejectedValue(
            new Error("private refund driver detail")
          );
        const response = await fetchRequestHandler({
          endpoint: "/api/trpc",
          router: appRouter,
          createContext: () => context(),
          req: new Request(`${origin}/api/trpc/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ json: input }),
          }),
        });
        expect(response.status).toBe(500);
        const body = await response.text();
        expect(JSON.parse(body).error.json.message).toBe(
          `CONCIERGE_PROVIDER_ERROR:${outcome}`
        );
        expect(body).not.toMatch(/private provider|private refund|stack/);
      }
    }
  );
  it("team inference preserves sender IDs for both roles without forwarding them to Qwen", async () => {
    team();
    seam.state.rows.teamConciergeMessages.push(
      { id: 1, teamId: 5, userId: 2, role: "user", content: "Question" },
      { id: 2, teamId: 5, userId: 2, role: "assistant", content: "Answer" }
    );
    const rows = await seam.db.listTeamInferenceHistory(1, 5, 8);
    expect(rows.map((r: any) => r.userId)).toEqual([2, 2]);
    await send("team");
    expect(seam.ai.mock.calls[0][0]).toEqual([
      { role: "user", content: "Question" },
      { role: "assistant", content: "Answer" },
    ]);
  });
  it.each([
    "DATABASE_UNAVAILABLE",
    "BILLING_RECONCILIATION_REQUIRED",
    "BILLING_CHECKOUT_IN_PROGRESS",
    "BILLING_ATTEMPT_CONFLICT",
    "BILLING_ATTEMPT_TERMINAL",
    "PAYMENT_ORIGIN_INVALID",
    "FOCUS_REQUIRED",
    "TEAM_TWO_MEMBERS_REQUIRED",
    "REPORT_CONFLICT",
    "PAGE_INPUT_INVALID",
    "VERIFICATION_SERVICE_UNAVAILABLE",
    "RESEARCH_SOURCES_UNAVAILABLE",
  ])("explicit safe domain token %s is preserved", message => {
    expect(
      renderError(new TRPCError({ code: "INTERNAL_SERVER_ERROR", message }))
    ).toBe(message);
  });
  it.each([
    "PRIVATE_DRIVER_TEXT",
    "ER_LOCK_DEADLOCK",
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED:private",
    "CONCIERGE_PROVIDER_ERROR:REFUND_RETURNED",
    "CONCIERGE_PROVIDER_ERROR:returned",
  ])(
    "unknown/embedded/legacy message %s cannot forge refund certainty or leak text",
    message => {
      const result = renderError(
        new TRPCError({ code: "INTERNAL_SERVER_ERROR", message })
      );
      expect(result).not.toBe("CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED");
      expect(result).not.toBe(message);
    }
  );
});
