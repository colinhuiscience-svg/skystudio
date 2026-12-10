import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { registerUnsavedWork, getClientAuthorization } from "@/lib/authSession";
import BetaDialog, {
  registerWorkspaceDirtyCheck,
} from "@/components/BetaDialog";
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
} from "@/lib/pagination";
import { storageErrorMessage } from "@/lib/storageErrors";

export default function FeedbackReviewPanel({
  showToast,
}: {
  showToast: (text: string) => void;
}) {
  const query = trpc.feedback.minePage.useInfiniteQuery(
    { limit: 30 },
    { getNextPageParam: nextHistoryPage, retry: false }
  );
  const items = flattenHistoryPages(query.data);
  const appeal = trpc.feedback.appeal.useMutation();
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [reason, setReason] = useState("");
  const reasons = useRef<Record<number, string>>({});
  const revisions = useRef<Record<number, number>>({});
  const inFlight = useRef(false);
  const [failure, setFailure] = useState("");
  const dirtyToken = useRef({});
  useEffect(() => {
    const check = () =>
      inFlight.current ||
      Object.values(reasons.current).some(value => Boolean(value));
    const unregister = registerUnsavedWork(dirtyToken.current, check);
    const unregisterWorkspace = registerWorkspaceDirtyCheck(
      dirtyToken.current,
      check
    );
    const warn = (event: BeforeUnloadEvent) => {
      if (!check()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      unregister();
      unregisterWorkspace();
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  return (
    <section className="sky-card pad" style={{ marginTop: 16 }}>
      <div className="sky-eyebrow">Your peer responses</div>
      <h2 className="sky-card-title">Review status and appeals</h2>
      <p className="sky-muted">
        Pending feedback earns no coins. Approved constructive feedback earns 3
        coins once. A human reviewer can reconsider a rejection.
      </p>
      {failure && <p role="alert">{failure}</p>}
      {query.isLoading && <p role="status">Loading your feedback…</p>}
      {query.isError && (
        <p role="alert">
          Review status could not be loaded.{" "}
          <button className="sky-quiet-btn" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      <HistoryPagination
        count={items.length}
        noun="feedback entries"
        hasNextPage={query.hasNextPage}
        isFetching={query.isFetching}
        loadMore={() => query.fetchNextPage()}
      />
      {!query.isLoading && !query.isError && !items.length && (
        <p>No feedback submitted yet.</p>
      )}
      {items.map(item => (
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
                setReason(reasons.current[item.id] || "");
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
                onChange={event => {
                  revisions.current[item.id] =
                    (revisions.current[item.id] || 0) + 1;
                  reasons.current[item.id] = event.target.value;
                  setReason(event.target.value);
                }}
              />
              <button
                className="sky-primary-btn"
                disabled={appeal.isPending || reason.trim().length < 10}
                onClick={() => {
                  if (
                    inFlight.current ||
                    appeal.isPending ||
                    reason.trim().length < 10
                  )
                    return;
                  inFlight.current = true;
                  setFailure("");
                  const submittedReason = reason;
                  const submittedRevision = revisions.current[item.id] || 0;
                  appeal.mutate(
                    { id: item.id, reason },
                    {
                      onSuccess: () => {
                        inFlight.current = false;
                        if (
                          (revisions.current[item.id] || 0) ===
                            submittedRevision &&
                          reasons.current[item.id] === submittedReason
                        ) {
                          delete reasons.current[item.id];
                          setSelected(current =>
                            current === item.id ? null : current
                          );
                          if (selectedRef.current === item.id)
                            setReason(current =>
                              current === submittedReason ? "" : current
                            );
                        }
                        void query.refetch();
                        showToast(
                          "Appeal saved for the owner review queue. No additional coins have been awarded."
                        );
                      },
                      onError: error => {
                        inFlight.current = false;
                        const message =
                          storageErrorMessage(error) ??
                          "Appeal could not be saved. Keep your explanation and retry.";
                        setFailure(message);
                        showToast(message);
                      },
                    }
                  );
                }}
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

type SafetyTarget = "article" | "feedback" | "user" | "team";
/** Existing report/block APIs only; reports never hide or delete shared content. */
export function SafetyControls({
  targetType,
  targetId,
  label,
  reference = "",
  userId,
  selfId,
  disabled = false,
  showToast,
  onBlocked,
}: {
  targetType: SafetyTarget;
  targetId: number;
  label: string;
  reference?: string;
  userId?: number;
  selfId?: number;
  disabled?: boolean;
  showToast: (text: string) => void;
  onBlocked?: (userId: number) => void;
}) {
  const report = trpc.moderation.report.useMutation({ retry: false });
  const block = trpc.moderation.block.useMutation({ retry: false });
  const utils = trpc.useUtils();
  const [reportTarget, setReportTarget] = useState<SafetyTarget | null>(null);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [failure, setFailure] = useState("");
  const inFlight = useRef(false);
  const blockInFlight = useRef(false);
  const token = useRef({});
  const latest = useRef<() => boolean>(() => false);
  latest.current = () => Boolean(reason || details) || inFlight.current;
  useEffect(() => {
    const check = () => latest.current();
    const unregister = registerUnsavedWork(token.current, check);
    const unregisterWorkspace = registerWorkspaceDirtyCheck(
      token.current,
      check
    );
    const warn = (event: BeforeUnloadEvent) => {
      if (!check()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      unregister();
      unregisterWorkspace();
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  const dismiss = () => {
    if (inFlight.current || report.isPending) return;
    if (
      latest.current() &&
      !window.confirm(
        "Discard this unsaved report? Choose Cancel to keep your explanation here."
      )
    )
      return;
    latest.current = () => false;
    setReason("");
    setDetails("");
    setFailure("");
    setReportTarget(null);
  };
  const canBlock =
    Number.isSafeInteger(selfId) &&
    Number.isSafeInteger(userId) &&
    Boolean(userId && userId !== selfId);
  const fieldId = `safety-${targetType}-${targetId}-${reference.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <div className="sky-request-actions">
      <button
        type="button"
        className="sky-quiet-btn"
        disabled={disabled || report.isPending || block.isPending}
        onClick={() => {
          if (
            disabled ||
            getClientAuthorization().blocked ||
            report.isPending ||
            block.isPending
          )
            return;
          setFailure("");
          setReportTarget(targetType);
        }}
      >
        Report {label}
      </button>
      {canBlock && targetType !== "user" && (
        <button
          type="button"
          className="sky-quiet-btn"
          disabled={disabled || report.isPending || block.isPending}
          onClick={() => {
            if (
              disabled ||
              getClientAuthorization().blocked ||
              report.isPending ||
              block.isPending
            )
              return;
            setFailure("");
            setReportTarget("user");
          }}
        >
          Report user
        </button>
      )}
      {canBlock && (
        <button
          type="button"
          className="sky-quiet-btn"
          disabled={disabled || report.isPending || block.isPending}
          onClick={() => {
            if (
              disabled ||
              getClientAuthorization().blocked ||
              blockInFlight.current ||
              block.isPending
            )
              return;
            if (
              !window.confirm(
                "Block this user? New contact and team access are restricted in both directions. Shared contributions are preserved."
              )
            )
              return;
            blockInFlight.current = true;
            setFailure("");
            block.mutate(
              { userId: userId! },
              {
                onSuccess: () => {
                  blockInFlight.current = false;
                  void utils.articles.list.invalidate();
                  void utils.articles.listPage.invalidate();
                  void utils.articles.byId.invalidate();
                  void utils.articles.feedbackPage.invalidate();
                  void utils.partnerships.invalidate();
                  void utils.teams.invalidate();
                  onBlocked?.(userId!);
                  showToast(
                    "User blocked. New contact and team access are restricted; shared contributions are preserved."
                  );
                },
                onError: error => {
                  blockInFlight.current = false;
                  const message =
                    storageErrorMessage(error) ??
                    "Blocking was not confirmed. Retry when connected.";
                  setFailure(message);
                  showToast(message);
                },
              }
            );
          }}
        >
          {block.isPending ? "Blocking…" : "Block user"}
        </button>
      )}
      {failure && !reportTarget && <p role="alert">{failure}</p>}
      {reportTarget && (
        <BetaDialog
          title={`Report ${reportTarget === "user" ? "user" : label}`}
          onClose={dismiss}
          dismissDisabled={report.isPending}
        >
          <p className="sky-muted">
            Identify the concern briefly. Do not include passwords, sensitive
            research or personal participant details. Saving a report does not
            delete content. Response timing is not confirmed.
          </p>
          <p className="sky-muted">
            Reference: {reference || `${targetType} ${targetId}`}
          </p>
          <label className="sky-label" htmlFor={`${fieldId}-reason`}>
            Reason (up to 64 characters)
          </label>
          <input
            id={`${fieldId}-reason`}
            className="sky-input"
            value={reason}
            maxLength={64}
            disabled={report.isPending}
            onChange={event => setReason(event.target.value)}
          />
          <label className="sky-label" htmlFor={`${fieldId}-details`}>
            Optional minimal details (up to 2,000 characters)
          </label>
          <textarea
            id={`${fieldId}-details`}
            className="sky-textarea"
            value={details}
            maxLength={2000}
            disabled={report.isPending}
            onChange={event => setDetails(event.target.value)}
          />
          {failure && <p role="alert">{failure}</p>}
          <div className="sky-modal-actions">
            <button
              type="button"
              className="sky-quiet-btn"
              onClick={dismiss}
              disabled={report.isPending}
            >
              Cancel report
            </button>
            <button
              type="button"
              className="sky-primary-btn"
              disabled={disabled || report.isPending || !reason.trim()}
              onClick={() => {
                if (
                  disabled ||
                  getClientAuthorization().blocked ||
                  inFlight.current ||
                  report.isPending ||
                  !reason.trim()
                )
                  return;
                inFlight.current = true;
                setFailure("");
                report.mutate(
                  {
                    targetType: reportTarget,
                    targetId: reportTarget === "user" ? userId! : targetId,
                    reason: reason.trim().slice(0, 64),
                    details: [reference.slice(0, 200), details.slice(0, 2000)]
                      .filter(Boolean)
                      .join("\n"),
                  },
                  {
                    onSuccess: () => {
                      inFlight.current = false;
                      latest.current = () => false;
                      setReason("");
                      setDetails("");
                      setReportTarget(null);
                      showToast("Report saved for review");
                    },
                    onError: error => {
                      inFlight.current = false;
                      const message =
                        storageErrorMessage(error) ??
                        "Report could not be saved. Your explanation is kept; retry when connected.";
                      setFailure(message);
                      showToast(message);
                    },
                  }
                );
              }}
            >
              {report.isPending ? "Saving…" : "Save report"}
            </button>
          </div>
        </BetaDialog>
      )}
    </div>
  );
}
