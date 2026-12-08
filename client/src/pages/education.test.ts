import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));

import BusinessSite from "./BusinessSite";
import EducationPage from "./EducationPage";
import SchoolEducationPlan, {
  SCHOOL_CONTACT_EMAIL,
  SCHOOL_INQUIRY_URL,
} from "@/components/SchoolEducationPlan";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("No live calls allowed");
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

const render = (component: React.ReactElement) =>
  renderToStaticMarkup(component);
const page = (name: "education" | "pricing" | "features") =>
  render(React.createElement(BusinessSite, { page: name }));

describe("Education marketing and contact-only school plan", () => {
  it("renders a dedicated school page with one heading and all four classroom uses", () => {
    const html = page("education");
    expect((html.match(/<h1\b/g) || []).length).toBe(1);
    expect(html).toContain("Bring student research into school life.");
    for (const title of [
      "Inquiry projects and research clubs",
      "Evidence reading across subjects",
      "Structured peer review",
      "Two-person research partnerships",
    ])
      expect(html).toContain(title);
    expect(html).toContain("From a question to a stronger argument.");
    expect(html).toContain("Learning opportunity");
    expect(html).toContain("sky-butler-logo.png");
    expect(html).toContain("UI made by Colin Hui");
    expect(html).toContain('class="site-shell"');
    expect(fetch).not.toHaveBeenCalled();
  });

  it("links Education from shared public navigation and footer and marks its active destination", () => {
    const html = page("education");
    expect((html.match(/href="\/education"/g) || []).length).toBe(2);
    expect(html).toMatch(/href="\/education"[^>]*aria-current="page"/);
    expect(page("features")).toContain('href="/education"');
    expect(page("features")).not.toContain('aria-current="page"');
  });

  it("includes the school offer without altering the individual plan prices or allowances", () => {
    const html = page("pricing");
    for (const price of ["USD $3 / month", "USD $8 / month", "USD $18 / month"])
      expect(html).toContain(price);
    for (const allowance of [
      "30 publishing coins · 0 AI credits",
      "75 publishing coins · 100 AI credits",
      "150 publishing coins · 300 AI credits",
    ])
      expect(html).toContain(allowance);
    expect(html).toContain("School Education");
    expect(html).toContain("Pricing by email");
    expect(html).toContain("Email for pricing &amp; logistics");
    const individualGrid = html.match(
      /<section class="site-feature-stack site-pricing-list">([\s\S]*?)<\/section>/
    )![1];
    expect((individualGrid.match(/<article\b/g) || []).length).toBe(3);
    expect(individualGrid).not.toContain("School Education");
  });

  it("prefills the correct contact, subject and useful school logistics without sending email", () => {
    expect(SCHOOL_CONTACT_EMAIL).toBe("colinbearrr@icloud.com");
    const url = new URL(SCHOOL_INQUIRY_URL);
    expect(url.protocol).toBe("mailto:");
    expect(url.pathname).toBe(SCHOOL_CONTACT_EMAIL);
    expect(url.searchParams.get("subject")).toBe(
      "SKY Studio School Education plan inquiry"
    );
    const body = url.searchParams.get("body")!;
    for (const detail of [
      "pricing and logistics",
      "School / organisation",
      "student and educator numbers",
      "Student age range",
      "Preferred timeline",
      "Country / region",
    ])
      expect(body).toContain(detail);
    expect(url.searchParams.has("cc")).toBe(false);
    expect(url.searchParams.has("bcc")).toBe(false);
  });

  it.each(["public", "studio"] as const)(
    "keeps the %s school offer outside checkout and entitlement mechanics",
    variant => {
      const html = render(
        React.createElement(SchoolEducationPlan, { variant })
      );
      expect(html).toContain('href="mailto:colinbearrr@icloud.com?subject=');
      expect(html).toContain('href="/education"');
      expect(html).toContain("Pricing by email");
      expect(html).not.toContain("<button");
      expect(html).not.toContain("stripe");
      expect(html).not.toContain("/auth");
      expect(html).not.toMatch(/USD|\$|unlimited|automatically renew/i);
      expect(html).toContain("before any arrangement is agreed");
    }
  );

  it("preserves beta eligibility, public publishing and unverified optional Qwen boundaries", () => {
    const html = render(React.createElement(EducationPage));
    expect(html).toContain("13+ admission");
    expect(html).toContain("invite-based account");
    expect(html).toContain("not a private");
    expect(html).toContain("working Qwen-only service");
    expect(html).toContain("not configured or verified yet");
    expect(html).toContain("does not unlock AI");
    expect(html).toContain("not currently included");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("provides a visible contact fallback and school pricing navigation", () => {
    const html = render(React.createElement(EducationPage));
    expect(html).toContain("No email app?");
    expect(html).toContain('href="mailto:colinbearrr@icloud.com"');
    expect((html.match(/href="\/pricing"/g) || []).length).toBe(2);
  });

  it("registers Education in actual application routing, manifest and static build route copies", () => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../public/manus-routes.json", import.meta.url),
        "utf8"
      )
    );
    const build = readFileSync(
      new URL("../../../scripts/build-github-pages.mjs", import.meta.url),
      "utf8"
    );
    expect(app).toContain('path="/education"');
    expect(app).toContain('<BusinessSite page="education" />');
    expect(
      manifest.routes.filter((r: any) => r.path === "/education")
    ).toHaveLength(1);
    expect(build).toContain('"education",');
    const home = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");
    expect(home).toContain('<SchoolEducationPlan variant="studio" />');
  });
});
