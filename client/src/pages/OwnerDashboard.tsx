import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  BarChart3,
  LockKeyhole,
  Users,
  FileText,
  MessageCircle,
  Heart,
  RefreshCw,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
} from "@/lib/pagination";
import { storageErrorMessage } from "@/lib/storageErrors";

type Phase = "beta" | "public";
type QueueName = "focuses" | "feedback" | "appeals" | "reports" | "blockers";
type DecisionOption = { value: string; label: string; maxLength?: number };

export function ownerReasonError(reason: string, maxLength = 1000) {
  const trimmed = reason.trim();
  if (trimmed.length < 10)
    return "Write a specific reason of at least 10 characters before confirming.";
  if (trimmed.length > maxLength)
    return `Keep the reason within ${maxLength} characters.`;
  return "";
}

export function isOwnerAccessError(message = "") {
  return [
    "OWNER_ACCESS_REQUIRED",
    "UNAUTHORIZED",
    "SESSION_EXPIRED",
    "FORBIDDEN",
  ].some(code => message.includes(code));
}

export function ownerActionError(message = "") {
  if (isOwnerAccessError(message))
    return "Owner access has expired. Check access again before continuing.";
  if (message.includes("AUTH_RATE_LIMITED") || message.includes("RATE_LIMIT"))
    return "Too many attempts. Wait a few minutes, then try again.";
  if (message.includes("NOT_FOUND") || message.includes("CONFLICT"))
    return "This item may have changed or left the queue. Refresh the queues before trying again.";
  if (message.includes("REVIEW_REASON_REQUIRED"))
    return "A specific review reason is required. Check the note and try again.";
  return "The action could not be confirmed. Your note is kept here. Check the queues before retrying.";
}

export function canConfirmOwnerPhase(
  current: Phase,
  target: Phase,
  confirmation: string,
  acknowledged: boolean,
  pending = false
) {
  return (
    current !== target &&
    confirmation.trim() === target.toUpperCase() &&
    acknowledged &&
    !pending
  );
}

export function ownerEventLabel(name: string) {
  const labels: Record<string, string> = {
    studio_opened: "Studio opened",
    focus_saved: "Focus saved",
    draft_saved: "Draft saved",
    article_published: "Article published",
    feedback_submitted: "Feedback submitted",
    paper_saved: "Paper saved",
    onboarding_completed: "Onboarding completed",
  };
  return labels[name] || name.replaceAll("_", " ");
}

function formatOwnerDate(value: Date | string | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not recorded"
    : date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function QueueState({
  loading,
  error,
  retry,
  children,
}: {
  loading: boolean;
  error: boolean;
  retry: () => void;
  children: ReactNode;
}) {
  if (loading)
    return (
      <p className="owner-ui-notice" role="status">
        Loading this data…
      </p>
    );
  if (error)
    return (
      <div className="owner-ui-notice" role="alert">
        <p>
          This data could not be loaded. Refresh to confirm the latest state
          before acting.
        </p>
        <button type="button" className="sky-quiet-btn" onClick={retry}>
          Retry loading <RefreshCw size={14} aria-hidden="true" />
        </button>
      </div>
    );
  return <>{children}</>;
}

// Keep the reason and explicit confirmation beside the item. No bulk decisions.
export function OwnerDecision({
  itemKey,
  options,
  onDecision,
  disabled = false,
  maxLength = 1000,
  note,
}: {
  itemKey: string;
  options: DecisionOption[];
  onDecision: (value: string, reason: string) => Promise<void | boolean>;
  disabled?: boolean;
  maxLength?: number;
  note?: string;
}) {
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [stagedDecision, setStagedDecision] = useState<
    | {
        run: typeof onDecision;
      }
    | undefined
  >();
  const selected = options.find(option => option.value === choice);
  const reasonLimit = selected?.maxLength ?? maxLength;
  const reasonId = `owner-reason-${itemKey}`;
  const busy = pending || disabled;
  return (
    <div className="owner-ui-decision">
      <div
        className="owner-ui-actions"
        role="group"
        aria-label="Choose a manual action"
      >
        {options.map(option => (
          <button
            type="button"
            className="sky-quiet-btn"
            key={option.value}
            aria-pressed={choice === option.value}
            disabled={busy}
            onClick={() => {
              setChoice(option.value);
              setError("");
              // Bind confirmation to the evidence displayed when the action was chosen.
              setStagedDecision({ run: onDecision });
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      {selected && (
        <form
          aria-busy={busy}
          onSubmit={async event => {
            event.preventDefault();
            if (busy) return;
            const invalid = ownerReasonError(reason, reasonLimit);
            if (invalid) {
              setError(invalid);
              return;
            }
            setPending(true);
            setError("");
            try {
              const changed = await (stagedDecision?.run ?? onDecision)(
                choice,
                reason.trim()
              );
              if (changed === false) {
                setError(
                  "No decision change was confirmed. Your note is kept here. Review the refreshed item before choosing an action again."
                );
                return;
              }
              setChoice("");
              setReason("");
              setStagedDecision(undefined);
            } catch (failure) {
              setError(
                storageErrorMessage(failure) ??
                  ownerActionError(
                    failure instanceof Error ? failure.message : ""
                  )
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="sky-label" htmlFor={reasonId}>
            Reason for {selected.label.toLowerCase()}
          </label>
          <textarea
            id={reasonId}
            className="sky-textarea"
            value={reason}
            onChange={event => {
              setReason(event.target.value);
              setError("");
            }}
            required
            minLength={10}
            maxLength={reasonLimit}
            rows={3}
            disabled={busy}
            aria-describedby={`${reasonId}-note`}
            aria-invalid={Boolean(error)}
            placeholder="Explain the evidence and your decision."
          />
          <p id={`${reasonId}-note`} className="sky-field-note">
            10–{reasonLimit} characters after trimming.{" "}
            {note || "The reason is recorded with this decision."}
          </p>
          {error && (
            <p className="sky-intentional-error" role="alert">
              {error}
            </p>
          )}
          <div className="owner-ui-actions">
            <button
              type="submit"
              className="sky-primary-btn"
              disabled={busy || Boolean(ownerReasonError(reason, reasonLimit))}
            >
              {pending ? "Saving decision…" : `Confirm: ${selected.label}`}
            </button>
            <button
              type="button"
              className="sky-quiet-btn"
              disabled={busy}
              onClick={() => {
                setChoice("");
                setError("");
                setStagedDecision(undefined);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// Component-scoped additions reuse the studio's light/dark cloud palette. No shared stylesheet edits.
const ownerUiCss = `
.utility-owner .owner-ui-section { max-width:1180px; margin:0 auto; padding:24px clamp(24px,4vw,40px); border:1px solid var(--utility-line); border-top:0; background:var(--utility-paper); }
.utility-owner .owner-ui-heading { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-bottom:16px; }
.utility-owner .owner-ui-heading h2 { margin:0; font:500 27px/1.15 var(--font-display); letter-spacing:-.02em; }
.utility-owner .owner-ui-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:12px; }
.utility-owner .owner-ui-actions .sky-quiet-btn[aria-pressed="true"] { background:var(--utility-action); color:var(--utility-action-text); }
.utility-owner .owner-ui-notice { padding:16px 0; color:var(--utility-muted); font-size:14px; line-height:1.6; }
.utility-owner .owner-ui-notice p { margin:0 0 12px; }
.utility-owner .owner-ui-subtle { margin:8px 0 16px; color:var(--utility-muted); font-size:13px; line-height:1.6; }
.utility-owner .owner-ui-tabs { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
.utility-owner .owner-ui-tabs button { min-height:44px; padding:9px 12px; border:1px solid var(--utility-line); border-radius:4px; background:transparent; color:var(--utility-ink); font:600 13px/1.4 var(--font-ui); cursor:pointer; }
.utility-owner .owner-ui-tabs button[aria-pressed="true"] { background:var(--utility-action); color:var(--utility-action-text); border-color:var(--utility-action); }
.utility-owner .owner-ui-tabs button:hover { opacity:.88; }
.utility-owner .owner-ui-filters { display:flex; flex-wrap:wrap; align-items:end; gap:12px; margin-bottom:18px; }
.utility-owner .owner-ui-filters label { display:grid; gap:7px; flex:1 1 220px; }
.utility-owner .owner-ui-filters .owner-ui-check { display:flex; align-items:center; flex:0 1 auto; min-height:46px; font-size:13px; gap:9px; }
.utility-owner input[type="checkbox"] { width:18px; height:18px; accent-color:var(--utility-link); flex:none; }
.utility-owner .owner-ui-item { padding:20px 0; border-top:1px solid var(--utility-line); }
.utility-owner .owner-ui-item h3 { margin:0 0 8px; font:600 17px/1.4 var(--font-ui); }
.utility-owner .owner-ui-meta { display:flex; flex-wrap:wrap; gap:6px 16px; margin:0 0 12px; color:var(--utility-muted); font:400 12px/1.5 var(--font-meta); }
.utility-owner .owner-ui-body { margin:8px 0; font-size:15px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; }
.utility-owner .owner-ui-context { margin:12px 0; padding:12px; background:var(--utility-field); border:1px solid var(--utility-line); font-size:13px; line-height:1.6; }
.utility-owner .owner-ui-context p { margin:6px 0 0; white-space:pre-wrap; }
.utility-owner .owner-ui-decision form, .utility-owner .owner-ui-phase-confirm { margin-top:16px; padding:16px; border:1px solid var(--utility-line); background:var(--utility-field); }
.utility-owner .owner-ui-decision label { display:block; margin-bottom:8px; }
.utility-owner .owner-ui-decision .sky-textarea { min-height:90px; resize:vertical; }
.utility-owner .owner-ui-phase-confirm label { display:block; margin:12px 0 8px; }
.utility-owner .owner-ui-phase-confirm .owner-ui-check { display:flex; gap:10px; align-items:flex-start; font-size:13px; line-height:1.6; }
.utility-owner .owner-ui-table-wrap { overflow-x:auto; }
.utility-owner .owner-ui-table { width:100%; border-collapse:collapse; font-size:14px; text-align:left; }
.utility-owner .owner-ui-table th, .utility-owner .owner-ui-table td { padding:11px 12px; border-bottom:1px solid var(--utility-line); vertical-align:top; }
.utility-owner .owner-ui-table th { font-weight:600; color:var(--utility-muted); }
.utility-owner .owner-ui-table td:not(:first-child), .utility-owner .owner-ui-table th:not(:first-child) { text-align:right; font-variant-numeric:tabular-nums; }
.utility-owner .owner-ui-links { display:flex; flex-wrap:wrap; gap:16px; margin-top:16px; font-size:13px; }
.utility-owner .owner-ui-links a { color:var(--utility-link); text-underline-offset:4px; }
.utility-owner .owner-ui-success { margin:12px 0; padding:12px; color:var(--utility-success); background:var(--utility-success-bg); border:1px solid var(--utility-line); font-size:14px; line-height:1.5; }
@media(max-width:560px) { .utility-owner .owner-ui-section { padding:24px; } .utility-owner .owner-ui-decision form { padding:12px; } .utility-owner .owner-ui-actions .sky-primary-btn { width:100%; } .utility-owner .owner-ui-table th, .utility-owner .owner-ui-table td { padding:10px 6px; } }
`;

export default function OwnerDashboard() {
  const status = trpc.owner.status.useQuery(undefined, { retry: false });
  const [days, setDays] = useState(30);
  const [code, setCode] = useState("");
  const [accessMessage, setAccessMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [queueName, setQueueName] = useState<QueueName>("focuses");
  const [search, setSearch] = useState("");
  const [includeClosed, setIncludeClosed] = useState(false);
  const [phaseTarget, setPhaseTarget] = useState<Phase | null>(null);
  const [phaseConfirmation, setPhaseConfirmation] = useState("");
  const [phaseAcknowledged, setPhaseAcknowledged] = useState(false);
  const [phaseError, setPhaseError] = useState("");
  const [locallyLocked, setLocallyLocked] = useState(false);
  const [activeOffset, setActiveOffset] = useState(0);
  const [closedOffset, setClosedOffset] = useState(0);
  const [lockError, setLockError] = useState("");
  const queryClient = useQueryClient();
  const ownerEnabled =
    Boolean(status.data?.owner) && !status.isError && !locallyLocked;
  const analytics = trpc.owner.analytics.useQuery(
    { days },
    { enabled: ownerEnabled, retry: false }
  );
  const activation = trpc.owner.activation.useQuery(
    { days },
    { enabled: ownerEnabled, retry: false }
  );
  const feedbackPage = trpc.owner.pendingFeedbackPage.useInfiniteQuery(
    { limit: 30 },
    { enabled: ownerEnabled, getNextPageParam: nextHistoryPage, retry: false }
  );
  const focusPage = trpc.owner.pendingFocusPage.useInfiniteQuery(
    { limit: 30 },
    { enabled: ownerEnabled, getNextPageParam: nextHistoryPage, retry: false }
  );
  const blockersPage = trpc.owner.blockersPage.useInfiniteQuery(
    { limit: 30 },
    { enabled: ownerEnabled, getNextPageParam: nextHistoryPage, retry: false }
  );
  // Preserve existing item shapes/rendering, without claiming a complete queue.
  const queues = {
    data: ownerEnabled
      ? {
          feedback: flattenHistoryPages(
            feedbackPage.data,
            item => item.feedback.id
          ),
          focuses: flattenHistoryPages(focusPage.data),
          blockers: flattenHistoryPages(blockersPage.data),
        }
      : undefined,
    isLoading:
      feedbackPage.isLoading || focusPage.isLoading || blockersPage.isLoading,
    isError: feedbackPage.isError || focusPage.isError || blockersPage.isError,
    isFetching:
      feedbackPage.isFetching ||
      focusPage.isFetching ||
      blockersPage.isFetching,
    refetch: () =>
      Promise.all([
        feedbackPage.refetch(),
        focusPage.refetch(),
        blockersPage.refetch(),
      ]),
  };
  const selectedQueuePage =
    queueName === "focuses"
      ? focusPage
      : queueName === "blockers"
        ? blockersPage
        : feedbackPage;
  const activeReportsPage = trpc.owner.reportsPage.useQuery(
    { status: "open", limit: 100, offset: activeOffset },
    { enabled: ownerEnabled, retry: false }
  );
  const closedReportsPage = trpc.owner.reportsPage.useQuery(
    { status: "closed", limit: 100, offset: closedOffset },
    { enabled: ownerEnabled && includeClosed, retry: false }
  );
  const unlock = trpc.owner.unlock.useMutation({
    onSuccess: async () => {
      setCode("");
      setLocallyLocked(false);
      await status.refetch();
    },
  });
  const lock = trpc.owner.lock.useMutation();
  const reviewFeedback = trpc.owner.reviewFeedback.useMutation();
  const reviewFocus = trpc.owner.reviewFocus.useMutation();
  const resolveReport = trpc.owner.resolveReport.useMutation();
  const articleVisibility = trpc.owner.articleVisibility.useMutation();
  const triageBlocker = trpc.owner.triageBlocker.useMutation();
  const setPhase = trpc.owner.setPhase.useMutation();
  const mutations = [
    reviewFeedback,
    reviewFocus,
    resolveReport,
    articleVisibility,
    triageBlocker,
    setPhase,
  ];
  const accessDenied = [
    analytics,
    activation,
    feedbackPage,
    focusPage,
    blockersPage,
    activeReportsPage,
    ...(includeClosed ? [closedReportsPage] : []),
    ...mutations,
  ].some(item => item.isError && isOwnerAccessError(item.error?.message));
  const reviewBusy =
    lock.isPending ||
    mutations.some(item => item.isPending) ||
    queues.isFetching ||
    activeReportsPage.isFetching ||
    (includeClosed && closedReportsPage.isFetching);
  const lockOwner = async () => {
    if (lock.isPending) return;
    setLockError("");
    try {
      const result = await lock.mutateAsync();
      if (result.success !== true) throw new Error("OWNER_LOCK_UNCONFIRMED");
      // Hide immediately, even if a stale observer still holds owner:true.
      setLocallyLocked(true);
      setCode("");
      setNotice("");
      setSearch("");
      setPhaseTarget(null);
      setPhaseConfirmation("");
      setPhaseAcknowledged(false);
      setPhaseError("");
      setActiveOffset(0);
      setClosedOffset(0);
      setIncludeClosed(false);
      const queryKey = getQueryKey(trpc.owner);
      let cancellation: Promise<void>;
      try {
        cancellation = queryClient.cancelQueries({ queryKey });
      } finally {
        queryClient.removeQueries({ queryKey });
      }
      // The confirmed lock and cache removal do not depend on cancellation settling.
      void cancellation.catch(() => undefined);
    } catch {
      setLockError(
        "Owner lock could not be confirmed. Check access and try again."
      );
    }
  };
  const lockControl = (
    <>
      <button
        type="button"
        className="sky-quiet-btn"
        disabled={lock.isPending || mutations.some(item => item.isPending)}
        onClick={lockOwner}
      >
        <LockKeyhole size={14} aria-hidden="true" />
        {lock.isPending ? "Locking…" : "Lock owner dashboard"}
      </button>
      {lockError && (
        <p className="sky-intentional-error" role="alert">
          {lockError}
        </p>
      )}
    </>
  );
  const recheckAccess = async () => {
    const checked = await status.refetch();
    if (checked.data?.owner && !checked.isError) {
      mutations.forEach(mutation => mutation.reset());
      void analytics.refetch();
      void activation.refetch();
      void queues.refetch();
      void activeReportsPage.refetch();
      if (includeClosed) void closedReportsPage.refetch();
    }
  };
  const afterDecision = async (text: string) => {
    setNotice(text);
    await queues.refetch();
    await activeReportsPage.refetch();
    if (includeClosed) await closedReportsPage.refetch();
    void analytics.refetch();
  };

  if (status.isLoading)
    return (
      <main className="utility-screen utility-owner owner-shell">
        <div className="sky-loading" role="status">
          Checking owner access…
        </div>
      </main>
    );
  if (status.isError)
    return (
      <main className="utility-screen utility-owner owner-shell">
        <section className="owner-gate">
          <div className="sky-eyebrow">
            <LockKeyhole size={13} aria-hidden="true" /> Owner access
            unavailable
          </div>
          <h1>SKY operations.</h1>
          <p role="alert">
            Owner access could not be checked. Private data remains hidden.
          </p>
          <button
            type="button"
            className="sky-primary-btn"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            {status.isFetching ? "Checking…" : "Retry access check"}
          </button>
        </section>
      </main>
    );
  if (!status.data?.owner || locallyLocked)
    return (
      <main className="utility-screen utility-owner owner-shell">
        <section className="owner-gate">
          <div className="sky-eyebrow">
            <LockKeyhole size={13} aria-hidden="true" /> Private owner room
          </div>
          <h1>SKY operations.</h1>
          <p>
            Enter the separate owner code to view beta analytics and manually
            review the queues. The code is not saved in browser storage.
          </p>
          <form
            onSubmit={event => {
              event.preventDefault();
              setAccessMessage("");
              if (unlock.isPending || code.length < 8 || code.length > 128)
                return;
              unlock.mutate(
                { code },
                {
                  onError: error =>
                    setAccessMessage(
                      error.message.includes("OWNER_CODE_INVALID")
                        ? "That owner code is not correct."
                        : error.message.includes("RATE_LIMIT")
                          ? "Too many attempts. Wait a few minutes before trying again."
                          : "Owner access could not be opened. Please try again."
                    ),
                }
              );
            }}
          >
            <input
              className="sky-input"
              type="password"
              value={code}
              onChange={event => setCode(event.target.value)}
              placeholder="Owner access code"
              aria-label="Owner access code"
              autoComplete="off"
              required
              minLength={8}
              maxLength={128}
              disabled={unlock.isPending}
            />
            <button
              type="submit"
              className="sky-primary-btn"
              disabled={unlock.isPending || code.length < 8}
            >
              {unlock.isPending ? "Opening…" : "Open owner dashboard"}{" "}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </form>
          {accessMessage && (
            <div className="sky-intentional-error" role="alert">
              {accessMessage}
            </div>
          )}
        </section>
      </main>
    );
  if (accessDenied)
    return (
      <main className="utility-screen utility-owner owner-shell">
        <section className="owner-gate">
          <div className="sky-eyebrow">
            <LockKeyhole size={13} aria-hidden="true" /> Owner session required
          </div>
          <h1>SKY operations.</h1>
          <p role="alert">
            Owner access has expired or was denied. Cached private data is
            hidden and review actions are disabled.
          </p>
          <button
            type="button"
            className="sky-primary-btn"
            disabled={status.isFetching}
            onClick={() => void recheckAccess()}
          >
            {status.isFetching ? "Checking…" : "Check owner access again"}
          </button>
          {lockControl}
        </section>
      </main>
    );

  const phase = status.data.phase;
  const data = analytics.data;
  const queueData = queues.data;
  const isOpen = (report: { status: string }) =>
    report.status === "open" || report.status === "reviewing";
  const isReportQueue = queueName === "reports" || queueName === "appeals";
  const activeReportItems: NonNullable<typeof activeReportsPage.data>["items"] =
    activeReportsPage.data?.items ?? [];
  const appeals = activeReportItems.filter(
    report => report.targetType === "feedback_appeal"
  );
  const reports = activeReportItems.filter(
    report => report.targetType !== "feedback_appeal"
  );
  const activeAppeals = appeals.filter(isOpen);
  const activeReports = reports.filter(isOpen);
  const counts: Record<QueueName, number> = {
    focuses: queueData?.focuses.length || 0,
    feedback: queueData?.feedback.length || 0,
    appeals: activeAppeals.length,
    reports: activeReports.length,
    blockers: queueData?.blockers.length || 0,
  };
  const matches = (...values: (string | number | null | undefined)[]) =>
    values.some(value =>
      String(value ?? "")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    );
  const feedbackOptions = [
    { value: "approved", label: "Approve feedback" },
    { value: "rejected", label: "Reject feedback" },
  ];
  const reportOptions = [
    { value: "reviewing", label: "Start review" },
    { value: "resolved", label: "Resolve report" },
    { value: "dismissed", label: "Dismiss report" },
  ];
  const feedbackDecision = async (
    id: number,
    value: string,
    reason: string
  ) => {
    const result = await reviewFeedback.mutateAsync({
      id,
      status: value as "approved" | "rejected",
      reason,
    });
    await afterDecision(
      result.changed === false
        ? `Feedback #${id} was already reviewed. The queue has been refreshed.`
        : `Feedback #${id} ${value}. Related open appeals are resolved by the human decision.`
    );
  };
  const renderReports = (items: typeof reports, appeal: boolean) => {
    const filtered = items.filter(
      item =>
        (includeClosed || isOpen(item)) &&
        matches(
          item.id,
          item.reporterId,
          item.targetId,
          item.targetType,
          item.reason,
          item.details,
          item.evidence,
          item.reviewerNote
        )
    );
    return filtered.length ? (
      filtered.map(report => {
        const linkedFeedback =
          appeal && !feedbackPage.isError && !feedbackPage.isLoading
            ? queueData?.feedback.find(
                item => item.feedback.id === report.targetId
              )
            : undefined;
        return (
          <article className="owner-ui-item" key={report.id}>
            <h3>
              {appeal ? "Feedback appeal" : "Report"} #{report.id} ·{" "}
              {report.reason}
            </h3>
            <div className="owner-ui-meta">
              <span>{report.status}</span>
              <span>
                Target: {report.targetType} #{report.targetId}
              </span>
              <span>Reporter #{report.reporterId}</span>
              <span>{formatOwnerDate(report.createdAt)}</span>
            </div>
            <p className="owner-ui-body">
              {report.details || "No additional details supplied."}
            </p>
            {report.evidence && (
              <div className="owner-ui-context">
                <strong>Submitted evidence</strong>
                <p>{report.evidence}</p>
              </div>
            )}
            {report.reviewerNote && (
              <div className="owner-ui-context">
                <strong>Recorded reviewer note</strong>
                <p>{report.reviewerNote}</p>
              </div>
            )}
            {linkedFeedback && (
              <div className="owner-ui-context">
                <strong>
                  {linkedFeedback.article.title} · Feedback #
                  {linkedFeedback.feedback.id} by{" "}
                  {linkedFeedback.author.name || "Unnamed student"}
                </strong>
                <p>{linkedFeedback.feedback.body}</p>
                <p>
                  Prior decision / routing note:{" "}
                  {linkedFeedback.feedback.aiReason || "No note recorded."}
                </p>
              </div>
            )}
            {appeal && !linkedFeedback && (
              <p className="owner-ui-subtle">
                This feedback is not in the loaded pending-feedback pages. Load
                older Feedback or refresh before deciding. Updating the appeal
                report alone does not approve feedback or grant a reward.
              </p>
            )}
            {report.targetType === "article" && (
              <p className="owner-ui-subtle">
                Article visibility is separate from report status. Hiding is
                reversible and does not delete the article or its revisions.
                Current visibility is not supplied by this queue; inspect the
                article before deciding.
              </p>
            )}
            <OwnerDecision
              itemKey={`report-${report.id}`}
              disabled={reviewBusy}
              maxLength={linkedFeedback && isOpen(report) ? 1000 : 4000}
              options={
                linkedFeedback && isOpen(report)
                  ? feedbackOptions
                  : report.targetType === "article"
                    ? [
                        ...reportOptions,
                        {
                          value: "hide",
                          label: "Hide article (reversible)",
                          maxLength: 1000,
                        },
                        {
                          value: "restore",
                          label: "Restore article visibility",
                          maxLength: 1000,
                        },
                      ]
                    : reportOptions
              }
              onDecision={async (value, reason) => {
                if (linkedFeedback && isOpen(report)) {
                  await feedbackDecision(
                    linkedFeedback.feedback.id,
                    value,
                    reason
                  );
                  return;
                }
                if (
                  report.targetType === "article" &&
                  (value === "hide" || value === "restore")
                ) {
                  await articleVisibility.mutateAsync({
                    articleId: report.targetId,
                    hidden: value === "hide",
                    reason,
                  });
                  await afterDecision(
                    `Article #${report.targetId} ${value === "hide" ? "hidden from public view; no content was deleted" : "visibility restored"}. Report status is unchanged.`
                  );
                } else {
                  let result;
                  try {
                    result = await resolveReport.mutateAsync({
                      id: report.id,
                      status: value as "reviewing" | "resolved" | "dismissed",
                      reviewerNote: reason,
                    });
                  } catch (failure) {
                    await afterDecision(
                      `Report #${report.id} could not be confirmed. Review the refreshed queue; your note is kept here.`
                    );
                    throw failure;
                  }
                  if (result?.changed !== true) {
                    await afterDecision(
                      `Report #${report.id} was not changed. Review the refreshed queue; your note is kept here.`
                    );
                    return false;
                  }
                  await afterDecision(
                    `Report #${report.id} marked ${result.status}. Article visibility and feedback decisions are unchanged.`
                  );
                }
              }}
            />
          </article>
        );
      })
    ) : (
      <p className="owner-ui-notice">
        {search.trim()
          ? "No items match your search."
          : includeClosed
            ? "No reports or appeals returned."
            : "No open items in this queue."}
      </p>
    );
  };
  const renderReportPage = (
    history: boolean,
    page: typeof activeReportsPage,
    offset: number,
    setOffset: (value: number) => void
  ) => {
    const items =
      page.data?.items.filter((report: (typeof reports)[number]) =>
        queueName === "appeals"
          ? report.targetType === "feedback_appeal"
          : report.targetType !== "feedback_appeal"
      ) || [];
    return (
      <section
        aria-label={history ? "Closed report history" : "Active reports"}
      >
        <h3>
          {history
            ? "Resolved / dismissed history"
            : "Active reports and appeals"}
        </h3>
        <QueueState
          loading={page.isLoading}
          error={page.isError || !page.data}
          retry={() => void page.refetch()}
        >
          {page.data && (
            <>
              {renderReports(items, queueName === "appeals")}
              <p className="owner-ui-subtle">
                Loaded report page starting at {offset + 1}. Pages include
                reports and appeals; queue selection and search filter this
                loaded page, not the full backlog.
              </p>
              <div className="owner-ui-actions">
                <button
                  type="button"
                  className="sky-quiet-btn"
                  disabled={page.isFetching || offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - 100))}
                >
                  {history
                    ? "Previous closed history"
                    : "Previous active reports"}
                </button>
                <button
                  type="button"
                  className="sky-quiet-btn"
                  disabled={page.isFetching || page.data.nextOffset === null}
                  onClick={() => {
                    if (page.data?.nextOffset != null)
                      setOffset(page.data.nextOffset);
                  }}
                >
                  {history ? "Next closed history" : "Next active reports"}
                </button>
              </div>
            </>
          )}
        </QueueState>
      </section>
    );
  };

  return (
    <main className="utility-screen utility-owner owner-shell">
      <style>{ownerUiCss}</style>
      <header className="owner-header">
        <div>
          <div className="sky-eyebrow">
            <BarChart3 size={13} aria-hidden="true" /> SKY operations / owner
            only
          </div>
          <h1>Beta command room</h1>
          <p>
            {phase === "beta"
              ? "Beta admission is active. Invite-code accounts retain their temporary beta Supernova access while beta is active."
              : "Public admission is active. Temporary, unpaid beta Supernova entitlements have ended; paid subscriptions remain unchanged."}
          </p>
          <nav className="owner-ui-links" aria-label="Studio navigation">
            <a href="/dashboard">Open studio</a>
            <a href="/status">Service status</a>
          </nav>
          <div className="owner-ui-actions">{lockControl}</div>
        </div>
        <span className={`owner-phase ${phase}`}>
          {phase === "beta" ? "BETA" : "PUBLIC"}
        </span>
      </header>
      <div className="owner-timeframe">
        <label className="sky-label" htmlFor="owner-timeframe">
          Article & opt-in activation window
        </label>
        <select
          id="owner-timeframe"
          className="sky-select"
          value={days}
          onChange={event => setDays(Number(event.target.value))}
        >
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="365">Last year</option>
        </select>
      </div>
      <section
        className="owner-ui-section"
        aria-label="Account and article totals"
      >
        <QueueState
          loading={analytics.isLoading}
          error={analytics.isError || !data}
          retry={() => void analytics.refetch()}
        >
          {data && (
            <>
              <div className="owner-stats" style={{ padding: 0, border: 0 }}>
                <article>
                  <Users aria-hidden="true" />
                  <strong>{data.users}</strong>
                  <span>accounts · all time</span>
                </article>
                <article>
                  <FileText aria-hidden="true" />
                  <strong>{data.articles}</strong>
                  <span>articles created in {data.timeframeDays} days</span>
                </article>
                <article>
                  <MessageCircle aria-hidden="true" />
                  <strong>{data.feedback}</strong>
                  <span>feedback entries · all time</span>
                </article>
                <article>
                  <Heart aria-hidden="true" />
                  <strong>${(data.donationCents / 100).toFixed(2)}</strong>
                  <span>successful donations · all time</span>
                </article>
              </div>
              <p className="owner-ui-subtle">
                Operational totals are not opt-in activation metrics.{" "}
                {data.publishedArticles} published articles and {data.donations}{" "}
                successful donations, all time.
              </p>
            </>
          )}
        </QueueState>
      </section>
      <section className="owner-grid">
        <div className="owner-panel">
          <div className="sky-eyebrow">Admission control</div>
          <h2>Release phase</h2>
          <p>
            Public admission changes who can register and ends temporary, unpaid
            beta Supernova access. Accounts, work, single-use invite bindings
            and paid subscriptions remain. This is not publication or hosting:
            it does not publish, deploy, unpublish or change website hosting
            visibility.
          </p>
          <p className="owner-ui-subtle">
            Reopening beta does not automatically restore expired benefits or
            make used invite codes reusable. This panel does not create, reveal
            or rotate invite codes.
          </p>
          {!phaseTarget ? (
            <button
              type="button"
              className="sky-quiet-btn"
              disabled={setPhase.isPending || status.isFetching}
              onClick={() => {
                setPhaseTarget(phase === "beta" ? "public" : "beta");
                setPhaseConfirmation("");
                setPhaseAcknowledged(false);
                setPhaseError("");
              }}
            >
              {phase === "beta"
                ? "Review public admission change"
                : "Review reopening beta"}{" "}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          ) : (
            <form
              className="owner-ui-phase-confirm"
              onSubmit={async event => {
                event.preventDefault();
                if (
                  !canConfirmOwnerPhase(
                    phase,
                    phaseTarget,
                    phaseConfirmation,
                    phaseAcknowledged,
                    setPhase.isPending || status.isFetching
                  )
                )
                  return;
                setPhaseError("");
                try {
                  await setPhase.mutateAsync({ phase: phaseTarget });
                  setPhaseTarget(null);
                  setPhaseConfirmation("");
                  setPhaseAcknowledged(false);
                  setNotice(
                    "Admission phase updated. No website publication or hosting action was performed."
                  );
                  await status.refetch();
                  void analytics.refetch();
                } catch (failure) {
                  setPhaseError(
                    ownerActionError(
                      failure instanceof Error ? failure.message : ""
                    )
                  );
                }
              }}
            >
              <strong>
                Confirm {phase.toUpperCase()} → {phaseTarget.toUpperCase()}{" "}
                admission
              </strong>
              <p>
                {phaseTarget === "public"
                  ? "This ends unpaid beta entitlements. Reopening beta later will not automatically restore them."
                  : "This reopens beta admission only. Previously used invitations remain used."}
              </p>
              <label className="owner-ui-check">
                <input
                  type="checkbox"
                  checked={phaseAcknowledged}
                  disabled={setPhase.isPending}
                  onChange={event => setPhaseAcknowledged(event.target.checked)}
                />
                I understand the account-access effects above and that this does
                not publish or deploy the website.
              </label>
              <label className="sky-label" htmlFor="owner-phase-confirm">
                Type {phaseTarget.toUpperCase()} to confirm
              </label>
              <input
                id="owner-phase-confirm"
                className="sky-input"
                value={phaseConfirmation}
                onChange={event => setPhaseConfirmation(event.target.value)}
                autoComplete="off"
                disabled={setPhase.isPending}
              />
              {phaseError && (
                <p className="sky-intentional-error" role="alert">
                  {phaseError}
                </p>
              )}
              <div className="owner-ui-actions">
                <button
                  type="submit"
                  className="sky-primary-btn"
                  disabled={
                    !canConfirmOwnerPhase(
                      phase,
                      phaseTarget,
                      phaseConfirmation,
                      phaseAcknowledged,
                      setPhase.isPending || status.isFetching
                    )
                  }
                >
                  {setPhase.isPending
                    ? "Changing admission…"
                    : `Confirm ${phaseTarget} admission`}
                </button>
                <button
                  type="button"
                  className="sky-quiet-btn"
                  disabled={setPhase.isPending}
                  onClick={() => setPhaseTarget(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
        <div className="owner-panel">
          <div className="sky-eyebrow">Article activity</div>
          <h2>Recent article creation</h2>
          <p className="owner-ui-subtle">
            Latest 14 creation dates, all time. Includes drafts; not a
            publication or activation funnel.
          </p>
          <QueueState
            loading={analytics.isLoading}
            error={analytics.isError || !data}
            retry={() => void analytics.refetch()}
          >
            {data &&
              (data.recentArticles.length ? (
                <div className="owner-bars">
                  {data.recentArticles.map(item => (
                    <div key={item.date}>
                      <span>{item.date}</span>
                      <b
                        style={{
                          width: `${Math.min(100, Math.max(4, item.count * 12))}%`,
                        }}
                      >
                        {item.count}
                      </b>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="owner-ui-notice">No articles yet.</p>
              ))}
          </QueueState>
        </div>
      </section>
      <section
        className="owner-ui-section"
        aria-labelledby="owner-activation-title"
      >
        <div className="owner-ui-heading">
          <div>
            <div className="sky-eyebrow">Voluntary beta measurement</div>
            <h2 id="owner-activation-title">Opt-in activation metrics</h2>
          </div>
          <button
            type="button"
            className="sky-quiet-btn"
            disabled={activation.isFetching}
            onClick={() => void activation.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {activation.isFetching ? "Refreshing…" : "Refresh metrics"}
          </button>
        </div>
        <p className="owner-ui-subtle">
          Only events recorded with beta metrics opt-in consent are counted.
          These are not full-population counts or conversion rates. Distinct
          opt-in users are counted separately for each event; do not add rows to
          estimate total people. Zero means no observed opt-in events, not no
          activity.
        </p>
        <QueueState
          loading={activation.isLoading}
          error={activation.isError || !activation.data}
          retry={() => void activation.refetch()}
        >
          {activation.data && (
            <>
              <p className="owner-ui-subtle">
                {activation.data.timeframeDays} days · Since{" "}
                {formatOwnerDate(activation.data.since)}
              </p>
              {!activation.data.events.some(event => event.count > 0) && (
                <p className="owner-ui-notice">
                  No opt-in activation events observed in this window.
                </p>
              )}
              <div className="owner-ui-table-wrap">
                <table className="owner-ui-table">
                  <caption className="sr-only">
                    Observed opt-in activation events, not the full account
                    population
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Activation event</th>
                      <th scope="col">Opt-in events</th>
                      <th scope="col">Distinct opt-in users</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activation.data.events.map(event => (
                      <tr key={event.name}>
                        <th scope="row">{ownerEventLabel(event.name)}</th>
                        <td>{event.count}</td>
                        <td>{event.users}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </QueueState>
      </section>
      <section
        className="owner-ui-section"
        aria-labelledby="owner-queues-title"
      >
        <div className="owner-ui-heading">
          <div>
            <div className="sky-eyebrow">
              Manual review · one item at a time
            </div>
            <h2 id="owner-queues-title">Review queues</h2>
          </div>
          <button
            type="button"
            className="sky-quiet-btn"
            disabled={reviewBusy}
            onClick={() => {
              setNotice("");
              void queues.refetch();
              void activeReportsPage.refetch();
              if (includeClosed) void closedReportsPage.refetch();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {queues.isFetching ? "Refreshing…" : "Refresh queues"}
          </button>
        </div>
        <p className="owner-ui-subtle">
          Read the item, choose an action, write a reason and explicitly
          confirm. AI notes are context, not a human decision. Decisions refresh
          every queue; there are no bulk hide or deletion actions.
        </p>
        {notice && (
          <p className="owner-ui-success" role="status">
            {notice}
          </p>
        )}
        <div
          className="owner-ui-tabs"
          role="group"
          aria-label="Review queue selection"
        >
          {(
            [
              ["focuses", "Focus"],
              ["feedback", "Feedback"],
              ["appeals", "Appeals"],
              ["reports", "Reports"],
              ["blockers", "Blockers"],
            ] as [QueueName, string][]
          ).map(([name, label]) => (
            <button
              type="button"
              key={name}
              aria-pressed={queueName === name}
              aria-controls="owner-active-queue"
              onClick={() => {
                setQueueName(name);
                setSearch("");
              }}
            >
              {label}{" "}
              {name === "reports" || name === "appeals"
                ? activeReportsPage.data &&
                  !activeReportsPage.isError &&
                  !activeReportsPage.isLoading
                  ? `(${counts[name]} loaded)`
                  : "(—)"
                : queueData &&
                    !(
                      name === "focuses"
                        ? focusPage
                        : name === "blockers"
                          ? blockersPage
                          : feedbackPage
                    ).isError
                  ? `(${counts[name]} loaded)`
                  : "(—)"}
            </button>
          ))}
        </div>
        <p className="owner-ui-subtle">
          Counts and search cover loaded items only, not backlog totals. Load
          older Focus, Feedback and Blockers independently. Appeals and Reports
          use the existing active report pages, independently of closed history.
        </p>
        <div className="owner-ui-filters">
          <label>
            <span className="sky-label">Search this queue</span>
            <input
              className="sky-input"
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Name, ID or text"
            />
          </label>
          {(queueName === "reports" || queueName === "appeals") && (
            <label className="owner-ui-check">
              <input
                type="checkbox"
                checked={includeClosed}
                onChange={event => setIncludeClosed(event.target.checked)}
              />
              Include resolved / dismissed reports
            </label>
          )}
        </div>
        <div id="owner-active-queue" aria-busy={queues.isFetching}>
          <QueueState
            loading={!isReportQueue && selectedQueuePage.isLoading}
            error={!isReportQueue && (selectedQueuePage.isError || !queueData)}
            retry={() => void selectedQueuePage.refetch()}
          >
            {queueData &&
              queueName === "focuses" &&
              (() => {
                const items = queueData.focuses.filter(item =>
                  matches(
                    item.id,
                    item.name,
                    item.focus,
                    item.focusValidationNote
                  )
                );
                return items.length ? (
                  items.map(item => (
                    <article className="owner-ui-item" key={item.id}>
                      <h3>{item.name || "Unnamed student"} · Focus review</h3>
                      <div className="owner-ui-meta">
                        <span>User #{item.id}</span>
                        <span>
                          {item.focusValidated
                            ? "Validated"
                            : "Awaiting manual validation"}
                        </span>
                        <span>Updated {formatOwnerDate(item.updatedAt)}</span>
                      </div>
                      <p className="owner-ui-body">
                        {item.focus || "No focus supplied."}
                      </p>
                      {item.focusValidationNote && (
                        <div className="owner-ui-context">
                          <strong>Prior validation / routing note</strong>
                          <p>{item.focusValidationNote}</p>
                        </div>
                      )}
                      <OwnerDecision
                        itemKey={`focus-${item.id}`}
                        disabled={reviewBusy}
                        options={[
                          { value: "approved", label: "Approve focus" },
                          { value: "rejected", label: "Reject focus" },
                        ]}
                        onDecision={async (value, reason) => {
                          try {
                            const result = await reviewFocus.mutateAsync({
                              userId: item.id,
                              approved: value === "approved",
                              reason,
                              expectedFocus: item.focus ?? "",
                              // Existing pending/routing identity; no invented version column.
                              expectedStatus: item.focusValidationNote ?? "",
                            });
                            if (
                              result &&
                              "changed" in result &&
                              result.changed === false
                            ) {
                              await afterDecision(
                                `Focus for user #${item.id} was not changed. Review the refreshed focus; your note is kept here.`
                              );
                              return false;
                            }
                          } catch (failure) {
                            await afterDecision(
                              `Focus for user #${item.id} could not be confirmed. Review the refreshed focus; your note is kept here.`
                            );
                            throw failure;
                          }
                          await afterDecision(
                            `Focus for user #${item.id} ${value}.`
                          );
                        }}
                      />
                    </article>
                  ))
                ) : (
                  <p className="owner-ui-notice">
                    {search.trim()
                      ? "No focuses match your search."
                      : "No focuses awaiting manual review."}
                  </p>
                );
              })()}
            {queueData &&
              queueName === "feedback" &&
              (() => {
                const items = queueData.feedback.filter(item =>
                  matches(
                    item.feedback.id,
                    item.feedback.articleId,
                    item.feedback.body,
                    item.feedback.aiReason,
                    item.author.name,
                    item.article.authorId,
                    item.article.title
                  )
                );
                return items.length ? (
                  items.map(item => (
                    <article className="owner-ui-item" key={item.feedback.id}>
                      <h3>{item.article.title}</h3>
                      <div className="owner-ui-meta">
                        <span>Feedback #{item.feedback.id}</span>
                        <span>{item.author.name || "Unnamed student"}</span>
                        <span>
                          Article #{item.article.id} · Author #
                          {item.article.authorId}
                        </span>
                        <span>{formatOwnerDate(item.feedback.createdAt)}</span>
                      </div>
                      <p className="owner-ui-body">{item.feedback.body}</p>
                      {item.feedback.aiReason && (
                        <div className="owner-ui-context">
                          <strong>Prior decision / routing note</strong>
                          <p>{item.feedback.aiReason}</p>
                        </div>
                      )}
                      {!activeReportsPage.isError &&
                        activeAppeals.some(
                          report => report.targetId === item.feedback.id
                        ) && (
                          <p className="owner-ui-subtle">
                            This feedback has an open appeal. The human feedback
                            decision also resolves its open appeal report.
                          </p>
                        )}
                      <OwnerDecision
                        itemKey={`feedback-${item.feedback.id}`}
                        disabled={reviewBusy}
                        options={feedbackOptions}
                        onDecision={(value, reason) =>
                          feedbackDecision(item.feedback.id, value, reason)
                        }
                      />
                    </article>
                  ))
                ) : (
                  <p className="owner-ui-notice">
                    {search.trim()
                      ? "No feedback matches your search."
                      : "No feedback awaiting manual review."}
                  </p>
                );
              })()}
            {isReportQueue &&
              renderReportPage(
                false,
                activeReportsPage,
                activeOffset,
                setActiveOffset
              )}
            {isReportQueue &&
              includeClosed &&
              renderReportPage(
                true,
                closedReportsPage,
                closedOffset,
                setClosedOffset
              )}
            {queueData &&
              queueName === "blockers" &&
              (() => {
                const items = queueData.blockers.filter(item =>
                  matches(
                    item.id,
                    item.userId,
                    item.task,
                    item.blocker,
                    item.details,
                    item.severity,
                    item.status
                  )
                );
                return items.length ? (
                  items.map(item => (
                    <article className="owner-ui-item" key={item.id}>
                      <h3>{item.task}</h3>
                      <div className="owner-ui-meta">
                        <span>Blocker #{item.id}</span>
                        <span>{item.severity} severity</span>
                        <span>{item.status}</span>
                        <span>Student #{item.userId}</span>
                        <span>{formatOwnerDate(item.createdAt)}</span>
                      </div>
                      <p className="owner-ui-body">{item.blocker}</p>
                      {item.details && (
                        <div className="owner-ui-context">
                          <strong>Reproduction details</strong>
                          <p>{item.details}</p>
                        </div>
                      )}
                      <p className="owner-ui-subtle">
                        Follow-up contact:{" "}
                        {item.followUp
                          ? "opted in"
                          : "not opted in; do not contact based on this submission"}
                        . Closing marks the queue item closed; it does not
                        delete the submission or certify a fix.
                      </p>
                      <OwnerDecision
                        itemKey={`blocker-${item.id}`}
                        disabled={reviewBusy}
                        options={[
                          ...(item.status === "open"
                            ? [{ value: "triaged", label: "Mark triaged" }]
                            : []),
                          { value: "closed", label: "Close blocker" },
                        ]}
                        note="Blocker status API stores only the status, not this local rationale. Save any required investigation note in your approved records before confirming."
                        onDecision={async value => {
                          const result = await triageBlocker.mutateAsync({
                            id: item.id,
                            status: value as "triaged" | "closed",
                          });
                          if (result.changed === false) {
                            await afterDecision(
                              `Blocker #${item.id} was not changed. It may have changed, closed or left the queue. Review the refreshed queue; your local rationale is kept here and was not saved.`
                            );
                            return false;
                          }
                          await afterDecision(
                            `Blocker #${item.id} marked ${value}. Only its status was stored; the local rationale was not saved.`
                          );
                        }}
                      />
                    </article>
                  ))
                ) : (
                  <p className="owner-ui-notice">
                    {search.trim()
                      ? "No blockers match your search."
                      : "No open or triaged blockers returned."}
                  </p>
                );
              })()}
          </QueueState>
          {!isReportQueue && ownerEnabled && !accessDenied && (
            <HistoryPagination
              count={counts[queueName]}
              noun={
                queueName === "focuses"
                  ? "focus reviews"
                  : queueName === "feedback"
                    ? "feedback reviews"
                    : "blockers"
              }
              hasNextPage={selectedQueuePage.hasNextPage}
              isFetching={selectedQueuePage.isFetching}
              disabled={reviewBusy}
              loadMore={() => selectedQueuePage.fetchNextPage()}
            />
          )}
        </div>
      </section>
    </main>
  );
}
