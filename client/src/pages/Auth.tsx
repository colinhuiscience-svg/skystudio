import {
  ArrowRight,
  CheckCircle2,
  Cloud,
  ConciergeBell,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { AuthField, SKY_LIMITS, validateAuthFields } from "@shared/validation";

const REMEMBERED_EMAIL_KEY = "sky.remembered-email";
type AuthMode = "login" | "signup" | "reset";
type FieldErrors = Partial<Record<AuthField | "name" | "betaCode", string>>;

export function authErrorMessage(message: string) {
  if (
    message.includes("AUTH_RATE_LIMITED") ||
    message.includes("TOO_MANY_REQUESTS")
  )
    return "Too many attempts. Wait a little before trying again.";
  if (
    message.includes("EMAIL_ALREADY_REGISTERED") ||
    message.includes("EMAIL_PENDING_VERIFICATION")
  )
    return "Check your inbox or resend verification below. If you already have a SKY Studio account, sign in or reset your password.";
  if (message.includes("EMAIL_NOT_VERIFIED"))
    return "Verify your email before signing in. Check your inbox or resend the SKY Studio link below.";
  if (message.includes("INVALID_CREDENTIALS"))
    return "The email or password is not correct.";
  if (message.includes("BETA_CODE_REQUIRED"))
    return "A beta invite code is required to enter SKY Studio while beta is active.";
  if (message.includes("BETA_CODE_INVALID_OR_USED"))
    return "That beta code is invalid, already used by another account, or does not belong to this account.";
  if (message.includes("BETA_CLOSED"))
    return "The beta access window has closed.";
  if (message.includes("EMAIL_ORIGIN_UNCONFIGURED"))
    return "Email links are not available yet. The SKY owner needs to finish email-link setup. Your account still requires verification.";
  if (message.includes("EMAIL_SERVICE_UNAVAILABLE"))
    return "The verification email service is temporarily unavailable. Please try again later or contact the SKY owner. New accounts still require email verification.";
  if (
    message.includes("EMAIL_DELIVERY_UNAVAILABLE") ||
    message.includes("RESEND_API_KEY") ||
    message.includes("Verification email failed") ||
    message.includes("EMAIL_SEND_FAILED")
  )
    return "Email delivery is temporarily unavailable. Your account still requires verification; try resending later. Contact the SKY owner if this continues.";
  if (
    message.includes("RESET") &&
    (message.includes("EXPIRED") ||
      message.includes("INVALID") ||
      message.includes("USED"))
  )
    return "That reset link is invalid, expired, or already used. Request a new one.";
  if (message.includes("VERIFICATION_LINK_EXPIRED"))
    return "That verification link is invalid or expired. Request a fresh verification email.";
  if (message.includes("UNAUTHORIZED") || message.includes("SESSION_EXPIRED"))
    return "Your session has expired. Sign in again to continue.";
  if (
    message.includes("DATABASE_UNAVAILABLE") ||
    message.includes("Database is not available") ||
    message.includes("SERVICE_UNAVAILABLE")
  )
    return "Account access is temporarily unavailable. Please try again later.";
  if (message.trim().startsWith("[")) {
    try {
      const issues = JSON.parse(message) as Array<{ path?: unknown }>;
      const paths = new Set(
        issues.flatMap(issue =>
          Array.isArray(issue.path) ? issue.path.map(String) : []
        )
      );
      if (paths.has("email") && paths.has("password"))
        return "Enter a valid email address and a password with at least 8 characters plus one non-space character.";
      if (paths.has("email")) return "Enter a valid email address.";
      if (paths.has("password"))
        return "Use a password with at least 8 characters and at least one non-space character.";
      if (paths.has("name"))
        return "Add a display name of 120 characters or fewer.";
      if (paths.has("betaCode"))
        return "Enter a valid beta invite code to continue.";
      return "Check your account details and try again.";
    } catch {
      return "Check your account details and try again.";
    }
  }
  // Provider details, token values and internal errors never become UI copy.
  return "Account access could not be completed. Please try again. Contact the SKY owner if this continues.";
}

export function validateResetPassword(
  password: string,
  confirmPassword: string
): FieldErrors {
  const errors: FieldErrors = {};
  if (!password.trim())
    errors.password = "Password cannot be blank or spaces only.";
  else if (password.length < 8)
    errors.password = "Use a password with at least 8 characters.";
  else if (password.length > SKY_LIMITS.password)
    errors.password = `Use a password of ${SKY_LIMITS.password} characters or fewer.`;
  if (password !== confirmPassword)
    errors.confirmPassword = "Passwords do not match.";
  return errors;
}

export function signupVerificationMessage(result: {
  emailSent?: boolean;
  beta?: boolean;
}) {
  const access = result.beta
    ? " If a beta account was created, it keeps free Supernova access during beta after verification; the account remains after beta."
    : "";
  return result.emailSent === true
    ? `Check your inbox for a SKY verification link. If you already have an account, sign in or reset your password. You can also use Resend verification email below.${access}`
    : `A newly created account remains pending email verification if the link could not be issued or sent. Check your inbox or try Resend verification email below when delivery is available; do not create a second account.${access}`;
}

export function withoutResetToken(href: string) {
  const url = new URL(href);
  url.searchParams.delete("reset");
  return `${url.pathname}${url.search}${url.hash}`;
}

export default function Auth() {
  const [mode, setMode] = useState<AuthMode>(() =>
    new URLSearchParams(window.location.search).has("reset")
      ? "reset"
      : window.location.hash === "#signup"
        ? "signup"
        : "login"
  );
  const [resetToken, setResetToken] = useState(
    () => new URLSearchParams(window.location.search).get("reset") || ""
  );
  useEffect(() => {
    // Initializers capture before this effect. Strict-mode effect replay keeps
    // the same in-memory token; no credential goes to browser storage.
    if (!resetToken) return;
    window.history.replaceState(
      window.history.state,
      "",
      withoutResetToken(window.location.href)
    );
  }, [resetToken]);
  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem(REMEMBERED_EMAIL_KEY) || "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [betaCode, setBetaCode] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBERED_EMAIL_KEY));
    } catch {
      return false;
    }
  });
  const [authMessage, setAuthMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [pendingVerification, setPendingVerification] = useState<string | null>(
    null
  );
  const [conciergeOpen, setConciergeOpen] = useState(false);
  const conciergeTrigger = useRef<HTMLButtonElement>(null);
  const login = trpc.auth.login.useMutation();
  const signup = trpc.auth.signup.useMutation();
  const betaPhase = trpc.beta.phase.useQuery();
  const resendVerification = trpc.auth.resendVerification.useMutation();
  const requestReset = trpc.auth.requestPasswordReset.useMutation();
  const completeReset = trpc.auth.resetPassword.useMutation();

  const authPending =
    login.isPending ||
    signup.isPending ||
    resendVerification.isPending ||
    requestReset.isPending ||
    completeReset.isPending;
  const accessPending = mode !== "reset" && betaPhase.isLoading;
  const isPending = authPending || accessPending;
  const betaAccessRequired = mode !== "reset" && betaPhase.data === "beta";
  const isResetPassword = mode === "reset" && Boolean(resetToken);
  const showPassword = mode !== "reset" || isResetPassword;
  const showConfirmPassword = mode === "signup" || isResetPassword;
  // Recovery is available without a password or a second signup. Eligibility is
  // intentionally not inferred by the anonymous resend acknowledgement.
  const showResend = mode === "login";
  const persistEmail = () => {
    try {
      if (rememberMe) localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
      else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch {
      /* Storage can be unavailable in private browsing. */
    }
  };
  const switchMode = (next: AuthMode) => {
    if (authPending) return;
    setMode(next);
    setPassword("");
    setConfirmPassword("");
    setFieldErrors({});
    setAuthMessage(null);
    const url = new URL(window.location.href);
    url.hash = next === "signup" ? "signup" : "";
    if (next !== "reset") {
      url.searchParams.delete("reset");
      setResetToken("");
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  };
  const showError = (message: string) => {
    if (message.includes("EMAIL_NOT_VERIFIED"))
      setPendingVerification(email.trim());
    if (message.includes("INVALID_CREDENTIALS"))
      setFieldErrors({ password: "The email or password is not correct." });
    setAuthMessage({ type: "error", text: authErrorMessage(message) });
  };
  const rejectFields = (errors: FieldErrors) => {
    setFieldErrors(errors);
    const text = Object.values(errors).find(Boolean);
    if (!text) return false;
    setAuthMessage({ type: "error", text });
    return true;
  };
  const validEmail = () => {
    const trimmed = email.trim();
    return (
      trimmed.length <= SKY_LIMITS.email &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
    );
  };

  const submitAuth = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    setAuthMessage(null);
    setFieldErrors({});
    if (mode === "reset") {
      if (!resetToken) {
        if (
          rejectFields(
            validEmail() ? {} : { email: "Enter a valid email address." }
          )
        )
          return;
        requestReset.mutate(
          { email: email.trim() },
          {
            onSuccess: () =>
              setAuthMessage({
                type: "success",
                text: "If an account matches, check its inbox for a password reset link. If no link arrives, try again later or contact the SKY owner.",
              }),
            onError: error => showError(error.message),
          }
        );
        return;
      }
      if (rejectFields(validateResetPassword(password, confirmPassword)))
        return;
      completeReset.mutate(
        { token: resetToken, password },
        {
          onSuccess: () => {
            window.history.replaceState(
              window.history.state,
              "",
              withoutResetToken(window.location.href)
            );
            setResetToken("");
            setPassword("");
            setConfirmPassword("");
            setMode("login");
            setAuthMessage({
              type: "success",
              text: "Password updated. Sign in with your new password. Email verification is still required if your account is pending.",
            });
          },
          onError: error => showError(error.message),
        }
      );
      return;
    }
    const errors: FieldErrors = validateAuthFields({
      email,
      password,
      confirmPassword,
      mode,
    });
    if (!validEmail()) errors.email = "Enter a valid email address.";
    if (mode === "signup" && !name.trim()) errors.name = "Add a display name.";
    if (betaAccessRequired && !betaCode.trim())
      errors.betaCode = "Enter your beta invite code.";
    if (rejectFields(errors)) return;
    if (betaPhase.isLoading || betaPhase.isError || !betaPhase.data) {
      setAuthMessage({
        type: "error",
        text: "SKY access status is unavailable. Try checking access again below.",
      });
      return;
    }
    if (mode === "signup") {
      if (!ageConfirmed) {
        setAuthMessage({
          type: "error",
          text: "You must confirm that you are 13 or older to create an account.",
        });
        return;
      }
      if (!termsAccepted) {
        setAuthMessage({
          type: "error",
          text: "Please accept the Terms of Service and Privacy Notice to continue.",
        });
        return;
      }
      persistEmail();
      signup.mutate(
        {
          email: email.trim(),
          password,
          name: name.trim(),
          ageConfirmed: true,
          termsAccepted: true,
          betaCode: betaCode.trim() || undefined,
        },
        {
          onSuccess: result => {
            switchMode("login");
            setMode("login");
            setPassword("");
            setConfirmPassword("");
            setPendingVerification(result.email);
            setEmail(result.email);
            setAuthMessage({
              type: "success",
              text: signupVerificationMessage(result),
            });
          },
          onError: error => showError(error.message),
        }
      );
      return;
    }
    persistEmail();
    login.mutate(
      { email: email.trim(), password, betaCode: betaCode.trim() || undefined },
      {
        onSuccess: () => window.location.assign("/dashboard"),
        onError: error => showError(error.message),
      }
    );
  };

  const resend = () => {
    if (authPending) return;
    if (
      rejectFields(
        validEmail() ? {} : { email: "Enter a valid email address." }
      )
    )
      return;
    resendVerification.mutate(
      { email: email.trim() },
      {
        onSuccess: () =>
          setAuthMessage({
            type: "success",
            text: "If that account is waiting for verification, check its inbox and spam folder for a fresh link. Signing in still requires verification.",
          }),
        onError: error => showError(error.message),
      }
    );
  };
  const tabKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? "login"
        : event.key === "End"
          ? "signup"
          : mode === "signup"
            ? "login"
            : "signup";
    switchMode(next);
    document.getElementById(`auth-${next}-tab`)?.focus();
  };
  const closeConcierge = () => {
    setConciergeOpen(false);
    conciergeTrigger.current?.focus();
  };

  return (
    <main className="utility-screen utility-auth sky-auth-shell sky-auth-prototype-shell">
      {mode === "reset" && <meta name="referrer" content="no-referrer" />}
      <div className="sky-auth-ambient" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <section className="sky-auth-card sky-login-card">
        <div className="sky-brand auth-brand">
          <img
            className="sky-brand-mark sky-logo-image"
            src="/sky-butler-logo.png"
            alt="SKY cloud served by a butler"
          />
          <div>
            <div className="sky-brand-word">
              SKY <span className="sky-beta-indicator">BETA</span>
            </div>
            <div className="sky-brand-sub">Studio / research</div>
          </div>
        </div>
        <div className="sky-login-kicker">
          <LockKeyhole size={13} /> Private research workspace
        </div>
        <div
          className="sky-auth-tabs"
          role="tablist"
          aria-label="Account access"
        >
          {(["login", "signup"] as const).map(tab => (
            <button
              key={tab}
              id={`auth-${tab}-tab`}
              type="button"
              className={mode === tab ? "active" : ""}
              role="tab"
              aria-controls="auth-account-panel"
              aria-selected={mode === tab}
              tabIndex={
                mode === tab || (mode === "reset" && tab === "login") ? 0 : -1
              }
              disabled={authPending}
              onKeyDown={tabKeyboard}
              onClick={() => switchMode(tab)}
            >
              {tab === "login" ? "Log in" : "Create account"}
            </button>
          ))}
        </div>
        <h1>
          {mode === "login"
            ? "Continue your research."
            : mode === "reset"
              ? "Reset your password."
              : "Make space for the question."}
        </h1>
        <form
          id="auth-account-panel"
          role={mode !== "reset" ? "tabpanel" : undefined}
          aria-labelledby={mode !== "reset" ? `auth-${mode}-tab` : undefined}
          aria-busy={authPending}
          className={`sky-login-form ${fieldErrors.password?.includes("not correct") ? "has-invalid-credentials" : ""}`}
          onSubmit={submitAuth}
          noValidate
        >
          {mode === "reset" && !resetToken && (
            <p className="sky-muted">
              Enter your account email and we will send a secure, time-limited
              reset link.
            </p>
          )}
          {(mode !== "reset" || !resetToken) && (
            <div>
              <label className="sky-label" htmlFor="login-email">
                Email address
              </label>
              <input
                id="login-email"
                className="sky-input"
                type="email"
                autoComplete="email"
                value={email}
                maxLength={SKY_LIMITS.email}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={
                  fieldErrors.email ? "auth-feedback" : undefined
                }
                disabled={authPending}
                onChange={event => {
                  setEmail(event.target.value);
                  setPendingVerification(null);
                  setFieldErrors({});
                }}
                placeholder="you@example.com"
                required
              />
            </div>
          )}
          {mode === "signup" && (
            <div>
              <label className="sky-label" htmlFor="signup-name">
                Display name
              </label>
              <input
                id="signup-name"
                className="sky-input"
                type="text"
                autoComplete="name"
                value={name}
                maxLength={SKY_LIMITS.displayName}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={`name-limit${fieldErrors.name ? " auth-feedback" : ""}`}
                disabled={authPending}
                dir="auto"
                onChange={event => setName(event.target.value)}
                placeholder="How should other students know you?"
                required
              />
              <small id="name-limit" className="sky-field-note">
                {name.length}/{SKY_LIMITS.displayName}
              </small>
            </div>
          )}
          {showPassword && (
            <div>
              <label className="sky-label" htmlFor="login-password">
                {isResetPassword ? "New password" : "Password"}
              </label>
              <input
                id="login-password"
                className={`sky-input ${fieldErrors.password ? "is-invalid" : ""}`}
                type="password"
                autoComplete={
                  showConfirmPassword ? "new-password" : "current-password"
                }
                minLength={8}
                maxLength={SKY_LIMITS.password}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={`password-help${fieldErrors.password ? " auth-feedback" : ""}`}
                disabled={authPending}
                value={password}
                onChange={event => {
                  setPassword(event.target.value);
                  setFieldErrors({});
                  if (authMessage?.type === "error") setAuthMessage(null);
                }}
                placeholder={
                  showConfirmPassword
                    ? "At least 8 characters"
                    : "Your password"
                }
                required
              />
              <small id="password-help" className="sky-field-note">
                8–{SKY_LIMITS.password} characters, including at least one
                non-space character.
              </small>
            </div>
          )}
          {showConfirmPassword && (
            <div>
              <label className="sky-label" htmlFor="confirm-password">
                Confirm password
              </label>
              <input
                id="confirm-password"
                className="sky-input"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={SKY_LIMITS.password}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={
                  fieldErrors.confirmPassword
                    ? "auth-feedback"
                    : "password-help"
                }
                disabled={authPending}
                value={confirmPassword}
                onChange={event => {
                  setConfirmPassword(event.target.value);
                  setFieldErrors({});
                }}
                placeholder="Repeat your password"
                required
              />
            </div>
          )}
          {accessPending && (
            <small className="sky-field-note" role="status">
              Checking SKY access phase…
            </small>
          )}
          {mode !== "reset" && betaPhase.isError && (
            <div className="sky-intentional-error" role="alert">
              <ShieldCheck size={16} />
              <span>SKY access status could not be checked.</span>
              <button
                className="sky-text-button"
                type="button"
                disabled={betaPhase.isFetching}
                onClick={() => betaPhase.refetch()}
              >
                Check access again
              </button>
            </div>
          )}
          {betaAccessRequired && (
            <div>
              <label className="sky-label" htmlFor="beta-code">
                Beta invite code
              </label>
              <input
                id="beta-code"
                className="sky-input"
                value={betaCode}
                maxLength={64}
                aria-invalid={Boolean(fieldErrors.betaCode)}
                aria-describedby={`beta-code-help${fieldErrors.betaCode ? " auth-feedback" : ""}`}
                disabled={authPending}
                onChange={event =>
                  setBetaCode(event.target.value.toUpperCase())
                }
                placeholder="SKY-BETA-XXXXXXXX"
                autoCapitalize="characters"
                autoComplete="off"
                required
              />
              <small id="beta-code-help" className="sky-field-note">
                Required during beta. Use the same code when you return to log
                in. Invites do not bypass email verification.
              </small>
            </div>
          )}
          {mode === "signup" && (
            <>
              <p className="sky-muted">
                Verify your email before entering the studio. This is required
                for every new account, including beta invites.
              </p>
              <fieldset className="sky-legal-consent" disabled={authPending}>
                <legend>Account eligibility</legend>
                <label className="sky-toggle">
                  <input
                    type="checkbox"
                    checked={ageConfirmed}
                    onChange={event => setAgeConfirmed(event.target.checked)}
                  />{" "}
                  I confirm I am 13 or older.
                </label>
                <label className="sky-toggle">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={event => setTermsAccepted(event.target.checked)}
                  />{" "}
                  I accept the <a href="/legal/terms">Terms of Service</a> and{" "}
                  <a href="/legal/privacy">Privacy Notice</a>.
                </label>
                <p>
                  These safeguards are prototype controls and not legal advice;
                  the published legal text requires lawyer review.
                </p>
              </fieldset>
            </>
          )}
          <div className="sky-login-options">
            {mode !== "reset" && (
              <label className="sky-toggle">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  disabled={authPending}
                  onChange={event => setRememberMe(event.target.checked)}
                />{" "}
                Remember my email
              </label>
            )}
            {mode === "login" && (
              <button
                className="sky-text-button"
                type="button"
                disabled={authPending}
                onClick={() => switchMode("reset")}
              >
                Forgot password?
              </button>
            )}
            {mode === "reset" && (
              <button
                className="sky-text-button"
                type="button"
                disabled={authPending}
                onClick={() => switchMode("login")}
              >
                Back to sign in
              </button>
            )}
            {isResetPassword && (
              <button
                className="sky-text-button"
                type="button"
                disabled={authPending}
                onClick={() => {
                  setResetToken("");
                  window.history.replaceState(
                    window.history.state,
                    "",
                    withoutResetToken(window.location.href)
                  );
                  setPassword("");
                  setConfirmPassword("");
                  setAuthMessage(null);
                  setFieldErrors({});
                }}
              >
                Request a new reset link
              </button>
            )}
          </div>
          <button
            className="sky-primary-btn sky-login-submit"
            type="submit"
            disabled={isPending || (mode !== "reset" && betaPhase.isError)}
          >
            {isPending ? (
              <>
                <LoaderCircle className="sky-spin" size={16} />{" "}
                {accessPending
                  ? "Checking access…"
                  : resendVerification.isPending
                    ? "Sending verification link…"
                    : mode === "signup"
                      ? "Creating account…"
                      : mode === "reset"
                        ? resetToken
                          ? "Updating password…"
                          : "Requesting reset link…"
                        : "Signing in…"}
              </>
            ) : (
              <>
                {mode === "signup"
                  ? "Create account"
                  : mode === "reset"
                    ? resetToken
                      ? "Set new password"
                      : "Email reset link"
                    : "Log in"}{" "}
                <ArrowRight size={15} />
              </>
            )}
          </button>
          {authMessage && (
            <div
              id="auth-feedback"
              className={
                authMessage.type === "success"
                  ? "sky-success-message"
                  : "sky-intentional-error"
              }
              role={authMessage.type === "error" ? "alert" : "status"}
              aria-live={authMessage.type === "error" ? "assertive" : "polite"}
            >
              {authMessage.type === "success" ? (
                <CheckCircle2 size={16} />
              ) : (
                <ShieldCheck size={16} />
              )}
              <span>{authMessage.text}</span>
            </div>
          )}
          {showResend && (
            <div>
              <p className="sky-field-note">
                {pendingVerification
                  ? `Check the inbox and spam folder for ${pendingVerification}. `
                  : "Need a fresh verification link? Enter your email above. "}
                If an account is waiting for verification, it cannot sign in
                until verified. Resending does not require your password or a
                new account.
              </p>
              <button
                className="sky-resend-link"
                type="button"
                onClick={resend}
                disabled={authPending}
              >
                {resendVerification.isPending
                  ? "Sending a fresh link…"
                  : "Resend verification email"}
              </button>
            </div>
          )}
        </form>
        <div className="sky-auth-trust">
          <span>
            <ShieldCheck size={14} /> Verified email access
          </span>
          <span>
            <Users size={14} /> Student-first community
          </span>
          <span>
            <ConciergeBell size={14} /> SKY0.1 Concierge, when configured
          </span>
        </div>
        <div className="sky-auth-note">
          <Cloud size={15} />
          <span>
            SKY stores only a secure password hash. Verification links expire
            after 24 hours.
          </span>
        </div>
      </section>
      <button
        ref={conciergeTrigger}
        className="sky-floating-concierge"
        type="button"
        onClick={() => setConciergeOpen(value => !value)}
        onKeyDown={event => {
          if (event.key === "Escape" && conciergeOpen) {
            event.preventDefault();
            closeConcierge();
          }
        }}
        aria-expanded={conciergeOpen}
        aria-controls="auth-concierge-panel"
      >
        <ConciergeBell size={17} />
        <span>Concierge</span>
      </button>
      {conciergeOpen && (
        <section
          id="auth-concierge-panel"
          className="sky-concierge-panel"
          aria-label="About the AI Concierge"
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeConcierge();
            }
          }}
        >
          <div className="sky-concierge-panel-header">
            <div>
              <div className="sky-eyebrow">SKY Concierge</div>
              <strong>A guide for your signed-in research.</strong>
            </div>
            <button
              className="sky-icon-button"
              type="button"
              onClick={closeConcierge}
              aria-label="Close Concierge"
            >
              <X size={15} />
            </button>
          </div>
          <p>
            Sign in with a verified email and enable AI processing consent
            before asking a question. This public panel is explanatory only: it
            does not accept prompts or call a model.
          </p>
          <p>
            SKY0.1 service is configured separately by the SKY owner.
            Availability is not guaranteed. Concierge use is not free or
            unlimited: sending needs an eligible plan or beta AI credits, and
            each successful response uses the sender's allowance. Wisp has no AI
            credits.
          </p>
          <a
            className="sky-primary-btn"
            href="/auth#signup"
            onClick={() => {
              switchMode("signup");
              closeConcierge();
            }}
          >
            Create a verified account <ArrowRight size={15} />
          </a>
          <p>
            <a href="/dashboard">Already verified? Open your dashboard</a>
          </p>
        </section>
      )}
    </main>
  );
}
