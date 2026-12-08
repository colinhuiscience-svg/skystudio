import { clampFlightProgress, flightPose } from "./flightTimeline";
import type { FlightPose } from "./flightTimeline";

/** Coordinate nine is the end of chapter eight, never another reveal chapter. */
export function flightSceneChapter(raw: number): number {
  return Math.min(8, Math.floor(clampFlightProgress(raw)));
}

/** A C1 cloud arrival at the pricing interval, then a stable reading atmosphere. */
export function cloudTravel(raw: number): number {
  const progress = clampFlightProgress(raw);
  if (progress <= 5) return progress;
  const tail = Math.min(1, progress - 5);
  return 5 + tail + tail * tail - tail * tail * tail;
}

/** Frame the aircraft opposite alternating HTML panels without scaling the model. */
export function cloudFlightPose(raw: number, mobile = false): FlightPose {
  const progress = clampFlightProgress(raw);
  const pose = flightPose(progress, mobile);
  if (mobile) return pose;
  const held = Math.min(progress, 6);
  const heading = Math.cos(Math.PI * held) * 2;
  const dx = pose.camera[0] - pose.target[0];
  const dz = pose.camera[2] - pose.target[2];
  const length = Math.hypot(dx, dz) || 1;
  return {
    ...pose,
    target: [
      pose.target[0] - (dz / length) * heading,
      pose.target[1],
      pose.target[2] + (dx / length) * heading,
    ],
  };
}
