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
        <Link href="/" className="sky-back">Back to SKY Studio</Link>
      </div>
    </main>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={() => <BusinessSite page="home" />} />
      <Route path="/dashboard" component={IS_STATIC_PREVIEW ? StaticUnavailable : Home} />
      <Route path="/features" component={() => <BusinessSite page="features" />} />
      <Route path="/pricing" component={() => <BusinessSite page="pricing" />} />
      <Route path="/updates" component={() => <BusinessSite page="updates" />} />
      <Route path="/events" component={() => <BusinessSite page="events" />} />
      <Route path="/help" component={() => <BusinessSite page="help" />} />
      <Route path="/about" component={() => <BusinessSite page="about" />} />
      <Route path="/testers" component={() => <BusinessSite page="testers" />} />
      <Route path="/status" component={IS_STATIC_PREVIEW ? StaticUnavailable : Status} />
      <Route path="/auth" component={IS_STATIC_PREVIEW ? StaticUnavailable : Auth} />
      <Route path="/verify-email" component={IS_STATIC_PREVIEW ? StaticUnavailable : VerifyEmail} />
      <Route path="/legal/:section" component={LegalRoute} />
      <Route path="/admin/payments" component={IS_STATIC_PREVIEW ? StaticUnavailable : AdminPayments} />
      <Route path="/owner" component={IS_STATIC_PREVIEW ? StaticUnavailable : OwnerDashboard} />
      <Route path="/404" component={IS_STATIC_PREVIEW ? StaticUnavailable : NotFound} />
      <Route component={IS_STATIC_PREVIEW ? StaticUnavailable : NotFound} />
    </Switch>
  );
}

function NetworkStatusBanner() {
  const [status, setStatus] = useState<"online" | "offline" | "slow">(() => typeof navigator === "undefined" || navigator.onLine ? "online" : "offline");
  useEffect(() => {
    const goOnline = () => setStatus("online");
    const goOffline = () => setStatus("offline");
    const onNetworkStatus = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === "slow") setStatus("slow");
      if (detail === "online") setStatus("online");
    };
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    window.addEventListener("sky:network-status", onNetworkStatus);
    return () => { window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); window.removeEventListener("sky:network-status", onNetworkStatus); };
  }, []);
  if (status === "online") return null;
  return <div className="sky-network-banner" role="status" aria-live="polite"><strong>{status === "offline" ? "You are offline." : "The connection is taking longer than usual."}</strong><span>{status === "offline" ? "Your local edits remain on screen. Reconnect before saving, publishing, or starting Checkout." : "SKY will retry transient requests once. Keep this page open and try again when the connection settles."}</span></div>;
}

function CreatorWatermark() {
  return <div className="sky-creator-watermark" aria-label="UI made by Colin Hui"><img src={`${import.meta.env.BASE_URL}chui-watermark.jpg`} alt="" /><span>UI made by Colin Hui</span></div>;
}

function App() {
  const [isBooting, setIsBooting] = useState(true);
  if (isBooting) return <LoadingScreen onComplete={() => setIsBooting(false)} />;
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <NetworkStatusBanner />
          <WouterRouter base={IS_STATIC_PREVIEW ? import.meta.env.BASE_URL.replace(/\/$/, "") : ""}>
            {IS_STATIC_PREVIEW && (
              <div className="sky-static-preview-notice" role="status">
                <strong>Public static preview.</strong> Sign-in, research data,
                Concierge and payments do not work on GitHub Pages. Do not
                enter passwords or invite codes here.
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
