import {
  BookOpen,
  Check,
  ConciergeBell,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Highlighter,
  NotebookPen,
  Save,
  Search,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";
import { markedSegments } from "@/lib/annotatedText";

type Paper = {
  id?: number;
  source: "arxiv" | "pubmed";
  externalId: string;
  title: string;
  authors: string;
  abstract: string | null;
  year: number | null;
  url: string;
  pdfUrl: string | null;
};
type Annotation = {
  id: number;
  paperId: number;
  quote: string;
  color: "yellow" | "green";
  style?: string;
  note: string | null;
};
type Props = {
  user: { aiProcessingConsent?: boolean; aiCredits?: number };
  showToast: (text: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
};
const sourceTone = (source: Paper["source"]) =>
  source === "arxiv" ? "sky-chip mint" : "sky-chip dark";
const paperKey = (paper: Paper | null) =>
  paper ? `${paper.source}:${paper.externalId}` : "";
function safeSourceUrl(value?: string | null) {
  try {
    const url = new URL(value || "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export default function ResearchDesk({
  user,
  showToast,
  onDirtyChange,
}: Props) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [source, setSource] = useState<"all" | "arxiv" | "pubmed">("all");
  const [active, setActive] = useState<Paper | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [quote, setQuote] = useState("");
  const [color, setColor] = useState<"yellow" | "green">("yellow");
  const [style, setStyle] = useState<"highlight" | "underline">("highlight");
  const [annotationNote, setAnnotationNote] = useState("");
  const [notes, setNotes] = useState("");
  const noteDrafts = useRef(new Map<string, string>());
  const [dirty, setDirty] = useState(false);
  const [lastAddedId, setLastAddedId] = useState<number | null>(null);
  const [lastRemoved, setLastRemoved] = useState<Annotation | null>(null);
  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorAnswer, setTutorAnswer] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [citationCopied, setCitationCopied] = useState(false);
  const abstractRef = useRef<HTMLDivElement>(null);
  const utils = trpc.useUtils();
  const alive = useRef(true);
  const tutorContextVersion = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      tutorContextVersion.current++;
    };
  }, []);
  const search = trpc.research.search.useQuery(
    { query: submitted, source },
    { enabled: submitted.length >= 2 }
  );
  const library = trpc.research.library.useQuery();
  const annotations = trpc.research.annotations.useQuery(
    { paperId: active?.id || 1 },
    { enabled: Boolean(active?.id) }
  );
  const savedNote = trpc.research.note.useQuery(
    { paperId: active?.id || 1 },
    { enabled: Boolean(active?.id) }
  );
  const save = trpc.research.save.useMutation({
    onSuccess: (paper, variables) => {
      if (
        paperKey(activeRef.current) ===
        `${variables.source}:${variables.externalId}`
      )
        setActive(paper as Paper);
      void library.refetch();
      showToast("Saved to your paper library");
    },
    onError: () =>
      showToast("Paper could not be saved. Retry without closing the reader."),
  });
  const saveAnnotation = trpc.research.annotate.useMutation({
    onSuccess: (id, variables) => {
      if (activeRef.current?.id === variables.paperId) {
        setLastAddedId(id);
        setQuote("");
        setAnnotationNote("");
        void annotations.refetch();
      }
      showToast("Mark saved and available after reload");
    },
    onError: () =>
      showToast("Mark not saved. Your selected passage remains here."),
  });
  const deleteAnnotation = trpc.research.deleteAnnotation.useMutation({
    onSuccess: (_, variables) => {
      if (lastAddedId === variables.id) setLastAddedId(null);
      void annotations.refetch();
      showToast("Mark removed");
    },
    onError: () => showToast("Mark could not be removed. Retry."),
  });
  const saveNote = trpc.research.saveNote.useMutation();
  const tutor = trpc.research.tutor.useMutation();
  const papers = useMemo(() => (search.data || []) as Paper[], [search.data]);

  useEffect(() => {
    const key = paperKey(active);
    if (key && !noteDrafts.current.has(key))
      setNotes(savedNote.data?.content || "");
  }, [savedNote.data?.content, active?.id, active?.externalId]);
  useEffect(() => {
    onDirtyChange?.(dirty);
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirtyChange]);
  useEffect(
    () => () => {
      window.speechSynthesis?.cancel();
      onDirtyChange?.(false);
    },
    []
  );
  const openPaper = (paper: Paper) => {
    window.speechSynthesis?.cancel();
    setIsReading(false);
    setCitationCopied(false);
    const saved = library.data?.find(
      item =>
        item.source === paper.source && item.externalId === paper.externalId
    );
    const next = (saved || paper) as Paper;
    activeRef.current = next;
    tutorContextVersion.current++;
    setActive(next);
    setNotes(noteDrafts.current.get(paperKey(next)) || "");
    setQuote("");
    setAnnotationNote("");
    setTutorAnswer("");
    setLastAddedId(null);
    setLastRemoved(null);
  };
  const updateNotes = (text: string) => {
    setNotes(text);
    noteDrafts.current.set(paperKey(active), text);
    setDirty(true);
  };
  const persistNotes = async () => {
    if (!active?.id) return;
    const key = paperKey(active);
    const content = notes;
    try {
      await saveNote.mutateAsync({ paperId: active.id, content });
      if (noteDrafts.current.get(key) === content)
        noteDrafts.current.delete(key);
      setDirty(noteDrafts.current.size > 0);
      void savedNote.refetch();
      showToast("Notes saved. New edits, if any, remain unsaved.");
    } catch {
      showToast(
        "Notes were not saved. Retry or download a copy before leaving."
      );
    }
  };
  const downloadNotes = () => {
    const blob = new Blob(
      [
        `# ${active?.title || "Source notes"}\n\nSource: ${active?.url || ""}\n\n${notes}\n`,
      ],
      { type: "text/markdown;charset=utf-8" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sky-source-notes.md";
    link.click();
    URL.revokeObjectURL(url);
  };
  const captureSelection = () => {
    const selection = window.getSelection();
    if (
      selection?.anchorNode &&
      selection.focusNode &&
      abstractRef.current?.contains(selection.anchorNode) &&
      abstractRef.current.contains(selection.focusNode)
    ) {
      const text = selection.toString().trim();
      if (text) {
        tutorContextVersion.current++;
        setQuote(text.slice(0, 5000));
        setTutorAnswer("");
      }
    }
  };
  const addAnnotation = () => {
    if (active?.id && quote.trim())
      saveAnnotation.mutate({
        paperId: active.id,
        quote: quote.trim(),
        color,
        style,
        note: annotationNote.trim() || undefined,
      });
  };
  const removeMark = (item: Annotation) => {
    deleteAnnotation.mutate(
      { id: item.id },
      {
        onSuccess: () => {
          if (activeRef.current?.id === item.paperId) setLastRemoved(item);
        },
      }
    );
  };
  const undoRemoval = () => {
    if (!lastRemoved || active?.id !== lastRemoved.paperId) return;
    saveAnnotation.mutate(
      {
        paperId: lastRemoved.paperId,
        quote: lastRemoved.quote,
        color: lastRemoved.color,
        style: lastRemoved.style === "underline" ? "underline" : "highlight",
        note: lastRemoved.note || undefined,
      },
      {
        onSuccess: () => {
          if (alive.current && activeRef.current?.id === lastRemoved.paperId)
            setLastRemoved(null);
        },
      }
    );
  };
  const askTutor = () => {
    if (
      !active?.id ||
      !quote.trim() ||
      !tutorQuestion.trim() ||
      !user.aiProcessingConsent ||
      (user.aiCredits ?? 0) < 1
    )
      return;
    const key = paperKey(active);
    const version = ++tutorContextVersion.current;
    tutor.mutate(
      { paperId: active.id, quote, question: tutorQuestion },
      {
        onSuccess: result => {
          if (
            alive.current &&
            paperKey(activeRef.current) === key &&
            tutorContextVersion.current === version
          )
            setTutorAnswer(result.answer);
          void utils.profile.me.invalidate();
        },
        onError: error => {
          if (
            alive.current &&
            paperKey(activeRef.current) === key &&
            tutorContextVersion.current === version
          )
            showToast(formatAiError(error.message, "paper tutor"));
        },
      }
    );
  };
  const toggleReadAloud = () => {
    if (!active) return;
    if (isReading) {
      window.speechSynthesis?.cancel();
      setIsReading(false);
      return;
    }
    if (!window.speechSynthesis) {
      showToast("Read-aloud is not supported in this browser.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(
      active.abstract || "No abstract was returned by this source."
    );
    utterance.rate = 0.96;
    utterance.onend = () => setIsReading(false);
    utterance.onerror = () => setIsReading(false);
    window.speechSynthesis.speak(utterance);
    setIsReading(true);
  };
  const copyCitation = async () => {
    if (!active) return;
    try {
      await navigator.clipboard.writeText(
        `${active.authors || "Unknown author"} (${active.year || "n.d."}). ${active.title}. ${active.source}. ${active.url}`
      );
      setCitationCopied(true);
      showToast(
        "Citation copied. Check the source's required citation format."
      );
    } catch {
      showToast("Clipboard unavailable. Copy details from the source link.");
    }
  };

  return (
    <div className="research-desk">
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Research desk / ArXiv + PubMed</div>
          <h1 className="sky-view-title">Read closer. Keep the thread.</h1>
          <p className="sky-view-subtitle">
            Find source literature and keep your evidence next to your thinking.
            Your saved papers, marks and notes are private.
          </p>
        </div>
        <span className="sky-chip mint">
          <BookOpen size={12} /> {library.data?.length || 0} saved papers
        </span>
      </div>
      <form
        className="research-search-bar"
        onSubmit={event => {
          event.preventDefault();
          setSubmitted(query.trim());
        }}
      >
        <Search size={17} />
        <input
          aria-label="Search ArXiv and PubMed"
          value={query}
          maxLength={240}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search a topic, method, or phrase"
        />
        <select
          aria-label="Research source"
          value={source}
          onChange={event => setSource(event.target.value as typeof source)}
        >
          <option value="all">ArXiv + PubMed</option>
          <option value="arxiv">ArXiv</option>
          <option value="pubmed">PubMed</option>
        </select>
        <button
          className="sky-primary-btn"
          disabled={search.isFetching || query.trim().length < 2}
        >
          {search.isFetching ? "Searching…" : "Search papers"}
        </button>
      </form>
      {dirty && (
        <p className="sky-consent-banner" role="status">
          Source notes have unsaved edits. They stay in this desk while you
          switch papers; save or download each edited paper before leaving.
        </p>
      )}
      <div className="research-layout">
        <aside className="research-results sky-card">
          <div className="sky-card-header">
            <h3 className="sky-card-title">Search results</h3>
            <span>{papers.length} found</span>
          </div>
          {!submitted && (
            <p className="sky-empty">
              Search your own topic or open a saved paper.
            </p>
          )}
          {search.isFetching && <p role="status">Searching sources…</p>}
          {submitted && search.isError && (
            <p role="alert">
              Sources could not be loaded.{" "}
              <button
                className="sky-quiet-btn"
                onClick={() => search.refetch()}
              >
                Retry
              </button>
            </p>
          )}
          {submitted &&
            !search.isFetching &&
            !search.isError &&
            !papers.length && (
              <p>No papers found. Try another topic or source.</p>
            )}
          {papers.map(paper => (
            <button
              key={paperKey(paper)}
              aria-pressed={paperKey(active) === paperKey(paper)}
              className={`research-result ${paperKey(active) === paperKey(paper) ? "active" : ""}`}
              onClick={() => openPaper(paper)}
            >
              <div>
                <span className={sourceTone(paper.source)}>{paper.source}</span>
                <span className="research-year">{paper.year || "—"}</span>
              </div>
              <strong>{paper.title}</strong>
              <small>{paper.authors || "Author information unavailable"}</small>
              <span className="research-result-action">
                Open paper <ExternalLink size={12} />
              </span>
            </button>
          ))}
          <div className="sky-rule" />
          <h3 className="sky-card-title">Your saved shelf</h3>
          {library.isError && (
            <button className="sky-quiet-btn" onClick={() => library.refetch()}>
              Retry saved papers
            </button>
          )}
          {library.data?.map(paper => (
            <button
              key={paper.id}
              className="research-result saved"
              onClick={() => openPaper(paper as Paper)}
            >
              <span className={sourceTone(paper.source)}>{paper.source}</span>
              <strong>{paper.title}</strong>
              {noteDrafts.current.has(paperKey(paper as Paper)) && (
                <small>Unsaved notes</small>
              )}
            </button>
          ))}
        </aside>
        <main className="research-reader sky-card">
          <div className="research-reader-head">
            {active ? (
              <>
                <div>
                  <span className={sourceTone(active.source)}>
                    {active.source}
                  </span>
                  <h2>{active.title}</h2>
                  <p>
                    {active.authors} · {active.year || "Year unavailable"}
                  </p>
                </div>
                <div className="research-reader-actions">
                  <button
                    className="sky-quiet-btn"
                    onClick={() =>
                      save.mutate({
                        ...active,
                        abstract: active.abstract || "",
                        year: active.year,
                      })
                    }
                    disabled={save.isPending || Boolean(active.id)}
                  >
                    <Save size={14} /> {active.id ? "Saved" : "Save paper"}
                  </button>
                  <button className="sky-quiet-btn" onClick={copyCitation}>
                    {citationCopied ? <Check size={14} /> : <Copy size={14} />}{" "}
                    {citationCopied ? "Copied" : "Copy citation"}
                  </button>
                  {safeSourceUrl(active.url) && (
                    <a
                      className="sky-quiet-btn"
                      href={safeSourceUrl(active.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} /> Source
                    </a>
                  )}
                </div>
              </>
            ) : (
              <div className="sky-empty">
                <FileText size={28} />
                <p>Choose a result to open the paper desk.</p>
              </div>
            )}
          </div>
          {active && (
            <>
              <div className="research-pdf-frame">
                {safeSourceUrl(active.pdfUrl) ? (
                  <iframe
                    title={`Reading ${active.title}`}
                    src={safeSourceUrl(active.pdfUrl)}
                    sandbox="allow-same-origin"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="research-pdf-fallback">
                    <FileText size={24} />
                    <strong>Read full text at the source</strong>
                    <p>
                      The external reader may block embedding. Use Source to
                      open it separately; your notes remain here.
                    </p>
                  </div>
                )}
              </div>
              <div
                className="research-abstract"
                ref={abstractRef}
                onMouseUp={captureSelection}
                onKeyUp={captureSelection}
              >
                <div className="research-abstract-head">
                  <div className="sky-eyebrow">Abstract / saved marks</div>
                  <button
                    className="sky-quiet-btn"
                    onClick={toggleReadAloud}
                    aria-pressed={isReading}
                  >
                    {isReading ? <VolumeX size={14} /> : <Volume2 size={14} />}{" "}
                    {isReading ? "Stop reading" : "Read abstract"}
                  </button>
                </div>
                <p>
                  {markedSegments(
                    active.abstract ||
                      "No abstract was returned by this source.",
                    annotations.data || [],
                    quote
                  ).map((segment, index) =>
                    segment.color ? (
                      <mark
                        key={index}
                        className={`research-highlight ${segment.color} ${segment.underline ? "research-underline" : ""}`}
                      >
                        {segment.text}
                      </mark>
                    ) : segment.underline ? (
                      <span key={index} className="research-underline">
                        {segment.text}
                      </span>
                    ) : (
                      <span key={index}>{segment.text}</span>
                    )
                  )}
                </p>
                <small className="sky-muted">
                  Marks match saved quoted text in this abstract. PDF selection
                  depends on the external reader; paste a passage if needed.
                  Opening a source contacts its host.
                </small>
              </div>
            </>
          )}
        </main>
        <aside className="research-notes sky-card">
          {active ? (
            <>
              <div className="sky-card-header">
                <h3 className="sky-card-title">Notes & evidence</h3>
                <NotebookPen size={17} />
              </div>
              <label className="sky-label" htmlFor="research-notes">
                Working notes
              </label>
              <textarea
                id="research-notes"
                className="sky-textarea research-notes-input"
                value={notes}
                maxLength={30000}
                onChange={event => updateNotes(event.target.value)}
                placeholder="Claim · method · caveat · source evidence · next question"
              />
              <div className="sky-modal-actions">
                <button
                  className="sky-quiet-btn"
                  onClick={() => void persistNotes()}
                  disabled={!active.id || saveNote.isPending}
                >
                  <Save size={14} />{" "}
                  {saveNote.isPending ? "Saving…" : "Save notes"}
                </button>
                <button className="sky-quiet-btn" onClick={downloadNotes}>
                  <Download size={14} /> Copy as file
                </button>
              </div>
              {!active.id && (
                <p className="sky-muted">
                  Save the paper first to persist notes and marks.
                </p>
              )}
              <div className="sky-rule" />
              <div className="sky-eyebrow">
                Highlight / underline / annotate
              </div>
              <textarea
                aria-label="Selected passage for annotation"
                className="sky-textarea"
                value={quote}
                maxLength={5000}
                onChange={event => {
                  tutorContextVersion.current++;
                  setQuote(event.target.value);
                  setTutorAnswer("");
                }}
                placeholder="Select abstract text or paste a quote…"
              />
              <div className="research-color-row">
                <button
                  aria-pressed={color === "yellow"}
                  className={`research-color yellow ${color === "yellow" ? "selected" : ""}`}
                  onClick={() => setColor("yellow")}
                  type="button"
                >
                  Finding
                </button>
                <button
                  aria-pressed={color === "green"}
                  className={`research-color green ${color === "green" ? "selected" : ""}`}
                  onClick={() => setColor("green")}
                  type="button"
                >
                  Method
                </button>
              </div>
              <label className="sky-label" htmlFor="annotation-style">
                Mark style
              </label>
              <select
                id="annotation-style"
                className="sky-select"
                value={style}
                onChange={event => setStyle(event.target.value as typeof style)}
              >
                <option value="highlight">Highlight</option>
                <option value="underline">Underline</option>
              </select>
              <input
                aria-label="Annotation note (optional)"
                className="sky-input"
                value={annotationNote}
                maxLength={1000}
                onChange={event => setAnnotationNote(event.target.value)}
                placeholder="Why does this matter?"
              />
              <button
                className="sky-primary-btn"
                onClick={addAnnotation}
                disabled={
                  !active.id ||
                  !quote.trim() ||
                  saveAnnotation.isPending ||
                  deleteAnnotation.isPending
                }
              >
                <Highlighter size={14} /> Save mark
              </button>
              <div className="sky-modal-actions">
                <button
                  className="sky-quiet-btn"
                  disabled={
                    !lastAddedId ||
                    deleteAnnotation.isPending ||
                    saveAnnotation.isPending
                  }
                  onClick={() =>
                    lastAddedId && deleteAnnotation.mutate({ id: lastAddedId })
                  }
                >
                  Undo last saved mark
                </button>
                <button
                  className="sky-quiet-btn"
                  disabled={
                    !lastRemoved ||
                    lastRemoved.paperId !== active.id ||
                    saveAnnotation.isPending ||
                    deleteAnnotation.isPending
                  }
                  onClick={undoRemoval}
                >
                  Undo removal
                </button>
              </div>
              {annotations.isError && (
                <button
                  className="sky-quiet-btn"
                  onClick={() => annotations.refetch()}
                >
                  Retry marks
                </button>
              )}
              <div className="research-annotation-list">
                {annotations.data?.map(item => (
                  <div
                    className={`research-annotation ${item.color}`}
                    key={item.id}
                  >
                    <div className="research-annotation-top">
                      <strong>
                        {item.style === "underline"
                          ? "Underline"
                          : item.color === "yellow"
                            ? "Finding"
                            : "Method"}
                      </strong>
                      <button
                        className="sky-text-button research-annotation-delete"
                        type="button"
                        aria-label={`Delete annotation: ${item.quote}`}
                        onClick={() => removeMark(item)}
                        disabled={
                          deleteAnnotation.isPending || saveAnnotation.isPending
                        }
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                    </div>
                    <p>“{item.quote}”</p>
                    {item.note && <small>{item.note}</small>}
                  </div>
                ))}
              </div>
              <div className="sky-rule" />
              <div className="sky-eyebrow">In-context Qwen tutor</div>
              <textarea
                aria-label="Question for the paper tutor"
                className="sky-textarea"
                value={tutorQuestion}
                maxLength={1500}
                onChange={event => {
                  tutorContextVersion.current++;
                  setTutorQuestion(event.target.value);
                  setTutorAnswer("");
                }}
                placeholder="What does this term, result, or method mean?"
              />
              <button
                className="sky-quiet-btn"
                onClick={askTutor}
                disabled={
                  !active.id ||
                  !quote.trim() ||
                  !tutorQuestion.trim() ||
                  tutor.isPending ||
                  !user.aiProcessingConsent ||
                  (user.aiCredits ?? 0) < 1
                }
              >
                <ConciergeBell size={14} />{" "}
                {tutor.isPending ? "Thinking…" : "Explain selected passage"}
              </button>
              {tutorAnswer && (
                <div className="research-tutor-answer">
                  <strong>Concierge</strong>
                  <p>{tutorAnswer}</p>
                </div>
              )}
              <p className="sky-muted research-ai-note">
                {!user.aiProcessingConsent
                  ? "Enable AI consent in Profile before using Qwen."
                  : (user.aiCredits ?? 0) < 1
                    ? "No AI credits remain. Manual source reading and notes are still available."
                    : "One credit per successful answer. Qwen availability is separate; outputs may be inaccurate."}
              </p>
            </>
          ) : (
            <div className="sky-empty">
              Open a paper to work with notes, markings and source context.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
