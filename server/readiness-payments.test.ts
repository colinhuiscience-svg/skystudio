import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({
  clearPremiumBySubscription: vi.fn(),
  failPendingPurchase: vi.fn(),
  fulfillPremiumRenewal: vi.fn(),
  fulfillPurchase: vi.fn(),
  reconcilePurchaseRefund: vi.fn(),
  recordStripeEvent: vi.fn(),
}));
vi.mock("./trustedOrigins", () => ({
  isTrustedOrigin: (value: string) => value === "https://sky.example",
}));
import { preflightCheckout } from "./stripe";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("real payment scope preflight", () => {
  it.each(["", "sk_live_synthetic"])(
    "rejects unavailable/non-test secret %s",
    secret => {
      vi.stubEnv("STRIPE_SECRET_KEY", secret);
      vi.stubGlobal("fetch", vi.fn());
      expect(() => preflightCheckout("https://sky.example")).toThrow(
        "BILLING_UNAVAILABLE"
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it("validates origin before reservation without calling Stripe", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
    vi.stubGlobal("fetch", vi.fn());
    expect(() => preflightCheckout("https://evil.example")).toThrow(
      "BILLING_ORIGIN_INVALID"
    );
    expect(() => preflightCheckout("https://sky.example")).not.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
