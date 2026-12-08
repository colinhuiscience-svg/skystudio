import { describe, expect, it } from "vitest";
import { canAttemptAiCredit } from "./aiAllowance";

const now = new Date("2027-01-31T12:00:00Z");
const past = "2027-01-01T00:00:00Z";
const future = "2027-02-28T12:00:00Z";

describe("qwen-fix audit allowance attempt coordination", () => {
  it("permits a finite positive stored balance without granting or modifying credits", () => {
    for (const tier of ["free", "wisp", "nebula", "supernova", undefined]) {
      const user = { aiCredits: 1, planTier: tier, aiCreditsResetAt: future };
      expect(canAttemptAiCredit(user, now)).toBe(true);
      expect(user.aiCredits).toBe(1);
      expect(user.aiCreditsResetAt).toBe(future);
    }
  });
  it.each(["nebula", "supernova"])("permits eligible expired %s attempts at zero with Date or string boundaries", tier => {
    for (const reset of [past, new Date(past), now]) expect(canAttemptAiCredit({ premium: true, planTier: tier, aiCredits: 0, aiCreditsResetAt: reset }, now)).toBe(true);
  });
  it.each(["free", "wisp", undefined, "unexpected"])("does not grant a zero-balance attempt to %s", tier => {
    expect(canAttemptAiCredit({ premium: true, planTier: tier, aiCredits: 0, aiCreditsResetAt: past }, now)).toBe(false);
  });
  it.each([false, undefined])("does not assume paid/beta eligibility from the plan label alone (premium=%s)", premium => {
    expect(canAttemptAiCredit({ premium, planTier: "nebula", aiCredits: 0, aiCreditsResetAt: past }, now)).toBe(false);
  });
  it("does not make future or invalid boundaries look expired", () => {
    for (const reset of [future, "invalid", "", new Date(NaN)]) expect(canAttemptAiCredit({ premium: true, planTier: "nebula", aiCredits: 0, aiCreditsResetAt: reset }, now)).toBe(false);
  });
  it("allows an eligible unset allowance to reach the locked backend without assuming a refill", () => {
    expect(canAttemptAiCredit({ premium: true, planTier: "nebula", aiCreditsResetAt: null }, now)).toBe(true);
    expect(canAttemptAiCredit({ premium: true, planTier: "supernova" }, now)).toBe(true);
    expect(canAttemptAiCredit({ premium: true, planTier: "wisp" }, now)).toBe(false);
  });
  it("rejects nonfinite balances and invalid clocks without inventing an allowance", () => {
    for (const aiCredits of [NaN, Infinity, -1, 0, undefined]) expect(canAttemptAiCredit({ aiCredits }, now)).toBe(false);
    expect(canAttemptAiCredit({ premium: true, planTier: "nebula", aiCredits: 0, aiCreditsResetAt: past }, new Date(NaN))).toBe(false);
  });
});
