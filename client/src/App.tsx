import { Toaster } from "@/components/ui/sonner";
import { useEffect, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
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

function LegalRoute() {
  const { section } = useParams<{ section?: string }>();
  return <Legal section={section || "terms"} />;
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={() => <BusinessSite page="home" />} />
      <Route path="/dashboard" component={Home} />
      <Route path="/features" component={() => <BusinessSite page="features" />} />
      <Route path="/pricing" component={() => <BusinessSite page="pricing" />} />
      <Route path="/updates" component={() => <BusinessSite page="updates" />} />
      <Route path="/events" component={() => <BusinessSite page="events" />} />
      <Route path="/help" component={() => <BusinessSite page="help" />} />
      <Route path="/about" component={() => <BusinessSite page="about" />} />
      <Route path="/testers" component={() => <BusinessSite page="testers" />} />
      <Route path="/status" component={Status} />
      <Route path="/auth" component={Auth} />
      <Route path="/verify-email" component={VerifyEmail} />
      <Route path="/legal/:section" component={LegalRoute} />
      <Route path="/admin/payments" component={AdminPayments} />
      <Route path="/owner" component={OwnerDashboard} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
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
  return <div className="sky-creator-watermark" aria-label="UI made by Colin Hui"><img src="/chui-watermark.jpg" alt="" /><span>UI made by Colin Hui</span></div>;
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
          <Router />
          <CreatorWatermark />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
