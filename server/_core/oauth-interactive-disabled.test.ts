import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeOAuthState, OAUTH_STATE_COOKIE } from "@shared/const";

const mocks = vi.hoisted(() => ({
  exchangeCodeForToken: vi.fn(),
  getUserInfo: vi.fn(),
  createSessionToken: vi.fn(),
  upsertUser: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error("NETWORK_FORBIDDEN");
  }),
}));
vi.mock("../db", () => ({ upsertUser: mocks.upsertUser }));
vi.mock("./sdk", () => ({ sdk: mocks }));
import { registerOAuthRoutes } from "./oauth";

function callback() {
  const get = vi.fn();
  registerOAuthRoutes({ get } as any);
  expect(get).toHaveBeenCalledWith("/api/oauth/callback", expect.any(Function));
  return get.mock.calls[0][1];
}
function response() {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    cookie: vi.fn(),
    clearCookie: vi.fn(),
    redirect: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}
function request(query: Record<string, unknown> = {}) {
  return {
    query,
    headers: { cookie: `${OAUTH_STATE_COOKIE}=fixture-nonce` },
  } as any;
}
function expectNoProvisioning(res: ReturnType<typeof response>) {
  expect(mocks.exchangeCodeForToken).not.toHaveBeenCalled();
  expect(mocks.getUserInfo).not.toHaveBeenCalled();
  expect(mocks.upsertUser).not.toHaveBeenCalled();
  expect(mocks.createSessionToken).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(res.cookie).not.toHaveBeenCalled();
  expect(res.redirect).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("actual interactive OAuth callback is disabled for email-only admission", () => {
  it("blocks a valid callback before exchange and preserves a duplicate-email account marker", async () => {
    const existingEmailAccount = {
      id: 17,
      openId: "email:existing",
      email: "student@example.invalid",
      loginMethod: "email",
      name: "Existing student",
      role: "user",
      passwordHash: "existing-hash",
      sessionVersion: 4,
      betaInviteId: 9,
      aiCredits: 3,
      marker: "email-account-unchanged",
    };
    const before = { ...existingEmailAccount };
    mocks.exchangeCodeForToken.mockResolvedValue({
      accessToken: "fixture-provider-token",
    });
    mocks.getUserInfo.mockResolvedValue({
      openId: "provider:different-open-id",
      email: existingEmailAccount.email,
      name: "Provider name",
      loginMethod: "google",
      platform: "google",
    });
    // Model the legacy unique-email upsert collision without any database connection.
    mocks.upsertUser.mockImplementation(async incoming => {
      if (incoming.email === existingEmailAccount.email)
        Object.assign(existingEmailAccount, incoming, {
          marker: "duplicate-email-was-upserted",
        });
    });
    mocks.createSessionToken.mockResolvedValue("fixture-session");
    const res = response();
    await callback()(
      request({
        code: "fixture-code",
        state: encodeOAuthState({
          nonce: "fixture-nonce",
          redirectUri: "https://app.example.invalid/",
        }),
      }),
      res
    );
    expect(existingEmailAccount).toEqual(before);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "EMAIL_LOGIN_REQUIRED" });
    expectNoProvisioning(res);
  });

  it.each([
    {},
    { code: "fixture-code" },
    { state: "forged-state" },
    { code: ["fixture-code"], state: "forged-state" },
    { code: "fixture-code", state: "forged-state" },
  ])(
    "denies malformed or stale callbacks without touching providers or account storage: %j",
    async query => {
      const res = response();
      await callback()(request(query), res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({ error: "EMAIL_LOGIN_REQUIRED" });
      expectNoProvisioning(res);
    }
  );
});
