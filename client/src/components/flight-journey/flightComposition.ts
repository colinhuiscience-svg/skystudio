import { clampFlightProgress, flightPose } from "./flightTimeline";

/** C1 arrival at the pricing hold; no abrupt terrain stop at chapter six. */
export function sceneryProgress(raw: number): number {
  const progress = clampFlightProgress(raw);
  if (progress <= 5) return progress;
  const tail = Math.min(1, progress - 5);
  return 5 + tail + tail * tail - tail * tail * tail;
}

/** One level ground frame for the whole journey, never a chapter-four switch. */
export function flightGroundPose(mobile: boolean) {
  return flightPose(9, mobile);
}
