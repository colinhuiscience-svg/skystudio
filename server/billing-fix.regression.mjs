// Run: DATABASE_URL='' node --experimental-vm-modules --test server/billing-fix.regression.mjs
// Uses local runtime modules and mocked drivers. No provider sockets or DB connection.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  stripe,
  db,
  mock,
  requests,
  reset,
  event,
  paidSession,
  auth,
  assertEmptyDb,
} from "./billing-fix.loader.mjs";
const purchase = (productId = "coin10", extra = {}) =>
  paidSession({
    metadata: { user_id: "1", product_id: productId },
    subscription: undefined,
    amount_total: stripe.PRODUCTS[productId]?.amountCents ?? 550,
    ...extra,
  });
const paidUser = {
  premium: true,
  planTier: "nebula",
  stripeSubscriptionId: "sub_offline_plan",
  stripeCustomerId: "cus_offline_plan",
  aiCredits: 0,
  aiCreditsResetAt: new Date("2026-12-01T00:00:00Z"),
};
const invoice = (start = "2026-12-01", end = "2027-01-01", extra = {}) => ({
  billing_reason: "subscription_cycle",
  subscription: "sub_offline_plan",
  customer: "cus_offline_plan",
  currency: "usd",
  paid: true,
  amount_paid: 800,
  period_start: Date.parse(start) / 1000,
  period_end: Date.parse(end) / 1000,
  ...extra,
});
const checkoutInput = {
  productId: "coin10",
  userId: 1,
  origin: "https://sky-studio.manus.space",
  idempotencyKey: "offline-scoped",
};
const ok = async (type, obj, extra = {}) => {
  const result = await event(type, obj, extra);
  assert.equal(result.res.statusCode, 200, JSON.stringify(result.res.body));
  return result;
};
const retry = async (type, obj, extra = {}) => {
  const result = await event(type, obj, extra);
  assert.equal(result.res.statusCode, 503);
  assert.equal(result.res.body, "BILLING_RECONCILIATION_RETRY");
  return result;
};

test("billing-fix catalog prices and exact paid allowances remain invariant", async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(db.PLAN_ALLOWANCES)), {
    wisp: { monthlyCoins: 30, aiCredits: 0 },
    nebula: { monthlyCoins: 75, aiCredits: 100 },
    supernova: { monthlyCoins: 150, aiCredits: 300 },
  });
  assert.deepEqual(
    Object.values(stripe.PRODUCTS).map(p => p.amountCents),
    [200, 500, 1000, 300, 800, 1800]
  );
  for (const tier of ["wisp", "nebula", "supernova"]) {
    reset();
    await ok(
      "checkout.session.completed",
      paidSession({
        metadata: { user_id: "1", product_id: tier },
        amount_total: stripe.PRODUCTS[tier].amountCents,
      })
    );
    assert.equal(
      mock.state.rows.users[0].coins,
      10 + db.PLAN_ALLOWANCES[tier].monthlyCoins
    );
    assert.equal(
      mock.state.rows.users[0].aiCredits,
      db.PLAN_ALLOWANCES[tier].aiCredits
    );
  }
});
test("billing-fix B03 checkout/portal reject foreign/path/credentials/production HTTP", async () => {
  reset();
  for (const origin of [
    "https://foreign.example.invalid",
    "https://sky-studio.manus.space/path",
    "https://u:p@sky-studio.manus.space",
    "http://sky-studio.manus.space",
    "https://sky-studio.manus.space?x=1",
  ]) {
    await assert.rejects(
      stripe.createCheckoutSession({ ...checkoutInput, origin }),
      /BILLING_ORIGIN_INVALID/
    );
    await assert.rejects(
      stripe.createBillingPortalSession({ customerId: "cus_offline", origin }),
      /BILLING_ORIGIN_INVALID/
    );
  }
  assert.equal(requests.length, 0);
});
test("billing-fix B02/B06 trusted URLs and established customer reuse omit customer_creation/email", async () => {
  reset();
  await stripe.createCheckoutSession({
    ...checkoutInput,
    email: "student@example.invalid",
    customerId: "cus_offline_plan",
  });
  const p = requests[0].params;
  assert.equal(p.get("customer"), "cus_offline_plan");
  assert.equal(p.get("customer_creation"), null);
  assert.equal(p.get("customer_email"), null);
  assert.equal(
    new URL(p.get("success_url")).searchParams.get("billing"),
    "success"
  );
  assert.equal(
    new URL(p.get("cancel_url")).searchParams.get("billing"),
    "cancelled"
  );
});
test("billing-fix malformed checkout inputs and non-test secret fail before request", async () => {
  reset();
  for (const donationAmountCents of [0, 99, 100.5, NaN, Infinity, 100000001])
    await assert.rejects(
      stripe.createCheckoutSession({
        ...checkoutInput,
        productId: "donation",
        donationAmountCents,
      }),
      /BILLING_INPUT_INVALID/
    );
  await assert.rejects(
    stripe.createCheckoutSession({ ...checkoutInput, productId: "unknown" }),
    /BILLING_INPUT_INVALID/
  );
  const secret = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  try {
    await assert.rejects(
      stripe.createCheckoutSession(checkoutInput),
      /BILLING_UNAVAILABLE/
    );
  } finally {
    process.env.STRIPE_SECRET_KEY = secret;
  }
  assert.equal(requests.length, 0);
});
test("billing-fix provider failures never leak response body/driver text", async () => {
  reset();
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "<REDACTED_SECRET_PAYLOAD>",
  });
  try {
    await assert.rejects(
      stripe.createCheckoutSession(checkoutInput),
      /^Error: BILLING_CHECKOUT_FAILED$/
    );
    await assert.rejects(
      stripe.createBillingPortalSession({
        customerId: "cus_offline",
        origin: checkoutInput.origin,
      }),
      /^Error: BILLING_PORTAL_FAILED$/
    );
  } finally {
    globalThis.fetch = fetch;
  }
});
test("billing-fix B05 unpaid completed then async settled succeeds exactly once", async () => {
  reset();
  await ok(
    "checkout.session.completed",
    purchase("coin10", { payment_status: "unpaid", amount_total: 0 })
  );
  assert.equal(mock.state.rows.users[0].coins, 10);
  assert.equal(mock.state.rows.purchases.length, 0);
  const paid = await ok("checkout.session.async_payment_succeeded", purchase());
  await ok(paid.ev.type, paid.ev.data.object, { id: paid.ev.id });
  await ok("checkout.session.completed", purchase());
  assert.equal(mock.state.rows.users[0].coins, 20);
  assert.equal(mock.state.rows.coinTransactions.length, 1);
});
test("billing-fix settlement provenance rejects currency, wrong amount, beneficiary and no-payment evidence", async () => {
  for (const extra of [
    { currency: "eur" },
    { amount_total: 201 },
    { amount_total: 1 },
    { client_reference_id: "2" },
    { amount_subtotal: 500 },
    { payment_status: "no_payment_required", amount_total: 0 },
  ]) {
    reset();
    await retry("checkout.session.completed", purchase("coin10", extra));
    assert.equal(mock.state.rows.users[0].coins, 10);
    assert.equal(mock.state.rows.stripeEvents.length, 0);
  }
});
test("billing-fix existing pending owner/kind/price cannot be overwritten by signed mismatch", async () => {
  reset();
  await db.createPendingPurchase(
    1,
    "coin_pack",
    500,
    30,
    "cs_offline_paid",
    "attempt",
    "https://checkout.stripe.com/c/pay/offline"
  );
  await retry("checkout.session.completed", purchase());
  assert.equal(mock.state.rows.users[0].coins, 10);
  assert.equal(mock.state.rows.purchases[0].status, "processing");
  assert.equal(mock.state.rows.stripeEvents.length, 0);
});
test("billing-fix legitimate partial/full discounts retain catalog price and actual financial amount", async () => {
  for (const [amount, status] of [
    [100, "paid"],
    [0, "no_payment_required"],
  ]) {
    reset();
    await db.createPendingPurchase(
      1,
      "coin_pack",
      200,
      10,
      "cs_offline_paid",
      "attempt",
      "https://checkout.stripe.com/c/pay/offline"
    );
    await ok(
      "checkout.session.completed",
      purchase("coin10", {
        amount_total: amount,
        payment_status: status,
        amount_subtotal: 200,
        total_details: { amount_discount: 200 - amount },
      })
    );
    assert.equal(mock.state.rows.users[0].coins, 20);
    assert.equal(mock.state.rows.purchases[0].amountCents, amount);
  }
});
test("billing-fix B06 one-time customer cannot replace subscription/customer identity", async () => {
  reset(paidUser);
  await ok(
    "checkout.session.completed",
    purchase("coin10", { customer: "cus_offline_other" })
  );
  assert.equal(mock.state.rows.users[0].stripeCustomerId, "cus_offline_plan");
  assert.equal(
    mock.state.rows.users[0].stripeSubscriptionId,
    "sub_offline_plan"
  );
});
test("billing-fix B12 donation webhook-before-pending preserves actual amount and donor-only grant", async () => {
  reset();
  await ok("checkout.session.completed", purchase("donation"));
  await db.createPendingPurchase(
    1,
    "donation",
    550,
    0,
    "cs_offline_paid",
    "donation-attempt",
    "https://checkout.stripe.com/c/pay/offline"
  );
  assert.equal(mock.state.rows.purchases[0].amountCents, 550);
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  assert.equal(mock.state.rows.users[0].donor, true);
  assert.equal(mock.state.rows.users[0].coins, 10);
  assert.equal(mock.state.rows.users[0].aiCredits, 0);
  assert.equal(mock.state.rows.users[0].premium, false);
});
test("billing-fix retired account records finances without revival or coin grants", async () => {
  reset({ email: null });
  await ok("checkout.session.completed", paidSession());
  assert.equal(mock.state.rows.purchases.length, 1);
  assert.equal(mock.state.rows.users[0].premium, false);
  assert.equal(mock.state.rows.users[0].coins, 10);
});
test("billing-fix B07 cancellation and replay cannot resurrect deleted subscription", async () => {
  reset(paidUser);
  await ok("customer.subscription.deleted", { id: "sub_offline_plan" });
  await ok("invoice.paid", invoice());
  await ok("checkout.session.completed", paidSession());
  assert.equal(mock.state.rows.users[0].premium, false);
  assert.equal(mock.state.rows.users[0].planTier, "free");
  assert.equal(mock.state.rows.users[0].stripeSubscriptionId, null);
  assert.equal(mock.state.rows.users[0].aiCredits, 0);
});
test("billing-fix cancellation before any checkout leaves durable tombstone", async () => {
  reset();
  await ok("customer.subscription.deleted", { id: "sub_offline_plan" });
  await ok("checkout.session.completed", paidSession());
  assert.equal(mock.state.rows.users[0].premium, false);
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
});
test("billing-fix B08 newer current subscription is never replaced by late different subscription", async () => {
  reset();
  await ok(
    "checkout.session.completed",
    paidSession({
      id: "cs_offline_new",
      subscription: "sub_offline_new",
      metadata: { user_id: "1", product_id: "supernova" },
      amount_total: 1800,
    }),
    { created: 200 }
  );
  await ok(
    "checkout.session.completed",
    paidSession({
      id: "cs_offline_old",
      subscription: "sub_offline_old",
      metadata: { user_id: "1", product_id: "wisp" },
      amount_total: 300,
    }),
    { created: 100 }
  );
  assert.equal(mock.state.rows.users[0].planTier, "supernova");
  assert.equal(
    mock.state.rows.users[0].stripeSubscriptionId,
    "sub_offline_new"
  );
  assert.equal(mock.state.rows.users[0].coins, 160);
  assert.equal(mock.state.rows.purchases.length, 2);
});
test("billing-fix another checkout for same subscription cannot mint another initial allowance", async () => {
  reset();
  await ok("checkout.session.completed", paidSession());
  await ok(
    "checkout.session.completed",
    paidSession({ id: "cs_offline_second" })
  );
  assert.equal(mock.state.rows.users[0].coins, 85);
});
test("billing-fix deleting old subscription preserves newer active subscription", async () => {
  reset({
    ...paidUser,
    stripeSubscriptionId: "sub_offline_new",
    planTier: "supernova",
    aiCredits: 300,
  });
  await ok("customer.subscription.deleted", { id: "sub_offline_old" });
  assert.equal(mock.state.rows.users[0].premium, true);
  assert.equal(mock.state.rows.users[0].aiCredits, 300);
});
test("billing-fix B09 unmatched funded invoice stays retryable, succeeds after exact binding", async () => {
  reset();
  const a = await retry("invoice.paid", invoice());
  assert(!mock.state.rows.stripeEvents.some(e => e.id === a.ev.id));
  await ok("checkout.session.completed", paidSession(), {
    created: Date.parse("2026-11-01") / 1000,
  });
  await ok(a.ev.type, a.ev.data.object, { id: a.ev.id });
  assert.equal(mock.state.rows.users[0].coins, 160);
  await ok(a.ev.type, a.ev.data.object, { id: a.ev.id });
  assert.equal(mock.state.rows.users[0].coins, 160);
});
test("billing-fix customer-only or changed-customer renewal never authorizes grants", async () => {
  for (const user of [
    { ...paidUser, stripeSubscriptionId: null },
    { ...paidUser, stripeCustomerId: "cus_other" },
  ]) {
    reset(user);
    await retry("invoice.paid", invoice());
    assert.equal(mock.state.rows.users[0].coins, 10);
    assert.equal(mock.state.rows.stripeEvents.length, 0);
  }
});
test("billing-fix missing/ambiguous/nonsettled invoice period fails closed retryably", async () => {
  for (const extra of [
    { period_end: undefined },
    { paid: false, status: "open" },
    { amount_paid: undefined },
    { currency: "eur" },
    {
      lines: {
        data: [
          { type: "subscription", period: { start: 10, end: 20 } },
          { type: "subscription", period: { start: 20, end: 30 } },
        ],
      },
    },
  ]) {
    reset(paidUser);
    await retry("invoice.paid", invoice(undefined, undefined, extra));
    assert.equal(mock.state.rows.users[0].coins, 10);
    assert.equal(mock.state.rows.stripeEvents.length, 0);
  }
});
test("billing-fix signed subscription-line periods and expanded IDs work", async () => {
  reset(paidUser);
  await ok(
    "invoice.paid",
    invoice(undefined, undefined, {
      subscription: { id: "sub_offline_plan" },
      customer: { id: "cus_offline_plan" },
      period_start: undefined,
      period_end: undefined,
      lines: {
        data: [
          {
            type: "subscription",
            subscription: "sub_offline_plan",
            period: {
              start: Date.parse("2026-12-01") / 1000,
              end: Date.parse("2027-01-01") / 1000,
            },
          },
        ],
      },
    })
  );
  assert.equal(
    mock.state.rows.users[0].aiCreditsResetAt.toISOString(),
    "2027-01-01T00:00:00.000Z"
  );
});
test("billing-fix B10 event/purchase/coin insert failures roll back every financial mutation", async () => {
  for (const table of ["stripeEvents", "purchases", "coinTransactions"]) {
    reset();
    mock.state.failInsertTable = table;
    await retry("checkout.session.completed", purchase());
    assert.equal(mock.state.rows.users[0].coins, 10);
    assert.equal(mock.state.rows.purchases.length, 0);
    assert.equal(mock.state.rows.stripeEvents.length, 0);
  }
  reset(paidUser);
  mock.state.failInsertTable = "coinTransactions";
  await retry("invoice.paid", invoice());
  assert.equal(mock.state.rows.users[0].coins, 10);
  assert.equal(mock.state.rows.stripeEvents.length, 0);
});
test("billing-fix cancellation insert failure does not partially revoke account", async () => {
  reset(paidUser);
  mock.state.failInsertTable = "stripeEvents";
  await retry("customer.subscription.deleted", { id: "sub_offline_plan" });
  assert.equal(mock.state.rows.users[0].premium, true);
  assert.equal(
    mock.state.rows.users[0].stripeSubscriptionId,
    "sub_offline_plan"
  );
});
test("billing-fix only genuine same-event duplicate is benign; generic insert errors propagate", async () => {
  reset();
  assert.equal(
    await db.recordStripeEvent("evt_exact", "invoice.payment_failed"),
    true
  );
  assert.equal(
    await db.recordStripeEvent("evt_exact", "invoice.payment_failed"),
    false
  );
  await assert.rejects(
    db.recordStripeEvent("evt_exact", "charge.refunded"),
    /BILLING_EVENT_CONFLICT/
  );
  mock.state.failInsertTable = "stripeEvents";
  await assert.rejects(
    db.recordStripeEvent("evt_new", "invoice.payment_failed"),
    /TEST_INSERT_FAILURE/
  );
});
test("billing-fix B16 no unfunded paid lazy refill; existing positive balance/access is retained", async () => {
  reset(paidUser);
  await ok("invoice.payment_failed", { subscription: "sub_offline_plan" });
  await assert.rejects(db.consumeAiCredit(1), /AI_CREDITS_EXHAUSTED/);
  assert.equal(mock.state.rows.users[0].aiCredits, 0);
  assert.equal(mock.state.rows.users[0].premium, true);
  mock.state.rows.users[0].aiCredits = 1;
  assert.equal((await db.consumeAiCredit(1)).creditsRemaining, 0);
});
test("billing-fix B19 funded period distinct-event replay does not replenish spent allowance or coins", async () => {
  reset(paidUser);
  await ok("invoice.paid", invoice());
  const reservation = await db.consumeAiCredit(1);
  assert.equal(reservation.creditsRemaining, 99);
  await ok("invoice.paid", invoice());
  assert.equal(mock.state.rows.users[0].aiCredits, 99);
  assert.equal(mock.state.rows.users[0].coins, 85);
  assert.equal(mock.state.rows.coinTransactions.length, 1);
});
test("billing-fix older paid period grants its coins once without replacing newer spent AI balance", async () => {
  reset(paidUser);
  await ok("invoice.paid", invoice("2027-01-01", "2027-02-01"));
  await db.consumeAiCredit(1);
  await ok("invoice.paid", invoice());
  await ok("invoice.paid", invoice());
  assert.equal(mock.state.rows.users[0].aiCredits, 99);
  assert.equal(
    mock.state.rows.users[0].aiCreditsResetAt.toISOString(),
    "2027-02-01T00:00:00.000Z"
  );
  assert.equal(mock.state.rows.users[0].coins, 160);
});
test("billing-fix same initial authoritative period cannot refill from cycle event", async () => {
  reset();
  await ok(
    "checkout.session.completed",
    paidSession({
      subscription: {
        id: "sub_offline_plan",
        current_period_start: Date.parse("2026-12-01") / 1000,
        current_period_end: Date.parse("2027-01-01") / 1000,
      },
    })
  );
  await db.consumeAiCredit(1);
  await ok("invoice.paid", invoice());
  assert.equal(mock.state.rows.users[0].coins, 85);
  assert.equal(mock.state.rows.users[0].aiCredits, 99);
});
test("billing-fix QWEN-08 UTC month clamps Jan29-31/leap-year without changing time-of-day", async () => {
  const RealDate = Date;
  for (const [input, output] of [
    ["2027-01-29T12:34:56Z", "2027-02-28T12:34:56.000Z"],
    ["2027-01-30T12:34:56Z", "2027-02-28T12:34:56.000Z"],
    ["2027-01-31T12:34:56Z", "2027-02-28T12:34:56.000Z"],
    ["2028-01-31T12:34:56Z", "2028-02-29T12:34:56.000Z"],
    ["2027-12-31T12:34:56Z", "2028-01-31T12:34:56.000Z"],
  ]) {
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : [input]));
      }
      static now() {
        return new RealDate(input).getTime();
      }
    };
    try {
      reset({
        premium: true,
        planTier: "nebula",
        aiCredits: 0,
        aiCreditsResetAt: null,
      });
      assert.equal((await db.consumeAiCredit(1)).resetAt.toISOString(), output);
    } finally {
      globalThis.Date = RealDate;
    }
  }
});
test("billing-fix credit invariants preserve Free/Wisp zero, beta renewal, last-credit serialization and stale refund", async () => {
  for (const [tier, premium, expected] of [
    ["free", false, 0],
    ["wisp", true, 0],
    ["nebula", true, 100],
    ["supernova", true, 300],
  ]) {
    reset({ premium, planTier: tier, aiCredits: 0, aiCreditsResetAt: null });
    if (!expected)
      await assert.rejects(db.consumeAiCredit(1), /AI_CREDITS_EXHAUSTED/);
    else
      assert.equal(
        (await db.consumeAiCredit(1)).creditsRemaining,
        expected - 1
      );
  }
  reset({ ...paidUser, aiCredits: 1 });
  const results = await Promise.allSettled([
    db.consumeAiCredit(1),
    db.consumeAiCredit(1),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const credit = results.find(r => r.status === "fulfilled").value;
  mock.state.rows.users[0].planTier = "supernova";
  assert.equal(await db.refundAiCredit(1, credit.refundContext), false);
  assert.equal(mock.state.rows.users[0].aiCredits, 0);
});
test("billing-fix B04 durable recurring reservation denies current binding and concurrent different attempts", async () => {
  reset(paidUser);
  await assert.rejects(
    db.reserveCheckoutAttempt(1, "premium", 800, 75, "attempt1", "nebula"),
    /SUBSCRIPTION_MANAGEMENT_REQUIRED/
  );
  reset({ premium: true, planTier: "nebula" });
  const results = await Promise.allSettled([
    db.reserveCheckoutAttempt(1, "premium", 800, 75, "attempt1", "nebula"),
    db.reserveCheckoutAttempt(1, "premium", 1800, 150, "attempt2", "supernova"),
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.match(
    results.find(r => r.status === "rejected").reason.message,
    /BILLING_CHECKOUT_IN_PROGRESS/
  );
  assert.equal(mock.state.rows.purchases.length, 1);
});
test("billing-fix reserved exact replay survives failed pending write without creating second attempt", async () => {
  reset();
  const a = await db.reserveCheckoutAttempt(
    1,
    "premium",
    800,
    75,
    "attempt",
    "nebula"
  );
  const b = await db.reserveCheckoutAttempt(
    1,
    "premium",
    800,
    75,
    "attempt",
    "nebula"
  );
  assert.equal(a.idempotencyKey, b.idempotencyKey);
  await db.createPendingPurchase(
    1,
    "premium",
    800,
    75,
    "cs_reserved",
    a.idempotencyKey,
    "https://checkout.stripe.com/c/pay/offline",
    "nebula"
  );
  const c = await db.reserveCheckoutAttempt(
    1,
    "premium",
    800,
    75,
    "attempt",
    "nebula"
  );
  assert.equal(c.sessionId, "cs_reserved");
  assert.equal(c.url, "https://checkout.stripe.com/c/pay/offline");
  assert.equal(mock.state.rows.purchases.length, 1);
  await assert.rejects(
    db.reserveCheckoutAttempt(1, "premium", 1800, 150, "attempt", "supernova"),
    /BILLING_ATTEMPT_CONFLICT/
  );
});
test("billing-fix operation identity is authenticated-user scoped", async () => {
  reset();
  mock.state.rows.users.push({ id: 2, email: "student2@example.invalid" });
  const a = await db.reserveCheckoutAttempt(
    1,
    "coin_pack",
    200,
    10,
    "same-attempt"
  );
  const b = await db.reserveCheckoutAttempt(
    2,
    "coin_pack",
    200,
    10,
    "same-attempt"
  );
  assert.notEqual(a.idempotencyKey, b.idempotencyKey);
});
test("billing-fix expiry/async failure cannot downgrade settled purchase and releases only pending reservation", async () => {
  reset();
  await db.createPendingPurchase(
    1,
    "coin_pack",
    200,
    10,
    "cs_offline_paid",
    "attempt",
    "https://checkout.stripe.com/c/pay/offline"
  );
  await ok("checkout.session.async_payment_failed", { id: "cs_offline_paid" });
  assert.equal(mock.state.rows.purchases[0].status, "failed");
  await ok("checkout.session.async_payment_succeeded", purchase());
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  await ok("checkout.session.expired", { id: "cs_offline_paid" });
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  assert.equal(mock.state.rows.users[0].coins, 20);
});
test("billing-fix B11 partial/full refunds record cumulative financial state without speculative coin debits", async () => {
  reset();
  await ok(
    "checkout.session.completed",
    purchase("coin10", { payment_intent: "pi_refund" })
  );
  await ok("charge.refunded", {
    payment_intent: "pi_refund",
    amount: 200,
    amount_refunded: 50,
    currency: "usd",
  });
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  const full = await ok("charge.refunded", {
    payment_intent: "pi_refund",
    amount: 200,
    amount_refunded: 200,
    currency: "usd",
  });
  await ok(full.ev.type, full.ev.data.object, { id: full.ev.id });
  await ok("charge.refunded", {
    payment_intent: "pi_refund",
    amount: 200,
    amount_refunded: 50,
    currency: "usd",
  });
  assert.equal(mock.state.rows.purchases[0].status, "cancelled");
  assert.equal(mock.state.rows.users[0].coins, 20);
  assert(mock.state.rows.stripeEvents.some(e => e.type === "sky.refund:1:200"));
  await ok(
    "checkout.session.completed",
    purchase("coin10", { payment_intent: "pi_refund" })
  );
  assert.equal(mock.state.rows.users[0].coins, 20);
});
test("billing-fix unknown/pre-purchase refund remains retryable rather than permanently consumed", async () => {
  reset();
  const refund = {
    payment_intent: "pi_before",
    amount: 200,
    amount_refunded: 200,
    currency: "usd",
  };
  const a = await retry("charge.refunded", refund);
  assert.equal(mock.state.rows.stripeEvents.length, 0);
  await ok(
    "checkout.session.completed",
    purchase("coin10", { payment_intent: "pi_before" })
  );
  await ok(a.ev.type, a.ev.data.object, { id: a.ev.id });
  assert.equal(mock.state.rows.purchases[0].status, "cancelled");
});
test("billing-fix refund insert failure rolls back status and marker changes", async () => {
  reset();
  await ok(
    "checkout.session.completed",
    purchase("coin10", { payment_intent: "pi_failure" })
  );
  const rows = mock.state.rows.stripeEvents.length;
  mock.state.failInsertTable = "stripeEvents";
  await retry("charge.refunded", {
    payment_intent: "pi_failure",
    amount: 200,
    amount_refunded: 200,
    currency: "usd",
  });
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  assert.equal(mock.state.rows.stripeEvents.length, rows);
});
test("billing-fix B14/B15 signature rotation accepts any v1 but rejects nonfinite/stale/malformed/duplicate timestamps", async () => {
  reset();
  const good = await event(
    "checkout.session.completed",
    purchase(),
    {},
    (body, t, sig) =>
      `t=${t},v1=${sig},v1=${crypto.createHmac("sha256", "other").update(`${t}.${body}`).digest("hex")}`
  );
  assert.equal(good.res.statusCode, 200);
  for (const timestamp of ["NaN", "Infinity", "not-a-number", "1", "1e100"]) {
    const r = await event(
      "checkout.session.completed",
      purchase(),
      {},
      body =>
        `t=${timestamp},v1=${crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest("hex")}`
    );
    assert.equal(r.res.statusCode, 400);
  }
  const duplicate = await event(
    "checkout.session.completed",
    purchase(),
    {},
    (body, t, sig) => `t=${t},t=${t},v1=${sig}`
  );
  assert.equal(duplicate.res.statusCode, 400);
  const malformed = await event(
    "checkout.session.completed",
    purchase(),
    {},
    (body, t) => `t=${t},v1=nothex`
  );
  assert.equal(malformed.res.statusCode, 400);
});
test("billing-fix live/unidentified events reject before mutation", async () => {
  reset();
  for (const extra of [
    { livemode: true },
    { livemode: undefined },
    { id: "foreign_key" },
  ]) {
    const r = await event("checkout.session.completed", purchase(), extra);
    assert.equal(r.res.statusCode, 400);
  }
  assert.equal(mock.state.rows.users[0].coins, 10);
  assert.equal(mock.state.rows.stripeEvents.length, 0);
});
test("billing-fix B13 scoped retries persist across amount/account change and terminal clearing", async () => {
  const a = await auth();
  const memory = () => {
    const m = new Map();
    return {
      getItem: k => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
      removeItem: k => m.delete(k),
      get length() {
        return m.size;
      },
      key: i => [...m.keys()][i] ?? null,
    };
  };
  globalThis.localStorage = memory();
  globalThis.sessionStorage = memory();
  a.clearCheckoutAttempts();
  const scope = { userId: 1, amountCents: 550 };
  const first = a.getCheckoutAttemptId("donation", scope);
  assert.equal(a.getCheckoutAttemptId("donation", scope), first);
  assert.notEqual(
    a.getCheckoutAttemptId("donation", { userId: 1, amountCents: 600 }),
    first
  );
  const other = a.getCheckoutAttemptId("donation", {
    userId: 2,
    amountCents: 550,
  });
  assert.notEqual(other, first);
  a.clearCheckoutAttempts({ userId: 1 });
  assert.notEqual(a.getCheckoutAttemptId("donation", scope), first);
  assert.equal(
    a.getCheckoutAttemptId("donation", { userId: 2, amountCents: 550 }),
    other
  );
});
test("billing-fix storage-denied retry has genuine in-memory fallback and no timer rotation", async () => {
  const a = await auth();
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
  const first = a.getCheckoutAttemptId("coin10", { userId: 99 });
  assert.equal(a.getCheckoutAttemptId("coin10", { userId: 99 }), first);
  a.clearCheckoutAttempt("coin10", { userId: 99 });
  assert.notEqual(a.getCheckoutAttemptId("coin10", { userId: 99 }), first);
});
test("billing-fix checkout return hints cover current and legacy URLs without proving payment", async () => {
  const a = await auth();
  for (const flag of ["success", "cancelled", "returned"])
    assert.equal(a.readCheckoutReturn("?billing=" + flag), flag);
  assert.equal(
    a.readCheckoutReturn("?payment=success&session_id=cs_test"),
    "success"
  );
  assert.equal(a.readCheckoutReturn("?billing=unknown"), null);
  assert.equal(a.readCheckoutReturn("?session_id=cs_test"), null);
});
test("billing-fix all executed service/DB dependencies were mocked and DATABASE_URL remains empty", () =>
  assertEmptyDb());

test("billing-fix reserved premium webhook-before-pending resolves exactly one existing row", async () => {
  reset();
  const attempt = await db.reserveCheckoutAttempt(
    1,
    "premium",
    800,
    75,
    "race-attempt",
    "nebula"
  );
  await ok(
    "checkout.session.completed",
    paidSession({
      metadata: {
        user_id: "1",
        product_id: "nebula",
        checkout_key: attempt.idempotencyKey,
        amount_cents: "800",
      },
    })
  );
  await db.createPendingPurchase(
    1,
    "premium",
    800,
    75,
    "cs_offline_paid",
    attempt.idempotencyKey,
    "https://checkout.stripe.com/c/pay/offline",
    "nebula"
  );
  assert.equal(mock.state.rows.purchases.length, 1);
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
  assert.equal(mock.state.rows.purchases[0].stripeSessionId, "cs_offline_paid");
  assert.equal(mock.state.rows.users[0].coins, 85);
});
test("billing-fix reserved donation webhook-before-pending preserves discounted settled amount", async () => {
  reset();
  const attempt = await db.reserveCheckoutAttempt(
    1,
    "donation",
    550,
    0,
    "donation-race"
  );
  await ok(
    "checkout.session.completed",
    purchase("donation", {
      metadata: {
        user_id: "1",
        product_id: "donation",
        checkout_key: attempt.idempotencyKey,
        amount_cents: "550",
      },
      amount_total: 450,
      amount_subtotal: 550,
      total_details: { amount_discount: 100 },
    })
  );
  await db.createPendingPurchase(
    1,
    "donation",
    550,
    0,
    "cs_offline_paid",
    attempt.idempotencyKey,
    "https://checkout.stripe.com/c/pay/offline"
  );
  assert.equal(mock.state.rows.purchases.length, 1);
  assert.equal(mock.state.rows.purchases[0].amountCents, 450);
  assert.equal(mock.state.rows.purchases[0].status, "succeeded");
});
test("billing-fix exact-context refund in unchanged funded period returns only one debit", async () => {
  reset({
    ...paidUser,
    aiCredits: 1,
    aiCreditsResetAt: new Date("2027-01-01"),
  });
  const credit = await db.consumeAiCredit(1);
  assert.equal(await db.refundAiCredit(1, credit.refundContext), true);
  assert.equal(mock.state.rows.users[0].aiCredits, 1);
});
test("billing-fix stale retired/changed-period credit refund remains declined", async () => {
  for (const change of [
    { email: null },
    { aiCreditsResetAt: new Date("2027-02-01") },
  ]) {
    reset({
      ...paidUser,
      aiCredits: 1,
      aiCreditsResetAt: new Date("2027-01-01"),
    });
    const credit = await db.consumeAiCredit(1);
    Object.assign(mock.state.rows.users[0], change);
    assert.equal(await db.refundAiCredit(1, credit.refundContext), false);
    assert.equal(mock.state.rows.users[0].aiCredits, 0);
  }
});

test("billing-fix Stripe cancellation preserves an independently active beta grant without new credits", async () => {
  reset({
    ...paidUser,
    aiCredits: 37,
    betaAccessUntil: new Date("2099-01-01"),
    aiCreditsResetAt: new Date("2027-01-01"),
  });
  await ok("customer.subscription.deleted", { id: "sub_offline_plan" });
  assert.equal(mock.state.rows.users[0].stripeSubscriptionId, null);
  assert.equal(mock.state.rows.users[0].premium, true);
  assert.equal(mock.state.rows.users[0].planTier, "nebula");
  assert.equal(mock.state.rows.users[0].aiCredits, 37);
  assert.equal(
    mock.state.rows.users[0].aiCreditsResetAt.toISOString(),
    "2027-01-01T00:00:00.000Z"
  );
  assert.equal(
    mock.state.rows.users[0].betaAccessUntil.toISOString(),
    "2099-01-01T00:00:00.000Z"
  );
  await ok("invoice.paid", invoice());
  assert.equal(mock.state.rows.users[0].aiCredits, 37);
});
