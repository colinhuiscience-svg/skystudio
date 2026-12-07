import { useState } from "react";
import { trpc } from "@/lib/trpc";

export default function FeedbackReviewPanel({
  showToast,
}: {
  showToast: (text: string) => void;
}) {
  const query = trpc.feedback.mine.useQuery();
  const appeal = trpc.feedback.appeal.useMutation();
  const [selected, setSelected] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  return (
    <section className="sky-card pad" style={{ marginTop: 16 }}>
      <div className="sky-eyebrow">Your peer responses</div>
      <h2 className="sky-card-title">Review status and appeals</h2>
      <p className="sky-muted">
        Pending feedback earns no coins. Approved constructive feedback earns 3
        coins once. A human reviewer can reconsider a rejection.
      </p>
      {query.isLoading && <p role="status">Loading your feedback…</p>}
      {query.isError && (
        <p role="alert">
          Review status could not be loaded.{" "}
          <button className="sky-quiet-btn" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      {!query.isLoading && !query.isError && !query.data?.length && (
        <p>No feedback submitted yet.</p>
      )}
      {query.data?.map(item => (
        <article className="sky-feedback" key={item.id}>
          <div className="sky-feedback-top">
            <strong>
              {item.status === "pending"
                ? "Pending human review"
                : item.status === "approved"
                  ? "Approved"
                  : "Not approved"}
            </strong>
            <span>
              {item.status === "approved"
                ? "+3 coins, awarded once"
                : "No reward yet"}
            </span>
          </div>
          <p>{item.body}</p>
          <p className="sky-muted">
            {item.aiReason || "A review note is not available yet."}
          </p>
          {item.status === "rejected" && (
            <button
              className="sky-quiet-btn"
              onClick={() => {
                setSelected(item.id);
                setReason("");
              }}
            >
              Request human reconsideration
            </button>
          )}
          {selected === item.id && (
            <div>
              <label className="sky-label" htmlFor={`appeal-${item.id}`}>
                Explain what should be reconsidered
              </label>
              <textarea
                id={`appeal-${item.id}`}
                className="sky-textarea"
                maxLength={1000}
                value={reason}
                onChange={event => setReason(event.target.value)}
              />
              <button
                className="sky-primary-btn"
                disabled={appeal.isPending || reason.trim().length < 10}
                onClick={() =>
                  appeal.mutate(
                    { id: item.id, reason },
                    {
                      onSuccess: () => {
                        setSelected(null);
                        void query.refetch();
                        showToast(
                          "Appeal saved for the owner review queue. No additional coins have been awarded."
                        );
                      },
                      onError: () =>
                        showToast(
                          "Appeal could not be saved. Keep your explanation and retry."
                        ),
                    }
                  )
                }
              >
                {appeal.isPending ? "Saving…" : "Send appeal"}
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
