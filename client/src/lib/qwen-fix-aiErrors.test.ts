import { describe, expect, it } from "vitest";
import { formatAiError } from "./aiErrors";

describe("qwen-fix audit truthful safe credit outcomes", () => {
  it("announces a returned credit only for an explicit returned outcome", () => {
    const result = formatAiError("CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED", "Paper tutor");
    expect(result).toContain("Your AI credit was returned");
    expect(result).not.toContain("not used");
  });
  it("does not invent a refund when the exact-context return was declined", () => {
    const result = formatAiError("CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED", "Shared Concierge");
    expect(result).toContain("could not be returned");
    expect(result).toContain("current balance");
    expect(result).not.toMatch(/credit was returned|credit was not used/i);
  });
  it.each([
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN",
    "AI_CREDIT_REFUND_UNAVAILABLE",
    "CONCIERGE_PROVIDER_ERROR:Ollama request failed",
    "LLM provider: https://private.invalid/?key=secret",
  ])("keeps unknown outcomes uncertain and hides raw error details: %s", message => {
    const result = formatAiError(message, "Concierge");
    expect(result).toContain("could not confirm");
    expect(result).toContain("current balance");
    expect(result).not.toMatch(/credit was returned|credit was not used|private\.invalid|secret|Ollama|LLM provider/);
  });
  it("does not trust the legacy blanket returned claim without an explicit outcome marker", () => {
    const result = formatAiError("CONCIERGE_PROVIDER_ERROR:Qwen failed. Your AI credit was returned.");
    expect(result).toContain("could not confirm");
    expect(result).not.toContain("Your AI credit was returned");
  });
  it("does not interpret a marker embedded in legacy raw provider text as an authoritative refund outcome", () => {
    for (const message of [
      "CONCIERGE_PROVIDER_ERROR:Ollama request failed AI_CREDIT_RETURNED",
      "LLM provider: AI_CREDIT_RETURNED private detail",
    ]) {
      expect(formatAiError(message)).toContain("could not confirm");
      expect(formatAiError(message)).not.toContain("Your AI credit was returned");
    }
  });
  it("rejects ambiguous or malformed status markers as unknown", () => {
    for (const message of [
      "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED_OTHER",
      "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED:AI_CREDIT_NOT_RETURNED",
    ]) expect(formatAiError(message)).toContain("could not confirm");
  });
  it("preserves exhaustion, consent, and plan-specific actions", () => {
    expect(formatAiError("AI_CREDITS_EXHAUSTED:2027-02-28T12:00:00Z")).toContain("allowance");
    expect(formatAiError("AI_CONSENT_REQUIRED")).toContain("Profile");
    expect(formatAiError("TEAM_CONCIERGE_PLAN_REQUIRED")).toContain("Wisp, Nebula, and Supernova");
  });
});
