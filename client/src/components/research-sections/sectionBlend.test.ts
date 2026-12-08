import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sectionBlend } from "./sectionBlend";

const source = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

describe("Native-scroll section blending", () => {
  it("eases incoming copy into a still reading plateau, then eases it out", () => {
    expect(sectionBlend(800, 1600, 800)).toBe(18);
    expect(sectionBlend(500, 1300, 800)).toBeGreaterThan(0);
    expect(sectionBlend(320, 1120, 800)).toBe(0);
    expect(sectionBlend(-700, 100, 800)).toBe(0);
    expect(sectionBlend(-900, -100, 800)).toBeLessThan(0);
    expect(sectionBlend(-1200, -400, 800)).toBe(-18);
  });
  it("keeps long Pricing and expanded FAQ content still through the reading interval", () => {
    for (const top of [320, 0, -400, -1000])
      expect(sectionBlend(top, top + 2400, 800)).toBe(0);
    expect(sectionBlend(0, 1200, 800)).toBe(sectionBlend(0, 4000, 800));
  });
  it("is bounded, finite and reversible across desktop sizes and invalid geometry", () => {
    for (const height of [0, 320, 700, 800, 1200, NaN, Infinity]) {
      for (const top of [
        -5000,
        -1000,
        0,
        100,
        700,
        5000,
        NaN,
        Infinity,
        -Infinity,
      ]) {
        const value = sectionBlend(top, top + 1200, height);
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(-18);
        expect(value).toBeLessThanOrEqual(18);
        expect(sectionBlend(top, top + 1200, height)).toBe(value);
      }
    }
  });
  it("is continuous with zero-slope handoff boundaries", () => {
    for (const top of [704, 320]) {
      expect(
        Math.abs(
          sectionBlend(top - 0.01, top + 800, 800) -
            sectionBlend(top + 0.01, top + 800, 800)
        )
      ).toBeLessThan(0.00001);
    }
    for (const bottom of [80, -192]) {
      expect(
        Math.abs(
          sectionBlend(bottom - 800, bottom - 0.01, 800) -
            sectionBlend(bottom - 800, bottom + 0.01, 800)
        )
      ).toBeLessThan(0.00001);
    }
  });
  it("coalesces passive layout reads and cleans up without capturing native scrolling", () => {
    const hook = source("./useSectionBlend.ts");
    for (const clause of [
      "requestAnimationFrame(update)",
      "cancelAnimationFrame",
      "getBoundingClientRect",
      "ResizeObserver",
      "disconnect()",
      'removeEventListener("scroll"',
      'removeEventListener("visibilitychange"',
      'removeProperty("transform")',
    ])
      expect(hook).toContain(clause);
    for (const clause of [
      "preventDefault",
      "scrollTo(",
      "scrollIntoView",
      "setPointerCapture",
      "style.opacity",
      "setState(",
      "setInterval",
    ])
      expect(hook).not.toContain(clause);
    expect(hook).toContain(
      'window.addEventListener("scroll", invalidate, { passive: true })'
    );
    expect(hook).toContain('window.matchMedia("(min-width: 701px)")');
    expect(hook).toContain(
      'window.matchMedia("(prefers-reduced-motion: reduce)")'
    );
    expect(hook).toContain("section.contains(document.activeElement)");
  });
  it("connects only the homepage and leaves the actual renderer and camera motion independent", () => {
    expect(source("./ResearchHome.tsx")).toContain(
      "useSectionBlend(rootRef, paused || reduced)"
    );
    expect(source("./SectionRenderer.tsx")).not.toContain("sectionBlend");
    expect(source("./SectionRenderer.tsx")).toContain(
      "composeObjectPose(subject, basePose, action)"
    );
    expect(source("./SectionRenderer.tsx")).toContain(
      'host.dataset.cameraDistance = "8.2"'
    );
  });
});
