export function formatAiError(message: string, surface = "Concierge") {
  const reset = message.match(/AI_CREDITS_EXHAUSTED:(.*)/)?.[1];
  if (reset) {
    const date = new Date(reset);
    const when = Number.isNaN(date.getTime()) ? "after the next monthly reset" : `on ${date.toLocaleDateString()}`;
    return `You have used this month’s ${surface} allowance. It refreshes ${when}. Upgrade your cloud plan for more access.`;
  }
  if (message.includes("AI_CONSENT_REQUIRED")) return "Enable AI processing consent in your Profile before using the Concierge.";
  if (message.includes("TEAM_CONCIERGE_PLAN_REQUIRED")) return "Shared Concierge is available on Wisp, Nebula, and Supernova.";
  if (message.includes("CONCIERGE_PROVIDER_ERROR") || message.includes("AI_CREDIT_REFUND_UNAVAILABLE") || message.includes("Ollama request failed") || message.includes("LLM provider")) {
    // Routers must supply one safe outcome marker after an exact-context refund:
    // true => RETURNED, false => NOT_RETURNED, throw/uncertain => RETURN_UNKNOWN.
    // Legacy prose claimed success regardless of the boolean, so it is not proof.
    const outcome = message.trim().match(/^CONCIERGE_PROVIDER_ERROR:(AI_CREDIT_(?:RETURNED|NOT_RETURNED|RETURN_UNKNOWN))$/)?.[1];
    if (outcome === "AI_CREDIT_RETURNED") return `${surface} is temporarily unavailable. Your AI credit was returned; please try again later.`;
    if (outcome === "AI_CREDIT_NOT_RETURNED") return `${surface} is temporarily unavailable. Your AI credit could not be returned to its original allowance. Check your current balance before trying again.`;
    return `${surface} is temporarily unavailable. We could not confirm the AI credit return. Check your current balance before trying again.`;
  }
  return `${surface} could not complete that request. Please try again.`;
}
