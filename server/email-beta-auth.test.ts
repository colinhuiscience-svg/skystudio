import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scryptSync } from "node:crypto";

const mocks = vi.hoisted(() => ({
  getUserByEmail: vi.fn(),
  createEmailUser: vi.fn(),
  createEmailUserWithInvite: vi.fn(),
  markEmailVerifiedWithoutToken: vi.fn(),
  createEmailVerificationToken: vi.fn(),
  getActiveEmailVerificationToken: vi.fn(),
  markEmailVerified: vi.fn(),
  touchEmailLogin: vi.fn(),
  createPasswordResetToken: vi.fn(),
  getActivePasswordResetToken: vi.fn(),
  consumePasswordResetToken: vi.fn(),
  safeSelfUser: vi.fn((user: any) => ({
    id: user.id,
    email: user.email,
    aiCredits: user.aiCredits,
  })),
  getPhase: vi.fn(),
  redeemBetaCode: vi.fn(),
  validateBetaCodeForUser: vi.fn(),
  validateUnusedBetaCode: vi.fn(),
  createSessionToken: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("./db", () => mocks);
vi.mock("./beta", () => ({
  ...mocks,
  hashBetaCode: (code: string) =>
    code.trim().toUpperCase() === "TEST-INVITE" ? "fixture-hash" : "other-hash",
}));
vi.mock("./_core/sdk", () => ({ sdk: mocks }));
import {
  signupWithEmail,
  resendVerificationEmail,
  loginWithEmail,
  requestPasswordReset,
  resetPassword,
} from "./emailAuth";

let requestNumber = 0;
let testClock = Date.now();
function req(ip?: string) {
  return {
    ip: "untrusted-forwarded",
    path: "/api/trpc",
    socket: { remoteAddress: ip ?? `test-peer-${++requestNumber}` },
    headers: {
      origin: "https://attacker.invalid",
      host: "attacker.invalid",
      "x-forwarded-host": "attacker.invalid",
      "x-forwarded-for": "spoofed",
    },
  } as any;
}
const signup = (email = "student@example.test", betaCode?: string) => ({
  email,
  password: "correct horse battery",
  name: "Student",
  ageConfirmed: true as const,
  termsAccepted: true as const,
  betaCode,
});
const passwordHash = `scrypt$fixture-salt$${scryptSync("correct horse battery", "fixture-salt", 64).toString("hex")}`;
const account = {
  id: 17,
  openId: "email:fixture",
  loginMethod: "email",
  email: "student@example.test",
  name: "Student",
  passwordHash,
  emailVerifiedAt: new Date(),
  betaInviteId: 4,
  sessionVersion: 2,
  aiCredits: 3,
  focus: null,
  coins: 10,
  premium: true,
  planTier: "supernova",
};

beforeEach(() => {
  vi.clearAllMocks();
  testClock += 16 * 60 * 1000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(testClock);
  vi.stubEnv("RESEND_API_KEY", "test-only-key");
  vi.stubEnv("RESEND_FROM_EMAIL", "SKY Studio <mail@example.test>");
  vi.stubEnv("SKY_PUBLIC_ORIGIN", "https://trusted.example.test");
  vi.stubEnv("SKY_EMAIL_VERIFICATION_REQUIRED", "false");
  mocks.getUserByEmail.mockResolvedValue(undefined);
  mocks.createEmailUser.mockResolvedValue(17);
  mocks.createEmailUserWithInvite.mockResolvedValue(17);
  mocks.getPhase.mockResolvedValue("public");
  mocks.fetch.mockResolvedValue({ ok: true, status: 200 });
  mocks.createSessionToken.mockResolvedValue("fixture-session");
  mocks.touchEmailLogin.mockResolvedValue(account);
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("new email accounts always require real verification", () => {
  it("atomically creates an invited account but still sends verification without auto-verifying", async () => {
    mocks.getPhase.mockResolvedValue("beta");
    const result = await signupWithEmail(
      req(),
      signup(" STUDENT@example.test ", "TEST-INVITE")
    );
    expect(mocks.createEmailUserWithInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "student@example.test",
        ageConfirmedAt: expect.any(Date),
        termsAcceptedAt: expect.any(Date),
      }),
      "fixture-hash"
    );
    expect(mocks.createEmailUser).not.toHaveBeenCalled();
    expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
    expect(mocks.markEmailVerifiedWithoutToken).not.toHaveBeenCalled();
    expect(mocks.createEmailVerificationToken).toHaveBeenCalledWith(
      17,
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.any(Date)
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      email: "student@example.test",
      beta: true,
      verificationRequired: true,
      emailSent: true,
    });
  });
  it("retains a pending account when email fails, never silently verifies, and permits resend", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("private provider details"));
    const result = await signupWithEmail(req(), signup());
    expect(result).toMatchObject({
      verificationRequired: true,
      emailSent: false,
    });
    expect(JSON.stringify(result)).not.toContain("private provider");
    expect(mocks.markEmailVerifiedWithoutToken).not.toHaveBeenCalled();
    mocks.getUserByEmail.mockResolvedValue({
      ...account,
      emailVerifiedAt: null,
    });
    await expect(
      resendVerificationEmail(req(), account.email)
    ).resolves.toEqual({ sent: true });
    expect(mocks.createEmailVerificationToken).toHaveBeenCalledTimes(2);
  });
  it.each(["RESEND_API_KEY", "RESEND_FROM_EMAIL"])(
    "rejects missing %s before creating an account",
    async key => {
      vi.stubEnv(key, "");
      await expect(signupWithEmail(req(), signup())).rejects.toThrow(
        "EMAIL_SERVICE_UNAVAILABLE"
      );
      expect(mocks.createEmailUser).not.toHaveBeenCalled();
      expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
    }
  );
  it("rejects malformed sender configuration before creating an account", async () => {
    vi.stubEnv("RESEND_FROM_EMAIL", "not an address\nBcc: other@example.test");
    await expect(signupWithEmail(req(), signup())).rejects.toThrow(
      "EMAIL_SERVICE_UNAVAILABLE"
    );
    expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
  });
  it("uses the explicitly configured trusted link origin, ignoring all request host/origin headers", async () => {
    await signupWithEmail(req(), signup());
    const body = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(body.html).toContain(
      "https://trusted.example.test/verify-email?token="
    );
    expect(body.html).not.toContain("attacker.invalid");
    expect(mocks.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
  it("rejects an arbitrary request origin and forwarded host when no explicit public origin exists", async () => {
    vi.stubEnv("SKY_PUBLIC_ORIGIN", "");
    vi.stubEnv("SKY_ALLOWED_ORIGINS", "");
    await expect(signupWithEmail(req(), signup())).rejects.toThrow(
      "EMAIL_SERVICE_UNAVAILABLE"
    );
    expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
  });
  it("accepts only an exact configured allowed origin for token links", async () => {
    vi.stubEnv("SKY_PUBLIC_ORIGIN", "");
    vi.stubEnv("SKY_ALLOWED_ORIGINS", "https://allowed.example.test");
    const request = req();
    request.headers.origin = "https://allowed.example.test";
    await signupWithEmail(request, signup());
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).html).toContain(
      "https://allowed.example.test/verify-email?token="
    );
  });
  it("does not leak SQL/provider details from a failed atomic account create", async () => {
    mocks.createEmailUserWithInvite.mockRejectedValueOnce(
      new Error("SQL insert contained private credential material")
    );
    await expect(signupWithEmail(req(), signup())).rejects.toThrow(
      "ACCOUNT_CREATE_FAILED"
    );
  });
  it("acknowledges the unique-email race generically without creating extra tokens", async () => {
    mocks.createEmailUserWithInvite.mockRejectedValueOnce(
      Object.assign(
        new Error("SQL duplicate contained private credential material"),
        { code: "ER_DUP_ENTRY" }
      )
    );
    await expect(signupWithEmail(req(), signup())).resolves.toEqual({
      email: "student@example.test", beta: false, verificationRequired: true, emailSent: true,
    });
    expect(mocks.createEmailVerificationToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
  });
  it("bounds a stuck verification request and leaves the account pending", async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(testClock);
    mocks.fetch.mockImplementation(() => new Promise(() => {}));
    const pending = signupWithEmail(req(), signup());
    // Password hashing uses the thread pool, so wait until the bounded mail operation starts.
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalled(), {
      interval: 5,
    });
    await vi.advanceTimersByTimeAsync(15_001);
    expect(await pending).toMatchObject({
      verificationRequired: true,
      emailSent: false,
    });
    expect(mocks.markEmailVerifiedWithoutToken).not.toHaveBeenCalled();
  });
  it("preserves existing verified accounts rather than rewriting them", async () => {
    mocks.getUserByEmail.mockResolvedValue(account);
    await expect(signupWithEmail(req(), signup())).resolves.toEqual({
      email: "student@example.test", beta: false, verificationRequired: true, emailSent: true,
    });
    expect(mocks.createEmailVerificationToken).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
    expect(mocks.markEmailVerifiedWithoutToken).not.toHaveBeenCalled();
    expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
  });
  it("does not bind an optional beta code during public signup", async () => {
    const result = await signupWithEmail(
      req(),
      signup(undefined, "TEST-INVITE")
    );
    expect(mocks.createEmailUserWithInvite.mock.calls[0][1]).toBeUndefined();
    expect(result).toMatchObject({ beta: false, verificationRequired: true });
  });
});

describe("login and recovery protections", () => {
  it("uses a seven-day email session with the existing cookie contract and a safe user projection", async () => {
    mocks.getUserByEmail.mockResolvedValue(account);
    const res = { cookie: vi.fn() } as any;
    const result = await loginWithEmail(req(), res, {
      email: account.email,
      password: "correct horse battery",
    });
    expect(mocks.createSessionToken).toHaveBeenCalledWith(
      account.openId,
      expect.objectContaining({ expiresInMs: 604800000, sessionVersion: 2 })
    );
    expect(res.cookie).toHaveBeenCalledWith(
      "webdev_app_session",
      "fixture-session",
      expect.objectContaining({ maxAge: 604800000, httpOnly: true })
    );
    expect(mocks.safeSelfUser).toHaveBeenCalled();
    expect(result).not.toHaveProperty("passwordHash");
    expect(result).not.toHaveProperty("sessionVersion");
  });
  it("rejects pending and retired accounts before issuing sessions", async () => {
    for (const patch of [{ emailVerifiedAt: null }, { passwordHash: null }]) {
      mocks.getUserByEmail.mockResolvedValue({ ...account, ...patch });
      await expect(
        loginWithEmail(req(), { cookie: vi.fn() } as any, {
          email: account.email,
          password: "correct horse battery",
        })
      ).rejects.toThrow();
    }
    expect(mocks.createSessionToken).not.toHaveBeenCalled();
  });
  it("validates a returning beta binding without regranting credits", async () => {
    mocks.getPhase.mockResolvedValue("beta");
    mocks.getUserByEmail.mockResolvedValue(account);
    await loginWithEmail(req(), { cookie: vi.fn() } as any, {
      email: account.email,
      password: "correct horse battery",
      betaCode: "TEST-INVITE",
    });
    expect(mocks.validateBetaCodeForUser).toHaveBeenCalledWith(
      17,
      "TEST-INVITE"
    );
    expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
  });
  it.each(["signup", "login"])(
    "throttles %s by normalized email independently of peer IP",
    async operation => {
      const email = `${operation}-throttle-${++requestNumber}@example.test`;
      mocks.getUserByEmail.mockResolvedValue(
        operation === "signup" ? account : undefined
      );
      for (let i = 0; i < 12; i++) {
        const normalizedVariant = i % 2 ? email.toUpperCase() : ` ${email} `;
        const pending =
          operation === "signup"
            ? signupWithEmail(req(), signup(normalizedVariant))
            : loginWithEmail(req(), { cookie: vi.fn() } as any, {
                email: normalizedVariant,
                password: "valid password",
              });
        if (operation === "signup") {
          await expect(pending).resolves.toMatchObject({
            beta: false, verificationRequired: true, emailSent: true,
          });
          expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
          expect(mocks.createEmailVerificationToken).not.toHaveBeenCalled();
          expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
        } else {
          await expect(pending).rejects.toThrow("INVALID_CREDENTIALS");
        }
      }
      const pending =
        operation === "signup"
          ? signupWithEmail(req(), signup(email))
          : loginWithEmail(req(), { cookie: vi.fn() } as any, {
              email,
              password: "valid password",
            });
      await expect(pending).rejects.toThrow("AUTH_RATE_LIMITED");
    }
  );
  it.each(["signup", "login"])(
    "throttles %s by the transport peer independently of email",
    async operation => {
      const peer = `${operation}-peer-${++requestNumber}`;
      mocks.getUserByEmail.mockResolvedValue(
        operation === "signup" ? account : undefined
      );
      for (let i = 0; i < 12; i++) {
        const email = `${operation}-peer-${i}@example.test`;
        const pending =
          operation === "signup"
            ? signupWithEmail(req(peer), signup(email))
            : loginWithEmail(req(peer), { cookie: vi.fn() } as any, {
                email,
                password: "valid password",
              });
        if (operation === "signup") {
          await expect(pending).resolves.toMatchObject({
            beta: false, verificationRequired: true, emailSent: true,
          });
          expect(mocks.createEmailUserWithInvite).not.toHaveBeenCalled();
          expect(mocks.createEmailVerificationToken).not.toHaveBeenCalled();
          expect(mocks.redeemBetaCode).not.toHaveBeenCalled();
        } else {
          await expect(pending).rejects.toThrow("INVALID_CREDENTIALS");
        }
      }
      const pending =
        operation === "signup"
          ? signupWithEmail(req(peer), signup("final@example.test"))
          : loginWithEmail(req(peer), { cookie: vi.fn() } as any, {
              email: "final@example.test",
              password: "valid password",
            });
      await expect(pending).rejects.toThrow("AUTH_RATE_LIMITED");
    }
  );
  it.each(["resend", "reset"])(
    "throttles %s by normalized email across different peer IPs",
    async operation => {
      const email = `${operation}-${++requestNumber}@example.test`;
      const fn =
        operation === "resend" ? resendVerificationEmail : requestPasswordReset;
      for (let i = 0; i < 12; i++)
        await fn(req(), i % 2 ? email.toUpperCase() : ` ${email} `);
      await expect(fn(req(), email)).rejects.toThrow("AUTH_RATE_LIMITED");
    }
  );
  it("throttles resend by the peer socket despite spoofed forwarded IPs and changing email", async () => {
    const peer = `resend-peer-${++requestNumber}`;
    for (let i = 0; i < 12; i++)
      await resendVerificationEmail(req(peer), `unknown-${i}@example.test`);
    await expect(
      resendVerificationEmail(req(peer), "another@example.test")
    ).rejects.toThrow("AUTH_RATE_LIMITED");
  });
  it("throttles password reset token consumption before database lookup", async () => {
    const request = req();
    mocks.getActivePasswordResetToken.mockResolvedValue(undefined);
    for (let i = 0; i < 12; i++)
      await expect(
        resetPassword("fixture-token", "valid password", request)
      ).rejects.toThrow("PASSWORD_RESET_LINK_EXPIRED");
    await expect(
      resetPassword("fixture-token", "valid password", request)
    ).rejects.toThrow("AUTH_RATE_LIMITED");
    expect(mocks.getActivePasswordResetToken).toHaveBeenCalledTimes(12);
  });
  it("uses a trusted origin and bounded fetch for reset without exposing provider failures", async () => {
    mocks.getUserByEmail.mockResolvedValue(account);
    mocks.fetch.mockRejectedValue(new Error("private reset error"));
    await expect(requestPasswordReset(req(), account.email)).resolves.toEqual({
      sent: true,
    });
    const request = mocks.fetch.mock.calls[0][1];
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(request.body).html).toContain(
      "https://trusted.example.test/auth?reset="
    );
    expect(JSON.parse(request.body).html).not.toContain("attacker.invalid");
  });
});
