import { Check, MessageCircle, Send, Users, X } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";
import { SKY_LIMITS } from "@shared/validation";

type TeamViewer = {
  id?: number;
  planTier?: string | null;
  premium?: boolean;
  aiCredits?: number | null;
  aiCreditsResetAt?: Date | string | null;
  aiProcessingConsent?: boolean;
  betaInviteId?: number | null;
};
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
  if (message.includes("UNAUTHORIZED") || message.includes("SESSION_EXPIRED"))
    return "Your session has expired. Sign in again to view this team.";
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
      "QWEN_",
      "AI_UNAVAILABLE",
      "AI_TIMEOUT",
      "AI_BUSY",
      "SERVICE_UNAVAILABLE",
    ].some(code => message.includes(code))
  )
    return "Qwen Concierge is temporarily unavailable. A failed response does not use an AI credit. Your saved history is unchanged; try again later.";
  return "This team request could not be completed. Try checking access again. Your saved history is unchanged.";
}

export function getTeamSendGate(input: {
  user: TeamViewer;
  credits: number | null;
  consent?: TeamConsentStatus;
  consentLoading?: boolean;
  error?: string;
}) {
  const { user, credits, consent, consentLoading, error = "" } = input;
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
  if (credits === null)
    return {
      canSend: false,
      reason:
        "Your AI credit balance is unavailable. Check access again before sending.",
    };
  if (credits < 1)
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
      "Both members consent. A successful response uses one of your AI credits, not your teammate's allowance.",
  };
}

export default function TeamsView({
  user,
  showToast,
}: {
  user: TeamViewer;
  showToast: (text: string) => void;
}) {
  const teams = trpc.teams.list.useQuery();
  const requests = trpc.partnerships.incoming.useQuery();
  const usage = trpc.partnerships.usage.useQuery();
  const utils = trpc.useUtils();
  const accept = trpc.partnerships.accept.useMutation({
    onSuccess: () => {
      showToast("Partnership accepted. Your two-person team is ready.");
      void utils.teams.list.invalidate();
      void utils.partnerships.incoming.invalidate();
      void utils.partnerships.usage.invalidate();
    },
    onError: error => showToast(formatTeamError(error.message)),
  });
  const reject = trpc.partnerships.reject.useMutation({
    onSuccess: () => {
      void utils.partnerships.incoming.invalidate();
    },
    onError: error => showToast(formatTeamError(error.message)),
  });
  const [selectedTeam, setSelectedTeam] = useState<number | null>(null);
  const team =
    (teams.data || []).find(item => item.id === selectedTeam) ||
    teams.data?.[0];
  const listRestricted = isTeamAccessRestricted(teams.error?.message || "");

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
            ? `${usage.data.active}/${usage.data.limit === Infinity ? "∞" : usage.data.limit} partnerships`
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
      {(accept.error || reject.error) && (
        <div className="sky-intentional-error" role="alert">
          {formatTeamError(
            accept.error?.message || reject.error?.message || ""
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
                  onClick={() => accept.mutate({ requestId: request.id })}
                  disabled={
                    accept.isPending || reject.isPending || requests.isError
                  }
                >
                  <Check size={14} />{" "}
                  {accept.isPending ? "Accepting…" : "Accept"}
                </button>
                <button
                  className="sky-quiet-btn"
                  type="button"
                  aria-label={`Decline partnership from ${request.requesterName || "Student"}`}
                  onClick={() => reject.mutate({ requestId: request.id })}
                  disabled={
                    accept.isPending || reject.isPending || requests.isError
                  }
                >
                  <X size={14} /> {reject.isPending ? "Declining…" : "Decline"}
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      <div className="sky-team-layout">
        <section className="sky-card pad">
          <div className="sky-card-header">
            <div>
              <div className="sky-eyebrow">Your teams</div>
              <h3 className="sky-card-title">Shared research rooms</h3>
            </div>
            <span className="sky-chip mint">
              {listRestricted ? "—" : teams.data?.length || 0}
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
          ) : teams.data?.length ? (
            <div className="sky-team-list">
              {teams.data.map(item => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={team?.id === item.id}
                  className={`sky-team-item ${team?.id === item.id ? "active" : ""}`}
                  onClick={() => setSelectedTeam(item.id)}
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
        {team && !listRestricted ? (
          <TeamRoom
            key={team.id}
            team={team}
            user={user}
            showToast={showToast}
          />
        ) : (
          <section className="sky-card pad sky-team-empty">
            <MessageCircle size={25} />
            <h3>Choose a team to open its room.</h3>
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
}: {
  team: TeamSummary;
  user: TeamViewer;
  showToast: (text: string) => void;
}) {
  const consent = trpc.teams.consent.useQuery(
    { teamId: team.id },
    { retry: false, refetchOnWindowFocus: true }
  );
  const messages = trpc.teams.messages.useQuery(
    { teamId: team.id },
    { retry: false }
  );
  const utils = trpc.useUtils();
  const [prompt, setPrompt] = useState("");
  const [creditsAfterSend, setCreditsAfterSend] = useState<number | null>(null);
  const [inputError, setInputError] = useState("");
  useEffect(() => {
    setCreditsAfterSend(null);
  }, [user.aiCredits]);
  const send = trpc.teams.send.useMutation({
    onSuccess: result => {
      setPrompt("");
      setInputError("");
      setCreditsAfterSend(result.creditsRemaining);
      showToast(`${result.creditsRemaining} of your AI credits remain.`);
      void messages.refetch();
      void consent.refetch();
      void utils.auth.me.invalidate();
      void utils.profile.me.invalidate();
    },
    onError: error => {
      showToast(formatTeamError(error.message));
      // Recheck authorization/consent; never erase a failed prompt or saved history.
      void consent.refetch();
      void messages.refetch();
      void utils.auth.me.invalidate();
      void utils.profile.me.invalidate();
    },
  });
  const errors = [
    consent.error?.message,
    messages.error?.message,
    send.error?.message,
  ].filter((message): message is string => Boolean(message));
  const restrictedError = errors.find(isTeamAccessRestricted) || "";
  const consentError = consent.isError
    ? consent.error?.message || "TEAM_STATUS_UNAVAILABLE"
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
    error: restrictedError || consentError || send.error?.message,
  });
  const historyUnavailable = Boolean(restrictedError);
  const statusId = `team-${team.id}-status`;
  const promptId = `team-${team.id}-prompt`;
  const countId = `team-${team.id}-prompt-limit`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!gate.canSend || send.isPending) return;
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
    send.mutate({ teamId: team.id, prompt: prompt.trim() });
  };
  const checkAccess = async () => {
    setInputError("");
    const [currentConsent, currentMessages] = await Promise.all([
      consent.refetch(),
      messages.refetch(),
    ]);
    if (!currentConsent.error && !currentMessages.error) send.reset();
    void utils.auth.me.invalidate();
    void utils.profile.me.invalidate();
  };

  return (
    <section className="sky-card pad sky-team-room" aria-busy={send.isPending}>
      <div className="sky-card-header">
        <div>
          <div className="sky-eyebrow">Team page</div>
          <h3 className="sky-card-title">{team.name}</h3>
        </div>
        <span className="sky-chip dark">
          <Users size={12} /> two researchers
        </span>
      </div>
      <p className="sky-muted">
        The shared Concierge uses this team's thread, not private conversations.
        Both researchers must consent in Profile before any shared history is
        sent to Qwen. Qwen-only service is configured separately; availability
        is not guaranteed.
      </p>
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
      <div
        className="sky-ai-thread sky-team-thread"
        aria-label="Saved team conversation"
      >
        {historyUnavailable ? (
          <div className="sky-empty" role="alert">
            {formatTeamError(restrictedError)} History is hidden until access is
            authorized again.
          </div>
        ) : messages.isLoading ? (
          <div className="sky-empty" role="status">
            Loading saved team history…
          </div>
        ) : (
          <>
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
            {messages.data?.length
              ? messages.data.map(item => {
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
          {formatTeamError(send.error.message)} Your question is kept below so
          you can retry.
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
            setPrompt(event.target.value);
            setInputError("");
          }}
          placeholder={
            gate.canSend
              ? "Ask one joint research question…"
              : "Resolve consent, access or your AI allowance before sending"
          }
          disabled={!gate.canSend || send.isPending}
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
          disabled={!gate.canSend || send.isPending || !prompt.trim()}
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
