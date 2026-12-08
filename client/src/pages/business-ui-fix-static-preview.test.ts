import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const f = vi.hoisted(() => ({
  auth: vi.fn(),
  status: vi.fn(),
  mutate: vi.fn(),
  cachedAuth: undefined as any,
  cachedStatus: undefined as any,
}));
vi.mock("wouter", () => ({
  Link: ({ children, href, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/staticPreview", () => ({ IS_STATIC_PREVIEW: true }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    auth: {
      me: {
        useQuery: (_input: any, options: any) => {
          f.auth(options);
          return { data: f.cachedAuth };
        },
      },
    },
    testers: {
      status: {
        useQuery: (_input: any, options: any) => {
          f.status(options);
          return { data: f.cachedStatus };
        },
      },
      register: { useMutation: () => ({ isPending: false, mutate: f.mutate }) },
    },
  },
}));
import BusinessSite from "./BusinessSite.tsx";
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubEnv("DATABASE_URL", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("No calls allowed");
    }),
  );
  vi.clearAllMocks();
  f.cachedAuth = undefined;
  f.cachedStatus = undefined;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const html = (page: any) =>
  renderToStaticMarkup(React.createElement(BusinessSite, { page }));
describe("business-ui-fix: static-preview safety and public controls", () => {
  it("beta registry never renders an account, invite or registration form and disables read queries", () => {
    const output = html("testers");
    expect(output).toContain(
      "cannot accept beta registrations, account credentials or invite codes",
    );
    expect(output).not.toContain("<form");
    expect(output).not.toContain("<input");
    expect(f.auth).toHaveBeenCalledWith({ enabled: false });
    expect(f.status).toHaveBeenCalledWith({ enabled: false });
    expect(f.mutate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("cached account and registry data cannot bypass static-preview limitations", () => {
    f.cachedAuth = { id: 1 };
    f.cachedStatus = {
      eligibility: { eligible: true },
      planTier: "supernova",
      registration: { status: "waitlist" },
    };
    const output = html("testers");
    expect(output).toContain("Registration and account sign-in are disabled");
    expect(output).not.toContain("Beta registration received");
    expect(output).not.toContain("<form");
    expect(output).not.toContain("<input");
    expect(f.auth).toHaveBeenCalledWith({ enabled: false });
    expect(f.status).toHaveBeenCalledWith({ enabled: false });
    expect(f.mutate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("home CTAs explicitly explain account and dashboard limitations", () => {
    const output = html("home");
    expect(output).toContain("Account access unavailable here");
    expect(output).toContain("About dashboard access");
    expect(output).toContain(
      "research dashboard and account access are unavailable on GitHub Pages",
    );
    expect(output).not.toContain("Create your workspace");
  });
  it("pricing choices explain unavailability without linking directly to checkout", () => {
    const output = html("pricing");
    expect(
      (output.match(/Account access unavailable here/g) || []).length,
    ).toBe(3);
    expect(output).not.toContain("stripe.com");
    expect(output).toContain("USD $18 / month");
  });
  it("Education and school pricing remain public, contact-only and independent of account services", () => {
    for (const page of ["education", "pricing"]) {
      const output = html(page);
      expect(output).toContain("School Education");
      expect(output).toContain('href="mailto:colinbearrr@icloud.com?subject=');
      expect(output).not.toContain("<form");
      expect(output).not.toContain("<input");
      expect(f.auth).not.toHaveBeenCalled();
      expect(f.status).not.toHaveBeenCalled();
      expect(f.mutate).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  });
  it("public event link remains the owner-selected Luma destination", () => {
    const output = html("events");
    expect(output).toContain('href="https://luma.com/pieg596q"');
    expect(output).toContain('rel="noopener noreferrer"');
    expect(output).toContain("disabled");
  });
  it("public about/update content preserves all V labels and the four portraits", () => {
    const about = html("about"),
      updates = html("updates");
    for (let version = 1; version <= 13; version++) {
      expect(about).toContain(`>V${version}<`);
      expect(updates).toContain(`>V${version}<`);
    }
    expect(
      (about.match(/Portrait placeholder for team member/g) || []).length,
    ).toBe(4);
  });
});
