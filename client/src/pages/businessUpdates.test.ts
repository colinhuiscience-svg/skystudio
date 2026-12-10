import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BusinessSite from "./BusinessSite";

describe("public beta build notes", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("location", { pathname: "/updates", search: "", hash: "" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("renders every version and the recent beta updates", () => {
    const html = renderToStaticMarkup(
      createElement(BusinessSite, { page: "updates" })
    );
    for (let version = 1; version <= 14; version += 1) {
      expect(html).toContain(`V${version}`);
    }
    expect(html).toContain("Drafts and publication are more recoverable");
    expect(html).toContain("Review, privacy and account controls");
    expect(html).toContain("Consent stays central to the Concierge");
    expect(html).toContain("The beta remains 13+");
    expect(html).toContain("Article reactions add lightweight support");
    expect(html).toContain("never grant coins");
    expect(html).toContain("longer-term goal subject to legal review");
    expect(html).toContain("has not yet been verified");
  });

  it("keeps the About development timeline in sync with the update log", () => {
    const html = renderToStaticMarkup(
      createElement(BusinessSite, { page: "about" })
    );
    expect(html).toContain("Development timeline.");
    expect(html).toContain("V14");
    expect(html).toContain("The beta remains 13+");
  });
});
