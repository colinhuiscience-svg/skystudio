import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { chapterCoordinate, FLIGHT_CHAPTERS } from "./useFlightJourney";
import { PUBLIC_PLANS } from "./publicPricing";
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));
import BusinessSite from "@/pages/BusinessSite";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No network allowed");
    })
  );
});
afterEach(() => vi.unstubAllGlobals());
const home = () =>
  renderToStaticMarkup(React.createElement(BusinessSite, { page: "home" }));
const source = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

describe("Approved public flight composition, offline", () => {
  it("contains all nine semantic chapters, one h1 and actual itinerary destinations", () => {
    const html = home();
    expect(html.match(/data-flight-chapter=/g) || []).toHaveLength(9);
    expect(html.match(/<h1\b/g) || []).toHaveLength(1);
    for (const { id } of FLIGHT_CHAPTERS) {
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`href="#${id}"`);
    }
    for (const text of [
      "Pilot your thinking.",
      "Navigate with evidence.",
      "Guidance, never autopilot.",
      "Find a wingmate.",
      "A school flight academy.",
      "Plan your range.",
      "Preflight questions.",
      "Your next question is ready for takeoff.",
    ])
      expect(html).toContain(text);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("has immediate account, school and full-reference exits without forms or model requests", () => {
    const html = home();
    for (const href of [
      "/auth#signup",
      "/auth",
      "/features",
      "/education",
      "/pricing",
      "/help",
      "/status",
      "/legal/ai",
      "/legal/refunds",
    ])
      expect(html).toContain(`href="${href}"`);
    expect(html).toContain('href="mailto:colinbearrr@icloud.com?subject=');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(html).toContain("Email verification required");
    expect(html).toContain("13+ admission");
  });
  it("reuses the exact individual pricing facts in both the homepage and reference page", () => {
    const html = home();
    const pricing = renderToStaticMarkup(
      React.createElement(BusinessSite, { page: "pricing" })
    );
    expect(PUBLIC_PLANS.map(p => p.price)).toEqual([
      "USD $3 / month",
      "USD $8 / month",
      "USD $18 / month",
    ]);
    for (const p of PUBLIC_PLANS) {
      for (const fact of [p.price, p.allowance, p.body]) {
        expect(html).toContain(fact);
        expect(pricing).toContain(fact);
      }
    }
    expect(html).toContain("School Education");
    expect(html).toContain("Pricing by email");
    expect(html).toContain("does not cancel a subscription");
    expect(html).toContain("at least USD $1");
    expect(html).toContain("donor badge");
  });
  it("keeps every existing FAQ answer and uses expanding native details", () => {
    const html = home();
    expect(html.match(/<details\b/g) || []).toHaveLength(10);
    expect(html.match(/<summary\b/g) || []).toHaveLength(10);
    expect(html).toContain("every historical writer");
    expect(html).toContain("does not make model requests");
    expect(html).toContain("not configured or verified yet");
    expect(html).toContain("not a private classroom");
    expect(html).toContain("not switched off by the beta-metrics setting");
    expect(html).not.toContain('role="dialog"');
  });
  it("retains brand assets, watermark, event URL and visible license attribution", () => {
    const html = home();
    for (const asset of [
      "sky-butler-logo.png",
      "chui-watermark.jpg",
      "flight/small-airplane.jpg",
    ])
      expect(html).toContain(asset);
    expect(html).toContain("UI made by Colin Hui");
    expect(html).toContain("https://luma.com/pieg596q");
    expect(html).toContain("CC BY 3.0");
    expect(html).toContain("Vojtěch Balák");
  });
  it("is static-first and no content is contingent on Three.js or animation", () => {
    const html = home();
    expect(html).toContain('data-motion="off"');
    expect(html).toContain("Reduced motion");
    expect(html).not.toContain("<canvas");
    expect(html).toContain("Clear example");
    expect(html).toContain("Illustrative guidance off");
    expect(html).toContain("No model request is made");
    expect(html).toContain("They do not search, save or alter your Paper Desk");
  });
  it("limits styles to the public flight page and preserves alternate pages", () => {
    const css = source("./flight-journey.css");
    expect(css).toContain(".site-shell.site-shell--flight");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain('data-motion="off"');
    expect(css).toContain("pointer-events: none");
    expect(css).not.toContain("transition: all");
    expect(css).not.toContain("scroll-snap");
    const app = source("../../pages/BusinessSite.tsx");
    expect(app).not.toContain("SkyStoryVisual");
    expect(app).toContain("PUBLIC_PLANS.map");
    for (const page of [
      "features",
      "education",
      "pricing",
      "updates",
      "events",
      "help",
      "about",
      "testers",
    ])
      expect(app).toContain(
        `page === "${page}"` === 'page === "testers"'
          ? "<TestersPage />"
          : `page === "${page}"`
      );
  });
  it("ships a small self-contained licensed GLB without external resource fetches", () => {
    const b = readFileSync(
      new URL("../../../public/flight/small-airplane.glb", import.meta.url)
    );
    expect(b.subarray(0, 4).toString()).toBe("glTF");
    expect(b.readUInt32LE(4)).toBe(2);
    expect(b.length).toBeLessThan(2_000_000);
    const gltf = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
    expect(gltf.extensionsRequired ?? []).toHaveLength(0);
    expect(gltf.images ?? []).toHaveLength(0);
    expect(gltf.buffers.every((b: any) => !b.uri)).toBe(true);
    expect(gltf.meshes).toHaveLength(2);
  });
});

describe("Actual geometry-based native chapter progress", () => {
  it.each([
    [0, 0],
    [50, 0.5],
    [100, 1],
    [450, 2.5],
    [9999, 3],
  ])(
    "maps reading line %s without fixed viewport assumptions",
    (line, expected) => {
      expect(chapterCoordinate([0, 100, 300, 600], line)).toBe(expected);
    }
  );
  it("clamps before start and handles no sections or non-finite reading positions", () => {
    expect(chapterCoordinate([], 42)).toBe(0);
    expect(chapterCoordinate([100, 200], -10)).toBe(0);
    expect(chapterCoordinate([100, 200], NaN)).toBe(0);
  });
  it("handles duplicate starts and reverse lookup deterministically", () => {
    expect(chapterCoordinate([0, 0, 100], 50)).toBe(1.5);
    const forward = [0, 50, 100, 500, 600].map(v =>
      chapterCoordinate([0, 100, 300, 600], v)
    );
    const backward = [600, 500, 100, 50, 0]
      .map(v => chapterCoordinate([0, 100, 300, 600], v))
      .reverse();
    expect(forward).toEqual(backward);
  });
});
