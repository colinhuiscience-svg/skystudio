import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scryptSync } from "node:crypto";
import { COOKIE_NAME } from "@shared/const";

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  deleteAccount: vi.fn(),
  getPhase: vi.fn(),
  createSessionToken: vi.fn(),
  scrypt: vi.fn(),
  fetch: vi.fn(() => {
    throw new Error("NETWORK_FORBIDDEN");
  }),
}));
vi.mock("./db", () => ({
  ...mocks,
  ACTIVATION_EVENT_SOURCES: [
    "studio",
    "manual",
    "autosave",
    "onboarding",
    "paper_desk",
    "composer",
    "peer_feedback",
  ],
}));
vi.mock("./_core/sdk", () => ({ sdk: mocks }));
vi.mock("./beta", () => mocks);
vi.mock("./ai", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
vi.mock("./research", () => ({}));
vi.mock("./betaModeration", () => ({}));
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
import { appRouter } from "./routers";

const currentPassword = " current correct password ";
const passwordHash = `scrypt$closure-salt$${scryptSync(currentPassword, "closure-salt", 64).toString("hex")}`;
const account = {
  id: 17,
  openId: "email:closure-fixture",
  email: "closure@example.invalid",
  name: "Student",
  role: "user",
  loginMethod: "email",
  passwordHash,
  emailVerifiedAt: new Date(),
  sessionVersion: 4,
  betaInviteId: 9,
};
const confirmation = "DELETE MY ACCOUNT" as const;
let peer = 0;
let clock = Date.now();
function caller(
  user: any = { ...account },
  remoteAddress = `closure-fixture-${++peer}`
) {
  const clearCookie = vi.fn();
  const ctx = {
    user,
    req: { headers: {}, socket: { remoteAddress } } as any,
    res: { clearCookie } as any,
  };
  return { api: appRouter.createCaller(ctx), clearCookie };
}
function expectNoDeletion(clearCookie: ReturnType<typeof vi.fn>) {
  expect(mocks.deleteAccount).not.toHaveBeenCalled();
  expect(clearCookie).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.resetAllMocks();
  clock += 16 * 60 * 1000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  mocks.getUserById.mockImplementation(async () => ({ ...account }));
  mocks.getPhase.mockResolvedValue("public");
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("actual profile.delete requires fresh current-password confirmation", () => {
  it.each([undefined, "", "x".repeat(129)])(
    "rejects a missing, empty, or oversized current password before deletion",
    async password => {
      const { api, clearCookie } = caller();
      await expect(
        api.profile.delete({ confirmation, currentPassword: password } as any)
      ).rejects.toThrow();
      expectNoDeletion(clearCookie);
      expect(mocks.getUserById).not.toHaveBeenCalled();
    }
  );

  it("preserves the existing literal confirmation phrase", async () => {
    const { api, clearCookie } = caller();
    await expect(
      api.profile.delete({ confirmation: "DELETE" as any, currentPassword })
    ).rejects.toThrow();
    expectNoDeletion(clearCookie);
  });

  it("denies an anonymous caller even with the correct password", async () => {
    const { api, clearCookie } = caller(null);
    await expect(
      api.profile.delete({ confirmation, currentPassword })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expectNoDeletion(clearCookie);
  });

  it("denies an incorrect password before deleting or clearing cookies", async () => {
    const { api, clearCookie } = caller();
    await expect(
      api.profile.delete({
        confirmation,
        currentPassword: "incorrect password",
      })
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "INVALID_CREDENTIALS",
    });
    expect(mocks.scrypt).toHaveBeenCalledTimes(1);
    expectNoDeletion(clearCookie);
  });

  it.each([
    ["missing", undefined],
    ["retired", { ...account, passwordHash: null, email: null }],
    ["unverified", { ...account, emailVerifiedAt: null }],
    ["non-email", { ...account, loginMethod: "google" }],
    ["revoked", { ...account, sessionVersion: 5 }],
    ["different identity", { ...account, openId: "email:different" }],
  ])(
    "denies a freshly loaded %s identity before deletion",
    async (_name, row) => {
      mocks.getUserById.mockResolvedValue(row);
      const { api, clearCookie } = caller();
      await expect(
        api.profile.delete({ confirmation, currentPassword })
      ).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        message: "SESSION_REVOKED",
      });
      expectNoDeletion(clearCookie);
    }
  );

  it("verifies the fresh stored hash, not a stale request-context password hash", async () => {
    const otherHash = `scrypt$new-password-salt$${scryptSync("new current password", "new-password-salt", 64).toString("hex")}`;
    mocks.getUserById.mockResolvedValue({
      ...account,
      passwordHash: otherHash,
    });
    const { api, clearCookie } = caller();
    await expect(
      api.profile.delete({ confirmation, currentPassword })
    ).rejects.toMatchObject({ message: "INVALID_CREDENTIALS" });
    expectNoDeletion(clearCookie);
  });

  it.each([
    { sessionVersion: 5 },
    { emailVerifiedAt: null },
    { passwordHash: null },
    { loginMethod: "google" },
    { passwordHash: `scrypt$changed-salt$${"0".repeat(128)}` },
  ])(
    "rechecks account/session state after password verification: %j",
    async patch => {
      mocks.getUserById
        .mockResolvedValueOnce({ ...account })
        .mockResolvedValueOnce({ ...account, ...patch });
      const { api, clearCookie } = caller();
      await expect(
        api.profile.delete({ confirmation, currentPassword })
      ).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        message: "SESSION_REVOKED",
      });
      expect(mocks.scrypt).toHaveBeenCalledTimes(1);
      expect(mocks.getUserById).toHaveBeenCalledTimes(2);
      expectNoDeletion(clearCookie);
    }
  );

  it.each([1, 2])(
    "fails closed and sanitizes storage failure on fresh lookup %s",
    async failedLookup => {
      if (failedLookup === 2)
        mocks.getUserById.mockResolvedValueOnce({ ...account });
      mocks.getUserById.mockRejectedValueOnce(
        new Error("private SQL credential material")
      );
      const { api, clearCookie } = caller();
      await expect(
        api.profile.delete({ confirmation, currentPassword })
      ).rejects.toMatchObject({
        code: "SERVICE_UNAVAILABLE",
        message: "AUTH_SERVICE_UNAVAILABLE",
      });
      expectNoDeletion(clearCookie);
    }
  );

  it("deletes only after fresh hash verification and post-hash session recheck, preserving password whitespace", async () => {
    const order: string[] = [];
    mocks.getUserById.mockImplementation(async () => {
      order.push("lookup");
      return { ...account };
    });
    mocks.scrypt.mockImplementation(() => {
      order.push("password-check");
    });
    mocks.deleteAccount.mockImplementation(async () => {
      order.push("delete");
    });
    const { api, clearCookie } = caller();
    clearCookie.mockImplementation(() => {
      order.push("clear-cookie");
    });
    await expect(
      api.profile.delete({ confirmation, currentPassword })
    ).resolves.toEqual({ success: true });
    expect(order).toEqual([
      "lookup",
      "password-check",
      "lookup",
      "delete",
      "clear-cookie",
    ]);
    expect(mocks.scrypt).toHaveBeenCalledWith(
      currentPassword,
      "closure-salt",
      64
    );
    expect(mocks.deleteAccount).toHaveBeenCalledWith(
      account.id,
      account.sessionVersion
    );
    expect(clearCookie).toHaveBeenCalledWith(
      COOKIE_NAME,
      expect.objectContaining({ maxAge: -1, httpOnly: true, secure: true })
    );
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("does not clear cookies or report success if retirement persistence fails", async () => {
    mocks.deleteAccount.mockRejectedValueOnce(
      new Error("DATABASE_UNAVAILABLE")
    );
    const { api, clearCookie } = caller();
    await expect(
      api.profile.delete({ confirmation, currentPassword })
    ).rejects.toThrow("DATABASE_UNAVAILABLE");
    expect(mocks.getUserById).toHaveBeenCalledTimes(2);
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it("throttles password guesses before doing another database lookup", async () => {
    const remoteAddress = `closure-throttle-${++peer}`;
    const { api, clearCookie } = caller(undefined, remoteAddress);
    for (let i = 0; i < 12; i++)
      await expect(
        api.profile.delete({ confirmation, currentPassword: "incorrect" })
      ).rejects.toMatchObject({ message: "INVALID_CREDENTIALS" });
    await expect(
      api.profile.delete({ confirmation, currentPassword: "incorrect" })
    ).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: "AUTH_RATE_LIMITED",
    });
    expect(mocks.getUserById).toHaveBeenCalledTimes(12);
    expectNoDeletion(clearCookie);
  });
});

describe("retirement transaction revocation", () => {
  it("returns unauthorized if the proof is revoked under the database lock without clearing the cookie", async () => {
    mocks.deleteAccount.mockRejectedValueOnce(new Error("SESSION_REVOKED"));
    const { api, clearCookie } = caller();
    await expect(
      api.profile.delete({ confirmation, currentPassword })
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_REVOKED",
    });
    expect(mocks.deleteAccount).toHaveBeenCalledWith(
      account.id,
      account.sessionVersion
    );
    expect(clearCookie).not.toHaveBeenCalled();
  });
});
