import { clampFlightProgress, type FlightPose } from "./flightTimeline";

const DURATION_SECONDS = 1.05;
const CLOSE_DISTANCE = 1.85;
const MAX_BANK = 0.7;
const CROSSING_DISTANCE = 0.55;
const END_TOLERANCE = 1e-12;

type Vector3 = FlightPose["position"];

export type FlybyState = {
  /** Latest selected section index, never a queue of previous destinations. */
  readonly chapter: number;
  readonly phase: number;
  readonly active: boolean;
  /** Latched for the entire pass, even if the selected chapter reverses. */
  readonly direction: 1 | -1;
};

export type FlybyFrame = {
  state: FlybyState;
  cover: number;
  phase: number;
  active: boolean;
  direction: 1 | -1;
};

export type FlybyPoseFrame = Pick<
  FlybyFrame,
  "cover" | "phase" | "direction"
> & {
  active?: boolean;
};

function selectedChapter(value: number, fallback = 0): number {
  // Nonfinite input is not a navigation event. Finite coordinates select their
  // containing section, so ordinary sub-chapter scroll cannot retrigger a pass.
  return Number.isFinite(value)
    ? Math.floor(clampFlightProgress(value))
    : fallback;
}

function unit(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

/** Mount/reset at the current chapter with no fly-by or catch-up playback. */
export function createFlybyState(initialChapter: number): FlybyState {
  return {
    chapter: selectedChapter(initialChapter),
    phase: 0,
    active: false,
    direction: 1,
  };
}

/**
 * Advance one finite, C1 sin² occlusion pulse with elapsed seconds, NOT scroll
 * distance. Keep stepping while active, including when native scroll is idle.
 * A change during a pulse only records the latest chapter: phase, direction and
 * end time are unchanged, and no stale pulse is queued after it finishes.
 *
 * Invalid/negative dt is zero; a large finite dt consumes the remaining pulse
 * immediately (no frame-gap cap that could strand cover). A triggering call
 * also consumes its dt; use dt=0 if an exact phase-zero trigger is required.
 * enabled=false adopts the current chapter and clears immediately; recreate
 * state to reset on resume. Re-enabling at that chapter does not replay a pass.
 * Every call returns new state and never mutates the caller's snapshot.
 */
export function stepFlyby(
  state: FlybyState,
  chapter: number,
  elapsedSeconds: number,
  enabled = true
): FlybyFrame {
  const previousChapter = selectedChapter(state.chapter);
  const nextChapter = selectedChapter(chapter, previousChapter);
  if (!enabled) {
    const cleared = createFlybyState(nextChapter);
    return { state: cleared, cover: 0, phase: 0, active: false, direction: 1 };
  }

  let phase = unit(state.phase, 1);
  let active = state.active && phase < 1;
  let direction: 1 | -1 = state.direction === -1 ? -1 : 1;
  if (!active && nextChapter !== previousChapter) {
    phase = 0;
    active = true;
    direction = nextChapter > previousChapter ? 1 : -1;
  }

  if (active) {
    const dt = Number.isFinite(elapsedSeconds)
      ? Math.min(DURATION_SECONDS, Math.max(0, elapsedSeconds))
      : 0;
    phase = Math.min(1, phase + dt / DURATION_SECONDS);
    // Exact completion despite roundoff from partitioning 1.05s into frames.
    if (phase >= 1 - END_TOLERANCE) {
      phase = 1;
      active = false;
    }
  }

  const next: FlybyState = {
    chapter: nextChapter,
    phase,
    active,
    direction,
  };
  const cover = active && phase > 0 ? Math.sin(Math.PI * phase) ** 2 : 0;
  return { state: next, cover, phase, active, direction };
}

/**
 * Layer a real close pass onto a finite, safely framed base pose. No scale,
 * randomness or clock is used. All tuples are owned, even at cover=0, where
 * every literal base value (including wingmate/runway) is preserved exactly.
 *
 * Camera moves along its original aircraft-relative ray to 1.85 world units
 * at peak cover (aircraft normalized to ~4.2 wide). Crossing is perpendicular
 * to that ray, so it cannot reduce the camera/aircraft separation. The base
 * must already be >=1.8 units away: preserving an unsafe literal base endpoint
 * and simultaneously correcting its distance would be contradictory.
 *
 * Aim blends toward the crossing aircraft; roll blends to ±0.7 rad. Both the
 * sin² envelope and the small signed crossing have zero endpoint derivatives.
 * This adds C1 motion to a C1 base, but cannot smooth jumps supplied by callers
 * in base pose, cover, phase or direction. Nonfinite frame values clear safely.
 */
export function composeFlybyPose(
  base: FlightPose,
  frame: FlybyPoseFrame
): FlightPose {
  const pose: FlightPose = {
    ...base,
    position: [...base.position],
    rotation: [...base.rotation],
    camera: [...base.camera],
    target: [...base.target],
  };
  const phase = unit(frame.phase);
  const cover =
    frame.active === false || phase === 0 || phase === 1
      ? 0
      : unit(frame.cover);
  if (cover === 0) return pose;

  const direction = frame.direction === -1 ? -1 : 1;
  const offset: Vector3 = [
    base.camera[0] - base.position[0],
    base.camera[1] - base.position[1],
    base.camera[2] - base.position[2],
  ];
  const distance = Math.hypot(...offset);
  const ray: Vector3 =
    distance > 0
      ? [offset[0] / distance, offset[1] / distance, offset[2] / distance]
      : [0, 0, 1];
  const horizontal = Math.hypot(ray[0], ray[2]);
  const right: Vector3 =
    horizontal > 0 ? [ray[2] / horizontal, 0, -ray[0] / horizontal] : [1, 0, 0];
  const crossing =
    -direction * CROSSING_DISTANCE * cover * Math.sin(2 * Math.PI * phase);
  const cameraDistance = distance + (CLOSE_DISTANCE - distance) * cover;

  for (const axis of [0, 1, 2] as const) {
    pose.position[axis] = base.position[axis] + right[axis] * crossing;
    pose.camera[axis] = base.position[axis] + ray[axis] * cameraDistance;
    pose.target[axis] =
      base.target[axis] + (pose.position[axis] - base.target[axis]) * cover;
  }
  pose.rotation[2] =
    base.rotation[2] + (direction * MAX_BANK - base.rotation[2]) * cover;
  return pose;
}
