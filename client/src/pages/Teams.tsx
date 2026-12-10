import { Check, MessageCircle, Send, Users, X } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
} from "@/lib/pagination";
import { storageErrorMessage } from "@/lib/storageErrors";
import { getClientAuthorization } from "@/lib/authSession";
import { SafetyControls } from "@/components/FeedbackReviewPanel";
import { hasWorkspaceDirtyWork } from "@/components/BetaDialog";
import { SKY_LIMITS } from "@shared/validation";
import { canAttemptAiCredit } from "@shared/aiAllowance";

type TeamViewer = {
  id?: number;
  planTier?: string | null;
  premium?: boolean;
  aiCredits?: number | null;
  aiCreditsResetAt?: Date | string | null;
  aiProcessingConsent?: boolean;
  betaInviteId?: number | null;
};
type TeamDraft = { value: string; revision: number };
type TeamUiSession = {
  selectedTeamId: number | null;
  drafts: Map<number, TeamDraft>;
  leftTeamIds: Set<number>;
  restrictedRooms: Map<number, string>;
};
// Sensitive unsent questions stay in this tab's memory, never localStorage.
// Keys include the account as well as the team; new partnerships use new room IDs.
const teamUiSessions = new Map<number, TeamUiSession>();
export function hasTeamDrafts(accountId?: number) {
  if (!accountId) return false;
  return [...(teamUiSessions.get(accountId)?.drafts.values() || [])].some(
    draft => Boolean(draft.value.trim())
  );
}
function getTeamUiSession(accountId?: number): TeamUiSession {
  const empty = (): TeamUiSession => ({
    selectedTeamId: null,
    drafts: new Map(),
    leftTeamIds: new Set(),
    restrictedRooms: new Map(),
  });
  if (!accountId || !Number.isFinite(accountId)) return empty();
  let session = teamUiSessions.get(accountId);
  if (!session) {
    session = empty();
    teamUiSessions.set(accountId, session);
  }
  return session;
}
function teamErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const value = error as { message?: string; data?: { code?: string } };
  const message = value.message || "";
  if (value.data?.code === "UNAUTHORIZED") return `${message} UNAUTHORIZED`;
  // Known consent/allowance denials disable AI, but do not revoke authorized history.
  if (
    value.data?.code === "FORBIDDEN" &&
    !["CONSENT_REQUIRED", "CREDITS_REQUIRED", "PLAN_REQUIRED"].some(code =>
      message.includes(code)
    )
  )
    return `${message} TEAM_ACCESS_DENIED`;
  return message;
}
type TeamSummary = { id: number; name: string; createdAt: Date | string };
export type TeamConsentStatus = {
  allConsented: boolean;
  memberCount: number;
  consentingCount: number;
};
// Shared-message authors never need private account, auth or billing fields.
type TeamMessageAuthor = {
  id: number;
  name: string | null;
  profileDecoration?: string | null;
  profileAccent?: string | null;
};

export function isTeamAccessRestricted(message: string) {
  return [
    "NO_CONTACT_RESTRICTED",
    "TEAM_CONTACT_BLOCKED",
    "CONTACT_BLOCKED",
    "TEAM_FORBIDDEN",
    "TEAM_ACCESS_DENIED",
    "TEAM_NOT_FOUND",
    "NOT_A_TEAM_MEMBER",
    "UNAUTHORIZED",
    "SESSION_EXPIRED",
    "SESSION_REVOKED",
    "USER_NOT_FOUND",
    "EMAIL_LOGIN_REQUIRED",
    "EMAIL_NOT_VERIFIED",
    "AI_AUTHORIZATION_UNAVAILABLE",
  ].some(code => message.includes(code));
}

export function formatTeamError(message: string) {
  if (
    message.includes("NO_CONTACT_RESTRICTED") ||
    message.includes("TEAM_CONTACT_BLOCKED") ||
    message.includes("CONTACT_BLOCKED")
  )
    return "This room is restricted by a block or no-contact setting. New contact and AI processing are disabled. Existing contributions are preserved.";
  if (
    message.includes("TEAM_FORBIDDEN") ||
    message.includes("TEAM_ACCESS_DENIED") ||
    message.includes("TEAM_NOT_FOUND") ||
    message.includes("NOT_A_TEAM_MEMBER")
  )
    return "This team is no longer available to your account. You must be an authorized member to view its history or send.";
  if (message.includes("EMAIL_NOT_VERIFIED"))
    return "Verify your email, then sign in again before viewing this team's history or sending.";
  if (
    [
      "UNAUTHORIZED",
      "SESSION_EXPIRED",
      "SESSION_REVOKED",
      "USER_NOT_FOUND",
      "EMAIL_LOGIN_REQUIRED",
    ].some(code => message.includes(code))
  )
    return "Your session or account access is no longer valid. Sign in again to view this team.";
  if (message.includes("AI_AUTHORIZATION_UNAVAILABLE"))
    return "Team authorization could not be confirmed. History is hidden and sending is disabled until access is checked again.";
  if (message.includes("PARTNERSHIP_LIMIT_REACHED"))
    return "One of you has reached the partnership capacity. Review active partnerships and pending incoming or outgoing invitations.";
  if (
    [
      "PARTNERSHIP_REQUEST_NOT_FOUND",
      "PARTNERSHIP_REQUEST_ALREADY_PROCESSED",
      "PARTNERSHIP_REQUEST_STALE",
    ].some(code => message.includes(code))
  )
    return "This invitation is no longer pending or has already been processed. Refresh your invitations before trying again.";
  if (message.includes("PARTNERSHIP_EXISTS"))
    return "An active partnership already exists. Refresh your shared rooms and invitations.";
  if (
    message.includes("TEAM_CONSENT_REQUIRED") ||
    message.includes("TEAM_AI_CONSENT_REQUIRED") ||
    message.includes("ALL_MEMBERS_CONSENT_REQUIRED")
  )
    return "Both team members must allow AI processing in Profile before the shared Concierge can use this thread. Saved history remains available to authorized members.";
  if (message.includes("AI_CONSENT_REQUIRED"))
    return "Allow AI processing in your Profile before sending. Both team members must consent to using the shared thread.";
  if (
    message.includes("TEAM_CONCIERGE_CREDITS_REQUIRED") ||
    message.includes("TEAM_CONCIERGE_PLAN_REQUIRED") ||
    message.includes("AI_PLAN_REQUIRED")
  )
    return "Team membership is free. Sending requires the sender's Nebula or Supernova allowance, or beta AI credits. Wisp has no AI credits.";
  if (
    message.includes("AUTH_RATE_LIMITED") ||
    message.includes("RATE_LIMITED") ||
    message.includes("TOO_MANY_REQUESTS")
  )
    return "Too many requests. Wait a little before trying again; your saved history is unchanged.";
  if (message.includes("AI_CREDITS_EXHAUSTED"))
    return formatAiError(message, "Concierge");
  if (
    [
      "CONCIERGE_PROVIDER_ERROR",
      "AI_CREDIT_REFUND_UNAVAILABLE",
      "QWEN_",
      "AI_UNAVAILABLE",
      "AI_TIMEOUT",
      "AI_BUSY",
      "SERVICE_UNAVAILABLE",
    ].some(code => message.includes(code))
  ) {
    // Shared formatter accepts certainty only from the exact whole safe message.
    // Raw prose and embedded/legacy tokens cannot establish a credit return.
    return `${formatAiError(message, "Shared Concierge")} Check your current balance and allowance period before retrying. Your saved history is unchanged.`;
  }
  return "This team request could not be completed. Try checking access again. Your saved history is unchanged.";
}

export function getTeamSendGate(input: {
  user: TeamViewer;
  credits: number | null;
  consent?: TeamConsentStatus;
  consentLoading?: boolean;
  error?: string;
  authorizationBlocked?: boolean;
}) {
  const { user, credits, consent, consentLoading, error = "" } = input;
  if (input.authorizationBlocked)
    return {
      canSend: false,
      reason:
        "Your session must be checked again before sending. Your unsent question remains in this tab.",
    };
  if (isTeamAccessRestricted(error))
    return { canSend: false, reason: formatTeamError(error) };
  if (consentLoading)
    return {
      canSend: false,
      reason: "Checking both members' AI processing consent…",
    };
  if (!consent)
    return {
      canSend: false,
      reason:
        "Team consent and access status are unavailable. Check access again before sending.",
    };
  if (!user.aiProcessingConsent)
    return {
      canSend: false,
      reason:
        "Allow AI processing in your Profile before sending. Both team members must consent to using the shared thread.",
    };
  if (
    !consent.allConsented ||
    consent.memberCount !== 2 ||
    consent.consentingCount !== consent.memberCount
  )
    return {
      canSend: false,
      reason:
        "Both team members must allow AI processing in Profile before the shared Concierge can use this thread. Saved history remains available to authorized members.",
    };
  const paidAllowance =
    Boolean(user.premium) &&
    (user.planTier === "nebula" || user.planTier === "supernova");
  const betaAllowance =
    Boolean(user.betaInviteId) && credits !== null && credits > 0;
  if (!paidAllowance && !betaAllowance)
    return {
      canSend: false,
      reason:
        "Team membership is free. Sending requires the sender's Nebula or Supernova allowance, or beta AI credits. Wisp has no AI credits.",
    };
  if (credits === null || !Number.isFinite(credits) || credits < 0)
    return {
      canSend: false,
      reason:
        "Your AI credit balance is unavailable. Check access again before sending.",
    };
  if (
    !canAttemptAiCredit({
      aiCredits: credits,
      aiCreditsResetAt: user.aiCreditsResetAt,
      premium: user.premium,
      planTier: user.planTier ?? undefined,
    })
  )
    return {
      canSend: false,
      reason:
        "You have no AI credits left. Wait for your monthly reset or review your plan. Your teammate's credits are not a shared pool.",
    };
  if (error.includes("CONSENT_REQUIRED"))
    return { canSend: false, reason: formatTeamError(error) };
  return {
    canSend: true,
    reason:
      credits === 0
        ? "Your stored balance is zero. Sending asks the server to check whether a new eligible allowance is available; this screen does not grant credits. Your teammate's allowance is not used."
        : "Both members consent. A successful response uses one of your AI credits, not your teammate's allowance.",
  };
}

export default function TeamsView({
  user,
  showToast,
  authorizationBlocked = false,
}: {
  user: TeamViewer;
  showToast: (text: string) => void;
  authorizationBlocked?: boolean;
}) {
  const teams = trpc.teams.list.useQuery(undefined, {
    enabled: !authorizationBlocked,
  });
  const requests = trpc.partnerships.incoming.useQuery(undefined, {
    enabled: !authorizationBlocked,
  });
  const sent = trpc.partnerships.sent.useQuery(undefined, {
    enabled: !authorizationBlocked,
  });
  const usage = trpc.partnerships.usage.useQuery(undefined, {
    enabled: !authorizationBlocked,
  });
  const utils = trpc.useUtils();
  const session = getTeamUiSession(user.id);
  const [selection, setSelection] = useState(() => ({
    accountId: user.id,
    id: session.selectedTeamId ?? teams.data?.[0]?.id ?? null,
  }));
  const selectedTeam =
    selection.accountId === user.id ? selection.id : session.selectedTeamId;
  const selectTeam = (id: number | null) => {
    session.selectedTeamId = id;
    setSelection({ accountId: user.id, id });
  };
  useEffect(() => {
    if (selection.accountId !== user.id) {
      selectTeam(session.selectedTeamId ?? teams.data?.[0]?.id ?? null);
    } else if (selectedTeam === null && teams.data?.length) {
      selectTeam(teams.data[0].id);
    } else {
      session.selectedTeamId = selectedTeam;
    }
  }, [user.id, teams.data, selectedTeam, session]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const warn = (event: BeforeUnloadEvent) => {
      if (![...session.drafts.values()].some(draft => draft.value.trim()))
        return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    const beforeAuth = (event: Event) => {
      if (hasTeamDrafts(user.id)) event.preventDefault();
    };
    window.addEventListener("sky:before-auth-navigation", beforeAuth);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("sky:before-auth-navigation", beforeAuth);
    };
  }, [session]);
  const refreshPartnerships = () => {
    void utils.partnerships.incoming.invalidate();
    void utils.partnerships.sent.invalidate();
    void utils.partnerships.usage.invalidate();
  };
  const accept = trpc.partnerships.accept.useMutation({
    onSuccess: () => {
      showToast("Partnership accepted. Your two-person team is ready.");
      void utils.teams.list.invalidate();
      refreshPartnerships();
    },
    onError: error =>
      showToast(
        storageErrorMessage(error) ?? formatTeamError(teamErrorMessage(error))
      ),
  });
  const reject = trpc.partnerships.reject.useMutation({
    onSuccess: result => {
      showToast(
        result.changed
          ? "Invitation declined."
          : "This invitation is no longer pending. Refreshing invitations."
      );
      refreshPartnerships();
    },
    onError: error =>
      showToast(
        storageErrorMessage(error) ?? formatTeamError(teamErrorMessage(error))
      ),
  });
  const cancel = trpc.partnerships.cancel.useMutation({
    onSuccess: result => {
      showToast(
        result.changed
          ? "Outgoing invitation cancelled."
          : "This invitation is no longer pending. Refreshing invitations."
      );
      refreshPartnerships();
    },
    onError: error =>
      showToast(
        storageErrorMessage(error) ?? formatTeamError(teamErrorMessage(error))
      ),
  });
  const leave = trpc.teams.leave.useMutation({
    onSuccess: (result: { left: true }, input: { teamId: number }) => {
      if (!result.left) return;
      session.leftTeamIds.add(input.teamId);
      // Reset only local query caches. No message/history deletion is requested.
      void utils.teams.messages.reset({ teamId: input.teamId });
      void utils.teams.messagesPage.reset({ teamId: input.teamId });
      void utils.teams.consent.reset({ teamId: input.teamId });
      selectTeam(session.selectedTeamId);
      void utils.teams.list.invalidate();
      refreshPartnerships();
      showToast(
        "You left the team. Shared contributions and history are preserved for authorized members; your room access is closed."
      );
    },
    onError: (error: unknown) =>
      showToast(
        storageErrorMessage(error) ?? formatTeamError(teamErrorMessage(error))
      ),
  });
  const leaveTeam = (teamId: number) => {
    if (
      authorizationBlocked ||
      getClientAuthorization().blocked ||
      leave.isPending ||
      typeof window === "undefined" ||
      (hasWorkspaceDirtyWork() &&
        !window.confirm(
          "Leave this room with an unsaved report? Choose Cancel to keep its explanation here."
        )) ||
      !window.confirm(
        "Leave this team? You will permanently lose access to this room and its saved conversation. Your teammate's access and all shared contributions/history are preserved. Any unsent question is not sent to the team. This cannot be undone. Choose Cancel to stay."
      )
    )
      return;
    leave.mutate({ teamId });
  };
  const availableTeams = (teams.data || []).filter(
    item => !session.leftTeamIds.has(item.id)
  );
  const loadedTeam = availableTeams.find(item => item.id === selectedTeam);
  const retainedRoom = useRef<{ accountId?: number; team: TeamSummary } | null>(
    null
  );
  if (loadedTeam && !authorizationBlocked)
    retainedRoom.current = { accountId: user.id, team: loadedTeam };
  const savedRoom = retainedRoom.current;
  const team =
    loadedTeam ||
    (authorizationBlocked &&
    savedRoom &&
    savedRoom.accountId === user.id &&
    savedRoom.team.id === selectedTeam &&
    !session.leftTeamIds.has(savedRoom.team.id)
      ? savedRoom.team
      : undefined);
  const listRestricted =
    authorizationBlocked ||
    isTeamAccessRestricted(teamErrorMessage(teams.error));

  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Collaboration / shared questions</div>
          <h1 className="sky-view-title">Research together.</h1>
          <p className="sky-view-subtitle">
            Team membership is free. Each room has two researchers. Sending to
            the shared Concierge needs your own Nebula or Supernova allowance,
            or beta AI credits. Wisp has no AI credits.
          </p>
        </div>
        <span className="sky-partnership-limit">
          <Users size={14} />{" "}
          {usage.data
            ? `${usage.data.active} active · ${usage.data.pending ?? 0} pending reserved · ${usage.data.active + (usage.data.pending ?? 0)}/${usage.data.limit === Infinity ? "∞" : usage.data.limit} capacity`
            : usage.isError
              ? "Partnership limits unavailable"
              : "Checking partnership limits…"}
        </span>
      </div>
      {requests.isLoading && (
        <div className="sky-empty" role="status">
          Loading invitations…
        </div>
      )}
      {requests.isError && (
        <div className="sky-intentional-error" role="alert">
          Invitations could not be refreshed.{" "}
          <button
            className="sky-quiet-btn"
            type="button"
            disabled={requests.isFetching}
            onClick={() => void requests.refetch()}
          >
            Try again
          </button>
        </div>
      )}
      {(accept.error || reject.error || cancel.error || leave.error) && (
        <div className="sky-intentional-error" role="alert">
          {storageErrorMessage(
            accept.error || reject.error || cancel.error || leave.error
          ) ??
            formatTeamError(
              teamErrorMessage(
                accept.error || reject.error || cancel.error || leave.error
              )
            )}
        </div>
      )}
      {requests.data?.length &&
      !isTeamAccessRestricted(requests.error?.message || "") ? (
        <section className="sky-card pad sky-request-card">
          <div className="sky-card-header">
            <div>
              <div className="sky-eyebrow">Incoming invitations</div>
              <h3 className="sky-card-title">
                People who want to build with you
              </h3>
            </div>
            <span className="sky-chip gold">
              {requests.data.length} waiting
            </span>
          </div>
          {requests.data.map(request => (
            <div className="sky-request-row" key={request.id}>
              <div>
                <strong>{request.requesterName || "Student"}</strong>
                <span className="sky-muted">
                  {" "}
                  wants to form a research partnership with you.
                </span>
              </div>
              <div className="sky-request-actions">
                <button
                  className="sky-primary-btn"
                  type="button"
                  aria-label={`Accept partnership from ${request.requesterName || "Student"}`}
                  onClick={() => {
                    if (
                      !authorizationBlocked &&
                      !getClientAuthorization().blocked
                    )
                      accept.mutate({ requestId: request.id });
                  }}
                  disabled={
                    authorizationBlocked ||
                    accept.isPending ||
                    reject.isPending ||
                    requests.isError
                  }
                >
                  <Check size={14} />{" "}
                  {accept.isPending ? "Accepting…" : "Accept"}
                </button>
                <button
                  className="sky-quiet-btn"
                  type="button"
                  aria-label={`Decline partnership from ${request.requesterName || "Student"}`}
                  onClick={() => {
                    if (
                      !authorizationBlocked &&
                      !getClientAuthorization().blocked
                    )
                      reject.mutate({ requestId: request.id });
                  }}
                  disabled={
                    authorizationBlocked ||
                    accept.isPending ||
                    reject.isPending ||
                    requests.isError
                  }
                >
                  <X size={14} /> {reject.isPending ? "Declining…" : "Decline"}
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {sent.isLoading && (
        <div className="sky-empty" role="status">
          Loading outgoing invitations…
        </div>
      )}
      {sent.isError && (
        <div className="sky-intentional-error" role="alert">
          Outgoing invitations could not be refreshed.{" "}
          <button
            className="sky-quiet-btn"
            type="button"
            disabled={sent.isFetching}
            onClick={() => void sent.refetch()}
          >
            Try again
          </button>
        </div>
      )}
      {Boolean(sent.data?.length) &&
        !isTeamAccessRestricted(teamErrorMessage(sent.error)) && (
          <section className="sky-card pad sky-request-card">
            <div className="sky-card-header">
              <div>
                <div className="sky-eyebrow">Outgoing invitations</div>
                <h3 className="sky-card-title">Requests waiting for a reply</h3>
              </div>
              <span className="sky-chip gold">{sent.data?.length} pending</span>
            </div>
            {sent.data?.map(request => (
              <div className="sky-request-row" key={request.id}>
                <div>
                  <strong>{request.recipientName || "Student"}</strong>
                  <span className="sky-muted">
                    {" "}
                    Your invitation reserves partnership capacity until it is
                    accepted, declined or cancelled.
                  </span>
                </div>
                <button
                  className="sky-quiet-btn"
                  type="button"
                  aria-label={`Cancel invitation to ${request.recipientName || "Student"}`}
                  disabled={
                    authorizationBlocked ||
                    cancel.isPending ||
                    accept.isPending ||
                    reject.isPending ||
                    sent.isError
                  }
                  onClick={() => {
                    if (
                      !authorizationBlocked &&
                      !getClientAuthorization().blocked
                    )
                      cancel.mutate({ requestId: request.id });
                  }}
                >
                  <X size={14} />{" "}
                  {cancel.isPending ? "Cancelling…" : "Cancel invitation"}
                </button>
              </div>
            ))}
          </section>
        )}
      <div className="sky-team-layout">
        <section className="sky-card pad">
          <div className="sky-card-header">
            <div>
              <div className="sky-eyebrow">Your teams</div>
              <h3 className="sky-card-title">Shared research rooms</h3>
            </div>
            <span className="sky-chip mint">
              {listRestricted ? "—" : availableTeams.length}
            </span>
          </div>
          {teams.isError && teams.data && !listRestricted && (
            <div role="status">
              Could not refresh teams. Showing the last loaded version.{" "}
              <button
                className="sky-quiet-btn"
                type="button"
                disabled={teams.isFetching}
                onClick={() => void teams.refetch()}
              >
                Try again
              </button>
            </div>
          )}
          {teams.isLoading ? (
            <div className="sky-empty" role="status">
              Loading teams…
            </div>
          ) : listRestricted || (teams.isError && !teams.data) ? (
            <div className="sky-empty" role="alert">
              {listRestricted
                ? formatTeamError(teams.error?.message || "")
                : "Teams could not be loaded."}{" "}
              <button
                className="sky-quiet-btn"
                type="button"
                disabled={teams.isFetching}
                onClick={() => void teams.refetch()}
              >
                Check access again
              </button>
            </div>
          ) : availableTeams.length ? (
            <div className="sky-team-list">
              {availableTeams.map(item => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={team?.id === item.id}
                  className={`sky-team-item ${team?.id === item.id ? "active" : ""}`}
                  onClick={() => {
                    if (
                      item.id !== selectedTeam &&
                      hasWorkspaceDirtyWork() &&
                      !window.confirm(
                        "Switch rooms with an unsaved report? Choose Cancel to keep its explanation here."
                      )
                    )
                      return;
                    selectTeam(item.id);
                  }}
                >
                  <span className="sky-team-icon">
                    <Users size={16} />
                  </span>
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      Created {new Date(item.createdAt).toLocaleDateString()}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="sky-empty">
              <Users size={22} />
              <p>
                No teams yet. Open another student's article and invite them to
                partner.
              </p>
            </div>
          )}
        </section>
        {team && (!listRestricted || authorizationBlocked) ? (
          <TeamRoom
            key={`${user.id}:${team.id}`}
            team={team}
            user={user}
            showToast={showToast}
            session={session}
            onLeave={() => leaveTeam(team.id)}
            leavePending={leave.isPending}
            authorizationBlocked={authorizationBlocked}
          />
        ) : (
          <section className="sky-card pad sky-team-empty">
            <MessageCircle size={25} />
            <h3>
              {selectedTeam !== null
                ? "The selected team is no longer available."
                : "Choose a team to open its room."}
            </h3>
            {selectedTeam !== null && (
              <p>
                No other room has been opened automatically. Choose another team
                explicitly. Unsent questions remain separate in this tab's
                memory.
              </p>
            )}
            <p>
              Accepted partnership requests create a shared page for two
              researchers and a consent-aware joint Concierge thread.
            </p>
          </section>
        )}
      </div>
    </>
  );
}

function TeamRoom({
  team,
  user,
  showToast,
  session,
  onLeave,
  leavePending,
  authorizationBlocked = false,
}: {
  team: TeamSummary;
  user: TeamViewer;
  showToast: (text: string) => void;
  session: TeamUiSession;
  onLeave: () => void;
  leavePending: boolean;
  authorizationBlocked?: boolean;
}) {
  const consent = trpc.teams.consent.useQuery(
    { teamId: team.id },
    {
      retry: false,
      refetchOnWindowFocus: true,
      refetchOnMount: "always",
      enabled: !authorizationBlocked,
    }
  );
  const messages = trpc.teams.messagesPage.useInfiniteQuery(
    { teamId: team.id, limit: 30 },
    {
      getNextPageParam: nextHistoryPage,
      retry: false,
      refetchOnMount: "always",
      enabled: !authorizationBlocked && !session.restrictedRooms.has(team.id),
    }
  );
  const messageItems = flattenHistoryPages(
    messages.data,
    item => item.message.id
  ).sort(
    (a, b) =>
      new Date(a.message.createdAt).getTime() -
        new Date(b.message.createdAt).getTime() || a.message.id - b.message.id
  );
  const utils = trpc.useUtils();
  const [prompt, setPrompt] = useState(
    () => session.drafts.get(team.id)?.value || ""
  );
  const inFlight = useRef(false);
  const submittedRevision = useRef<number | null>(null);
  const [accessDenied, setAccessDenied] = useState(
    () => session.restrictedRooms.get(team.id) || ""
  );
  const updatePrompt = (value: string) => {
    const revision = (session.drafts.get(team.id)?.revision || 0) + 1;
    session.drafts.set(team.id, { value, revision });
    setPrompt(value);
  };
  const [creditsAfterSend, setCreditsAfterSend] = useState<number | null>(null);
  const [inputError, setInputError] = useState("");
  useEffect(() => {
    setCreditsAfterSend(null);
  }, [user.aiCredits]);
  const send = trpc.teams.send.useMutation({
    onSuccess: result => {
      inFlight.current = false;
      if (
        submittedRevision.current !== null &&
        session.drafts.get(team.id)?.revision === submittedRevision.current
      )
        updatePrompt("");
      submittedRevision.current = null;
      setInputError("");
      setCreditsAfterSend(result.creditsRemaining);
      showToast(`${result.creditsRemaining} of your AI credits remain.`);
      void messages.refetch();
      void consent.refetch();
      void utils.auth.me.invalidate();
      void utils.profile.me.invalidate();
    },
    onError: error => {
      inFlight.current = false;
      submittedRevision.current = null;
      const message = teamErrorMessage(error);
      if (isTeamAccessRestricted(message)) {
        session.restrictedRooms.set(team.id, message);
        setAccessDenied(message);
      }
      setCreditsAfterSend(null);
      showToast(storageErrorMessage(error) ?? formatTeamError(message));
      // Recheck authorization/consent; never erase a failed prompt or saved history.
      void consent.refetch();
      void messages.refetch();
      void utils.auth.me.invalidate();
      void utils.profile.me.invalidate();
    },
  });
  const errors = [
    accessDenied,
    session.restrictedRooms.get(team.id),
    teamErrorMessage(consent.error),
    teamErrorMessage(messages.error),
    teamErrorMessage(send.error),
  ].filter((message): message is string => Boolean(message));
  const restrictedError = errors.find(isTeamAccessRestricted) || "";
  const consentError = consent.isError
    ? teamErrorMessage(consent.error) || "TEAM_STATUS_UNAVAILABLE"
    : "";
  const credits =
    creditsAfterSend ??
    (typeof user.aiCredits === "number" &&
    Number.isFinite(user.aiCredits) &&
    user.aiCredits >= 0
      ? user.aiCredits
      : null);
  const gate = getTeamSendGate({
    user,
    credits,
    consent: consent.isError ? undefined : consent.data,
    consentLoading: consent.isLoading || consent.isFetching,
    error: restrictedError || consentError || teamErrorMessage(send.error),
    authorizationBlocked,
  });
  useEffect(() => {
    if (!restrictedError) return;
    session.restrictedRooms.set(team.id, restrictedError);
    setAccessDenied(restrictedError);
  }, [restrictedError, session, team.id]);
  const historyUnavailable =
    authorizationBlocked ||
    Boolean(restrictedError) ||
    consent.isLoading ||
    consent.isFetching ||
    consent.isError;
  const statusId = `team-${team.id}-status`;
  const promptId = `team-${team.id}-prompt`;
  const countId = `team-${team.id}-prompt-limit`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      getClientAuthorization().blocked ||
      !gate.canSend ||
      send.isPending ||
      inFlight.current ||
      leavePending
    )
      return;
    if (!prompt.trim()) {
      setInputError("Enter a joint question before sending.");
      return;
    }
    if (prompt.length > SKY_LIMITS.conciergePrompt) {
      setInputError(
        `Keep your message to ${SKY_LIMITS.conciergePrompt} characters or fewer.`
      );
      return;
    }
    inFlight.current = true;
    submittedRevision.current = session.drafts.get(team.id)?.revision ?? null;
    send.mutate({ teamId: team.id, prompt: prompt.trim() });
  };
  const checkAccess = async () => {
    setInputError("");
    try {
      await utils.auth.me.invalidate();
      const [currentUser, currentConsent, currentMessages] = await Promise.all([
        utils.auth.me.fetch(),
        consent.refetch(),
        messages.refetch(),
      ]);
      const denied =
        currentUser?.id !== user.id
          ? "SESSION_REVOKED"
          : [
              teamErrorMessage(currentConsent.error),
              teamErrorMessage(currentMessages.error),
            ].find(isTeamAccessRestricted);
      if (denied) {
        session.restrictedRooms.set(team.id, denied);
        setAccessDenied(denied);
      } else if (
        !currentConsent.error &&
        currentConsent.data &&
        !currentMessages.error &&
        currentMessages.data
      ) {
        session.restrictedRooms.delete(team.id);
        setAccessDenied("");
        send.reset();
      }
    } catch {
      setInputError(
        "Access and history could not be refreshed. Your unsent question is kept; try checking access again."
      );
    }
    void utils.profile.me.invalidate();
  };

  return (
    <section className="sky-card pad sky-team-room" aria-busy={send.isPending}>
      <div className="sky-card-header">
        <div>
          <div className="sky-eyebrow">Team page</div>
          <h3 className="sky-card-title">{team.name}</h3>
        </div>
        <div className="sky-request-actions">
          <span className="sky-chip dark">
            <Users size={12} />{" "}
            {consent.data && !consent.isError && !historyUnavailable
              ? `${consent.data.memberCount} researchers`
              : "membership unavailable"}
          </span>
          <button
            className="sky-quiet-btn"
            type="button"
            onClick={onLeave}
            disabled={authorizationBlocked || leavePending || send.isPending}
          >
            {leavePending ? "Leaving…" : "Leave team"}
          </button>
        </div>
      </div>
      <p className="sky-muted">
        The shared Concierge uses this team's thread, not private conversations.
        Both researchers must consent in Profile before any shared history is
        sent to Qwen. Qwen-only service is configured separately; availability
        is not guaranteed.
      </p>
      <SafetyControls
        targetType="team"
        targetId={team.id}
        label="team"
        reference={`Team ${team.id}`}
        selfId={user.id}
        showToast={showToast}
        disabled={historyUnavailable || leavePending || send.isPending}
      />
      <div id={statusId} role="status" aria-live="polite">
        <p className="sky-muted">
          <strong>
            Your AI credits: {credits === null ? "unavailable" : credits}
          </strong>{" "}
          · Team AI consent:{" "}
          {consent.data && !consent.isError && !historyUnavailable
            ? `${consent.data.consentingCount}/${consent.data.memberCount}`
            : "checking / unavailable"}
        </p>
        <p className="sky-muted">{gate.reason}</p>
        {!gate.canSend && (
          <button
            className="sky-quiet-btn"
            type="button"
            onClick={checkAccess}
            disabled={
              consent.isFetching || messages.isFetching || send.isPending
            }
          >
            Check access and credits again
          </button>
        )}
      </div>
      <button
        className="sky-quiet-btn"
        type="button"
        onClick={checkAccess}
        disabled={
          consent.isFetching ||
          messages.isFetching ||
          send.isPending ||
          leavePending
        }
      >
        Refresh conversation
      </button>
      <div
        className="sky-ai-thread sky-team-thread"
        aria-label="Saved team conversation"
      >
        {historyUnavailable ? (
          <div className="sky-empty" role="alert">
            {restrictedError
              ? formatTeamError(restrictedError)
              : "Team access could not yet be confirmed."}{" "}
            History is hidden until access is authorized again.
          </div>
        ) : messages.isLoading ? (
          <div className="sky-empty" role="status">
            Loading saved team history…
          </div>
        ) : (
          <>
            <HistoryPagination
              count={messageItems.length}
              noun="team messages"
              hasNextPage={messages.hasNextPage}
              isFetching={messages.isFetching}
              disabled={historyUnavailable || leavePending}
              loadMore={() => messages.fetchNextPage()}
            />
            {messages.isError && (
              <div className="sky-intentional-error" role="status">
                Could not refresh the conversation.{" "}
                {messages.data
                  ? "Showing the last authorized saved history."
                  : "Your saved history has not been deleted."}{" "}
                <button
                  className="sky-quiet-btn"
                  type="button"
                  disabled={messages.isFetching}
                  onClick={() => void messages.refetch()}
                >
                  Retry history
                </button>
              </div>
            )}
            {messageItems.length
              ? messageItems.map(item => {
                  const author: TeamMessageAuthor | null = item.user;
                  return (
                    <div
                      className={`sky-ai-message ${item.message.role === "assistant" ? "ai" : "user"}`}
                      key={item.message.id}
                      dir="auto"
                    >
                      <strong>
                        {item.message.role === "assistant"
                          ? "Shared Concierge"
                          : author?.name || "Team member"}
                      </strong>
                      {item.message.content}
                      <SafetyControls
                        targetType="team"
                        targetId={team.id}
                        label="team message"
                        reference={`Team ${team.id}; message ${item.message.id}`}
                        userId={author?.id}
                        selfId={user.id}
                        showToast={showToast}
                        disabled={
                          historyUnavailable || leavePending || send.isPending
                        }
                        onBlocked={() => {
                          session.restrictedRooms.set(
                            team.id,
                            "TEAM_CONTACT_BLOCKED"
                          );
                          setAccessDenied("TEAM_CONTACT_BLOCKED");
                        }}
                      />
                    </div>
                  );
                })
              : !messages.isError && (
                  <div className="sky-empty">
                    <strong>No shared messages yet.</strong>
                    <p>
                      Bring one joint question, one uncertainty, and one next
                      test. Team membership is free; Wisp has no AI credits.
                      Successful shared responses use the sender's eligible
                      allowance.
                    </p>
                  </div>
                )}
          </>
        )}
      </div>
      {send.error && !historyUnavailable && (
        <div className="sky-intentional-error" role="alert">
          {storageErrorMessage(send.error) ??
            formatTeamError(send.error.message)}{" "}
          Your question is kept below so you can retry.
        </div>
      )}
      <form
        className="sky-team-composer"
        style={{ flexDirection: "column", alignItems: "stretch" }}
        onSubmit={submit}
      >
        <label className="sky-label" htmlFor={promptId}>
          Ask the shared Concierge
        </label>
        <textarea
          id={promptId}
          aria-label="Ask the shared Concierge"
          aria-describedby={`${statusId} ${countId}${inputError ? ` team-${team.id}-input-error` : ""}`}
          aria-invalid={Boolean(inputError)}
          className="sky-textarea"
          value={prompt}
          maxLength={SKY_LIMITS.conciergePrompt}
          dir="auto"
          onChange={event => {
            updatePrompt(event.target.value);
            setInputError("");
          }}
          placeholder={
            gate.canSend
              ? "Ask one joint research question…"
              : "Resolve consent, access or your AI allowance before sending"
          }
          readOnly={authorizationBlocked}
          disabled={
            (!authorizationBlocked && !gate.canSend) ||
            send.isPending ||
            leavePending
          }
        />
        <small id={countId} className="sky-field-note">
          {prompt.length}/{SKY_LIMITS.conciergePrompt} characters · one of your
          AI credits per successful response
        </small>
        {inputError && (
          <p
            id={`team-${team.id}-input-error`}
            className="sky-intentional-error"
            role="alert"
          >
            {inputError}
          </p>
        )}
        <button
          className="sky-primary-btn"
          type="submit"
          disabled={
            !gate.canSend || send.isPending || leavePending || !prompt.trim()
          }
        >
          {send.isPending ? (
            "Thinking…"
          ) : (
            <>
              <Send size={14} /> Ask team Concierge
            </>
          )}
        </button>
      </form>
      <p className="sky-field-note">
        Use Tab to reach the send button; Enter adds a line to your question. AI
        output can be inaccurate and is not professional advice. Published plan
        prices and allowances are unchanged.
      </p>
    </section>
  );
}
