import { afterEach, describe, expect, it, vi } from "vitest";
import { isTrustedOrigin, resolveEmailOrigin } from "./trustedOrigins";
afterEach(() => vi.unstubAllEnvs());
describe("trusted SKY email origins", () => {
  it("never builds token links from a supplied Host or forwarded host", () => {
    vi.stubEnv("SKY_PUBLIC_ORIGIN", "");
    vi.stubEnv("SKY_ALLOWED_ORIGINS", "");
    expect(() =>
      resolveEmailOrigin({
        headers: {
          host: "evil.example",
          "x-forwarded-host": "sky-studio.manus.space.evil.example",
          origin: "https://evil.example",
        },
      } as never)
    ).toThrow("EMAIL_ORIGIN_UNCONFIGURED");
    expect(isTrustedOrigin("https://sky-studio.manus.space.evil.example")).toBe(
      false
    );
  });
  it("uses a configured canonical origin even if a request has no browser Origin", () => {
    vi.stubEnv("SKY_PUBLIC_ORIGIN", "https://sky.example");
    expect(resolveEmailOrigin({ headers: {} } as never)).toBe(
      "https://sky.example"
    );
  });
  it("rejects credentials and path/query payloads in origins", () => {
    expect(isTrustedOrigin("https://user@sky-studio.manus.space")).toBe(false);
    expect(isTrustedOrigin("https://sky-studio.manus.space/evil?token=x")).toBe(
      false
    );
  });
});
