export function canAttemptAiCredit(
  user: {
    aiCredits?: number;
    aiCreditsResetAt?: Date | string | null;
    premium?: boolean;
    planTier?: string;
  },
  now: Date = new Date()
): boolean {
  if (typeof user.aiCredits === "number" && Number.isFinite(user.aiCredits) && user.aiCredits > 0) return true;
  if (!user.premium || (user.planTier !== "nebula" && user.planTier !== "supernova")) return false;
  if (!Number.isFinite(now.getTime())) return false;
  // Null/absent is an unset allowance in the existing schema, not a new period.
  // This permits only an attempt: the locked backend decides whether an expired
  // or unset period is funded/eligible. It never promises or creates a refill.
  if (user.aiCreditsResetAt == null) return true;
  const reset = user.aiCreditsResetAt instanceof Date
    ? user.aiCreditsResetAt
    : new Date(user.aiCreditsResetAt);
  return Number.isFinite(reset.getTime()) && reset.getTime() <= now.getTime();
}
