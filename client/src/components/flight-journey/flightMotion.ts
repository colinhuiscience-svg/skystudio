import { clampFlightProgress } from "./flightTimeline";

// Time is in seconds. These bounds prevent a delayed frame or an anchor jump
// from replaying a whole route in one draw. Normal wheel steps settle quickly.
const RESPONSE_RATE = 14;
const MAX_ELAPSED_SECONDS = 0.05;
const MAX_CHAPTERS_PER_SECOND = 8;
const SETTLE_DISTANCE = 0.0001;

/**
 * Pure one-pole exponential damping (the exact solution of x' = rate*(goal-x)),
 * with bounded travel for large wheel/anchor jumps. Pass the previously returned
 * coordinate and elapsed seconds; do not smooth the measured/native scroll ref.
 * This is not a spring: it has no momentum, bounce or overshoot on reversal.
 *
 * null/nonfinite current initializes immediately. reset=true immediately adopts
 * current scroll after hidden/offscreen/context resume; discard the old timestamp
 * there too. Long finite frame gaps are capped at 50ms, invalid/negative time is
 * zero. A tiny final snap eliminates asymptotic drift and permits an idle RAF.
 * The returned value always lies between the clamped current and target.
 */
export function smoothFlightProgress(
  current: number | null,
  target: number,
  elapsedSeconds: number,
  reset = false
): number {
  const goal = clampFlightProgress(target);
  if (reset || current === null || !Number.isFinite(current)) return goal;
  const from = clampFlightProgress(current);
  if (from === goal) return goal;
  const dt = Number.isFinite(elapsedSeconds)
    ? Math.min(MAX_ELAPSED_SECONDS, Math.max(0, elapsedSeconds))
    : 0;
  if (dt === 0) return from;
  const error = goal - from;
  const distance = Math.abs(error);
  const maxTravel = MAX_CHAPTERS_PER_SECOND * dt;
  if (distance <= SETTLE_DISTANCE && distance <= maxTravel) return goal;
  const travel = Math.min(
    distance * -Math.expm1(-RESPONSE_RATE * dt),
    maxTravel
  );
  const next = from + Math.sign(error) * travel;
  return Math.abs(goal - next) <= SETTLE_DISTANCE && distance <= maxTravel
    ? goal
    : next;
}
