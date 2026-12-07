import { ArrowRight, CheckCircle2, Cloud, LoaderCircle, LockKeyhole, MessageCircle, Send, ShieldCheck, Sparkles, Users, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { trpc } from "@/lib/trpc";
import { SKY_LIMITS, validateAuthFields } from "@shared/validation";

const REMEMBERED_EMAIL_KEY = "sky.remembered-email";

function authErrorMessage(message: string) {
  if (message.includes("EMAIL_ALREADY_REGISTERED")) return "That email already has a SKY Studio account. Try signing in instead.";
  if (message.includes("EMAIL_PENDING_VERIFICATION")) return "That account is waiting for email verification. Check your inbox for the link.";
  if (message.includes("EMAIL_NOT_VERIFIED")) return "Verify your email before signing in. Check your inbox for the SKY Studio link.";
  if (message.includes("INVALID_CREDENTIALS")) return "The email or password is not correct.";
  if (message.includes("BETA_CODE_REQUIRED")) return "A beta invite code is required to enter SKY Studio while beta is active.";
  if (message.includes("BETA_CODE_INVALID_OR_USED")) return "That beta code is invalid, already used by another account, or does not belong to this account.";
  if (message.includes("BETA_CLOSED")) return "The beta access window has closed.";
  if (message.includes("RESEND_API_KEY") || message.includes("Verification email failed")) return "We could not send the verification email. Please try again shortly.";
  if (message.trim().startsWith("[")) {
    try {
      const issues = JSON.parse(message) as Array<{ path?: unknown }>;
      const paths = new Set(issues.flatMap(issue => Array.isArray(issue.path) ? issue.path.map(String) : []));
      if (paths.has("email") && paths.has("password")) return "Enter a valid email address and a password with at least 8 characters plus one non-space character.";
      if (paths.has("email")) return "Enter a valid email address.";
      if (paths.has("password")) return "Use a password with at least 8 characters and at least one non-space character.";
      if (paths.has("name")) return "Add a display name of 120 characters or fewer.";
      if (paths.has("betaCode")) return "Enter a valid beta invite code to continue.";
      return "Check your account details and try again.";
    } catch {
      return "Check your account details and try again.";
    }
  }
  return message || "Something went wrong. Please try again.";
}

export default function Auth() {
  const [mode, setMode] = useState<"login" | "signup" | "reset">(() => new URLSearchParams(window.location.search).has("reset") ? "reset" : "login");
  const resetToken = new URLSearchParams(window.location.search).get("reset") || "";
  const [email, setEmail] = useState(() => { try { return localStorage.getItem(REMEMBERED_EMAIL_KEY) || ""; } catch { return ""; } });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [betaCode, setBetaCode] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => { try { return Boolean(localStorage.getItem(REMEMBERED_EMAIL_KEY)); } catch { return false; } });
  const [authMessage, setAuthMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);
  const [conciergeOpen, setConciergeOpen] = useState(false);
  const [conciergeInput, setConciergeInput] = useState("");
  const [conciergeState, setConciergeState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [conciergeReply, setConciergeReply] = useState("");
  const login = trpc.auth.login.useMutation();
  const signup = trpc.auth.signup.useMutation();
  const betaPhase = trpc.beta.phase.useQuery();
  const resendVerification = trpc.auth.resendVerification.useMutation();
  const requestReset = trpc.auth.requestPasswordReset.useMutation();
  const completeReset = trpc.auth.resetPassword.useMutation();
  const conciergePreview = trpc.concierge.preview.useMutation();

  const persistEmail = () => { try { if (rememberMe) localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim()); else localStorage.removeItem(REMEMBERED_EMAIL_KEY); } catch { /* Storage can be unavailable in private browsing. */ } };
  const switchMode = (next: "login" | "signup" | "reset") => { setMode(next); setPassword(""); setConfirmPassword(""); setAuthMessage(null); };

  const submitAuth = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthMessage(null);
    if (mode === "reset") {
      if (!resetToken) { requestReset.mutate({ email: email.trim() }, { onSuccess: () => setAuthMessage({ type: "success", text: "If an account matches, a password reset link is on its way." }), onError: error => setAuthMessage({ type: "error", text: authErrorMessage(error.message) }) }); return; }
      completeReset.mutate({ token: resetToken, password }, { onSuccess: () => { setMode("login"); window.history.replaceState({}, "", "/auth"); setAuthMessage({ type: "success", text: "Password updated. You can sign in now." }); }, onError: error => setAuthMessage({ type: "error", text: error.message.includes("EXPIRED") ? "That reset link has expired. Request a new one." : authErrorMessage(error.message) }) });
      return;
    }
    const fieldErrors = validateAuthFields({ email, password, confirmPassword, mode });
    if (fieldErrors.email || fieldErrors.password || fieldErrors.confirmPassword) {
      setAuthMessage({ type: "error", text: fieldErrors.email || fieldErrors.password || fieldErrors.confirmPassword || "Check your account details and try again." });
      return;
    }
    if (betaPhase.isLoading || betaPhase.isError || !betaPhase.data) { setAuthMessage({ type: "error", text: "SKY access status is unavailable. Please refresh and try again." }); return; }
    if (mode === "signup") {
      if (password !== confirmPassword) { setAuthMessage({ type: "error", text: "Passwords do not match." }); return; }
      if (!ageConfirmed) { setAuthMessage({ type: "error", text: "You must confirm that you are 13 or older to create an account." }); return; }
      if (!termsAccepted) { setAuthMessage({ type: "error", text: "Please accept the Terms of Service and Privacy Notice to continue." }); return; }
      persistEmail();
      signup.mutate({ email: email.trim(), password, name: name.trim() || undefined, ageConfirmed: true, termsAccepted: true, betaCode: betaCode.trim() || undefined }, { onSuccess: result => { setMode("login"); setPassword(""); setConfirmPassword(""); setAuthMessage({ type: "success", text: result.beta ? "Beta account created with free Supernova access. You can log in now." : result.emailVerificationFallback ? "Account created and ready to use. Email verification is temporarily unavailable in this prototype." : "Account created. Check your email for the verification link before signing in." }); }, onError: error => setAuthMessage({ type: "error", text: authErrorMessage(error.message) }) });
      return;
    }
    persistEmail();
    login.mutate({ email: email.trim(), password, betaCode: betaCode.trim() || undefined }, { onSuccess: () => window.location.assign("/dashboard"), onError: error => setAuthMessage({ type: "error", text: authErrorMessage(error.message) }) });
  };

  const authPending = login.isPending || signup.isPending || resendVerification.isPending || requestReset.isPending || completeReset.isPending;
  const isPending = authPending || betaPhase.isLoading;
  const betaAccessRequired = betaPhase.data === "beta";
  const showResend = mode === "login" && authMessage?.type === "error" && (authMessage.text.includes("Verify your email") || authMessage.text.includes("waiting for email"));
  const resend = () => { resendVerification.mutate({ email: email.trim() }, { onSuccess: () => setAuthMessage({ type: "success", text: "If that account is waiting for verification, a fresh link is on its way." }), onError: error => setAuthMessage({ type: "error", text: authErrorMessage(error.message) }) }); };
  const submitConcierge = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!conciergeInput.trim()) return;
    setConciergeState("loading");
    conciergePreview.mutate({ prompt: conciergeInput.trim() }, { onSuccess: reply => { setConciergeReply(reply); setConciergeState("ready"); }, onError: () => { setConciergeReply("The Qwen Concierge could not reach its model right now. Please try again shortly."); setConciergeState("error"); } });
  };

  return <main className="utility-screen utility-auth sky-auth-shell sky-auth-prototype-shell">
    <div className="sky-auth-ambient" aria-hidden="true"><span /><span /><span /></div>
    <section className="sky-auth-card sky-login-card">
      <div className="sky-brand auth-brand"><img className="sky-brand-mark sky-logo-image" src="/sky-butler-logo.png" alt="SKY cloud served by a butler" /><div><div className="sky-brand-word">SKY <span className="sky-beta-indicator">BETA</span></div><div className="sky-brand-sub">Studio / research</div></div></div>
      <div className="sky-login-kicker"><LockKeyhole size={13} /> Private research workspace</div>
      <div className="sky-auth-tabs" role="tablist" aria-label="Account access"><button className={mode === "login" ? "active" : ""} role="tab" aria-selected={mode === "login"} onClick={() => switchMode("login")}>Log in</button><button className={mode === "signup" ? "active" : ""} role="tab" aria-selected={mode === "signup"} onClick={() => switchMode("signup")}>Create account</button></div>
      <h1>{mode === "login" ? "Continue your research." : mode === "reset" ? "Reset your password." : "Make space for the question."}</h1>
      <form className={`sky-login-form ${authMessage?.type === "error" && authMessage.text.includes("not correct") ? "has-invalid-credentials" : ""}`} onSubmit={submitAuth} noValidate>
        {mode === "reset" && !resetToken && <p className="sky-muted">Enter your account email and we will send a secure, time-limited reset link.</p>}
        {mode !== "reset" || !resetToken ? <div><label className="sky-label" htmlFor="login-email">Email address</label><input id="login-email" className="sky-input" type="email" autoComplete="email" value={email} maxLength={SKY_LIMITS.email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required /></div> : null}
        {mode === "signup" && <div><label className="sky-label" htmlFor="signup-name">Display name</label><input id="signup-name" className="sky-input" type="text" autoComplete="name" value={name} maxLength={SKY_LIMITS.displayName} dir="auto" onChange={event => setName(event.target.value)} placeholder="How should other students know you?" required /><small className="sky-field-note">{name.length}/{SKY_LIMITS.displayName}</small></div>}
        {mode !== "reset" && <div><label className="sky-label" htmlFor="login-password">Password</label><input id="login-password" className={`sky-input ${authMessage?.type === "error" && (authMessage.text.includes("not correct") || authMessage.text.includes("Password")) ? "is-invalid" : ""}`} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} maxLength={SKY_LIMITS.password} value={password} onChange={event => { setPassword(event.target.value); if (authMessage?.type === "error") setAuthMessage(null); }} placeholder={mode === "signup" ? "At least 8 characters" : "Your password"} required /></div>}
        {mode === "signup" && <div><label className="sky-label" htmlFor="confirm-password">Confirm password</label><input id="confirm-password" className="sky-input" type="password" autoComplete="new-password" minLength={8} maxLength={SKY_LIMITS.password} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Repeat your password" required /></div>}
        {betaPhase.isLoading && <small className="sky-field-note">Checking SKY access phase…</small>}
        {betaPhase.isError && <div className="sky-intentional-error" role="alert"><ShieldCheck size={16} /><span>SKY access status could not be checked. Refresh before signing in.</span></div>}
        {betaAccessRequired && <div><label className="sky-label" htmlFor="beta-code">Beta invite code</label><input id="beta-code" className="sky-input" value={betaCode} onChange={event => setBetaCode(event.target.value.toUpperCase())} placeholder="SKY-BETA-XXXXXXXX" autoCapitalize="characters" required /><small className="sky-field-note">Required during beta. Use the same code when you return to log in.</small></div>}
        {mode === "signup" && <fieldset className="sky-legal-consent"><legend>Account eligibility</legend><label className="sky-toggle"><input type="checkbox" checked={ageConfirmed} onChange={event => setAgeConfirmed(event.target.checked)} /> I confirm I am 13 or older.</label><label className="sky-toggle"><input type="checkbox" checked={termsAccepted} onChange={event => setTermsAccepted(event.target.checked)} /> I accept the <a href="/legal/terms">Terms of Service</a> and <a href="/legal/privacy">Privacy Notice</a>.</label><p>These safeguards are prototype controls and not legal advice; the published legal text requires lawyer review.</p></fieldset>}
        <div className="sky-login-options">{mode !== "reset" && <label className="sky-toggle"><input type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} /> Remember my email</label>}{mode === "login" && <button className="sky-text-button" type="button" onClick={() => { setMode("reset"); setAuthMessage(null); }}>Forgot password?</button>}{mode === "reset" && <button className="sky-text-button" type="button" onClick={() => switchMode("login")}>Back to sign in</button>}</div>
        <button className="sky-primary-btn sky-login-submit" type="submit" disabled={isPending}>{isPending ? <><LoaderCircle className="sky-spin" size={16} /> {betaPhase.isLoading ? "Checking access…" : mode === "signup" ? "Creating account…" : "Signing in…"}</> : <>{mode === "signup" ? "Create account" : mode === "reset" ? (resetToken ? "Set new password" : "Email reset link") : "Log in"} <ArrowRight size={15} /></>}</button>
        {authMessage && <div className={authMessage.type === "success" ? "sky-success-message" : "sky-intentional-error"} role="status">{authMessage.type === "success" ? <CheckCircle2 size={16} /> : <ShieldCheck size={16} />}<span>{authMessage.text}</span></div>}
        {showResend && <button className="sky-resend-link" type="button" onClick={resend} disabled={isPending}>{resendVerification.isPending ? "Sending a fresh link…" : "Resend verification email"}</button>}
      </form>
      <div className="sky-auth-trust"><span><ShieldCheck size={14} /> Verified email access</span><span><Users size={14} /> Student-first community</span><span><Sparkles size={14} /> Model-backed Concierge</span></div>
      <div className="sky-auth-note"><Cloud size={15} /><span>SKY stores only a secure password hash. Verification links expire after 24 hours.</span></div>
    </section>
    <button className="sky-floating-concierge" onClick={() => setConciergeOpen(value => !value)} aria-expanded={conciergeOpen} aria-controls="auth-concierge-panel"><MessageCircle size={17} /><span>Concierge</span></button>
    {conciergeOpen && <section id="auth-concierge-panel" className="sky-concierge-panel" aria-label="AI Concierge"><div className="sky-concierge-panel-header"><div><div className="sky-eyebrow">SKY Concierge</div><strong>A thinking space before you sign in.</strong></div><button className="sky-icon-button" onClick={() => setConciergeOpen(false)} aria-label="Close Concierge"><X size={15} /></button></div><p>This preview is designed to use the same Qwen model as the signed-in coach, not canned replies. It is available when the Qwen service is configured.</p><form className="sky-concierge-form" onSubmit={submitConcierge}><textarea className="sky-textarea" value={conciergeInput} onChange={event => { setConciergeInput(event.target.value); setConciergeState("idle"); setConciergeReply(""); }} placeholder="What are you trying to understand?" aria-label="Concierge message" /><button className="sky-primary-btn" type="submit" disabled={conciergeState === "loading"}>{conciergeState === "loading" ? <><LoaderCircle className="sky-spin" size={15} /> Thinking…</> : <><Send size={15} /> Ask Concierge</>}</button></form>{(conciergeState === "ready" || conciergeState === "error") && <div className={`sky-ai-message ${conciergeState === "error" ? "error" : "ai"}`} role="status"><Sparkles size={15} /><span>{conciergeReply}</span></div>}</section>}
  </main>;
}
