import { useEffect, useState } from "react";
import { Link } from "wouter";

type Readiness = {
  status: string;
  coreStatus: string;
  launchReady: boolean;
  checks: Record<string, boolean>;
  externalBlockers?: string[];
  ai: { reachability: string; provenance: string };
  note?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReadiness(value: unknown): value is Readiness {
  return (
    isRecord(value) &&
    typeof value.status === "string" &&
    typeof value.coreStatus === "string" &&
    typeof value.launchReady === "boolean" &&
    isRecord(value.checks) &&
    Object.values(value.checks).every(check => typeof check === "boolean") &&
    isRecord(value.ai) &&
    typeof value.ai.reachability === "string" &&
    typeof value.ai.provenance === "string" &&
    (value.note === undefined || typeof value.note === "string") &&
    (value.externalBlockers === undefined ||
      (Array.isArray(value.externalBlockers) &&
        value.externalBlockers.every(blocker => typeof blocker === "string")))
  );
}

export default function Status() {
  const [data, setData] = useState<Readiness | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/readiness", {
        signal: controller.signal,
        cache: "no-store",
      });
      // A valid degraded readiness body intentionally arrives with HTTP 503.
      const payload: unknown = await response.json();
      setData(isReadiness(payload) ? payload : null);
    } catch {
      setData(null);
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <main className="utility-screen utility-status legal-page">
      <div className="legal-shell">
        <Link href="/" className="sky-back">
          Back to SKY Studio
        </Link>
        <div className="sky-eyebrow">Operations / public status</div>
        <h1 className="sky-view-title">Current service status.</h1>
        <p className="legal-paragraph">
          A running website is not proof of beta launch readiness.
          Configuration, live provider checks, model identity, capacity and
          restore evidence are separate.
        </p>
        <section className="sky-card pad">
          <div role="status" aria-live="polite" aria-atomic="true">
            <h2 className="sky-card-title">
              {loading
                ? "Checking service…"
                : data?.coreStatus === "healthy"
                  ? "Core server is responding"
                  : "Service could not be confirmed"}
              {!loading &&
                data &&
                ` · ${Object.values(data.checks).filter(Boolean).length} of ${Object.keys(data.checks).length} checks passed`}
            </h2>
          </div>
          <p>
            {!loading && data?.launchReady === true
              ? "Launch gates have been explicitly verified."
              : "External launch gates are not verified. Publication remains a separate owner decision."}
          </p>
          <div className="sky-activity">
            {Object.entries(data?.checks || {}).map(([key, value]) => (
              <div className="sky-activity-row" key={key}>
                <span>
                  <strong>{key.replace(/([A-Z])/g, " $1")}</strong>
                  <br />
                  <small>
                    {value === true
                      ? "This specific check passed; it is not full provider certification."
                      : "Missing, failed or not verified"}
                  </small>
                </span>
              </div>
            ))}
          </div>
          {data?.note && <p className="sky-muted">{data.note}</p>}
          <button
            className="sky-quiet-btn"
            disabled={loading}
            onClick={() => void refresh()}
          >
            Refresh checks
          </button>
        </section>
        <section className="sky-card pad" style={{ marginTop: 16 }}>
          <h2 className="sky-card-title">Manual research remains available</h2>
          <p>
            Once your invite account has verified email, you can save a custom
            focus for human review, write private drafts, use Paper Desk and
            submit feedback for human review even when SKY0.1 is unavailable. AI
            credits do not establish provider availability.
          </p>
          <p className="sky-muted">
            SKY0.1 reachability: {data?.ai?.reachability || "not verified"}.
            Model provenance: {data?.ai?.provenance || "not verified"}. No
            alternate model is used.
          </p>
        </section>
        <section className="sky-card pad" style={{ marginTop: 16 }}>
          <h2 className="sky-card-title">Beta support and incidents</h2>
          <p>
            Signed-in testers can send the page, task, time and severity through
            Help. Do not send passwords, API keys, sensitive research or
            personal participant details. Support:{" "}
            <a href="mailto:colinbearrr@icloud.com">colinbearrr@icloud.com</a>.
            The owner has selected this address; monitoring, response
            expectations and the incident process still need operational
            verification.
          </p>
          <Link className="sky-text-button" href="/help">
            Open Help / FAQ
          </Link>
        </section>
      </div>
    </main>
  );
}
