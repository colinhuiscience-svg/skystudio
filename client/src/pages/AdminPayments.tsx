import { ShieldCheck } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";

export default function AdminPayments() {
  const events = trpc.payments.adminEvents.useQuery(undefined, {
    retry: false,
  });
  const code = events.error?.data?.code;
  const accessDenied =
    code === "UNAUTHORIZED" ||
    code === "FORBIDDEN" ||
    // Backwards-compatible bridge until the admin route returns typed denials.
    ["UNAUTHORIZED", "FORBIDDEN", "SESSION_EXPIRED"].includes(
      events.error?.message ?? ""
    );
  if (events.isLoading)
    return (
      <main className="utility-screen utility-admin legal-page">
        <div className="legal-shell" role="status">
          Loading payment events…
        </div>
      </main>
    );
  if (events.isError || !events.data)
    return (
      <main className="utility-screen utility-admin legal-page">
        <div className="legal-shell">
          <Link href="/" className="sky-back">
            ← Back to SKY Studio
          </Link>
          <h1 className="sky-view-title">Payment events</h1>
          <p className="legal-paragraph" role="alert">
            {accessDenied
              ? "This page is restricted to SKY administrators. Check your session before retrying."
              : "Payment events could not be loaded. Cached private events remain hidden. Please retry to check the latest state."}
          </p>
          <button
            type="button"
            className="sky-quiet-btn"
            disabled={events.isFetching}
            onClick={() => void events.refetch()}
          >
            {events.isFetching
              ? "Retry loading…"
              : "Retry loading payment events"}
          </button>
          {events.isFetching && <p role="status">Checking payment events…</p>}
        </div>
      </main>
    );
  return (
    <main className="utility-screen utility-admin legal-page">
      <div className="legal-shell">
        <Link href="/" className="sky-back">
          ← Back to SKY Studio
        </Link>
        <div className="sky-eyebrow">
          <ShieldCheck size={13} aria-hidden="true" /> Internal sandbox view
        </div>
        <h1 className="sky-view-title">Stripe payment events</h1>
        <p className="legal-paragraph">
          Only event IDs, types, and timestamps are retained here. Card details,
          secrets, and payment payloads are intentionally excluded. Latest 100
          events.
        </p>
        <div className="admin-event-list">
          {events.data.map(event => (
            <div className="admin-event" key={event.id}>
              <strong>{event.type}</strong>
              <code>{event.id}</code>
              <time>{new Date(event.createdAt).toLocaleString()}</time>
            </div>
          ))}
        </div>
        {!events.data.length && (
          <div className="sky-empty">
            No webhook events recorded in the sandbox yet.
          </div>
        )}
      </div>
    </main>
  );
}
