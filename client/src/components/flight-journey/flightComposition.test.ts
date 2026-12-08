import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cloudTravel,
  cloudFlightPose,
  flightSceneChapter,
} from "./flightComposition";
import { flightPose } from "./flightTimeline";
import { createFlybyState, stepFlyby } from "./flightFlyby";

describe("cloud-only composition", () => {
  it("does not replay a reveal when the final coordinate is hidden and resumed", () => {
    expect(flightSceneChapter(9)).toBe(8);
    expect(flightSceneChapter(8.9)).toBe(8);
    for (const raw of [-2, 0, 1.2, 6, 7, 8, 9, 12, NaN, Infinity]) {
      const chapter = flightSceneChapter(raw);
      expect(chapter).toBeGreaterThanOrEqual(0);
      expect(chapter).toBeLessThanOrEqual(8);
      expect(Number.isInteger(chapter)).toBe(true);
    }
    const reset = createFlybyState(flightSceneChapter(9));
    const resumed = stepFlyby(reset, flightSceneChapter(9), 0.1, true);
    expect(resumed.active).toBe(false);
    expect(resumed.cover).toBe(0);
    expect(resumed.direction).toBe(1);
    const source = readFileSync(
      new URL("./FlightScene.tsx", import.meta.url),
      "utf8"
    );
    expect(
      source.match(
        /createFlybyState\(\s*flightSceneChapter\(progressRef.current\)\s*\)/g
      )
    ).toHaveLength(3);
    expect(source).toContain("flightSceneChapter(targetProgress)");
  });
  it("arrives continuously at the pricing hold with zero cloud velocity", () => {
    const epsilon = 0.00001;
    for (const boundary of [5, 6]) {
      const left =
        (cloudTravel(boundary) - cloudTravel(boundary - epsilon)) / epsilon;
      const right =
        (cloudTravel(boundary + epsilon) - cloudTravel(boundary)) / epsilon;
      expect(Math.abs(left - right)).toBeLessThan(0.0001);
    }
    expect(cloudTravel(6)).toBe(6);
    expect(cloudTravel(9)).toBe(6);
    expect(cloudTravel(3)).toBe(3);
    expect(cloudTravel(-1)).toBe(0);
    expect(cloudTravel(NaN)).toBe(0);
  });
  it("frames alternating desktop panels without scaling or moving the aircraft", () => {
    for (let chapter = 0; chapter < 6; chapter += 1) {
      const base = flightPose(chapter);
      const pose = cloudFlightPose(chapter);
      expect(pose.position).toEqual(base.position);
      expect(pose.camera).toEqual(base.camera);
      const dx = pose.target[0] - base.target[0];
      expect(Math.sign(dx)).toBe(chapter % 2 === 0 ? -1 : 1);
      expect(pose.target.every(Number.isFinite)).toBe(true);
    }
    expect(cloudFlightPose(6)).toEqual(cloudFlightPose(7.95));
    expect(cloudFlightPose(2, true)).toEqual(flightPose(2, true));
  });
  it("preserves C1 framing at the hold and all chapter seams", () => {
    const e = 0.00001;
    for (const p of [1, 2, 3, 4, 5, 6, 8.35, 8.85]) {
      const before = cloudFlightPose(p - e);
      const exact = cloudFlightPose(p);
      const after = cloudFlightPose(p + e);
      for (let axis = 0; axis < 3; axis += 1) {
        const left = (exact.target[axis] - before.target[axis]) / e;
        const right = (after.target[axis] - exact.target[axis]) / e;
        expect(Math.abs(left - right)).toBeLessThan(0.01);
      }
    }
  });
  it("retains a transparent sky and shared filtered coordinate without ground scenery", () => {
    const scene = readFileSync(
      new URL("./FlightScene.tsx", import.meta.url),
      "utf8"
    );
    expect(scene).toContain("renderer.setClearColor(0x000000, 0)");
    expect(scene).toContain("new THREE.FogExp2");
    expect(scene).toMatch(/smoothFlightProgress\(\s*renderedProgress/);
    expect(scene).toContain("cloudFlightPose(progress, mobile)");
    expect(scene).not.toMatch(/from "\.\/flight(Landscape|Forest|Haze)"/);
    expect(scene).not.toContain("terrain/ground-");
    expect(scene).not.toContain("flightGroundPose");
  });
});
