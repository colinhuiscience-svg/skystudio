import { ShieldCheck } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";

export default function AdminPayments() {
  const events = trpc.payments.adminEvents.useQuery();
  if (events.isLoading) return <main className="utility-screen utility-admin legal-page"><div className="legal-shell">Loading payment events…</div></main>;
  if (events.isError) return <main className="utility-screen utility-admin legal-page"><div className="legal-shell"><Link href="/" className="sky-back">← Back to SKY Studio</Link><h1 className="sky-view-title">Payment events</h1><p className="legal-paragraph">This page is restricted to SKY administrators.</p></div></main>;
  return <main className="utility-screen utility-admin legal-page"><div className="legal-shell"><Link href="/" className="sky-back">← Back to SKY Studio</Link><div className="sky-eyebrow"><ShieldCheck size={13} /> Internal sandbox view</div><h1 className="sky-view-title">Stripe payment events</h1><p className="legal-paragraph">Only event IDs, types, and timestamps are retained here. Card details, secrets, and payment payloads are intentionally excluded.</p><div className="admin-event-list">{events.data?.map(event => <div className="admin-event" key={event.id}><strong>{event.type}</strong><code>{event.id}</code><time>{new Date(event.createdAt).toLocaleString()}</time></div>)}</div>{!events.data?.length && <div className="sky-empty">No webhook events recorded in the sandbox yet.</div>}</div></main>;
}
