import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getUserByOpenId: vi.fn(),
  upsertUser: vi.fn(),
  touchEmailLogin: vi.fn(),
  getPhase: vi.fn(),
}));
vi.mock("../server/db", () => mocks);
vi.mock("./beta", () => ({ getPhase: mocks.getPhase }));
vi.mock("./_core/env", () => ({
  ENV: {
    appId: "fixture-app",
    cookieSecret: "fixture-signing-only-not-production",
    oAuthServerUrl: "https://oauth.invalid",
  },
}));
import { sdk } from "./_core/sdk";
const user = {
  id: 1,
  openId: "email:fixture",
  loginMethod: "email",
  passwordHash: "fixture-hash",
  email: "student@example.test",
  emailVerifiedAt: new Date(),
  sessionVersion: 2,
  betaInviteId: 5,
};
const req = {
  headers: { cookie: "webdev_app_session=fixture" },
  path: "/api/trpc",
} as any;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  mocks.getDb.mockResolvedValue({ mockedAvailable: true });
  mocks.getUserByOpenId.mockResolvedValue(user);
  mocks.getPhase.mockResolvedValue("beta");
  vi.spyOn(sdk, "verifySession").mockResolvedValue({
    openId: user.openId,
    appId: "fixture-app",
    name: "Student",
    sessionVersion: 2,
  });
});
describe("email-only admission through shared SDK sessions", () => {
  it("keeps unavailable storage distinct from unknown or revoked identity", async () => {
    mocks.getDb.mockResolvedValue(null);
    await expect(sdk.authenticateRequest(req)).rejects.toThrow("AUTH_STORE_UNAVAILABLE");
    expect(mocks.getUserByOpenId).not.toHaveBeenCalled();
    expect(mocks.upsertUser).not.toHaveBeenCalled();
  });
  it.each([
    { passwordHash: null },
    { emailVerifiedAt: null },
    { email: null },
    { loginMethod: "google" },
  ])("rejects retired, unverified, or non-email identity %j", async patch => {
    mocks.getUserByOpenId.mockResolvedValue({ ...user, ...patch });
    await expect(sdk.authenticateRequest(req)).rejects.toThrow();
    expect(mocks.upsertUser).not.toHaveBeenCalled();
  });
  it("rejects absent session version for an email account", async () => {
    vi.mocked(sdk.verifySession).mockResolvedValue({
      openId: user.openId,
      appId: "fixture-app",
      name: "Student",
    });
    await expect(sdk.authenticateRequest(req)).rejects.toThrow(
      "Session revoked"
    );
  });
  it("rejects a revoked session version", async () => {
    vi.mocked(sdk.verifySession).mockResolvedValue({
      openId: user.openId,
      appId: "fixture-app",
      name: "Student",
      sessionVersion: 1,
    });
    await expect(sdk.authenticateRequest(req)).rejects.toThrow(
      "Session revoked"
    );
  });
  it("does not Manus auto-sync an unknown identity into a admitted tester", async () => {
    mocks.getUserByOpenId.mockResolvedValue(undefined);
    vi.mocked(sdk.verifySession).mockResolvedValue({
      openId: "manus:unknown",
      appId: "fixture-app",
      name: "Unknown",
    });
    const sync = vi
      .spyOn(sdk, "getUserInfoWithJwt")
      .mockResolvedValue({
        openId: "manus:unknown",
        name: "Unknown",
        email: "unknown@example.test",
      } as any);
    await expect(sdk.authenticateRequest(req)).rejects.toThrow();
    expect(sync).not.toHaveBeenCalled();
    expect(mocks.upsertUser).not.toHaveBeenCalled();
  });
  it("requires a beta binding in beta even with a signed verified email session", async () => {
    mocks.getUserByOpenId.mockResolvedValue({ ...user, betaInviteId: null });
    await expect(sdk.authenticateRequest(req)).rejects.toThrow(
      "BETA_CODE_REQUIRED"
    );
  });
  it("preserves old verified accounts and does not insert/upsert on authenticated reads", async () => {
    expect(await sdk.authenticateRequest(req)).toEqual(user);
    expect(mocks.upsertUser).not.toHaveBeenCalled();
  });
  it("permits a verified existing account in public phase without beta binding", async () => {
    mocks.getPhase.mockResolvedValue("public");
    mocks.getUserByOpenId.mockResolvedValue({ ...user, betaInviteId: null });
    await expect(sdk.authenticateRequest(req)).resolves.toMatchObject({
      id: 1,
    });
  });
  it("preserves project-signed scheduled callbacks with provider task identity", async () => {
    vi.mocked(sdk.verifySession).mockResolvedValue({
      openId: "cron_fixture",
      appId: "fixture-app",
      name: "Scheduled",
    });
    vi.spyOn(sdk, "getUserInfoWithJwt").mockResolvedValue({
      openId: "cron_fixture",
      name: "Scheduled",
      taskUid: "fixture-task",
    } as any);
    await expect(
      sdk.authenticateRequest({ ...req, path: "/api/scheduled/job" })
    ).resolves.toMatchObject({ isCron: true, taskUid: "fixture-task" });
    expect(mocks.getUserByOpenId).not.toHaveBeenCalled();
  });
});
