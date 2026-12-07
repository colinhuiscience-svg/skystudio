import { CheckCircle2, Cloud, LoaderCircle, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";

export default function VerifyEmail() {
  const verify = trpc.auth.verifyEmail.useMutation();
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email link…");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) { setState("error"); setMessage("This verification link is missing its token. Request a new email from SKY Studio."); return; }
    verify.mutate({ token }, {
      onSuccess: result => { setState("success"); setMessage(`Verified ${result.email || "your email"}. You can now sign in to SKY Studio.`); },
      onError: error => { setState("error"); setMessage(error.message.includes("EXPIRED") ? "This verification link has expired. Please sign up again to receive a fresh link." : "This verification link is invalid or has already been used."); },
    });
  }, []);

  return <main className="utility-screen utility-verify sky-auth-shell sky-verify-shell"><section className="sky-auth-card sky-verify-card"><div className="sky-brand auth-brand"><img className="sky-brand-mark sky-logo-image" src="/sky-butler-logo.png" alt="SKY cloud served by a butler" /><div><div className="sky-brand-word">SKY</div><div className="sky-brand-sub">Studio / research</div></div></div><div className={`sky-verify-icon ${state}`} aria-hidden="true">{state === "loading" ? <LoaderCircle className="sky-spin" size={26} /> : state === "success" ? <CheckCircle2 size={28} /> : <ShieldAlert size={28} />}</div><div className="sky-eyebrow">Email verification</div><h1>{state === "loading" ? "Checking the link." : state === "success" ? "You’re verified." : "We couldn’t verify that link."}</h1><p className="sky-auth-lede">{message}</p><button className="sky-primary-btn" onClick={() => window.location.assign("/auth")}>Return to sign in</button><div className="sky-auth-note"><Cloud size={15} /><span>Verification links expire after 24 hours and can only be used once.</span></div></section></main>;
}
