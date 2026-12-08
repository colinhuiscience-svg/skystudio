export type FlightPose = {
  position: [number, number, number];
  /** Radians, in Three.js XYZ Euler order; the renderer owns model-axis alignment. */
  rotation: [number, number, number];
  camera: [number, number, number];
  target: [number, number, number];
  /** Second-aircraft visibility, confined to the wingmate chapter. */
  wingmate: number;
  /** Airfield/runway visibility, from zero to one. */
  runway: number;
};

type Vector3 = [number, number, number];

const LAST_CHAPTER = 9;
const READING_HOLD = 0.65;
const MOBILE_TRAVEL = 0.55;

// Model geometry is centered and normalized to a longest dimension of ~4.2.
// Small translations and attitudes carry the narrative without changing scale.
const RESTING_POSE: FlightPose = {
  position: [0, -0.55, 0.12],
  rotation: [0, -0.18, 0],
  camera: [6.4, 3.4, 8.8],
  target: [0, -0.15, 0],
  wingmate: 0,
  runway: 1,
};

const LEVEL_POSE: FlightPose = {
  ...RESTING_POSE,
  position: [0, 0.45, 0.12],
  rotation: [0, -0.18, 0],
  runway: 0,
};

const CHAPTER_POSES: readonly FlightPose[] = [
  // 0: runway, three-quarter side view.
  {
    position: [-0.35, -0.55, 0.12],
    rotation: [0, -0.18, 0],
    camera: [6, 3, 8],
    target: [0, -0.15, 0],
    wingmate: 0,
    runway: 1,
  },
  // 1: choose a heading, restrained climb into a rear three-quarter view.
  {
    position: [0.12, 0.5, -0.22],
    rotation: [0.1, -0.22, -0.1],
    camera: [4.4, 3.5, 8.8],
    target: [0, 0.12, 0],
    wingmate: 0,
    runway: 0.28,
  },
  // 2: evidence, oblique overhead rather than a singular vertical look-at.
  {
    position: [0.4, 0.64, -0.32],
    rotation: [0.03, 0.1, -0.12],
    camera: [3.2, 8.8, 5.8],
    target: [0, 0.16, 0],
    wingmate: 0,
    runway: 0,
  },
  // 3: optional guidance, settle alongside the original aircraft.
  {
    position: [0.1, 0.4, 0],
    rotation: [0.02, 0.14, 0.04],
    camera: [8, 3, 5.6],
    target: [0, 0.08, 0],
    wingmate: 0,
    runway: 0,
  },
  // 4: widen for a wingmate; visibility is its own bounded scroll envelope.
  {
    position: [-0.25, 0.36, 0.16],
    rotation: [0.03, 0.08, -0.04],
    camera: [8.6, 3.6, 7.2],
    target: [0, 0.08, 0],
    wingmate: 0,
    runway: 0,
  },
  // 5: school academy, the same world opens into a shared airfield.
  {
    position: [0.05, 0.16, -0.12],
    rotation: [-0.04, -0.12, 0.025],
    camera: [7, 4, 9.2],
    target: [0, -0.1, 0],
    wingmate: 0,
    runway: 0.55,
  },
  // 6–8: level off for pricing/FAQ; descend only within the final chapter.
  // Expanded answers may change section heights, never this reading pose.
  LEVEL_POSE,
  LEVEL_POSE,
  LEVEL_POSE,
  RESTING_POSE,
];

/** Clamp a section-start chapter coordinate, not a normalized percentage.
 * NaN falls back to the hero; infinities clamp to their respective endpoints.
 */
export function clampFlightProgress(value: number): number {
  if (Number.isNaN(value) || value <= 0) return 0;
  if (value >= LAST_CHAPTER) return LAST_CHAPTER;
  return value;
}

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

function mixVector(from: Vector3, to: Vector3, amount: number): Vector3 {
  // Preserve literal endpoints (and exact reading holds), not just proximity.
  if (amount === 0) return [...from];
  if (amount === 1) return [...to];
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

function wingmateVisibility(progress: number): number {
  if (progress <= 4 || progress >= 4.8) return 0;
  if (progress < 4.2) return smoothstep((progress - 4) / 0.2);
  if (progress <= 4.65) return 1;
  return 1 - smoothstep((progress - 4.65) / 0.15);
}

/**
 * Pure, reversible pose lookup driven solely by native document scroll.
 * The parent measures normal section starts, including expanded FAQ height.
 * Hold the first 65% of each interval for reading, then make a short eased
 * transition. There is no clock, accumulated state, sway, or catch-up playback.
 * Mobile contracts travel around a fixed framing anchor, not model scale.
 * Every result owns its tuples so renderer mutations cannot corrupt the path.
 */
export function flightPose(progress: number, mobile = false): FlightPose {
  const coordinate = clampFlightProgress(progress);
  const chapter = Math.floor(coordinate);
  const from = CHAPTER_POSES[chapter];
  const to = CHAPTER_POSES[Math.min(chapter + 1, LAST_CHAPTER)];
  const hold = chapter === 8 ? 0.35 : READING_HOLD;
  const travelStart = chapter + hold;
  const amount =
    (chapter >= 6 && chapter < 8) || coordinate <= travelStart
      ? 0
      : smoothstep(
          (coordinate - travelStart) / (chapter === 8 ? 0.5 : 1 - hold)
        );

  const pose: FlightPose = {
    position: mixVector(from.position, to.position, amount),
    rotation: mixVector(from.rotation, to.rotation, amount),
    camera: mixVector(from.camera, to.camera, amount),
    target: mixVector(from.target, to.target, amount),
    wingmate: wingmateVisibility(coordinate),
    runway:
      amount === 0
        ? from.runway
        : from.runway + (to.runway - from.runway) * amount,
  };

  if (mobile) {
    pose.position = pose.position.map(
      value => value * MOBILE_TRAVEL
    ) as Vector3;
    pose.target = pose.target.map(value => value * MOBILE_TRAVEL) as Vector3;
    pose.camera = [
      6.8 + (pose.camera[0] - 6) * MOBILE_TRAVEL,
      3.4 + (pose.camera[1] - 3) * MOBILE_TRAVEL,
      9 + (pose.camera[2] - 8) * MOBILE_TRAVEL,
    ];
  }

  return pose;
}
