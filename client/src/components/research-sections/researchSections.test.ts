import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React, { createElement } from "react";
import ResearchHome from "./ResearchHome";
import {
  RESEARCH_SUBJECTS,
  damp,
  sectionProgress,
  sectionSide,
  subjectPose,
} from "./sectionMotion";
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) =>
    createElement("a", { href, ...props }, children),
}));
const features = [
  {
    eyebrow: "01 / Publish",
    title: "Research in progress has a home.",
    body: "Turn a rough observation into a clear article.",
    items: [
      "Custom focus review",
      "Drafts and published work",
      "Constructive peer feedback",
    ],
  },
  {
    eyebrow: "02 / Think",
    title: "A coach that keeps your thinking yours.",
    body: "Optional guide-only coaching.",
    items: ["Optional, consent-based coaching"],
  },
  {
    eyebrow: "03 / Collaborate",
    title: "Make a useful connection actionable.",
    body: "Free two-person teams.",
    items: ["Partnership requests"],
  },
];
const source = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");
Object.assign(globalThis, { React });
describe("Original content and independent section subjects", () => {
  const html = renderToStaticMarkup(
    createElement(ResearchHome, {
      features,
      faqItems: [["Who is SKY for?", "Students, with existing 13+ admission."]],
    })
  );
  it("uses eight unique subjects with plane then rocket and strict left/right alternation", () => {
    expect(new Set(RESEARCH_SUBJECTS.map(item => item.subject)).size).toBe(8);
    expect(RESEARCH_SUBJECTS.slice(0, 2).map(item => item.subject)).toEqual([
      "plane",
      "rocket",
    ]);
    expect(RESEARCH_SUBJECTS.map((_, index) => sectionSide(index))).toEqual([
      "left",
      "right",
      "left",
      "right",
      "left",
      "right",
      "left",
      "right",
    ]);
    expect((html.match(/data-research-section=/g) || []).length).toBe(8);
    expect((html.match(/data-research-object=/g) || []).length).toBe(8);
    RESEARCH_SUBJECTS.forEach(item =>
      expect(html).toContain(`data-research-object="${item.subject}"`)
    );
  });
  it("restores the original question, student-research loop, feature copy and two-room explanation", () => {
    for (const copy of [
      "Pilot your thinking.",
      "Make the question clearer. Keep the thinking yours.",
      "SKY Studio is a student-built research room",
      "Bring the observation",
      "Make it testable",
      "Run the next test",
      "Your work stays yours. Your peers help it move.",
      ...features.map(item => item.title),
      "Public enough to find your people. Focused enough to do the work.",
      "The business site explains the product",
    ])
      expect(html).toContain(copy);
    expect(html).not.toContain("sky-flight-journey");
    expect(html).not.toContain("camera-veil");
    expect(html).not.toContain("Flight itinerary");
  });
  it("keeps school inquiry, full prices, allowances, donation and beta/provider/legal exits", () => {
    for (const copy of [
      "USD $3 / month",
      "USD $8 / month",
      "USD $18 / month",
      "0 AI credits",
      "100 AI credits",
      "300 AI credits",
      "School Education",
      "colinbearrr@icloud.com",
      "USD $1",
      "13+",
      "Email verification required",
      "SKY0.1",
      "not configured or verified",
      "14-day",
    ])
      expect(html).toContain(copy);
    for (const href of [
      "/auth#signup",
      "/features",
      "/education",
      "/pricing",
      "/help",
      "/status",
      "/legal/ai",
      "/legal/refunds",
      "/dashboard",
      "/testers",
      "https://luma.com/pieg596q",
    ])
      expect(html).toContain(href);
    expect(html).toContain("<details");
    expect(html).toContain("Pause 3D motion");
    expect(html).not.toContain("Qwen-only");
    expect(html.match(/data-research-action=/g)).toHaveLength(8);
    expect(html).toContain('aria-label="Play barrel roll animation"');
    expect(html).toContain('aria-label="Play ring the bell animation"');
  });
  it("mounts the new homepage only and preserves the public-page routing shell", () => {
    const business = source("../../pages/BusinessSite.tsx");
    expect(business).toContain(
      "<ResearchHome features={featureGroups} faqItems={faqs}"
    );
    expect(business).not.toContain("<FlightJourney");
    for (const name of [
      "FeaturesPage",
      "EducationPage",
      "PricingPage",
      "UpdatesPage",
      "EventsPage",
      "HelpPage",
      "AboutPage",
      "TestersPage",
      "PublicHeader",
      "PublicFooter",
    ])
      expect(business).toContain(`<${name}`);
  });
});
describe("Constant-distance reversible object motion", () => {
  it.each(RESEARCH_SUBJECTS.map(item => item.subject))(
    "rotates %s rather than zooming, with bounded cursor tilt",
    subject => {
      const poses = [0, 0.2, 0.5, 0.8, 1].map(progress =>
        subjectPose(subject, progress, 0, 0)
      );
      expect(new Set(poses.map(pose => pose.rotation[1])).size).toBe(5);
      poses.forEach(pose => {
        expect(pose.scale).toBe(1);
        expect(pose.cameraDistance).toBe(8.2);
      });
      expect(subjectPose(subject, 0.2, 0, 0)).toEqual(poses[1]);
      const near = subjectPose(subject, 0.5, -1, -1),
        far = subjectPose(subject, 0.5, 1, 1);
      expect(far.rotation[1] - near.rotation[1]).toBeCloseTo(0.4);
      expect(subjectPose(subject, 1, 1, 1, false)).toEqual(
        subjectPose(subject, 0, -1, -1, false)
      );
      for (const input of [NaN, Infinity, -Infinity, -1e6, 1e6])
        expect(
          subjectPose(subject, input, input, input).rotation.every(
            Number.isFinite
          )
        ).toBe(true);
    }
  );
  it("measures native scroll without depending on expanded section height", () => {
    expect(sectionProgress(700, 800)).toBeLessThan(sectionProgress(100, 800));
    expect(sectionProgress(-5000, 800)).toBe(1);
    expect(sectionProgress(5000, 800)).toBe(0);
    expect(sectionProgress(100, 800)).toBe(sectionProgress(100, 800));
    expect(Number.isFinite(sectionProgress(NaN, NaN))).toBe(true);
  });
  it("damps cursor movement without overshoot or giant hidden-tab time steps", () => {
    const step = damp(0, 1, 1 / 30);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(1);
    expect(damp(0, 1, 100)).toBe(damp(0, 1, 0.05));
    expect(damp(1, 0, 1 / 30)).toBeCloseTo(1 - step);
    expect(damp(NaN, Infinity, NaN)).toBe(0);
  });
});
describe("Single-renderer lifecycle and content isolation", () => {
  it("keeps one transparent clipped canvas, resource bounds and successful mesh readiness", () => {
    const renderer = source("./SectionRenderer.tsx");
    expect((renderer.match(/new THREE.WebGLRenderer/g) || []).length).toBe(1);
    for (const clause of [
      "setScissor",
      "cache.size > 3",
      "pending.size >= 2",
      "onAfterRender",
      "object.drawn",
      "AbortController",
      "18_000",
      "visibilitychange",
      "webglcontextlost",
      "cancelAnimationFrame",
      "cleanupScene",
      "environment?.dispose",
      "renderLists.dispose",
      "ResizeObserver",
      "IntersectionObserver",
    ])
      expect(renderer).toContain(clause);
    expect(renderer).not.toContain("scrollIntoView");
    expect(renderer).not.toContain("preventDefault();\n      keyboardReading");
    expect(renderer).not.toContain("style.opacity");
    expect(renderer).not.toContain("forceContextLoss");
  });
  it("stacks mobile content and objects with no text reveal gate or renderer pointer capture", () => {
    const css = source("./research-sections.css");
    expect(css).toContain("pointer-events: none");
    expect(css).toContain("max-width: 700px");
    expect(css).toContain("flex-direction: column");
    expect(css).toMatch(/\.sky-research-copy\s*\{\s*order:\s*1/);
    expect(css).not.toContain(".sky-research-copy { opacity: 0");
    expect(source("./SectionRenderer.tsx")).not.toContain("setPointerCapture");
  });
});
