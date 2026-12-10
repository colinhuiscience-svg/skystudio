import { CheckCircle2, Cloud, LoaderCircle, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";

export function withoutVerificationToken(href: string) {
  const url = new URL(href);
  url.searchParams.delete("token");
  return `${url.pathname}${url.search}${url.hash}`;
}

export default function VerifyEmail() {
  const verify = trpc.auth.verifyEmail.useMutation();
  const [state, setState] = useState<"loading" | "success" | "error">(
    "loading"
  );
  const [message, setMessage] = useState("Verifying your email link…");
  const [retryable, setRetryable] = useState(false);
  const [token] = useState(
    () => new URLSearchParams(window.location.search).get("token") || ""
  );
  const started = useRef(false);
  const inFlight = useRef(false);

  const verifyToken = () => {
    if (inFlight.current || verify.isPending) return;
    if (!token) {
      setState("error");
      setRetryable(false);
      setMessage(
        "This verification link is missing its token. Return to sign in and choose Resend verification email."
      );
      return;
    }
    inFlight.current = true;
    setState("loading");
    setRetryable(false);
    setMessage("Verifying your email link…");
    verify.mutate(
      { token },
      {
        onSuccess: result => {
          inFlight.current = false;
          setState("success");
          setMessage(
            `Verified ${result.email || "your email"}. You can now sign in to SKY Studio.`
          );
        },
        onError: error => {
          inFlight.current = false;
          setState("error");
          if (error.message.includes("VERIFICATION_LINK_EXPIRED")) {
            setRetryable(false);
            setMessage(
              "This verification link has expired. Return to sign in and choose Resend verification email for your existing account."
            );
          } else if (
            error.message.includes("VERIFICATION_LINK_INVALID") ||
            error.message.includes("VERIFICATION_LINK_USED")
          ) {
            setRetryable(false);
            setMessage(
              "This verification link is invalid or has already been used. Return to sign in to resend verification if needed."
            );
          } else {
            // Unknown service/transport failures do not prove a token is invalid.
            // Never include provider, SQL or token details in the result message.
            setRetryable(true);
            setMessage(
              "Email verification is temporarily unavailable. Check your connection and try verification again using this same link."
            );
          }
        },
      }
    );
  };

  useEffect(() => {
    // A repeated effect setup must not consume a single-use token twice.
    if (started.current) return;
    started.current = true;
    // The initializer captured first; retries retain the same token only in memory.
    if (token)
      window.history.replaceState(
        window.history.state,
        "",
        withoutVerificationToken(window.location.href)
      );
    verifyToken();
  }, []);

  return (
    <main className="utility-screen utility-verify sky-auth-shell sky-verify-shell">
      <meta name="referrer" content="no-referrer" />
      <section className="sky-auth-card sky-verify-card">
        <div className="sky-brand auth-brand">
          <img
            className="sky-brand-mark sky-logo-image"
            src="/sky-butler-logo.png"
            alt="SKY cloud served by a butler"
          />
          <div>
            <div className="sky-brand-word">SKY</div>
            <div className="sky-brand-sub">Studio / research</div>
          </div>
        </div>
        <div className={`sky-verify-icon ${state}`} aria-hidden="true">
          {state === "loading" ? (
            <LoaderCircle className="sky-spin" size={26} />
          ) : state === "success" ? (
            <CheckCircle2 size={28} />
          ) : (
            <ShieldAlert size={28} />
          )}
        </div>
        <div className="sky-eyebrow">Email verification</div>
        <div
          role={state === "error" ? "alert" : "status"}
          aria-live={state === "error" ? "assertive" : "polite"}
          aria-atomic="true"
        >
          <h1>
            {state === "loading"
              ? "Checking the link."
              : state === "success"
                ? "You’re verified."
                : "We couldn’t verify that link."}
          </h1>
          <p className="sky-auth-lede">{message}</p>
        </div>
        {retryable && (
          <button
            className="sky-primary-btn"
            disabled={state === "loading" || verify.isPending}
            onClick={verifyToken}
          >
            Try verification again
          </button>
        )}
        <button
          className="sky-primary-btn"
          onClick={() => window.location.assign("/auth")}
        >
          Return to sign in
        </button>
        <div className="sky-auth-note">
          <Cloud size={15} />
          <span>
            Verification links expire after 24 hours and can only be used once.
          </span>
        </div>
      </section>
    </main>
  );
}
