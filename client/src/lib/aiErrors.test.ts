import { describe, expect, it } from "vitest";
import { formatAiError } from "./aiErrors";

describe("formatAiError", () => {
  it("turns exhausted credits into an actionable reset message", () => {
    const message = formatAiError("AI_CREDITS_EXHAUSTED:2026-12-18T09:11:18.176Z");
    expect(message).toContain("used this month’s Concierge allowance");
    expect(message).toContain("Upgrade your cloud plan");
  });

  it("explains consent requirements without exposing raw tRPC errors", () => {
    expect(formatAiError("AI_CONSENT_REQUIRED")).toContain("Profile");
  });

  it("handles provider failures as recoverable", () => {
    const message = formatAiError("CONCIERGE_PROVIDER_ERROR:Ollama request failed", "paper tutor");
    expect(message).toContain("could not confirm");
    expect(message).not.toContain("credit was not used");
  });
});
