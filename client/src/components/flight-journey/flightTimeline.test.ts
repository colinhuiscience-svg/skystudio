import { describe, expect, it } from "vitest";
import {
  clampFlightProgress,
  flightPose,
  type FlightPose,
} from "./flightTimeline";

function components(pose: FlightPose): number[] {
  return [
    ...pose.position,
    ...pose.rotation,
    ...pose.camera,
    ...pose.target,
    pose.wingmate,
    pose.runway,
  ];
}

function distance(a: number[], b: number[]): number {
  return Math.hypot(...a.map((value, index) => value - b[index]));
}

describe("clampFlightProgress", () => {
  it.each([
    [Number.NaN, 0],
    [Number.NEGATIVE_INFINITY, 0],
    [Number.POSITIVE_INFINITY, 9],
    [-Number.MAX_VALUE, 0],
    [Number.MAX_VALUE, 9],
    [-1, 0],
    [-0, 0],
    [0, 0],
    [0.25, 0.25],
    [4.75, 4.75],
    [8, 8],
    [9, 9],
  ])("clamps %s to %s", (input, expected) => {
    expect(clampFlightProgress(input)).toBe(expected);
  });
});

describe.each([false, true])("flightPose (mobile=%s)", mobile => {
  it("has finite endpoints and clamps invalid coordinates to them", () => {
    for (const progress of [0, 8, NaN, -Infinity, Infinity, -100, 100]) {
      expect(
        components(flightPose(progress, mobile)).every(Number.isFinite)
      ).toBe(true);
    }
    expect(flightPose(NaN, mobile)).toEqual(flightPose(0, mobile));
    expect(flightPose(-Infinity, mobile)).toEqual(flightPose(0, mobile));
    expect(flightPose(-1, mobile)).toEqual(flightPose(0, mobile));
    expect(flightPose(Infinity, mobile)).toEqual(flightPose(9, mobile));
    expect(flightPose(99, mobile)).toEqual(flightPose(9, mobile));
  });

  it("keeps the normalized aircraft subtle and the camera safely framed", () => {
    for (let sample = 0; sample <= 800; sample++) {
      const pose = flightPose(sample / 100, mobile);
      expect(components(pose).every(Number.isFinite)).toBe(true);
      for (const value of pose.position)
        expect(Math.abs(value)).toBeLessThanOrEqual(1);
      for (const value of pose.rotation)
        expect(Math.abs(value)).toBeLessThanOrEqual(0.25);
      const viewDistance = distance(pose.camera, pose.target);
      expect(viewDistance).toBeGreaterThanOrEqual(9);
      expect(viewDistance).toBeLessThanOrEqual(13);
      const aircraftDistance = distance(pose.camera, pose.position);
      expect(aircraftDistance).toBeGreaterThanOrEqual(9);
      expect(aircraftDistance).toBeLessThanOrEqual(13);
      // lookAt never aligns with the default vertical up vector.
      expect(
        Math.hypot(
          pose.camera[0] - pose.target[0],
          pose.camera[2] - pose.target[2]
        )
      ).toBeGreaterThan(3);
      expect(pose.wingmate).toBeGreaterThanOrEqual(0);
      expect(pose.wingmate).toBeLessThanOrEqual(1);
      expect(pose.runway).toBeGreaterThanOrEqual(0);
      expect(pose.runway).toBeLessThanOrEqual(1);
    }
  });

  it("reverses deterministically without remembering prior poses", () => {
    const progress = Array.from({ length: 161 }, (_, index) => index / 20);
    const forward = progress.map(value => flightPose(value, mobile));
    for (let index = progress.length - 1; index >= 0; index--) {
      expect(flightPose(progress[index], mobile)).toEqual(forward[index]);
    }
    // An anchor jump goes straight to its pose; nothing needs to play first.
    expect(flightPose(2.9, mobile)).toEqual(forward[58]);
  });

  it("starts moving in the first scroll increment and never pauses per chapter", () => {
    for (let chapter = 0; chapter < 6; chapter++) {
      const initial = flightPose(chapter, mobile);
      for (const offset of [0.01, 0.1, 0.3, 0.5, 0.65]) {
        const pose = flightPose(chapter + offset, mobile);
        expect(distance(pose.position, initial.position)).toBeGreaterThan(1e-6);
        expect(distance(pose.camera, initial.camera)).toBeGreaterThan(1e-6);
      }
      // Camera translation never stops at an interior chapter knot.
      if (chapter > 0) {
        const before = flightPose(chapter - 1e-4, mobile).camera;
        const after = flightPose(chapter + 1e-4, mobile).camera;
        expect(distance(before, after) / 2e-4).toBeGreaterThan(0.05);
      }
    }
  });

  it("keeps every cubic channel inside its neighboring keyframes without overshoot", () => {
    for (let chapter = 0; chapter < 6; chapter++) {
      const start = components(flightPose(chapter, mobile));
      const end = components(flightPose(chapter + 1, mobile));
      for (let sample = 0; sample <= 100; sample++) {
        const values = components(flightPose(chapter + sample / 100, mobile));
        for (let index = 0; index < values.length; index++) {
          if (index === 12) continue; // Wingmate uses its independent envelope.
          expect(values[index]).toBeGreaterThanOrEqual(
            Math.min(start[index], end[index]) - 1e-12
          );
          expect(values[index]).toBeLessThanOrEqual(
            Math.max(start[index], end[index]) + 1e-12
          );
        }
      }
    }
  });

  it("is continuous at every adjacent chapter boundary", () => {
    const epsilon = 1e-6;
    for (let chapter = 1; chapter <= 8; chapter++) {
      const boundary = components(flightPose(chapter, mobile));
      const before = components(flightPose(chapter - epsilon, mobile));
      const after = components(flightPose(chapter + epsilon, mobile));
      for (let index = 0; index < boundary.length; index++) {
        expect(Math.abs(before[index] - boundary[index])).toBeLessThan(2e-6);
        expect(Math.abs(after[index] - boundary[index])).toBeLessThan(2e-6);
      }
    }
  });

  it("has matching first derivatives through every chapter and envelope boundary", () => {
    const epsilon = 1e-5;
    for (const boundary of [
      0, 1, 2, 3, 4, 4.2, 4.65, 4.8, 5, 6, 7, 8, 8.35, 8.85, 9,
    ]) {
      const center = components(flightPose(boundary, mobile));
      const before = components(flightPose(boundary - epsilon, mobile));
      const after = components(flightPose(boundary + epsilon, mobile));
      for (let index = 0; index < center.length; index++) {
        const left = (center[index] - before[index]) / epsilon;
        const right = (after[index] - center[index]) / epsilon;
        expect(Math.abs(left - right)).toBeLessThan(0.003);
      }
    }
  });

  it("keeps camera speed and view turns bounded instead of bursting at chapters", () => {
    const step = 0.001;
    const angles = (pose: FlightPose) => {
      const [x, y, z] = pose.camera.map(
        (value, axis) => value - pose.target[axis]
      );
      return [Math.atan2(x, z), Math.atan2(y, Math.hypot(x, z))];
    };
    for (let sample = 1; sample <= 6000; sample++) {
      const before = flightPose((sample - 1) * step, mobile);
      const after = flightPose(sample * step, mobile);
      expect(distance(before.camera, after.camera) / step).toBeLessThan(1.6);
      expect(distance(angles(before), angles(after)) / step).toBeLessThan(0.18);
      expect(distance(before.rotation, after.rotation) / step).toBeLessThan(
        0.2
      );
    }
  });

  it("arrives at pricing with zero velocity, not just a position match", () => {
    const calm = components(flightPose(6, mobile));
    const before = components(flightPose(6 - 1e-5, mobile));
    expect(distance(calm, before) / 1e-5).toBeLessThan(0.0001);
    expect(flightPose(6 + 1e-5, mobile)).toEqual(flightPose(6, mobile));
  });

  it("keeps the entire pricing and expanded-FAQ range EXACTLY stationary", () => {
    const calm = flightPose(6, mobile);
    for (let sample = 0; sample <= 200; sample++) {
      expect(flightPose(6 + sample / 100, mobile)).toEqual(calm);
    }
    expect(calm.rotation[0]).toBe(0);
    expect(calm.rotation[2]).toBe(0);
    expect(calm.runway).toBe(0);
    expect(calm.wingmate).toBe(0);
    expect(flightPose(8, mobile)).toEqual(calm);
  });

  it("holds until 8.35, lands only through 8.85 and then rests exactly", () => {
    const calm = flightPose(6, mobile);
    const resting = flightPose(9, mobile);
    for (const progress of [8, 8.1, 8.2, 8.35]) {
      expect(flightPose(progress, mobile)).toEqual(calm);
    }
    expect(flightPose(8.6, mobile).position[1]).toBeCloseTo(
      (calm.position[1] + resting.position[1]) / 2,
      12
    );
    expect(flightPose(8.6, mobile).runway).toBeCloseTo(0.5, 12);
    for (const progress of [8.85, 8.9, 9, 99]) {
      expect(flightPose(progress, mobile)).toEqual(resting);
    }
    expect(resting.runway).toBe(1);
  });

  it("shows a second aircraft only in the chapter-four envelope", () => {
    for (let sample = 0; sample <= 800; sample++) {
      const progress = sample / 100;
      const visibility = flightPose(progress, mobile).wingmate;
      if (progress <= 4 || progress >= 4.8) expect(visibility).toBe(0);
      else expect(visibility).toBeGreaterThan(0);
    }
    expect(flightPose(4.1, mobile).wingmate).toBeCloseTo(0.5, 12);
    expect(flightPose(4.2, mobile).wingmate).toBe(1);
    expect(flightPose(4.65, mobile).wingmate).toBe(1);
    expect(flightPose(4.725, mobile).wingmate).toBeCloseTo(0.5, 12);
  });

  it("has continuous wingmate fade boundaries", () => {
    for (const progress of [4, 4.2, 4.65, 4.8]) {
      const visibility = flightPose(progress, mobile).wingmate;
      expect(
        Math.abs(flightPose(progress - 1e-6, mobile).wingmate - visibility)
      ).toBeLessThan(1e-8);
      expect(
        Math.abs(flightPose(progress + 1e-6, mobile).wingmate - visibility)
      ).toBeLessThan(1e-8);
    }
  });

  it("returns independent tuples and cannot be corrupted by a renderer", () => {
    for (const progress of [0, 0.9, 4, 6, 7, 8]) {
      const expected = flightPose(progress, mobile);
      const mutable = flightPose(progress, mobile);
      for (const key of ["position", "rotation", "camera", "target"] as const) {
        expect(mutable[key]).not.toBe(expected[key]);
        mutable[key][0] = 999;
      }
      mutable.runway = -1;
      mutable.wingmate = -1;
      expect(flightPose(progress, mobile)).toEqual(expected);
    }
  });
});

describe("literal desktop endpoints", () => {
  it("preserves the opening and final pose exactly", () => {
    expect(flightPose(0)).toEqual({
      position: [-0.35, -0.55, 0.12],
      rotation: [0, -0.18, 0],
      camera: [6, 3, 8],
      target: [0, -0.15, 0],
      wingmate: 0,
      runway: 1,
    });
    expect(flightPose(9)).toEqual({
      position: [0, -0.55, 0.12],
      rotation: [0, -0.18, 0],
      camera: [6.4, 3.4, 8.8],
      target: [0, -0.15, 0],
      wingmate: 0,
      runway: 1,
    });
  });
});

describe("mobile travel", () => {
  it("defaults to desktop and contracts aircraft, target and camera translation", () => {
    for (let chapter = 0; chapter < 8; chapter++) {
      const desktopStart = flightPose(chapter, false);
      const desktopEnd = flightPose(chapter + 1, false);
      const mobileStart = flightPose(chapter, true);
      const mobileEnd = flightPose(chapter + 1, true);
      expect(flightPose(chapter)).toEqual(desktopStart);
      for (const key of ["position", "target", "camera"] as const) {
        expect(distance(mobileStart[key], mobileEnd[key])).toBeCloseTo(
          distance(desktopStart[key], desktopEnd[key]) * 0.55,
          12
        );
      }
      expect(mobileStart.rotation).toEqual(desktopStart.rotation);
      expect(mobileStart.wingmate).toBe(desktopStart.wingmate);
      expect(mobileStart.runway).toBe(desktopStart.runway);
    }
  });
});
