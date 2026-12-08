import { describe, expect, it } from "vitest";
import { flightPose } from "./flightTimeline";
import { smoothFlightProgress } from "./flightMotion";

const FRAME = 1 / 60;

function settle(current: number, target: number, frames = 240) {
  const values: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    current = smoothFlightProgress(current, target, FRAME);
    values.push(current);
  }
  return values;
}

describe("smoothFlightProgress", () => {
  it("initializes immediately at the actual scroll, not a replay from the hero", () => {
    for (const current of [null, NaN, Infinity, -Infinity]) {
      expect(smoothFlightProgress(current, 7.5, FRAME)).toBe(7.5);
    }
    expect(smoothFlightProgress(null, 9, 0)).toBe(9);
  });

  it.each([
    [NaN, 0],
    [-Infinity, 0],
    [Infinity, 9],
    [-100, 0],
    [100, 9],
  ])("clamps target %s and keeps output finite", (target, goal) => {
    expect(smoothFlightProgress(null, target, FRAME)).toBe(goal);
    const values = settle(4, target);
    expect(values.every(Number.isFinite)).toBe(true);
    expect(values.at(-1)).toBe(goal);
    expect(values.every(value => value >= 0 && value <= 9)).toBe(true);
  });

  it("filters a wheel or anchor jump with bounded actual frame travel", () => {
    let current = 0;
    for (let frame = 0; frame < 120; frame++) {
      const next = smoothFlightProgress(current, 9, FRAME);
      expect(next).toBeGreaterThanOrEqual(current);
      expect(next).toBeLessThanOrEqual(9);
      expect(next - current).toBeLessThanOrEqual(8 * FRAME + 1e-12);
      if (frame === 0) {
        expect(next).toBeGreaterThan(0);
        expect(next).toBeLessThan(0.2);
        expect(flightPose(next)).not.toEqual(flightPose(9));
      }
      current = next;
    }
    expect(current).toBe(9);
  });

  it("tracks small wheel increments rather than waiting for a new chapter", () => {
    let current = 1;
    for (const target of [1.02, 1.04, 1.06, 1.08]) {
      const next = smoothFlightProgress(current, target, FRAME);
      expect(next).toBeGreaterThan(current);
      expect(next).toBeLessThan(target);
      current = next;
    }
  });

  it("retargets in reverse immediately, without stale forward momentum or overshoot", () => {
    const forward = smoothFlightProgress(0, 8, FRAME);
    const reversed = smoothFlightProgress(forward, 0, FRAME);
    expect(reversed).toBeGreaterThan(0);
    expect(reversed).toBeLessThan(forward);
    const values = settle(reversed, 0);
    values.forEach((value, index) => {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(
        index === 0 ? reversed : values[index - 1]
      );
    });
    expect(values.at(-1)).toBe(0);
  });

  it("is deterministic and symmetrical for equal forward/reverse distances", () => {
    const forward = smoothFlightProgress(2, 2.4, FRAME);
    const reverse = smoothFlightProgress(2.4, 2, FRAME);
    expect(forward - 2).toBeCloseTo(2.4 - reverse, 12);
    expect(smoothFlightProgress(2, 2.4, FRAME)).toBe(forward);
  });

  it("uses elapsed time, not frame count, for unbounded small steps", () => {
    const whole = smoothFlightProgress(2, 2.3, 1 / 30);
    const half = smoothFlightProgress(2, 2.3, 1 / 60);
    expect(smoothFlightProgress(half, 2.3, 1 / 60)).toBeCloseTo(whole, 12);
  });

  it("bounds long elapsed time and rejects invalid/negative time", () => {
    expect(smoothFlightProgress(0, 9, 100)).toBe(
      smoothFlightProgress(0, 9, 0.05)
    );
    expect(smoothFlightProgress(0, 9, Number.MAX_VALUE)).toBeLessThanOrEqual(
      0.4
    );
    for (const elapsed of [0, -1, NaN, Infinity, -Infinity]) {
      expect(smoothFlightProgress(3, 8, elapsed)).toBe(3);
    }
  });

  it("keeps the rate bound even at tiny timesteps near the settling tolerance", () => {
    const next = smoothFlightProgress(1, 1.00009, 1e-8);
    expect(next - 1).toBeLessThanOrEqual(8e-8);
  });

  it("resets directly to current scroll after hidden/offscreen resume", () => {
    expect(smoothFlightProgress(1.5, 7.7, 0, true)).toBe(7.7);
    expect(smoothFlightProgress(8, 0, 100, true)).toBe(0);
    expect(smoothFlightProgress(0, 99, FRAME, true)).toBe(9);
    const resumed = smoothFlightProgress(1.5, 7.7, FRAME, true);
    expect(smoothFlightProgress(resumed, 7.7, FRAME)).toBe(7.7);
    expect(flightPose(resumed)).toEqual(flightPose(6));
  });

  it("settles exactly and stays idle instead of drifting forever", () => {
    for (const [from, target] of [
      [0, 9],
      [9, 0],
      [5.8, 6],
      [6.2, 6],
      [8, 8.35],
    ]) {
      const values = settle(from, target);
      expect(values.at(-1)).toBe(target);
      expect(smoothFlightProgress(target, target, FRAME)).toBe(target);
    }
    expect(smoothFlightProgress(6, 6.00001, FRAME)).toBe(6.00001);
  });
});
