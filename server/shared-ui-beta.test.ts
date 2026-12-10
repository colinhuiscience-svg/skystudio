import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import Auth, {
  authErrorMessage,
  signupVerificationMessage,
  validateResetPassword,
  withoutResetToken,
} from "../client/src/pages/Auth";
import TeamsView, {
  formatTeamError,
  getTeamSendGate,
} from "../client/src/pages/Teams";

const fixtures = vi.hoisted(() => ({
  consent: { allConsented: true, memberCount: 2, consentingCount: 2 },
  consentError: "",
  messagesError: "",
  messageContent: "Our saved joint question",
  credits: 5,
}));

vi.mock("@/lib/trpc", () => {
  const query = (data: unknown, error = "") => ({
    data,
    isLoading: false,
    isFetching: false,
    isError: Boolean(error),
    error: error ? { message: error } : null,
    refetch: vi.fn(),
  });
  const mutation = () => ({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
  });
  return {
    trpc: {
      auth: {
        login: { useMutation: mutation },
        signup: { useMutation: mutation },
        resendVerification: { useMutation: mutation },
        requestPasswordReset: { useMutation: mutation },
        resetPassword: { useMutation: mutation },
        me: { useQuery: () => query(null) },
      },
      beta: { phase: { useQuery: () => query("beta") } },
      moderation: {
        report: { useMutation: mutation },
        block: { useMutation: mutation },
      },
      concierge: { preview: { useMutation: mutation } },
      profile: {
        me: {
          useQuery: () =>
            query({
              aiCredits: fixtures.credits,
              planTier: "nebula",
              premium: true,
              aiProcessingConsent: true,
              emailVerifiedAt: new Date(),
            }),
        },
      },
      partnerships: {
        incoming: { useQuery: () => query([]) },
        sent: { useQuery: () => query([]) },
        cancel: { useMutation: mutation },
        usage: { useQuery: () => query({ active: 1, limit: 3 }) },
        accept: { useMutation: mutation },
        reject: { useMutation: mutation },
      },
      teams: {
        list: {
          useQuery: () =>
            query([
              {
                id: 7,
                name: "Two researchers",
                createdAt: new Date("2026-01-01"),
              },
            ]),
        },
        consent: {
          useQuery: () => query(fixtures.consent, fixtures.consentError),
        },
        messagesPage: {
          useInfiniteQuery: () => ({
            ...query(
              {
                pages: [
                  {
                    items: [
                      {
                        message: {
                          id: 1,
                          role: "user",
                          content: fixtures.messageContent,
                          createdAt: new Date("2026-01-01"),
                        },
                        user: {
                          id: 2,
                          name: "Student",
                          profileDecoration: null,
                          profileAccent: null,
                        },
                      },
                    ],
                    nextCursor: null,
                  },
                ],
                pageParams: [null],
              },
              fixtures.messagesError
            ),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        send: { useMutation: mutation },
        leave: { useMutation: mutation },
      },
      useUtils: () => ({
        teams: {
          list: { invalidate: vi.fn() },
          consent: { invalidate: vi.fn(), reset: vi.fn() },
          messages: { invalidate: vi.fn(), reset: vi.fn() },
          messagesPage: { invalidate: vi.fn(), reset: vi.fn() },
        },
        partnerships: {
          incoming: { invalidate: vi.fn() },
          sent: { invalidate: vi.fn() },
          usage: { invalidate: vi.fn() },
        },
        profile: { me: { invalidate: vi.fn() } },
        auth: { me: { invalidate: vi.fn() } },
      }),
    },
  };
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", {
    location: {
      search: "",
      hash: "",
      pathname: "/auth",
      href: "https://sky.example/auth",
    },
    history: { replaceState: vi.fn() },
  });
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  fixtures.consent = { allConsented: true, memberCount: 2, consentingCount: 2 };
  fixtures.consentError = "";
  fixtures.messagesError = "";
  fixtures.credits = 5;
});
afterEach(() => vi.unstubAllGlobals());

const source = (name: string) =>
  readFileSync(
    new URL(`../client/src/pages/${name}.tsx`, import.meta.url),
    "utf8"
  );
const renderTeams = (user: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(TeamsView, {
      user: {
        id: 1,
        premium: true,
        planTier: "nebula",
        aiCredits: 5,
        aiProcessingConsent: true,
        ...user,
      },
      showToast: vi.fn(),
    })
  );

describe("beta supporting UI regression contracts", () => {
  it("renders new and confirm password fields for reset-token mode", () => {
    window.location.search = "?reset=test-token-that-is-not-a-real-credential";
    const html = renderToStaticMarkup(createElement(Auth));
    expect(html).toContain("New password");
    expect(html).toContain("Confirm password");
    expect(html.match(/autocomplete="new-password"/gi)).toHaveLength(2);
    expect(html).not.toContain('id="login-email"');
    expect(html).not.toContain('id="beta-code"');
  });

  it("supports the public /auth#signup deep link", () => {
    window.location.hash = "#signup";
    const html = renderToStaticMarkup(createElement(Auth));
    expect(html).toContain('id="signup-name"');
    expect(html).toContain("Verify your email");
  });

  it("never claims an invite or failed email delivery makes signup ready to log in", () => {
    const auth = source("Auth");
    expect(auth).not.toContain("emailVerificationFallback");
    expect(auth).not.toContain("You can log in now.");
    expect(auth).toContain("emailSent");
    expect(auth).toContain("pendingVerification");
  });

  it("removes public model requests and prompt input while keeping an explanatory entry", () => {
    const auth = source("Auth");
    expect(auth).not.toContain("trpc.concierge.preview");
    expect(auth).not.toContain("submitConcierge");
    expect(auth).not.toContain("conciergeInput");
    expect(auth).toContain("/auth#signup");
    expect(auth).toContain("SKY0.1");
    expect(auth).toMatch(/not free or\s+unlimited/);
    expect(auth).toContain("auth-concierge-panel");
  });

  it("shows free membership without inventing Wisp AI credits", () => {
    const html = renderTeams({ premium: true, planTier: "wisp", aiCredits: 0 });
    expect(html).not.toContain("shared Concierge access begins with Wisp");
    expect(html).not.toContain("Wisp unlocks");
    expect(html).toContain("Wisp has no AI credits");
    expect(html).toContain("Nebula");
    expect(html).toMatch(/<textarea[^>]*disabled/);
  });

  it("gates sending on consent while retaining authorized saved history", () => {
    fixtures.consent = {
      allConsented: false,
      memberCount: 2,
      consentingCount: 1,
    };
    const html = renderTeams();
    expect(html).toContain("1/2");
    expect(html).toMatch(/<textarea[^>]*disabled/);
    expect(html).toContain(fixtures.messageContent);
    expect(html).toContain("consent");
  });

  it("fails closed and hides cached history after blocked team authorization", () => {
    fixtures.consentError = "NO_CONTACT_RESTRICTED";
    const html = renderTeams();
    expect(html).toContain("no-contact");
    expect(html).not.toContain(fixtures.messageContent);
    expect(html).toMatch(/<textarea[^>]*disabled/);
  });

  it("bounds and labels the shared prompt and avoids treating personal credits as a shared pool", () => {
    const html = renderTeams();
    expect(html).toMatch(/maxlength="4000"/i);
    expect(html).toContain("Your AI credits");
    expect(html).not.toContain("shared Concierge credits remain");
    expect(html).toContain("aria-describedby=");
  });

  it("validates reset password length, non-space content and confirmation before submission", () => {
    expect(validateResetPassword("short", "short").password).toMatch(
      /at least 8/
    );
    expect(validateResetPassword("        ", "        ").password).toMatch(
      /spaces only/
    );
    expect(
      validateResetPassword("x".repeat(129), "x".repeat(129)).password
    ).toMatch(/128/);
    expect(validateResetPassword("eight888", "different").confirmPassword).toBe(
      "Passwords do not match."
    );
    expect(validateResetPassword("two words", "two words")).toEqual({});
    expect(validateResetPassword("x".repeat(128), "x".repeat(128))).toEqual({});
  });

  it("removes only the consumed reset token from the URL", () => {
    expect(
      withoutResetToken(
        "https://sky.example/auth?reset=disposable-fixture&return=dashboard#login"
      )
    ).toBe("/auth?return=dashboard#login");
    expect(source("Auth")).toContain("withoutResetToken(window.location.href)");
  });

  it("keeps email-delivery success and failure pending verification for ordinary and beta accounts", () => {
    for (const beta of [false, true]) {
      expect(signupVerificationMessage({ emailSent: true, beta })).toMatch(
        /verification link/
      );
      expect(signupVerificationMessage({ emailSent: false, beta })).toMatch(
        /pending email verification/
      );
      expect(signupVerificationMessage({ emailSent: false, beta })).toMatch(
        /Resend verification email/
      );
    }
    expect(signupVerificationMessage({ beta: true })).toMatch(
      /pending email verification/
    );
  });

  it("maps rate, delivery, trusted-origin and consumed-token errors without exposing server internals", () => {
    expect(authErrorMessage("AUTH_RATE_LIMITED")).toMatch(/Wait/);
    expect(authErrorMessage("EMAIL_DELIVERY_UNAVAILABLE")).toMatch(
      /requires verification/
    );
    expect(authErrorMessage("EMAIL_ORIGIN_UNCONFIGURED")).toMatch(
      /email-link setup/
    );
    expect(authErrorMessage("RESET_LINK_INVALID")).toMatch(/Request a new one/);
    expect(
      authErrorMessage("internal provider URL / token / stack detail")
    ).not.toContain("stack detail");
    expect(formatTeamError("TEAM_CONCIERGE_PLAN_REQUIRED")).toMatch(
      /Wisp has no AI credits/
    );
    expect(
      formatTeamError("CONCIERGE_PROVIDER_ERROR:private provider detail")
    ).not.toContain("private provider detail");
  });

  it("identifies the signup email service outage without exposing internal details", () => {
    for (const error of [
      "EMAIL_SERVICE_UNAVAILABLE",
      "TRPCClientError: EMAIL_SERVICE_UNAVAILABLE",
    ]) {
      const message = authErrorMessage(error);
      expect(message).toMatch(/verification email service/i);
      expect(message).toMatch(/email verification/i);
      expect(message).not.toContain("EMAIL_SERVICE_UNAVAILABLE");
    }
    expect(authErrorMessage("DATABASE_UNAVAILABLE")).toBe(
      "Account access is temporarily unavailable. Please try again later."
    );
  });

  it("enforces sender allowance, exact two-person consent, credits and fail-closed status", () => {
    const base = {
      user: {
        premium: true,
        planTier: "nebula",
        aiProcessingConsent: true,
        aiCreditsResetAt: new Date("2099-01-01"),
      },
      credits: 1,
      consent: { allConsented: true, memberCount: 2, consentingCount: 2 },
    };
    expect(getTeamSendGate(base).canSend).toBe(true);
    expect(getTeamSendGate({ ...base, credits: 0 }).canSend).toBe(false);
    expect(getTeamSendGate({ ...base, credits: null }).canSend).toBe(false);
    expect(getTeamSendGate({ ...base, consent: undefined }).canSend).toBe(
      false
    );
    expect(getTeamSendGate({ ...base, consentLoading: true }).canSend).toBe(
      false
    );
    expect(
      getTeamSendGate({
        ...base,
        user: { ...base.user, aiProcessingConsent: false },
      }).canSend
    ).toBe(false);
    expect(
      getTeamSendGate({
        ...base,
        consent: { allConsented: true, memberCount: 1, consentingCount: 1 },
      }).canSend
    ).toBe(false);
    expect(
      getTeamSendGate({ ...base, user: { ...base.user, planTier: "wisp" } })
        .canSend
    ).toBe(false);
    expect(
      getTeamSendGate({
        ...base,
        user: { ...base.user, premium: false, planTier: "free" },
      }).canSend
    ).toBe(false);
    expect(
      getTeamSendGate({
        ...base,
        user: {
          ...base.user,
          premium: false,
          planTier: "free",
          betaInviteId: 9,
        },
      }).canSend
    ).toBe(true);
    expect(
      getTeamSendGate({ ...base, error: "TEAM_CONTACT_BLOCKED" }).canSend
    ).toBe(false);
  });

  it("hides cached messages on membership denial but retains them for recoverable transport errors", () => {
    fixtures.messagesError = "TEAM_FORBIDDEN";
    expect(renderTeams()).not.toContain(fixtures.messageContent);
    fixtures.messagesError = "TEAM_ACCESS_DENIED";
    expect(renderTeams()).not.toContain(fixtures.messageContent);
    fixtures.messagesError = "temporary transport failure";
    expect(renderTeams()).toContain(fixtures.messageContent);
  });

  it("keeps dialog autofocus and trapping delegated to Radix", () => {
    const dialog = readFileSync(
      new URL("../client/src/components/BetaDialog.tsx", import.meta.url),
      "utf8"
    );
    expect(dialog).toMatch(/<Dialog\s+open\s+modal/);
    expect(dialog).toContain("DialogPrimitive.Content");
    expect(dialog).toContain('className="sky-modal sky-studio-dialog"');
    expect(dialog).toContain(
      'className="sky-modal-backdrop sky-studio-dialog-backdrop"'
    );
    expect(dialog).toContain("DialogTitle");
    expect(dialog).not.toContain("onOpenAutoFocus=");
    expect(dialog).not.toContain("onCloseAutoFocus=");
    expect(dialog).not.toContain("onFocusOutside=");
    expect(dialog).toContain("opener.focus({ preventScroll: true })");
  });
});
