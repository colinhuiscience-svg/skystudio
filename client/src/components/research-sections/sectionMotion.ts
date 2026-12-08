export const RESEARCH_SUBJECTS = [
  {
    id: "pilot",
    subject: "plane",
    label: "C172P / Pilot your thinking",
    asset: "flight/c172p-sky.glb",
  },
  {
    id: "publish",
    subject: "rocket",
    label: "Saturn V / Launch a question",
    asset: "research-objects/saturn-v.glb",
  },
  {
    id: "think",
    subject: "telescope",
    label: "Hubble / Look closer",
    asset: "research-objects/hubble.glb",
  },
  {
    id: "collaborate",
    subject: "rover",
    label: "Perseverance / Explore together",
    asset: "research-objects/perseverance.glb",
  },
  {
    id: "rooms",
    subject: "book",
    label: "Research journal / Two rooms",
    asset: null,
  },
  {
    id: "schools",
    subject: "microscope",
    label: "Laboratory optics / Learning by investigating",
    asset: null,
  },
  {
    id: "plans",
    subject: "coins",
    label: "Precision mint / Publishing range",
    asset: null,
  },
  {
    id: "questions",
    subject: "bell",
    label: "Reception bell / A useful answer",
    asset: null,
  },
] as const;
export type ResearchSubject = (typeof RESEARCH_SUBJECTS)[number]["subject"];
export const finite = (v: number, fallback = 0) =>
  Number.isFinite(v) ? v : fallback;
export const unit = (v: number) => Math.max(0, Math.min(1, finite(v)));
export const signed = (v: number) => Math.max(-1, Math.min(1, finite(v)));
export const sectionSide = (index: number) =>
  index % 2 === 0 ? "left" : "right";
/** Independent of section height: opening a long FAQ doesn't move the object. */
export function sectionProgress(top: number, viewportHeight: number) {
  const height = Math.max(1, finite(viewportHeight, 800));
  return unit((height * 0.8 - finite(top)) / (height * 1.5));
}
export function damp(current: number, target: number, elapsed: number) {
  const t = finite(target);
  const c = finite(current, t);
  const dt = Math.max(0, Math.min(0.05, finite(elapsed)));
  return Math.abs(c - t) < 0.0001 ? t : c + (t - c) * (1 - Math.exp(-12 * dt));
}
const attitudes: Record<ResearchSubject, [number, number, number]> = {
  plane: [0.13, -0.75, -0.1],
  rocket: [0.05, -0.55, -0.2],
  telescope: [-0.25, 0.5, -0.25],
  rover: [0.15, -0.55, 0.08],
  book: [0.12, -0.5, 0.02],
  microscope: [0.02, -0.55, 0.02],
  coins: [0.15, -0.5, 0.08],
  bell: [0.04, -0.3, 0],
};
export function subjectPose(
  subject: ResearchSubject,
  progress: number,
  x: number,
  y: number,
  animated = true
) {
  const p = animated ? unit(progress) : 0.42;
  const travel = p - 0.42;
  const pointerX = animated ? signed(x) : 0;
  const pointerY = animated ? signed(y) : 0;
  const base = attitudes[subject];
  return {
    rotation: [
      base[0] + travel * 0.32 + pointerY * 0.1,
      base[1] + travel * (subject === "plane" ? 1.45 : 1.05) + pointerX * 0.2,
      base[2] + travel * (subject === "plane" ? 0.55 : 0.16) - pointerX * 0.04,
    ] as [number, number, number],
    position: [
      pointerX * 0.06,
      travel * (subject === "rocket" ? 0.65 : 0.26),
      0,
    ] as [number, number, number],
    scale: 1,
    cameraDistance: 8.2,
  };
}
