import * as React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));

import BusinessSite from "../pages/BusinessSite";
import Status from "../pages/Status";
import Legal from "../pages/Legal";
import { getModelDisplayName, SKY_MODEL_DISPLAY_NAME } from "./modelBrand";

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Live requests are not allowed in model branding tests");
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

const publicPage = (
  page: "features" | "pricing" | "education" | "updates" | "about"
) => renderToStaticMarkup(React.createElement(BusinessSite, { page }));

const source = (name: string) =>
  readFileSync(new URL(`../pages/${name}.tsx`, import.meta.url), "utf8");

// A public display name must never become backend configuration or verification evidence.
describe("SKY0.1 display alias", () => {
  it.each(["Qwen3-8B", "qwen3-32b-instruct", "owner-guide-alias"])(
    "uses the public label rather than the configured identifier %s",
    model => {
      const providerStatus = {
        model,
        configured: true,
        modelIdentityVerified: false,
        reachability: "not_verified",
      };
      const before = { ...providerStatus };
      expect(getModelDisplayName(providerStatus.model)).toBe("SKY0.1");
      expect(providerStatus).toEqual(before);
    }
  );

  it.each([null, undefined, "", "   "])(
    "keeps missing model configuration explicit (%s)",
    model => expect(getModelDisplayName(model)).toBe("not configured")
  );

  it("does not expose an identifier through a visible model title", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        "strong",
        null,
        getModelDisplayName("Qwen3-8B-Instruct")
      )
    );
    expect(html).toBe("<strong>SKY0.1</strong>");
    expect(html).not.toContain("Qwen");
  });
});

describe("public product labels and unchanged safety boundaries", () => {
  it.each(["features", "pricing", "education"] as const)(
    "brands %s as SKY0.1 while keeping deployment unverified",
    page => {
      const html = publicPage(page).replace(/\s+/g, " ");
      expect(html).toContain(SKY_MODEL_DISPLAY_NAME);
      expect(html).toContain("not configured or verified yet");
      expect(html).not.toContain("Qwen-only endpoint");
      expect(html).not.toContain("working Qwen-only service");
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("retains credit and consent limits in public pricing", () => {
    const html = publicPage("pricing");
    expect(html).toContain(
      "when SKY0.1 is available and required consent is present"
    );
    expect(html).toContain("30 publishing coins · 0 AI credits");
    expect(html).toContain("75 publishing coins · 100 AI credits");
    expect(html).toContain("150 publishing coins · 300 AI credits");
    expect(html).toContain("not an availability or capacity promise");
  });

  it.each(["updates", "about"] as const)(
    "keeps technical provenance and verification limits in %s",
    page => {
      const html = publicPage(page);
      expect(html).toContain(
        "Optional SKY0.1 processing uses the configured model-only provider path."
      );
      expect(html).toContain("has not yet been verified");
      expect(html).toContain("separate verification before launch");
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("uses SKY0.1 on status without claiming that launch or provenance is verified", () => {
    const html = renderToStaticMarkup(React.createElement(Status));
    expect(html).toContain("when SKY0.1 is unavailable");
    expect(html).toContain("SKY0.1 reachability: not verified");
    expect(html).toContain("provenance: not verified");
    expect(html).toContain("No alternate model is used.");
    expect(html).toContain("External launch gates are not verified");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("relabels Auth and Home service names without changing consent or host-data disclosures", () => {
    const auth = source("Auth").replace(/\s+/g, " ");
    expect(auth).toContain("SKY0.1 Concierge, when configured");
    expect(auth).toContain(
      "SKY0.1 service is configured separately by the SKY owner."
    );
    expect(auth).toContain("Availability is not guaranteed.");
    expect(auth).toContain("Wisp has no AI credits.");
    expect(auth).not.toContain("Qwen Concierge");

    const home = source("Home").replace(/\s+/g, " ");
    expect(home).toContain(
      "you choose SKY0.1, your focus is sent only with AI consent"
    );
    expect(home).toContain("consent-based SKY0.1 review");
    expect(home).toContain(
      "SKY0.1 availability is separate from your credit balance."
    );
    expect(home).toContain("feedback to the configured SKY0.1 service");
    expect(home).toContain(
      "This does not establish the external AI host’s training or retention practices; those remain unverified."
    );
    expect(home).toContain('href="/legal/privacy"');
    expect(home).toContain('href="/legal/ai"');
    expect(home).toContain("Consent can be withdrawn here.");
  });

  it("retains host privacy and model provenance warnings under the public display alias", () => {
    expect(source("BusinessSite")).toContain("configured external AI host");
    expect(source("BusinessSite")).toContain(
      "A model alias is not proof of model provenance"
    );
    const html = renderToStaticMarkup(
      React.createElement(Legal, { section: "ai" })
    );
    expect(html).toContain(
      "self-hosted SKY0.1 endpoint with no alternate-model fallback"
    );
    expect(html).not.toContain("Qwen");
    expect(html).toContain(
      "endpoint and model are not configured or verified yet"
    );
    expect(html).toContain("model artifact and licence");
    expect(html).toContain(
      "SKY cannot guarantee the provider&#x27;s training policy"
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
