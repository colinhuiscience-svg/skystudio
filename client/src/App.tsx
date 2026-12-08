import { Toaster } from "@/components/ui/sonner";
import { useEffect, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Link, Route, Router as WouterRouter, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import LoadingScreen from "./components/LoadingScreen";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Auth from "./pages/Auth";
import VerifyEmail from "./pages/VerifyEmail";
import Legal from "./pages/Legal";
import AdminPayments from "./pages/AdminPayments";
import BusinessSite from "./pages/BusinessSite";
import OwnerDashboard from "./pages/OwnerDashboard";
import Status from "./pages/Status";
import { useParams } from "wouter";
import { IS_STATIC_PREVIEW } from "./lib/staticPreview";
import { useQueryClient } from "@tanstack/react-query";
import { trpc } from "./lib/trpc";
import {
  getClientAuthorization,
  hasUnsavedWork,
  installAuthorizationBoundary,
  type AuthorizationState,
} from "./lib/authSession";

function LegalRoute() {
  const { section } = useParams<{ section?: string }>();
  return <Legal section={section || "terms"} />;
}

function StaticUnavailable() {
  return (
    <main className="utility-screen utility-legal legal-page">
      <div className="legal-shell">
        <div className="sky-eyebrow">GitHub Pages / static preview</div>
        <h1 className="sky-view-title">This feature needs the SKY server.</h1>
        <p className="legal-paragraph">
          GitHub Pages is a public, static preview. Sign-in, account creation,
          research data, the Concierge, payments and owner tools are unavailable
          here. Do not enter passwords or invite codes on this preview.
        </p>
        <Link href="/" className="sky-back">
          Back to SKY Studio
        </Link>
      </div>
    </main>
  );
}

function RootRoute() {
  const params = new URLSearchParams(window.location.search);
  const terminalReturn =
    !IS_STATIC_PREVIEW &&
    (["success", "cancelled"].includes(params.get("payment") || "") ||
      ["success", "returned", "cancelled"].includes(
        params.get("billing") || "",
      ));
  useEffect(() => {
    // Keep all navigation hints until Home acknowledges and removes them. A hard
    // same-origin handoff avoids losing Home's banner during a route remount.
    if (terminalReturn)
      window.location.replace(
        `/dashboard${window.location.search}${window.location.hash}`,
      );
  }, [terminalReturn]);
  return terminalReturn ? (
    <div className="sky-loading sky-studio-loading" role="status">
      Returning to your studio…
    </div>
  ) : (
    <BusinessSite page="home" />
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={RootRoute} />
      <Route
        path="/dashboard"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : Home}
      />
      <Route
        path="/features"
        component={() => <BusinessSite page="features" />}
      />
      <Route
        path="/education"
        component={() => <BusinessSite page="education" />}
      />
      <Route
        path="/pricing"
        component={() => <BusinessSite page="pricing" />}
      />
      <Route
        path="/updates"
        component={() => <BusinessSite page="updates" />}
      />
      <Route path="/events" component={() => <BusinessSite page="events" />} />
      <Route path="/help" component={() => <BusinessSite page="help" />} />
      <Route path="/about" component={() => <BusinessSite page="about" />} />
      <Route
        path="/testers"
        component={() => <BusinessSite page="testers" />}
      />
      <Route
        path="/status"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : Status}
      />
      <Route
        path="/auth"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : Auth}
      />
      <Route
        path="/verify-email"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : VerifyEmail}
      />
      <Route path="/legal/:section" component={LegalRoute} />
      <Route
        path="/admin/payments"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : AdminPayments}
      />
      <Route
        path="/owner"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : OwnerDashboard}
      />
      <Route
        path="/404"
        component={IS_STATIC_PREVIEW ? StaticUnavailable : NotFound}
      />
      <Route component={IS_STATIC_PREVIEW ? StaticUnavailable : NotFound} />
    </Switch>
  );
}

function NetworkStatusBanner() {
  const [status, setStatus] = useState<"online" | "offline" | "slow">(() =>
    typeof navigator === "undefined" || navigator.onLine ? "online" : "offline",
  );
  useEffect(() => {
    const goOnline = () => setStatus("online");
    const goOffline = () => setStatus("offline");
    const onNetworkStatus = (event: Event) => {
      if (navigator.onLine === false) {
        setStatus("offline");
        return;
      }
      const detail = (event as CustomEvent<string>).detail;
      if (detail === "slow") setStatus("slow");
      if (detail === "online") setStatus("online");
    };
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    window.addEventListener("sky:network-status", onNetworkStatus);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("sky:network-status", onNetworkStatus);
    };
  }, []);
  if (status === "online") return null;
  return (
    <div className="sky-network-banner" role="status" aria-live="polite">
      <strong>
        {status === "offline"
          ? "You are offline."
          : "The connection is taking longer than usual."}
      </strong>
      <span>
        {status === "offline"
          ? "Your local edits remain on screen. Reconnect before saving, publishing, or starting Checkout."
          : "Keep this page open and check whether your changes were saved when the connection settles."}
      </span>
    </div>
  );
}

function SessionObservation() {
  // One shared auth key observes cookie/account transitions even outside Home.
  // No polling or mutations; code-only owner authorization stays server-owned.
  trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  return null;
}

function AuthRecoveryBanner() {
  const [state, setState] = useState(getClientAuthorization);
  useEffect(() => {
    const required = () => setState(getClientAuthorization());
    const changed = (event: Event) =>
      setState((event as CustomEvent<AuthorizationState>).detail);
    const beforeAuth = (event: Event) => {
      if (hasUnsavedWork()) event.preventDefault();
    };
    window.addEventListener("sky:auth-required", required);
    window.addEventListener("sky:session-state", changed);
    window.addEventListener("sky:before-auth-navigation", beforeAuth);
    return () => {
      window.removeEventListener("sky:auth-required", required);
      window.removeEventListener("sky:session-state", changed);
      window.removeEventListener("sky:before-auth-navigation", beforeAuth);
    };
  }, []);
  if (!state.blocked) return null;
  return (
    <div className="sky-network-banner" role="alert" aria-live="polite">
      <strong>
        {state.reason === "service-unavailable"
          ? "Your session could not be checked."
          : state.reason === "account-changed"
            ? "A different account is signed in."
            : "Your session has expired or was signed out."}
      </strong>
      <span>
        Your unsaved work remains in this page. Saving, publishing and other
        account changes are paused. Copy or download local work before leaving;
        sign in in another tab, then recheck this page.
      </span>
      <a
        className="sky-quiet-btn"
        href="/auth"
        target="_blank"
        rel="noopener noreferrer"
      >
        Sign in in another tab
      </a>
    </div>
  );
}

function CreatorWatermark() {
  return (
    <div className="sky-creator-watermark" aria-label="UI made by Colin Hui">
      <img src={`${import.meta.env.BASE_URL}chui-watermark.jpg`} alt="" />
      <span>UI made by Colin Hui</span>
    </div>
  );
}

function App() {
  const [isBooting, setIsBooting] = useState(true);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!IS_STATIC_PREVIEW) return installAuthorizationBoundary(queryClient);
  }, [queryClient]);
  if (isBooting)
    return <LoadingScreen onComplete={() => setIsBooting(false)} />;
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <NetworkStatusBanner />
          {!IS_STATIC_PREVIEW && <SessionObservation />}
          {!IS_STATIC_PREVIEW && <AuthRecoveryBanner />}
          <WouterRouter
            base={
              IS_STATIC_PREVIEW
                ? import.meta.env.BASE_URL.replace(/\/$/, "")
                : ""
            }
          >
            {IS_STATIC_PREVIEW && (
              <div className="sky-static-preview-notice" role="status">
                <strong>Public static preview.</strong> Sign-in, research data,
                Concierge and payments do not work on GitHub Pages. Do not enter
                passwords or invite codes here.
              </div>
            )}
            <Router />
            <CreatorWatermark />
          </WouterRouter>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
