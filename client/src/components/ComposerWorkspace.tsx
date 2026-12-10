import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Coins, Download, Send } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  DraftSession,
  hasDraftError,
  type DraftInput,
} from "@/lib/draftSession";
import { SKY_LIMITS } from "@shared/validation";
import { storageErrorMessage } from "@/lib/storageErrors";

export type DraftSeed = {
  id?: number;
  clientDraftId?: string | null;
  title: string;
  abstract: string | null;
  body: string;
  focus: string;
  tags: string | null;
  expectedRevisionId?: number | null;
};
type Props = {
  user: {
    id?: number;
    focus?: string | null;
    coins?: number;
    focusValidated?: boolean;
  };
  setView: (view: "feed" | "concierge") => void;
  showToast: (text: string) => void;
  onDone: () => void;
  onPublished?: () => void;
  draft?: DraftSeed | null;
  onDraftSaved?: (draft: DraftSeed) => void;
  onDirtyChange?: (dirty: boolean) => void;
};
function parseTags(value?: string | null) {
  try {
    return value ? (JSON.parse(value) as string[]).join(", ") : "";
  } catch {
    return value || "";
  }
}

export default function ComposerWorkspace({
  user,
  setView,
  showToast,
  onDone,
  onPublished,
  draft,
  onDraftSaved,
  onDirtyChange,
}: Props) {
  const save = trpc.articles.saveDraft.useMutation();
  const publish = trpc.articles.publish.useMutation();
  const utils = trpc.useUtils();
  const [title, setTitle] = useState(draft?.title || "");
  const [abstract, setAbstract] = useState(draft?.abstract || "");
  const [body, setBody] = useState(draft?.body || "");
  const [tags, setTags] = useState(parseTags(draft?.tags));
  const [focus, setFocus] = useState(
    draft?.focus?.trim() && draft.focus !== "Unassigned"
      ? draft.focus
      : user.focus || "Unassigned"
  );
  const [id, setId] = useState(draft?.id);
  const [status, setStatus] = useState(
    draft?.id ? "Restored private draft" : "Not saved yet"
  );
  const [activeOperations, setActiveOperations] = useState(0);
  const busy = activeOperations > 0;
  const [publishing, setPublishing] = useState(false);
  const publicationInFlight = useRef(false);
  const [confirmationNeeded, setConfirmationNeeded] = useState(false);
  const [saveConflict, setSaveConflict] = useState(false);
  const [autosavePaused, setAutosavePaused] = useState(false);
  const pauseReason = useRef<unknown>(null);
  const [failedSnapshotKey, setFailedSnapshotKey] = useState<string | null>(
    null
  );
  const input: DraftInput = {
    title,
    abstract,
    body,
    focus,
    tags: tags
      .split(",")
      .map(tag => tag.trim())
      .filter(Boolean),
  };
  // The untouched editor is the baseline, including raw editable tag text.
  const key = JSON.stringify({ title, abstract, body, focus, tags });
  const [savedKey, setSavedKey] = useState(key);
  const dirty = key !== savedKey || busy || publishing || confirmationNeeded;
  const alive = useRef(true);
  const callbacks = useRef({ onDraftSaved, onDirtyChange });
  callbacks.current = { onDraftSaved, onDirtyChange };
  const session = useRef<DraftSession | null>(null);
  if (!session.current)
    session.current = new DraftSession(
      snapshot => {
        // Also stop saves already queued before an earlier denial arrived.
        if (pauseReason.current) return Promise.reject(pauseReason.current);
        return save.mutateAsync(snapshot).catch(error => {
          if (storageErrorMessage(error)) pauseReason.current = error;
          throw error;
        });
      },
      publish.mutateAsync,
      draft?.id,
      draft?.clientDraftId || undefined,
      {
        baseline: { ...input, focus: draft?.focus ?? focus },
        expectedRevisionId: draft?.expectedRevisionId,
        readLatest: async draftId => {
          const rows = await utils.articles.revisions.fetch(
            { id: draftId },
            { staleTime: 0 }
          );
          // The server orders createdAt DESC, id DESC, matching its locked CAS.
          return rows[0] ?? null;
        },
        isPublished: async draftId => {
          if (!user.id) return false;
          // byId only returns published articles. Check exact owner/identity;
          // a private-draft conflict must never become permission to publish.
          const article = await utils.articles.byId.fetch(
            { id: draftId },
            { staleTime: 0 }
          );
          return article?.id === draftId && article.authorId === user.id;
        },
      }
    );
  const revisions = trpc.articles.revisions.useQuery(
    { id: id || 1 },
    { enabled: Boolean(id) }
  );
  const validTags =
    input.tags.length <= SKY_LIMITS.articleTags &&
    input.tags.every(tag => tag.length <= SKY_LIMITS.articleTag);
  const canSave =
    validTags && !saveConflict && (key !== savedKey || Boolean(id));

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      callbacks.current.onDirtyChange?.(false);
    };
  }, []);
  useEffect(() => {
    if (!draft?.id) return;
    void session
      .current!.recoverPublication()
      .then(pending => {
        if (alive.current && pending) {
          setConfirmationNeeded(true);
          setStatus(
            "This article is already published. Confirm publication to recover the original result; published content will not change."
          );
        }
      })
      .catch(() => {
        // An unavailable read is not proof of publication. The explicit save
        // result remains a recovery path; never expose unknown transport text.
      });
  }, []);
  useEffect(() => {
    callbacks.current.onDirtyChange?.(dirty);
  }, [dirty]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const persist = async (snapshot: DraftInput, manual = false) => {
    if (autosavePaused && !manual) return;
    if (
      !canSave ||
      publicationInFlight.current ||
      session.current!.needsPublishConfirmation
    )
      return;
    if (manual) {
      pauseReason.current = null;
      setAutosavePaused(false);
    }
    const snapshotKey = key;
    setActiveOperations(count => count + 1);
    setStatus("Saving private draft…");
    try {
      const savedId = await session.current!.save(snapshot);
      const seed = {
        ...snapshot,
        id: savedId,
        clientDraftId: session.current!.clientDraftId,
        expectedRevisionId: session.current!.expectedRevisionId,
        abstract: snapshot.abstract || null,
        tags: JSON.stringify(snapshot.tags),
      };
      if (alive.current) callbacks.current.onDraftSaved?.(seed);
      if (alive.current) {
        setId(savedId);
        setSavedKey(snapshotKey);
        setFailedSnapshotKey(null);
        if (!publicationInFlight.current)
          setStatus(
            `Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
          );
        void revisions.refetch();
        if (manual) showToast("Private draft saved to your library");
      }
    } catch (error) {
      if (alive.current) {
        setFailedSnapshotKey(snapshotKey);
        const conflict = hasDraftError(error, "DRAFT_CONFLICT");
        const pending = session.current!.needsPublishConfirmation;
        setSaveConflict(conflict);
        setConfirmationNeeded(pending);
        const storageMessage = storageErrorMessage(error);
        if (storageMessage) {
          pauseReason.current = error;
          setAutosavePaused(true);
        }
        const message =
          storageMessage ??
          (conflict
            ? "A newer saved revision exists. Your edits are still here. Download a copy, then reopen the draft from your library before saving."
            : pending
              ? "This article is already published. Confirm publication to recover the original result; published content will not change."
              : "Save failed. Keep this page open, retry, or download your draft.");
        setStatus(message);
        if (manual) showToast(message);
      }
    } finally {
      if (alive.current) setActiveOperations(count => Math.max(0, count - 1));
    }
  };
  useEffect(() => {
    if (
      busy ||
      autosavePaused ||
      publishing ||
      confirmationNeeded ||
      key === savedKey ||
      key === failedSnapshotKey ||
      !canSave
    )
      return;
    const timer = window.setTimeout(() => {
      void persist(input);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [
    key,
    savedKey,
    busy,
    autosavePaused,
    failedSnapshotKey,
    publishing,
    confirmationNeeded,
    canSave,
  ]);

  const rememberPersistedDraft = () => {
    const persisted = session.current!.persistedDraft;
    if (alive.current && persisted) {
      setId(persisted.id);
      callbacks.current.onDraftSaved?.({
        ...persisted,
        abstract: persisted.abstract || null,
        tags: JSON.stringify(persisted.tags),
      });
    }
  };
  const doPublish = async () => {
    if (publicationInFlight.current || saveConflict) return;
    if (!confirmationNeeded && (!user.focus || user.focus === "Unassigned")) {
      showToast(
        "Save your custom focus first. Human review can be pending; AI is not required."
      );
      return;
    }
    if (!confirmationNeeded && (!title.trim() || !body.trim() || !validTags)) {
      showToast(
        "Add a title and research notes, and keep tags within the displayed limits."
      );
      return;
    }
    if (
      !confirmationNeeded &&
      !window.confirm(
        "Publish this article for every SKY reader? It will cost 1 coin. Remove names, school/location details and private data before sharing."
      )
    )
      return;
    // Publishing is also a deliberate retry, never a background attempt.
    pauseReason.current = null;
    setAutosavePaused(false);
    publicationInFlight.current = true;
    setPublishing(true);
    setActiveOperations(count => count + 1);
    setStatus("Saving the final draft, then publishing…");
    try {
      await session.current!.publish(input);
      rememberPersistedDraft();
      onPublished?.();
      if (alive.current) {
        setSavedKey(key);
        setConfirmationNeeded(false);
        callbacks.current.onDirtyChange?.(false);
        showToast("Published once for 1 coin");
        onDone();
      }
    } catch (error) {
      rememberPersistedDraft();
      onPublished?.();
      if (alive.current) {
        const pending = session.current!.needsPublishConfirmation;
        const conflict = hasDraftError(error, "DRAFT_CONFLICT");
        setSaveConflict(conflict);
        setConfirmationNeeded(pending);
        const storageMessage = storageErrorMessage(error);
        if (storageMessage) {
          pauseReason.current = error;
          setAutosavePaused(true);
        }
        const message =
          storageMessage ??
          (conflict
            ? "A newer saved revision exists. Your edits are still here. Download a copy, then reopen the draft from your library before publishing."
            : pending
              ? "Publication may already be public. Confirm the original request without changing its content."
              : "Publication failed. Your private draft is preserved.");
        setStatus(message);
        showToast(
          hasDraftError(error, "INSUFFICIENT_COINS")
            ? "You need 1 coin to publish. Your private draft is preserved."
            : message
        );
      }
    } finally {
      publicationInFlight.current = false;
      if (alive.current) {
        setPublishing(false);
        setActiveOperations(count => Math.max(0, count - 1));
      }
    }
  };
  const download = () => {
    const blob = new Blob(
      [
        `# ${title || "Untitled research note"}\n\nFocus: ${input.focus}\n\n${abstract ? `> ${abstract}\n\n` : ""}${body}\n\nTags: ${input.tags.join(", ")}\n`,
      ],
      { type: "text/markdown;charset=utf-8" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sky-private-draft.md";
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Writing workspace / private draft</div>
          <h1 className="sky-view-title">Make the question clearer.</h1>
          <p className="sky-view-subtitle">
            Drafts are private. Publish only the part of your work you intend to
            share.
          </p>
        </div>
        <span className="sky-chip gold">
          <Coins size={12} /> {user.coins ?? 0} coins
        </span>
      </div>
      {!user.focusValidated && (
        <div className="sky-consent-banner">
          <span>
            {user.focus
              ? "Your focus is saved but not yet reviewed. You can continue manual research."
              : "You can save private drafts now. Set a custom focus before publishing."}
          </span>
        </div>
      )}
      <div className="sky-composer-layout">
        <section className="sky-card pad">
          <div className="sky-form">
            <div>
              <label className="sky-label" htmlFor="article-title">
                Working title
              </label>
              <input
                id="article-title"
                className="sky-input"
                value={title}
                maxLength={SKY_LIMITS.articleTitle}
                disabled={publishing || confirmationNeeded}
                dir="auto"
                onChange={e => setTitle(e.target.value)}
                placeholder="What are you trying to understand?"
              />
            </div>
            <div>
              <label className="sky-label" htmlFor="article-abstract">
                Abstract / what feedback do you need?
              </label>
              <textarea
                id="article-abstract"
                className="sky-textarea"
                style={{ minHeight: 80 }}
                value={abstract}
                maxLength={SKY_LIMITS.articleAbstract}
                disabled={publishing || confirmationNeeded}
                dir="auto"
                onChange={e => setAbstract(e.target.value)}
                placeholder="Summarize your evidence, uncertainty and one question for reviewers."
              />
            </div>
            <div>
              <label className="sky-label" htmlFor="article-tags">
                Tags
              </label>
              <input
                id="article-tags"
                className="sky-input"
                value={tags}
                disabled={publishing || confirmationNeeded}
                onChange={e => setTags(e.target.value)}
                placeholder="field notes, open question"
              />
              <small
                className="sky-field-note"
                role={validTags ? undefined : "alert"}
              >
                Up to {SKY_LIMITS.articleTags} tags, {SKY_LIMITS.articleTag}{" "}
                characters each.{" "}
                {validTags ? "" : "Shorten or remove tags before saving."}
              </small>
            </div>
            <div>
              <label className="sky-label" htmlFor="article-body">
                Research notes
              </label>
              <textarea
                id="article-body"
                className="sky-textarea"
                value={body}
                maxLength={100000}
                disabled={publishing || confirmationNeeded}
                dir="auto"
                onChange={e => setBody(e.target.value)}
                placeholder="Question · evidence and source links · method · limitations · next test"
              />
            </div>
            <div className="sky-composer-actions">
              <span className="sky-counter" role="status">
                {status} · {body.length.toLocaleString()} / 100,000 characters ·
                focus: {input.focus}
                {autosavePaused &&
                  " · Autosave paused until you retry manually."}
              </span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button className="sky-quiet-btn" onClick={download}>
                  <Download size={14} /> Download copy
                </button>
                <button
                  className="sky-quiet-btn"
                  onClick={() => void persist(input, true)}
                  disabled={
                    busy || publishing || confirmationNeeded || !canSave
                  }
                >
                  {busy
                    ? "Saving…"
                    : autosavePaused
                      ? "Retry saving draft"
                      : "Save draft"}
                </button>
                <button
                  className="sky-primary-btn"
                  onClick={() => void doPublish()}
                  disabled={
                    publishing ||
                    saveConflict ||
                    (!confirmationNeeded &&
                      (!validTags || !title.trim() || !body.trim())) ||
                    ((user.coins ?? 0) < 1 && !confirmationNeeded)
                  }
                >
                  <Send size={14} />{" "}
                  {publishing
                    ? "Publishing…"
                    : confirmationNeeded
                      ? "Confirm publication"
                      : "Publish · 1 coin"}
                </button>
              </div>
            </div>
          </div>
        </section>
        <aside className="sky-card pad">
          <div className="sky-eyebrow">Keep the thinking yours</div>
          <h3 className="sky-card-title">A useful research note</h3>
          <p>
            State your question, cite the sources you actually read, distinguish
            observation from interpretation, and name what remains uncertain.
          </p>
          <p className="sky-muted">
            Do not include identifying details about yourself or participants.
            SKY is not an emergency, medical or professional-advice service.
          </p>
          <button
            className="sky-quiet-btn"
            onClick={() => setView("concierge")}
          >
            Open guide-only Concierge <ArrowUpRight size={14} />
          </button>
          {id && (
            <details style={{ marginTop: 20 }}>
              <summary>Recover a saved revision</summary>
              <p className="sky-muted">
                Restoring a revision changes your private editor; it does not
                publish.
              </p>
              {revisions.isError && (
                <button
                  className="sky-quiet-btn"
                  onClick={() => revisions.refetch()}
                >
                  Retry revision list
                </button>
              )}
              {revisions.data?.map(revision => (
                <button
                  className="sky-quiet-btn"
                  key={revision.id}
                  style={{ display: "block", marginTop: 8 }}
                  disabled={publishing || confirmationNeeded}
                  onClick={() => {
                    setTitle(revision.title);
                    setAbstract(revision.abstract || "");
                    setBody(revision.body);
                    setTags(parseTags(revision.tags));
                    setFocus(revision.focus);
                    setStatus(
                      "Revision restored to editor; save to keep this version"
                    );
                  }}
                >
                  {new Date(revision.createdAt).toLocaleString()} ·{" "}
                  {revision.title}
                </button>
              ))}
            </details>
          )}
        </aside>
      </div>
    </>
  );
}
