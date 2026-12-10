import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  clearPremiumBySubscription,
  failPendingPurchase,
  fulfillPremiumRenewal,
  fulfillPurchase,
  reconcilePurchaseRefund,
  recordStripeEvent,
} from "./db";
import { isTrustedOrigin } from "./trustedOrigins";

export const PRODUCTS = {
  coin10: {
    kind: "coin_pack" as const,
    coins: 10,
    aiCredits: 0,
    planTier: undefined,
    amountCents: 200,
    name: "10 SKY coins",
  },
  coin30: {
    kind: "coin_pack" as const,
    coins: 30,
    aiCredits: 0,
    planTier: undefined,
    amountCents: 500,
    name: "30 SKY coins",
  },
  coin75: {
    kind: "coin_pack" as const,
    coins: 75,
    aiCredits: 0,
    planTier: undefined,
    amountCents: 1000,
    name: "75 SKY coins",
  },
  wisp: {
    kind: "premium" as const,
    planTier: "wisp" as const,
    coins: 30,
    aiCredits: 0,
    amountCents: 300,
    name: "SKY Wisp",
  },
  nebula: {
    kind: "premium" as const,
    planTier: "nebula" as const,
    coins: 75,
    aiCredits: 100,
    amountCents: 800,
    name: "SKY Nebula",
  },
  supernova: {
    kind: "premium" as const,
    planTier: "supernova" as const,
    coins: 150,
    aiCredits: 300,
    amountCents: 1800,
    name: "SKY Supernova",
  },
};
export type ProductId = keyof typeof PRODUCTS | "donation";
type StripeSession = {
  id: string;
  url?: string;
  customer?: string;
  subscription?: string;
};
function safeOrigin(value: string) {
  if (!isTrustedOrigin(value)) throw new Error("BILLING_ORIGIN_INVALID");
  return new URL(value).origin;
}
function testSecret() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret || !secret.startsWith("sk_test_"))
    throw new Error("BILLING_UNAVAILABLE");
  return secret;
}
export function preflightCheckout(origin: string) {
  // Pure configuration/scope validation, before any durable purchase allocation.
  testSecret();
  safeOrigin(origin);
}
export async function createCheckoutSession(input: {
  productId: ProductId;
  donationAmountCents?: number;
  userId: number;
  email?: string | null;
  customerId?: string | null;
  origin: string;
  idempotencyKey: string;
}) {
  const product =
    input.productId === "donation"
      ? {
          kind: "donation" as const,
          coins: 0,
          aiCredits: 0,
          planTier: undefined,
          amountCents: input.donationAmountCents || 0,
          name: "SKY Studio donation",
        }
      : PRODUCTS[input.productId];
  if (
    !product ||
    !Number.isSafeInteger(input.userId) ||
    input.userId < 1 ||
    !input.idempotencyKey ||
    input.idempotencyKey.length > 128 ||
    (product.kind === "donation" &&
      (!Number.isInteger(product.amountCents) ||
        product.amountCents < 100 ||
        product.amountCents > 100000000))
  )
    throw new Error("BILLING_INPUT_INVALID");
  const secret = testSecret();
  const origin = safeOrigin(input.origin);
  const params = new URLSearchParams();
  params.set("mode", product.kind === "premium" ? "subscription" : "payment");
  // Product/amount identify only the owning UI operation, never payment proof.
  // Do not put account, customer, subscription or retry identifiers in returns.
  const returnHints = new URLSearchParams({
    product_id: input.productId,
    amount_cents: String(product.amountCents),
  });
  params.set(
    "success_url",
    `${origin}/?billing=success&${returnHints}&session_id={CHECKOUT_SESSION_ID}`
  );
  params.set("cancel_url", `${origin}/?billing=cancelled&${returnHints}`);
  params.set("client_reference_id", String(input.userId));
  if (input.customerId) params.set("customer", input.customerId);
  else if (product.kind !== "premium")
    params.set("customer_creation", "always");
  params.set("allow_promotion_codes", "true");
  params.set("metadata[user_id]", String(input.userId));
  params.set("metadata[product_id]", input.productId);
  params.set("metadata[amount_cents]", String(product.amountCents));
  params.set("metadata[checkout_key]", input.idempotencyKey);
  params.set("metadata[coins]", String(product.coins));
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", "usd");
  params.set(
    "line_items[0][price_data][unit_amount]",
    String(product.amountCents)
  );
  params.set("line_items[0][price_data][product_data][name]", product.name);
  if (input.email) {
    if (!input.customerId) params.set("customer_email", input.email);
    if (product.kind !== "premium")
      params.set("payment_intent_data[receipt_email]", input.email);
  }
  if (product.kind === "premium") {
    params.set("line_items[0][price_data][recurring][interval]", "month");
    params.set("subscription_data[metadata][user_id]", String(input.userId));
  }
  try {
    const response = await fetch(
      "https://api.stripe.com/v1/checkout/sessions",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/x-www-form-urlencoded",
          "idempotency-key": input.idempotencyKey,
        },
        body: params,
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      }
    );
    if (!response.ok) throw new Error("BILLING_CHECKOUT_FAILED");
    const session = (await response.json()) as StripeSession;
    if (
      !session.id ||
      !session.url ||
      !session.url.startsWith("https://checkout.stripe.com/")
    )
      throw new Error("BILLING_CHECKOUT_FAILED");
    return { ...product, sessionId: session.id, url: session.url };
  } catch {
    throw new Error("BILLING_CHECKOUT_FAILED");
  }
}
export async function createBillingPortalSession(input: {
  customerId: string;
  origin: string;
}) {
  const secret = testSecret(),
    origin = safeOrigin(input.origin);
  if (!input.customerId) throw new Error("STRIPE_CUSTOMER_NOT_READY");
  try {
    const response = await fetch(
      "https://api.stripe.com/v1/billing_portal/sessions",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          customer: input.customerId,
          return_url: `${origin}/?billing=returned`,
        }),
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      }
    );
    if (!response.ok) throw new Error("BILLING_PORTAL_FAILED");
    const session = (await response.json()) as { url?: string };
    if (!session.url || !session.url.startsWith("https://billing.stripe.com/"))
      throw new Error("BILLING_PORTAL_FAILED");
    return { url: session.url };
  } catch {
    throw new Error("BILLING_PORTAL_FAILED");
  }
}
function verifyStripeSignature(
  rawBody: Buffer,
  signature: unknown,
  secret: string
) {
  if (typeof signature !== "string") return false;
  const parts = signature.split(",").map(part => part.trim().split("=", 2));
  const timestamps = parts
    .filter(([key]) => key === "t")
    .map(([, value]) => value);
  if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0])) return false;
  const timestamp = Number(timestamps[0]);
  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    Math.abs(Date.now() / 1000 - timestamp) > 300
  )
    return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamps[0]}.${rawBody.toString("utf8")}`)
    .digest();
  return parts.some(
    ([key, value]) =>
      key === "v1" &&
      /^[a-fA-F0-9]{64}$/.test(value || "") &&
      crypto.timingSafeEqual(expected, Buffer.from(value, "hex"))
  );
}
const objectId = (value: any): string | undefined =>
  typeof value === "string"
    ? value
    : typeof value?.id === "string"
      ? value.id
      : undefined;
function invoicePeriod(invoice: any, subscriptionId: string) {
  const lines = invoice.lines?.data;
  const periods = Array.isArray(lines)
    ? lines
        .filter(
          (line: any) =>
            !line.proration &&
            (line.type === "subscription" ||
              line.parent?.type === "subscription_item_details") &&
            (!objectId(line.subscription) ||
              objectId(line.subscription) === subscriptionId)
        )
        .map((line: any) => line.period)
    : [];
  if (
    periods.length &&
    periods.some(
      (p: any) => p?.start !== periods[0]?.start || p?.end !== periods[0]?.end
    )
  )
    throw new Error("BILLING_PERIOD_UNRESOLVED");
  const period = periods[0] || {
    start: invoice.period_start,
    end: invoice.period_end,
  };
  if (
    !Number.isSafeInteger(period?.start) ||
    !Number.isSafeInteger(period?.end) ||
    period.start <= 0 ||
    period.end <= period.start
  )
    throw new Error("BILLING_PERIOD_UNRESOLVED");
  return {
    start: new Date(period.start * 1000),
    end: new Date(period.end * 1000),
  };
}
export async function handleStripeWebhook(req: Request, res: Response) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET,
    rawBody = req.body as Buffer;
  if (
    !secret ||
    !Buffer.isBuffer(rawBody) ||
    !verifyStripeSignature(rawBody, req.headers["stripe-signature"], secret)
  ) {
    res.status(400).send("BILLING_SIGNATURE_INVALID");
    return;
  }
  let event: any;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    res.status(400).send("BILLING_EVENT_INVALID");
    return;
  }
  if (
    event?.livemode !== false ||
    typeof event.id !== "string" ||
    !event.id.startsWith("evt_") ||
    event.id.length > 128 ||
    typeof event.type !== "string" ||
    event.type.length > 128 ||
    !event.data?.object
  ) {
    res.status(400).send("BILLING_EVENT_INVALID");
    return;
  }
  try {
    const object = event.data.object;
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      if (
        object.payment_status !== "paid" &&
        object.payment_status !== "no_payment_required"
      ) {
        await recordStripeEvent(event.id, event.type); // receipt only; async success uses its own event ID
      } else {
        const productId = object.metadata?.product_id as ProductId;
        const amount = object.amount_total;
        const product =
          productId === "donation"
            ? {
                kind: "donation" as const,
                coins: 0,
                aiCredits: 0,
                planTier: undefined,
                amountCents: Number(
                  object.metadata?.amount_cents ??
                    object.amount_subtotal ??
                    amount
                ),
              }
            : PRODUCTS[productId as keyof typeof PRODUCTS];
        const userId = Number(object.metadata?.user_id);
        if (
          !product ||
          !Number.isSafeInteger(userId) ||
          userId < 1 ||
          typeof object.id !== "string" ||
          (object.client_reference_id &&
            object.client_reference_id !== String(userId)) ||
          object.currency !== "usd" ||
          !Number.isInteger(amount) ||
          amount < 0 ||
          !Number.isInteger(product.amountCents) ||
          amount > product.amountCents ||
          (productId === "donation" &&
            (product.amountCents < 100 || product.amountCents > 100000000)) ||
          (object.amount_subtotal != null &&
            object.amount_subtotal !== product.amountCents) ||
          (object.metadata?.amount_cents != null &&
            Number(object.metadata.amount_cents) !== product.amountCents)
        )
          throw new Error("BILLING_SETTLEMENT_INVALID");
        // Promotion support is retained; zero-payment sessions need explicit full-discount evidence.
        if (
          amount !== product.amountCents &&
          !(
            object.amount_subtotal === product.amountCents &&
            Number.isInteger(object.total_details?.amount_discount) &&
            object.total_details.amount_discount >= 0 &&
            amount ===
              product.amountCents -
                object.total_details.amount_discount +
                (object.total_details.amount_tax || 0)
          )
        )
          throw new Error("BILLING_SETTLEMENT_UNRESOLVED");
        if (
          object.payment_status === "no_payment_required" &&
          !(
            amount === 0 &&
            object.amount_subtotal === product.amountCents &&
            object.total_details?.amount_discount === product.amountCents
          )
        )
          throw new Error("BILLING_SETTLEMENT_UNRESOLVED");
        const subscriptionId = objectId(object.subscription),
          customerId = objectId(object.customer);
        if (product.kind === "premium" && (!subscriptionId || !customerId))
          throw new Error("BILLING_SUBSCRIPTION_UNRESOLVED");
        const start = object.subscription?.current_period_start,
          end = object.subscription?.current_period_end;
        const period =
          Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          end > start
            ? { start: new Date(start * 1000), end: new Date(end * 1000) }
            : undefined;
        await fulfillPurchase(
          object.id,
          event.id,
          product.kind,
          userId,
          product.coins,
          subscriptionId,
          customerId,
          amount,
          product.planTier,
          product.aiCredits,
          {
            eventType: event.type,
            expectedAmountCents: product.amountCents,
            checkoutIdempotencyKey: object.metadata?.checkout_key,
            paymentIntentId: objectId(object.payment_intent),
            period,
            occurredAt: Number.isSafeInteger(event.created)
              ? new Date(event.created * 1000)
              : undefined,
          }
        );
      }
    } else if (event.type === "invoice.paid") {
      const subscriptionId =
        objectId(object.subscription) ||
        objectId(object.parent?.subscription_details?.subscription);
      if (object.billing_reason === "subscription_cycle" && subscriptionId) {
        if (
          object.currency !== "usd" ||
          !Number.isInteger(object.amount_paid) ||
          object.amount_paid < 0 ||
          !(object.paid === true || object.status === "paid")
        )
          throw new Error("BILLING_SETTLEMENT_UNRESOLVED");
        await fulfillPremiumRenewal(
          subscriptionId,
          event.id,
          objectId(object.customer),
          invoicePeriod(object, subscriptionId)
        );
      } else await recordStripeEvent(event.id, event.type);
    } else if (event.type === "customer.subscription.deleted") {
      if (!objectId(object)) throw new Error("BILLING_SUBSCRIPTION_UNRESOLVED");
      await clearPremiumBySubscription(object.id, event.id);
    } else if (
      event.type === "checkout.session.async_payment_failed" ||
      event.type === "checkout.session.expired"
    ) {
      if (!objectId(object)) throw new Error("BILLING_SESSION_UNRESOLVED");
      await failPendingPurchase(object.id, event.id, event.type);
    } else if (event.type === "charge.refunded") {
      await reconcilePurchaseRefund(
        event.id,
        objectId(object.payment_intent),
        object.amount,
        object.amount_refunded,
        object.currency
      );
    } else await recordStripeEvent(event.id, event.type);
    res.json({ received: true });
  } catch {
    res.status(503).send("BILLING_RECONCILIATION_RETRY");
  }
}
