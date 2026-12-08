import { describe, expect, it } from "vitest";
import { flightPose, type FlightPose } from "./flightTimeline";
import {
  composeFlybyPose,
  createFlybyState,
  stepFlyby,
  type FlybyFrame,
  type FlybyPoseFrame,
} from "./flightFlyby";

const DURATION = 1.05;
const VECTOR_KEYS = ["position", "rotation", "camera", "target"] as const;

function at(phase: number, reverse = false): FlybyFrame {
  return stepFlyby(
    createFlybyState(reverse ? 9 : 0),
    reverse ? 0 : 9,
    phase * DURATION
  );
}

function distance(a: number[], b: number[]) {
  return Math.hypot(...a.map((value, index) => value - b[index]));
}

function components(pose: FlightPose) {
  return [
    ...pose.position,
    ...pose.rotation,
    ...pose.camera,
    ...pose.target,
    pose.wingmate,
    pose.runway,
  ];
}

function sample(base: FlightPose, phase: number, reverse = false) {
  return composeFlybyPose(base, at(phase, reverse));
}

describe("fly-by state", () => {
  it("mounts at any selected chapter without a pulse, including the final scene", () => {
    for (const chapter of [0, 3, 6, 8, 9]) {
      const initial = createFlybyState(chapter);
      expect(initial).toEqual({
        chapter,
        phase: 0,
        active: false,
        direction: 1,
      });
      const frame = stepFlyby(initial, chapter, 1000);
      expect(frame.state).toEqual(initial);
      expect(frame).toMatchObject({ cover: 0, phase: 0, active: false });
      expect(composeFlybyPose(flightPose(chapter), frame)).toEqual(
        flightPose(chapter)
      );
    }
  });

  it("selects containing sections, clamps finite chapters, and ignores invalid chapters", () => {
    for (const [input, chapter] of [
      [-100, 0],
      [2.99, 2],
      [9.99, 9],
      [100, 9],
    ]) {
      expect(createFlybyState(input).chapter).toBe(chapter);
    }
    for (const input of [NaN, Infinity, -Infinity]) {
      expect(createFlybyState(input).chapter).toBe(0);
      const state = createFlybyState(5);
      expect(stepFlyby(state, input, 1).state).toEqual(state);
    }
    const state = createFlybyState(2);
    expect(stepFlyby(state, 2.999, 0.5).active).toBe(false);
    expect(stepFlyby(state, 3, 0).active).toBe(true);
  });

  it("starts clear, peaks at exactly half time, and ends exactly clear at 1.05 seconds", () => {
    expect(at(0)).toMatchObject({
      cover: 0,
      phase: 0,
      active: true,
      direction: 1,
    });
    expect(at(0.5)).toMatchObject({ cover: 1, phase: 0.5, active: true });
    expect(at(1)).toMatchObject({ cover: 0, phase: 1, active: false });
    expect(at(1, true)).toMatchObject({
      cover: 0,
      phase: 1,
      active: false,
      direction: -1,
    });
  });

  it("has finite bounded, deterministic and symmetric cover", () => {
    for (let index = 0; index <= 1000; index++) {
      const phase = index / 1000;
      const frame = at(phase);
      expect(Number.isFinite(frame.cover)).toBe(true);
      expect(frame.cover).toBeGreaterThanOrEqual(0);
      expect(frame.cover).toBeLessThanOrEqual(1);
      expect(frame.phase).toBeGreaterThanOrEqual(0);
      expect(frame.phase).toBeLessThanOrEqual(1);
      expect(frame).toEqual(at(phase));
      expect(frame.cover).toBeCloseTo(at(1 - phase).cover, 12);
      expect(frame.cover).toBe(at(phase, true).cover);
    }
  });

  it("has C1 cover endpoints and matching derivatives through the peak", () => {
    const epsilon = 1e-6;
    expect(at(epsilon).cover / (epsilon * DURATION)).toBeLessThan(0.00002);
    expect(at(1 - epsilon).cover / (epsilon * DURATION)).toBeLessThan(0.00002);
    for (const phase of [0.2, 0.5, 0.8]) {
      const left = (at(phase).cover - at(phase - epsilon).cover) / epsilon;
      const right = (at(phase + epsilon).cover - at(phase).cover) / epsilon;
      expect(Math.abs(left - right)).toBeLessThan(0.00003);
    }
  });

  it("completes while scroll is stopped and stays clear without stale queued pulses", () => {
    let frame = stepFlyby(createFlybyState(0), 9, 0);
    for (let index = 0; index < 63; index++) {
      frame = stepFlyby(frame.state, 9, 1 / 60);
    }
    expect(frame).toMatchObject({ phase: 1, active: false, cover: 0 });
    const finished = frame.state;
    for (let index = 0; index < 300; index++) {
      frame = stepFlyby(frame.state, 9, 1 / 60);
      expect(frame.state).toEqual(finished);
      expect(frame.cover).toBe(0);
      expect(sample(flightPose(9), 1)).toEqual(flightPose(9));
    }
  });

  it("retargets and reverses mid-pass without resetting phase, direction or deadline", () => {
    let frame = stepFlyby(createFlybyState(0), 2, 0.4);
    const uninterrupted = frame;
    for (const chapter of [8, 1, 0, 9, 3, 9]) {
      frame = stepFlyby(frame.state, chapter, 0);
      expect(frame.state.chapter).toBe(chapter);
      expect(frame.phase).toBe(uninterrupted.phase);
      expect(frame.cover).toBe(uninterrupted.cover);
      expect(frame.direction).toBe(1);
    }
    const after = stepFlyby(frame.state, 4, 0.2);
    expect(after.phase).toBeCloseTo(uninterrupted.phase + 0.2 / DURATION, 12);
    expect(after.direction).toBe(1);
    const finished = stepFlyby(after.state, 9, 0.45);
    expect(finished).toMatchObject({ phase: 1, active: false, cover: 0 });
    expect(finished.state.chapter).toBe(9);
    expect(stepFlyby(finished.state, 9, 1).active).toBe(false);
    const newReverse = stepFlyby(finished.state, 8, 0);
    expect(newReverse).toMatchObject({
      phase: 0,
      cover: 0,
      active: true,
      direction: -1,
    });
    const reverseRetarget = stepFlyby(newReverse.state, 9, 0.2);
    expect(reverseRetarget.direction).toBe(-1);
    expect(reverseRetarget.phase).toBeCloseTo(0.2 / DURATION, 12);
  });

  it("finishes one pulse even under continuous rapid chapter changes", () => {
    let frame = stepFlyby(createFlybyState(0), 1, 0);
    for (let index = 0; index < 63; index++) {
      frame = stepFlyby(frame.state, index === 62 ? 9 : index % 10, 1 / 60);
    }
    expect(frame).toMatchObject({
      phase: 1,
      active: false,
      cover: 0,
      direction: 1,
    });
    expect(frame.state.chapter).toBe(9);
    expect(stepFlyby(frame.state, 9, 100).cover).toBe(0);
  });

  it("clears immediately when disabled/reset and does not replay on re-enable", () => {
    const moving = at(0.5);
    const disabled = stepFlyby(moving.state, 4, 0, false);
    expect(disabled).toMatchObject({ cover: 0, phase: 0, active: false });
    expect(disabled.state).toEqual(createFlybyState(4));
    expect(stepFlyby(disabled.state, 4, 0.1).active).toBe(false);
    for (const chapter of [0, 8, 9, 2]) {
      const frame = stepFlyby(moving.state, chapter, 1, false);
      expect(frame.state).toEqual(createFlybyState(chapter));
      expect(composeFlybyPose(flightPose(chapter), frame)).toEqual(
        flightPose(chapter)
      );
    }
    expect(stepFlyby(createFlybyState(9), 9, 100).cover).toBe(0);
  });

  it("ignores invalid/negative dt, clamps large finite dt, and never overflows", () => {
    const moving = at(0.25);
    for (const dt of [0, -1, NaN, Infinity, -Infinity]) {
      expect(stepFlyby(moving.state, 9, dt)).toEqual(moving);
      expect(stepFlyby(createFlybyState(0), 9, dt)).toMatchObject({
        phase: 0,
        cover: 0,
        active: true,
      });
    }
    for (const dt of [DURATION, 100, Number.MAX_VALUE]) {
      expect(stepFlyby(moving.state, 9, dt)).toMatchObject({
        phase: 1,
        cover: 0,
        active: false,
      });
      expect(stepFlyby(createFlybyState(0), 9, dt)).toMatchObject({
        phase: 1,
        cover: 0,
        active: false,
      });
    }
  });

  it("depends on elapsed time rather than frame count", () => {
    const start = at(0);
    const half = stepFlyby(start.state, 9, 0.15);
    const split = stepFlyby(half.state, 9, 0.15);
    const whole = stepFlyby(start.state, 9, 0.3);
    expect(split.phase).toBeCloseTo(whole.phase, 14);
    expect(split.cover).toBeCloseTo(whole.cover, 14);
  });

  it("owns snapshots and clamps damaged state phases without mutating inputs", () => {
    const state = Object.freeze(at(0.25).state);
    const before = { ...state };
    const frame = stepFlyby(state, 4, 0.1);
    expect(state).toEqual(before);
    expect(frame.state).not.toBe(state);
    expect(frame.state.chapter).toBe(4);
    for (const phase of [-1, 2, NaN, Infinity, -Infinity]) {
      const damaged = Object.freeze({ ...state, phase });
      const result = stepFlyby(damaged, 9, 0);
      expect(Number.isFinite(result.cover)).toBe(true);
      expect(result.cover).toBe(0);
      expect(result.phase).toBeGreaterThanOrEqual(0);
      expect(result.phase).toBeLessThanOrEqual(1);
    }
  });
});

describe("composeFlybyPose", () => {
  it("preserves literal base values and owns every tuple at both clear endpoints", () => {
    for (const chapter of [0, 4.4, 6, 9]) {
      const base = flightPose(chapter);
      for (const phase of [0, 1]) {
        const pose = sample(base, phase);
        expect(pose).toEqual(base);
        expect(pose).not.toBe(base);
        for (const key of VECTOR_KEYS) expect(pose[key]).not.toBe(base[key]);
      }
      expect(
        composeFlybyPose(base, { cover: 0, phase: 0.5, direction: -1 })
      ).toEqual(base);
    }
  });

  it("uses a real close camera pass, aims at the aircraft, and banks to ±0.7 radians", () => {
    const base = flightPose(2);
    for (const reverse of [false, true]) {
      const pose = sample(base, 0.5, reverse);
      expect(distance(pose.camera, pose.position)).toBeCloseTo(1.85, 12);
      expect(distance(pose.camera, base.camera)).toBeGreaterThan(7);
      expect(distance(pose.target, pose.position)).toBeLessThan(1e-12);
      expect(pose.rotation[2]).toBeCloseTo(reverse ? -0.7 : 0.7, 12);
      expect(pose.rotation.slice(0, 2)).toEqual(base.rotation.slice(0, 2));
      expect(pose.runway).toBe(base.runway);
      expect(pose.wingmate).toBe(base.wingmate);
    }
  });

  it.each([false, true])(
    "keeps all chapter poses finite and safely separated (mobile=%s)",
    mobile => {
      for (let chapter = 0; chapter <= 9; chapter++) {
        const base = flightPose(chapter, mobile);
        const originalDistance = distance(base.camera, base.position);
        for (let index = 0; index <= 100; index++) {
          const pose = sample(base, index / 100, chapter % 2 === 0);
          expect(components(pose).every(Number.isFinite)).toBe(true);
          expect(distance(pose.camera, pose.position)).toBeGreaterThanOrEqual(
            1.8
          );
          expect(distance(pose.camera, pose.position)).toBeLessThanOrEqual(
            originalDistance + 0.55
          );
          expect(distance(pose.position, base.position)).toBeLessThanOrEqual(
            0.55
          );
          expect(Math.abs(pose.rotation[2])).toBeLessThanOrEqual(0.7 + 1e-12);
          expect(Math.max(...components(pose).map(Math.abs))).toBeLessThan(15);
        }
      }
    }
  );

  it("keeps minimum separation for near-safe, vertical and reversed base rays", () => {
    for (const camera of [
      [0, 0, 1.8],
      [0, 1.8, 0],
      [0, -1.8, 0],
      [-1.8, 0, 0],
      [0, 0, -1.8],
    ]) {
      const base: FlightPose = {
        position: [0, 0, 0],
        camera: camera as FlightPose["camera"],
        target: [0.2, 0.1, -0.1],
        rotation: [0, 0, 0],
        runway: 0,
        wingmate: 0,
      };
      for (let index = 0; index <= 100; index++) {
        const pose = sample(base, index / 100);
        expect(components(pose).every(Number.isFinite)).toBe(true);
        expect(distance(pose.camera, pose.position)).toBeGreaterThanOrEqual(
          1.8 - 1e-12
        );
      }
    }
  });

  it("has a small reversible lateral crossing that vanishes at endpoints", () => {
    const base: FlightPose = {
      ...flightPose(0),
      position: [0, 0, 0],
      camera: [0, 0, 10],
      target: [0, 0, 0],
      rotation: [0, 0, 0],
    };
    expect(sample(base, 0.25).position[0]).toBeLessThan(0);
    expect(sample(base, 0.75).position[0]).toBeGreaterThan(0);
    for (const phase of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const forward = sample(base, phase);
      const reverse = sample(base, phase, true);
      expect(forward.position[0]).toBeCloseTo(-reverse.position[0], 12);
      expect(forward.position.slice(1)).toEqual(base.position.slice(1));
      expect(forward.camera).toEqual(reverse.camera);
    }
    expect(sample(base, 0)).toEqual(base);
    expect(sample(base, 1)).toEqual(base);
  });

  it("has C1 endpoint and interior derivatives in every composed channel", () => {
    const epsilon = 1e-5;
    for (const base of [flightPose(0), flightPose(6, true)]) {
      for (const reverse of [false, true]) {
        for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
          const center = components(sample(base, phase, reverse));
          const before = components(
            sample(base, Math.max(0, phase - epsilon), reverse)
          );
          const after = components(
            sample(base, Math.min(1, phase + epsilon), reverse)
          );
          for (let axis = 0; axis < center.length; axis++) {
            const left = (center[axis] - before[axis]) / epsilon;
            const right = (after[axis] - center[axis]) / epsilon;
            expect(Math.abs(left - right)).toBeLessThan(0.006);
          }
        }
      }
    }
  });

  it("adds C1 motion to a moving C1 base without replacing its endpoint motion", () => {
    const epsilon = 1e-5;
    const posed = (phase: number) => {
      const base = flightPose(2 + phase * 0.3);
      return components(
        composeFlybyPose(base, at(Math.max(0, Math.min(1, phase))))
      );
    };
    for (const phase of [0, 0.3, 0.5, 0.8, 1]) {
      const center = posed(phase);
      const before = posed(phase - epsilon);
      const after = posed(phase + epsilon);
      for (let axis = 0; axis < center.length; axis++) {
        const left = (center[axis] - before[axis]) / epsilon;
        const right = (after[axis] - center[axis]) / epsilon;
        expect(Math.abs(left - right)).toBeLessThan(0.006);
      }
    }
  });

  it("preserves the composed pose exactly on zero-time rapid retarget/reverse", () => {
    const base = flightPose(4.2);
    const moving = at(0.4);
    const expected = composeFlybyPose(base, moving);
    for (const chapter of [0, 6, 3, 9]) {
      const retargeted = stepFlyby(moving.state, chapter, 0);
      expect(composeFlybyPose(base, retargeted)).toEqual(expected);
    }
  });

  it("clamps frame channels and clears disabled, nonfinite or endpoint frames", () => {
    const base = flightPose(1);
    for (const cover of [-1, 0, NaN, Infinity, -Infinity]) {
      expect(
        composeFlybyPose(base, { cover, phase: 0.4, direction: 1 })
      ).toEqual(base);
    }
    for (const phase of [-1, 0, 1, 2, NaN, Infinity, -Infinity]) {
      expect(composeFlybyPose(base, { cover: 1, phase, direction: 1 })).toEqual(
        base
      );
    }
    const frame: FlybyPoseFrame = { cover: 1, phase: 0.5, direction: 1 };
    expect(composeFlybyPose(base, { ...frame, cover: 99 })).toEqual(
      composeFlybyPose(base, frame)
    );
    expect(composeFlybyPose(base, { ...frame, active: false })).toEqual(base);
  });

  it("never mutates base or frame, and returned tuples cannot corrupt future poses", () => {
    const base = flightPose(4.4);
    const expectedBase = flightPose(4.4);
    for (const key of VECTOR_KEYS) Object.freeze(base[key]);
    Object.freeze(base);
    const frame = Object.freeze(at(0.3));
    const beforeFrame = { ...frame, state: { ...frame.state } };
    const expected = composeFlybyPose(base, frame);
    const mutable = composeFlybyPose(base, frame);
    for (const key of VECTOR_KEYS) {
      expect(mutable[key]).not.toBe(base[key]);
      expect(mutable[key]).not.toBe(expected[key]);
      mutable[key][0] = 999;
    }
    mutable.runway = -1;
    expect(base).toEqual(expectedBase);
    expect(frame).toEqual(beforeFrame);
    expect(composeFlybyPose(base, frame)).toEqual(expected);
  });
});
