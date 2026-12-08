import { finite, unit, type ResearchSubject } from "./sectionMotion";
export const OBJECT_ACTIONS: Record<
  ResearchSubject,
  { label: string; duration: number }
> = {
  plane: { label: "Barrel roll", duration: 1800 },
  rocket: { label: "Launch arc", duration: 1600 },
  telescope: { label: "Orbital sweep", duration: 1800 },
  rover: { label: "Survey scan", duration: 1800 },
  book: { label: "Turn the journal", duration: 1400 },
  microscope: { label: "Change objective", duration: 1400 },
  coins: { label: "Mint flourish", duration: 1600 },
  bell: { label: "Ring the bell", duration: 1100 },
};
export function objectActionPose(subject: ResearchSubject, progress: number) {
  const p = unit(progress);
  const pulse = p > 0 && p < 1 ? Math.sin(Math.PI * p) ** 2 : 0;
  const rotation: [number, number, number] = [0, 0, 0];
  const position: [number, number, number] = [0, 0, 0];
  if (p > 0 && p < 1) {
    const turn = p * p * (3 - 2 * p);
    const sweep = Math.sin(Math.PI * 2 * p);
    if (subject === "plane") {
      rotation[2] = turn * Math.PI * 2;
      rotation[1] = pulse * 0.12;
      position[1] = pulse * 0.08;
    } else if (subject === "rocket") {
      rotation[2] = sweep * 0.18;
      rotation[1] = pulse * 0.45;
      position[1] = pulse * 0.22;
    } else if (subject === "telescope") {
      rotation[1] = turn * Math.PI * 2;
      rotation[0] = pulse * 0.12;
      position[0] = sweep * 0.08;
    } else if (subject === "rover") rotation[1] = sweep * 0.16;
    else if (subject === "book") {
      rotation[1] = pulse * 0.08;
      rotation[2] = sweep * 0.04;
    } else if (subject === "microscope") rotation[1] = sweep * 0.12;
    else if (subject === "coins") {
      rotation[1] = sweep * 0.4;
      position[1] = pulse * 0.12;
    } else rotation[2] = Math.sin(Math.PI * 4 * p) * pulse * 0.035;
  }
  return { progress: p, pulse, rotation, position };
}
/** No queue or restart: repeat activation is ignored until the current action ends. */
export class ObjectActionTimeline {
  private started = new Map<ResearchSubject, number>();
  begin(subject: ResearchSubject, now: number) {
    if (this.started.has(subject)) return false;
    this.started.set(subject, finite(now));
    return true;
  }
  sample(subject: ResearchSubject, now: number) {
    const start = this.started.get(subject);
    const progress =
      start === undefined
        ? 0
        : unit((finite(now, start) - start) / OBJECT_ACTIONS[subject].duration);
    const active = start !== undefined && progress < 1;
    if (!active) this.started.delete(subject);
    return { ...objectActionPose(subject, progress), active };
  }
  cancel(subject?: ResearchSubject) {
    if (subject) this.started.delete(subject);
    else this.started.clear();
  }
}

/** Apply the same composition in the renderer and actual-geometry projection tests. */
export function composeObjectPose(
  subject: ResearchSubject,
  base: {
    rotation: [number, number, number];
    position: [number, number, number];
    scale: number;
    cameraDistance: number;
  },
  action: ReturnType<typeof objectActionPose>
) {
  const rotation = base.rotation.map(
    (value, index) => value + action.rotation[index]
  ) as [number, number, number];
  const position = base.position.map(
    (value, index) => value + action.position[index]
  ) as [number, number, number];
  // Separate exposed stacks must stay in screen-reading order, including during a flourish.
  if (subject === "coins")
    rotation[1] = Math.max(-0.52, Math.min(0.12, rotation[1]));
  return { ...base, rotation, position };
}
