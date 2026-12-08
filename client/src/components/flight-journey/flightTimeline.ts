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
type VectorKey = "position" | "rotation" | "camera" | "target";

const LAST_CHAPTER = 9;
const FLIGHT_END = 6;
const LANDING_START = 8.35;
const LANDING_END = 8.85;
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
  // 0: runway, three-quarter side view. Preserve the literal opening pose.
  {
    position: [-0.35, -0.55, 0.12],
    rotation: [0, -0.18, 0],
    camera: [6, 3, 8],
    target: [0, -0.15, 0],
    wingmate: 0,
    runway: 1,
  },
  // 1: a shallow climb; the camera follows rather than changing shots.
  {
    position: [0.12, 0.5, -0.22],
    rotation: [0.07, -0.19, -0.06],
    camera: [5.6, 3.45, 8.45],
    target: [0, 0.12, 0],
    wingmate: 0,
    runway: 0.28,
  },
  // 2: a gently elevated oblique view, never a sudden overhead orbit.
  {
    position: [0.4, 0.64, -0.32],
    rotation: [0.04, -0.1, -0.075],
    camera: [5.3, 4.35, 8.65],
    target: [0, 0.16, 0],
    wingmate: 0,
    runway: 0,
  },
  // 3: continue the same broad tracking arc alongside the aircraft.
  {
    position: [0.1, 0.4, 0],
    rotation: [0.025, -0.065, 0.025],
    camera: [5.7, 4.2, 8.9],
    target: [0, 0.08, 0],
    wingmate: 0,
    runway: 0,
  },
  // 4: widen a little for a wingmate; visibility has its own scroll envelope.
  {
    position: [-0.25, 0.36, 0.16],
    rotation: [0.02, -0.1, -0.035],
    camera: [6.6, 3.95, 9.2],
    target: [0, 0.08, 0],
    wingmate: 0,
    runway: 0,
  },
  // 5: the same world opens into a shared airfield, then levels off.
  {
    position: [0.05, 0.16, -0.12],
    rotation: [-0.025, -0.15, 0.015],
    camera: [6.65, 3.7, 9.1],
    target: [0, -0.1, 0],
    wingmate: 0,
    runway: 0.55,
  },
  // 6: exact pricing/FAQ pose, with zero incoming derivatives on every channel.
  LEVEL_POSE,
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

/** Shape-preserving cubic Hermite tangents for uniformly spaced chapters.
 * The harmonic mean of adjacent secants is zero at a reversal/flat channel.
 * Otherwise it is at most twice either secant: the cubic's Bezier controls stay
 * inside the endpoint interval, so neither attitudes nor framing can
 * overshoot. Shared tangents give C1 continuity, not six stop/start easings.
 */
function monotoneTangents(values: readonly number[]): number[] {
  return values.map((value, index) => {
    // Zero endpoint slopes match the clamped hero and the exact pricing hold.
    if (index === 0 || index === values.length - 1) return 0;
    const before = value - values[index - 1];
    const after = values[index + 1] - value;
    if (before * after <= 0) return 0;
    return (2 * before * after) / (before + after);
  });
}

function createChannel(values: number[]) {
  return { values, tangents: monotoneTangents(values) };
}

type Channel = ReturnType<typeof createChannel>;
const VECTOR_KEYS: readonly VectorKey[] = [
  "position",
  "rotation",
  "camera",
  "target",
];
const VECTOR_CHANNELS = Object.fromEntries(
  VECTOR_KEYS.map(key => [
    key,
    [0, 1, 2].map(axis =>
      createChannel(CHAPTER_POSES.map(pose => pose[key][axis]))
    ),
  ])
) as Record<VectorKey, Channel[]>;
const RUNWAY_CHANNEL = createChannel(CHAPTER_POSES.map(pose => pose.runway));

function sampleChannel(channel: Channel, chapter: number, t: number): number {
  const from = channel.values[chapter];
  const to = channel.values[chapter + 1];
  if (t === 0) return from;
  if (t === 1) return to;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * from +
    (t3 - 2 * t2 + t) * channel.tangents[chapter] +
    (-2 * t3 + 3 * t2) * to +
    (t3 - t2) * channel.tangents[chapter + 1]
  );
}

function wingmateVisibility(progress: number): number {
  if (progress <= 4 || progress >= 4.8) return 0;
  if (progress < 4.2) return smoothstep((progress - 4) / 0.2);
  if (progress <= 4.65) return 1;
  return 1 - smoothstep((progress - 4.65) / 0.15);
}

/**
 * Pure, reversible scroll lookup. Chapters 0..6 form one C1, shape-preserving
 * route, with no chapter reading pauses. Pricing/FAQ hold the literal level pose
 * from 6 through 8.35; only 8.35..8.85 descends, then the literal resting pose
 * holds through 9. No clock, accumulated state, sway, or catch-up playback here.
 * Mobile contracts travel around a fixed framing anchor, not model scale.
 * Every result owns its tuples so renderer mutations cannot corrupt the path.
 */
export function flightPose(progress: number, mobile = false): FlightPose {
  const coordinate = clampFlightProgress(progress);
  let pose: FlightPose;
  if (coordinate < FLIGHT_END) {
    const chapter = Math.floor(coordinate);
    const t = coordinate - chapter;
    const sampleVector = (key: VectorKey): Vector3 =>
      VECTOR_CHANNELS[key].map(channel =>
        sampleChannel(channel, chapter, t)
      ) as Vector3;
    pose = {
      position: sampleVector("position"),
      rotation: sampleVector("rotation"),
      camera: sampleVector("camera"),
      target: sampleVector("target"),
      wingmate: wingmateVisibility(coordinate),
      runway: sampleChannel(RUNWAY_CHANNEL, chapter, t),
    };
  } else {
    // Explicit endpoints avoid floating-point residue at landing/reading edges.
    const amount =
      coordinate <= LANDING_START
        ? 0
        : coordinate >= LANDING_END
          ? 1
          : smoothstep(
              (coordinate - LANDING_START) / (LANDING_END - LANDING_START)
            );
    pose = {
      position: mixVector(LEVEL_POSE.position, RESTING_POSE.position, amount),
      rotation: mixVector(LEVEL_POSE.rotation, RESTING_POSE.rotation, amount),
      camera: mixVector(LEVEL_POSE.camera, RESTING_POSE.camera, amount),
      target: mixVector(LEVEL_POSE.target, RESTING_POSE.target, amount),
      wingmate: 0,
      runway: amount,
    };
  }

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
