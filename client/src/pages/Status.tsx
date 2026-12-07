import { CheckCircle2, ExternalLink, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";

type Readiness = { status: string; checks?: Record<string, boolean>; note?: string };

export default function Status() {
  const [data, setData] = useState<Readiness | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    fetch("/api/readiness")
      .then(async response => { const body = await response.json(); setData(body); })
      .catch(() => setData({ status: "unavailable" }))
      .finally(() => setLoading(false));
  }, []);
  const checks = data?.checks || {};
  return <main className="utility-screen utility-status legal-page"><div className="legal-shell">
    <Link href="/" className="sky-back">← Back to SKY Studio</Link>
    <div className="sky-eyebrow">Operations / public status</div>
    <h1 className="sky-view-title">Current service status.</h1>
    <p className="legal-paragraph">This page reports the deployment checks SKY can verify from the running service. It does not replace a provider-level incident page or a completed restore drill.</p>
    <section className="sky-card pad" style={{ marginTop: 24 }}>
      <div className="sky-card-header"><h2 className="sky-card-title">{loading ? "Checking service…" : data?.status === "ready" ? "Operational checks passing" : "Some checks need attention"}</h2>{data?.status === "ready" ? <CheckCircle2 color="#2f806d" /> : <TriangleAlert color="#a86c16" />}</div>
      <div className="sky-activity">{Object.entries(checks).map(([key, value]) => <div className="sky-activity-row" key={key}><span>{value ? <CheckCircle2 size={15} color="#2f806d" /> : <TriangleAlert size={15} color="#a86c16" />}</span><span><strong>{key.replace(/([A-Z])/g, " $1")}</strong><br /><small>{value ? "Configured" : "Not configured or not verified"}</small></span></div>)}</div>
      {data?.note && <p className="sky-muted" style={{ marginTop: 16 }}>{data.note}</p>}
    </section>
    <section className="sky-card pad" style={{ marginTop: 16 }}><h2 className="sky-card-title">Support and incidents</h2><p className="legal-paragraph">For beta support, report the page, approximate time, and any reference ID shown by SKY. The final support mailbox and incident process are still pending publication by the SKY team.</p><a className="sky-text-button" href="/help">Open Help / FAQ <ExternalLink size={14} /></a></section>
  </div></main>;
}
