import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scryptSync } from "node:crypto";

const mocks = vi.hoisted(() => ({
  getUserByEmail: vi.fn(),
  getUserById: vi.fn(),
  touchEmailLogin: vi.fn(),
  safeSelfUser: vi.fn((u: any) => ({ id: u.id, email: u.email })),
  createSessionToken: vi.fn(),
  getPhase: vi.fn(),
  validateBetaCodeForUser: vi.fn(),
  redeemBetaCode: vi.fn(),
  scrypt: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error("NETWORK_FORBIDDEN");
  }),
}));
vi.mock("./db", () => mocks);
vi.mock("./_core/sdk", () => ({ sdk: mocks }));
vi.mock("./beta", () => mocks);
vi.mock("node:crypto", async importOriginal => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    scrypt: (...args: any[]) => {
      mocks.scrypt(...args.slice(0, -1));
      return (actual.scrypt as (...args: any[]) => unknown)(...args);
    },
  };
});
import { loginWithEmail } from "./emailAuth";

const password = " correct horse battery ";
const passwordHash = `scrypt$fixture-salt$${scryptSync(password, "fixture-salt", 64).toString("hex")}`;
const account = {
  id: 17,
  openId: "email:fixture",
  email: "student@example.invalid",
  name: "Student",
  loginMethod: "email",
  passwordHash,
  emailVerifiedAt: new Date(),
  sessionVersion: 4,
  betaInviteId: 9,
};
let peer = 0;
function req() {
  return {
    headers: {},
    socket: { remoteAddress: `credential-fixture-${++peer}` },
  } as any;
}
function res() {
  return { cookie: vi.fn() } as any;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPhase.mockResolvedValue("public");
  mocks.getUserByEmail.mockResolvedValue(account);
  mocks.touchEmailLogin.mockResolvedValue(account);
  mocks.createSessionToken.mockResolvedValue("fixture-session");
  mocks.safeSelfUser.mockImplementation((u: any) => ({
    id: u.id,
    email: u.email,
  }));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("equivalent scrypt work for email login credential failures", () => {
  it.each([
    ["absent", undefined],
    ["non-email with a password hash", { ...account, loginMethod: "google" }],
    [
      "non-email without a password hash",
      { ...account, loginMethod: "google", passwordHash: null },
    ],
    ["retired", { ...account, passwordHash: null, email: null }],
  ])(
    "does one real 64-byte scrypt verification for %s and denies generically",
    async (_name, user) => {
      mocks.getUserByEmail.mockResolvedValue(user);
      const response = res();
      await expect(
        loginWithEmail(req(), response, { email: account.email, password })
      ).rejects.toThrow("INVALID_CREDENTIALS");
      expect(mocks.scrypt).toHaveBeenCalledTimes(1);
      expect(mocks.scrypt).toHaveBeenCalledWith(
        password,
        expect.any(String),
        64
      );
      if (user?.passwordHash)
        expect(mocks.scrypt.mock.calls[0][1]).not.toBe("fixture-salt");
      expect(mocks.touchEmailLogin).not.toHaveBeenCalled();
      expect(mocks.createSessionToken).not.toHaveBeenCalled();
      expect(response.cookie).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it("uses exactly the same scrypt parameters for an existing account's incorrect password", async () => {
    await expect(
      loginWithEmail(req(), res(), {
        email: account.email,
        password: "incorrect",
      })
    ).rejects.toThrow("INVALID_CREDENTIALS");
    expect(mocks.scrypt).toHaveBeenCalledTimes(1);
    expect(mocks.scrypt).toHaveBeenCalledWith("incorrect", "fixture-salt", 64);
    expect(mocks.touchEmailLogin).not.toHaveBeenCalled();
  });

  it("preserves a legitimate email login including exact password whitespace and the seven-day session", async () => {
    const response = res();
    await expect(
      loginWithEmail(req(), response, {
        email: " STUDENT@example.invalid ",
        password,
      })
    ).resolves.toEqual({ id: 17, email: account.email });
    expect(mocks.scrypt).toHaveBeenCalledTimes(1);
    expect(mocks.scrypt).toHaveBeenCalledWith(password, "fixture-salt", 64);
    expect(mocks.getUserByEmail).toHaveBeenCalledWith(account.email);
    expect(mocks.createSessionToken).toHaveBeenCalledWith(
      account.openId,
      expect.objectContaining({ expiresInMs: 604800000, sessionVersion: 4 })
    );
    expect(response.cookie).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("still requires real verification after a correct password", async () => {
    mocks.getUserByEmail.mockResolvedValue({
      ...account,
      emailVerifiedAt: null,
    });
    await expect(
      loginWithEmail(req(), res(), { email: account.email, password })
    ).rejects.toThrow("EMAIL_NOT_VERIFIED");
    expect(mocks.scrypt).toHaveBeenCalledTimes(1);
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
  });

  it("preserves bound beta admission without redeeming or changing the invite", async () => {
    mocks.getPhase.mockResolvedValue("beta");
    await loginWithEmail(req(), res(), {
      email: account.email,
      password,
      betaCode: "FIXTURE-INVITE",
    });
    expect(mocks.validateBetaCodeForUser).toHaveBeenCalledWith(
      account.id,
      "FIXTURE-INVITE"
    );
    expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
  });
});
