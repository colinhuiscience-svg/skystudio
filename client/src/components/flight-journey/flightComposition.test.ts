import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sceneryProgress, flightGroundPose } from "./flightComposition";

describe("shared world composition", () => {
  it("moves continuously and arrives at the pricing interval with zero velocity", () => {
    const epsilon = 0.00001;
    for (const boundary of [5, 6]) {
      const left =
        (sceneryProgress(boundary) - sceneryProgress(boundary - epsilon)) /
        epsilon;
      const right =
        (sceneryProgress(boundary + epsilon) - sceneryProgress(boundary)) /
        epsilon;
      expect(Math.abs(left - right)).toBeLessThan(0.0001);
    }
    expect(sceneryProgress(6)).toBe(6);
    expect(sceneryProgress(9)).toBe(6);
    expect(sceneryProgress(3)).toBe(3);
    expect(sceneryProgress(-1)).toBe(0);
    expect(sceneryProgress(NaN)).toBe(0);
  });
  it("has a single final level ground frame for desktop and mobile", () => {
    for (const mobile of [false, true]) {
      const anchor = flightGroundPose(mobile);
      expect(anchor).toEqual(flightGroundPose(mobile));
      expect(anchor.rotation[0]).toBe(0);
      expect(anchor.rotation[2]).toBe(0);
      expect(anchor.position.every(Number.isFinite)).toBe(true);
    }
    const source = readFileSync(
      new URL("./FlightScene.tsx", import.meta.url),
      "utf8"
    );
    expect(source).not.toContain("progress < 4 ? 0 : 9");
    expect(source).toMatch(/smoothFlightProgress\(\s*renderedProgress/);
    expect(source).toContain("sceneryProgress(progress)");
  });
  it("feathers the transparent canvas into the existing photograph without a replacement background", () => {
    const css = readFileSync(
      new URL("./flight-journey.css", import.meta.url),
      "utf8"
    );
    expect(css).toContain("mask-composite: intersect");
    expect(css).toContain("-webkit-mask-composite: source-in");
    expect(css).toContain("linear-gradient(90deg, transparent");
    expect(css).toContain("var(--sky-clouds)");
    const renderer = readFileSync(
      new URL("./FlightScene.tsx", import.meta.url),
      "utf8"
    );
    expect(renderer).toContain("renderer.setClearColor(0x000000, 0)");
    expect(renderer).toContain("new THREE.FogExp2");
  });
});
