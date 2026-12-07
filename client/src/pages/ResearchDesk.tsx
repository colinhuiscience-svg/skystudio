import { BookOpen, Check, Copy, ExternalLink, FileText, Highlighter, NotebookPen, Save, Search, Sparkles, Trash2, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";

type Paper = { id?: number; source: "arxiv" | "pubmed"; externalId: string; title: string; authors: string; abstract: string | null; year: number | null; url: string; pdfUrl: string | null };

type Props = { user: any; showToast: (text: string) => void };

const sourceTone = (source: Paper["source"]) => source === "arxiv" ? "sky-chip mint" : "sky-chip dark";
function highlightedAbstract(text: string, selected: string): ReactNode {
  if (!selected.trim()) return text;
  const start = text.toLocaleLowerCase().indexOf(selected.trim().toLocaleLowerCase());
  if (start < 0) return text;
  return <>{text.slice(0, start)}<mark className="research-highlight">{text.slice(start, start + selected.trim().length)}</mark>{text.slice(start + selected.trim().length)}</>;
}

export default function ResearchDesk({ user, showToast }: Props) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [source, setSource] = useState<"all" | "arxiv" | "pubmed">("all");
  const [active, setActive] = useState<Paper | null>(null);
  const [quote, setQuote] = useState("");
  const [color, setColor] = useState<"yellow" | "green">("yellow");
  const [annotationNote, setAnnotationNote] = useState("");
  const [notes, setNotes] = useState("");
  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorAnswer, setTutorAnswer] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [citationCopied, setCitationCopied] = useState(false);
  const search = trpc.research.search.useQuery({ query: submitted, source }, { enabled: submitted.length >= 2 });
  const library = trpc.research.library.useQuery();
  const save = trpc.research.save.useMutation({ onSuccess: paper => { setActive(paper as Paper); library.refetch(); showToast("Saved to your paper library"); }, onError: error => showToast(error.message) });
  const annotations = trpc.research.annotations.useQuery({ paperId: active?.id || 0 }, { enabled: Boolean(active?.id) });
  const savedNote = trpc.research.note.useQuery({ paperId: active?.id || 0 }, { enabled: Boolean(active?.id) });
  const saveAnnotation = trpc.research.annotate.useMutation({ onSuccess: () => { setQuote(""); setAnnotationNote(""); annotations.refetch(); showToast("Annotation saved"); }, onError: error => showToast(error.message) });
  const deleteAnnotation = trpc.research.deleteAnnotation.useMutation({ onSuccess: (_, variables) => { if (annotations.data?.some(item => item.id === variables.id && item.quote === quote)) setQuote(""); annotations.refetch(); showToast("Mark removed"); }, onError: error => showToast(error.message) });
  const saveNote = trpc.research.saveNote.useMutation({ onSuccess: () => { savedNote.refetch(); showToast("Notes saved"); }, onError: error => showToast(error.message) });
  const tutor = trpc.research.tutor.useMutation({ onSuccess: result => setTutorAnswer(result.answer), onError: error => showToast(formatAiError(error.message, "paper tutor")) });
  const papers = useMemo(() => (search.data || []) as Paper[], [search.data]);

  useEffect(() => { setNotes(savedNote.data?.content || ""); }, [savedNote.data?.content, active?.id]);
  const openPaper = (paper: Paper) => { window.speechSynthesis?.cancel(); setIsReading(false); setCitationCopied(false); setActive(paper); setQuote(""); setTutorAnswer(""); };
  const saveSelected = (paper: Paper) => save.mutate({ ...paper, abstract: paper.abstract || "", year: paper.year });
  const submitSearch = (event: React.FormEvent) => { event.preventDefault(); setSubmitted(query.trim()); };
  const captureSelection = () => { const selected = window.getSelection()?.toString().trim(); if (selected) setQuote(selected); };
  const addAnnotation = () => { if (!active?.id || !quote.trim()) return; saveAnnotation.mutate({ paperId: active.id, quote: quote.trim(), color, note: annotationNote.trim() || undefined }); };
  const askTutor = () => { if (!active?.id || !quote.trim() || !tutorQuestion.trim()) return; tutor.mutate({ paperId: active.id, quote, question: tutorQuestion }); };
  const toggleReadAloud = () => {
    if (!active) return;
    if (isReading) { window.speechSynthesis?.cancel(); setIsReading(false); return; }
    if (!window.speechSynthesis) { showToast("Read-aloud is not supported in this browser."); return; }
    const utterance = new SpeechSynthesisUtterance(active.abstract || "No abstract was returned by this source.");
    utterance.rate = 0.96;
    utterance.onend = () => setIsReading(false);
    utterance.onerror = () => setIsReading(false);
    window.speechSynthesis.speak(utterance);
    setIsReading(true);
  };
  const copyCitation = async () => {
    if (!active) return;
    const citation = `${active.authors || "Unknown author"} (${active.year || "n.d."}). ${active.title}. ${active.source}. ${active.url}`;
    try { await navigator.clipboard.writeText(citation); setCitationCopied(true); showToast("Citation copied"); window.setTimeout(() => setCitationCopied(false), 2200); }
    catch { showToast("Citation could not be copied. Select it from the source link instead."); }
  };

  return <div className="research-desk">
    <div className="sky-view-heading"><div><div className="sky-eyebrow">Research desk / ArXiv + PubMed</div><h1 className="sky-view-title">Read closer. Keep the thread.</h1><p className="sky-view-subtitle">Search two open indexes, read a paper without leaving SKY, and keep your evidence next to your thinking.</p></div><span className="sky-chip mint"><BookOpen size={12} /> saved papers {library.data?.length || 0}</span></div>
    <form className="research-search-bar" onSubmit={submitSearch}><Search size={17} /><input aria-label="Search ArXiv and PubMed" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search a topic, method, or phrase" /><select aria-label="Research source" value={source} onChange={event => setSource(event.target.value as typeof source)}><option value="all">ArXiv + PubMed</option><option value="arxiv">ArXiv</option><option value="pubmed">PubMed</option></select><button className="sky-primary-btn" disabled={search.isFetching || query.trim().length < 2}>{search.isFetching ? "Searching…" : "Search papers"}</button></form>
    <div className="research-layout">
      <aside className="research-results sky-card"><div className="sky-card-header"><div><div className="sky-eyebrow">Discover</div><h3 className="sky-card-title">Search results</h3></div><span className="sky-muted">{papers.length} found</span></div>{!submitted && <div className="sky-empty">Try “solar energy”, “urban heat”, or “machine learning fairness”.</div>}{submitted && search.isFetching && <div className="sky-empty" role="status">Searching sources…</div>}{submitted && search.isError && <div className="sky-empty" role="alert">Sources are temporarily unavailable. Try again shortly.</div>}{submitted && !search.isFetching && !search.isError && !papers.length && <div className="sky-empty">No papers found. Try another topic or source.</div>}{papers.map(paper => <button key={`${paper.source}-${paper.externalId}`} aria-pressed={active?.externalId === paper.externalId} className={`research-result ${active?.externalId === paper.externalId ? "active" : ""}`} onClick={() => openPaper(paper)}><div><span className={sourceTone(paper.source)}>{paper.source}</span><span className="research-year">{paper.year || "—"}</span></div><strong>{paper.title}</strong><small>{paper.authors || "Author information unavailable"}</small><span className="research-result-action">Open paper <ExternalLink size={12} /></span></button>)}{library.data?.length ? <><div className="sky-rule" /><div className="sky-eyebrow">Your shelf</div>{library.data.slice(0, 5).map(paper => <button key={`saved-${paper.id}`} className="research-result saved" onClick={() => openPaper(paper as Paper)}><span className={sourceTone(paper.source as Paper["source"])}>{paper.source}</span><strong>{paper.title}</strong></button>)}</> : null}</aside>
      <main className="research-reader sky-card"><div className="research-reader-head">{active ? <><div><span className={sourceTone(active.source)}>{active.source}</span><h2>{active.title}</h2><p>{active.authors} · {active.year || "Year unavailable"}</p></div><div className="research-reader-actions"><button className="sky-quiet-btn" onClick={() => saveSelected(active)} disabled={save.isPending || Boolean(active.id)}><Save size={14} /> {active.id ? "Saved" : "Save paper"}</button><button className="sky-quiet-btn" onClick={copyCitation}><Copy size={14} /> {citationCopied ? <><Check size={13} /> Copied</> : "Copy citation"}</button><a className="sky-quiet-btn" href={active.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Source</a></div></> : <div className="sky-empty"><FileText size={28} /><p>Choose a result to open the paper desk.</p></div>}</div>{active && <><div className="research-pdf-frame">{active.pdfUrl ? <iframe title={`Reading ${active.title}`} src={active.pdfUrl} /> : <div className="research-pdf-fallback"><FileText size={24} /><strong>Full text is available at PubMed</strong><p>Use the source link to open the publisher or repository page in a new tab. The abstract and notes remain available here.</p><a className="sky-primary-btn" href={active.url} target="_blank" rel="noreferrer">Open full text <ExternalLink size={14} /></a></div>}</div><div className="research-abstract" onMouseUp={captureSelection}><div className="research-abstract-head"><div className="sky-eyebrow">Abstract / select a sentence to annotate</div><button className="sky-quiet-btn" onClick={toggleReadAloud} aria-pressed={isReading}>{isReading ? <VolumeX size={14} /> : <Volume2 size={14} />} {isReading ? "Stop reading" : "Read abstract"}</button></div><p>{highlightedAbstract(active.abstract || "No abstract was returned by this source.", quote)}</p><small className="sky-muted">PDF text selection depends on the provider reader. For reliable annotations, select from this abstract or paste a passage here.</small></div></>}</main>
      <aside className="research-notes sky-card">{active ? <><div className="sky-card-header"><div><div className="sky-eyebrow">Your sidecar</div><h3 className="sky-card-title">Notes & evidence</h3></div><NotebookPen size={17} color="#55747c" /></div><label className="sky-label" htmlFor="research-notes">Working notes</label><textarea id="research-notes" className="sky-textarea research-notes-input" value={notes} onChange={event => setNotes(event.target.value)} placeholder="Outline the claim, method, caveat, or next question…" /><button className="sky-quiet-btn" onClick={() => active.id && saveNote.mutate({ paperId: active.id, content: notes })} disabled={!active.id || saveNote.isPending}><Save size={14} /> Save notes</button><div className="sky-rule" /><div className="sky-eyebrow">Highlight / annotate</div><textarea aria-label="Selected passage for annotation" className="sky-textarea" value={quote} onChange={event => setQuote(event.target.value)} placeholder="Select text in the abstract or paste a quote here…" /><div className="research-color-row"><button aria-pressed={color === "yellow"} className={`research-color yellow ${color === "yellow" ? "selected" : ""}`} onClick={() => setColor("yellow")} type="button">Finding</button><button aria-pressed={color === "green"} className={`research-color green ${color === "green" ? "selected" : ""}`} onClick={() => setColor("green")} type="button">Method</button></div><input aria-label="Annotation note (optional)" className="sky-input" value={annotationNote} onChange={event => setAnnotationNote(event.target.value)} placeholder="Why does this matter? (optional)" /><button className="sky-primary-btn" onClick={addAnnotation} disabled={!active.id || !quote.trim() || saveAnnotation.isPending}><Highlighter size={14} /> Save annotation</button><div className="research-annotation-list">{annotations.data?.map(item => <div className={`research-annotation ${item.color}`} key={item.id}><div className="research-annotation-top"><strong>{item.color === "yellow" ? "Finding" : "Method"}</strong><button className="sky-text-button research-annotation-delete" type="button" aria-label={`Delete annotation: ${item.quote}`} onClick={() => deleteAnnotation.mutate({ id: item.id })} disabled={deleteAnnotation.isPending}><Trash2 size={13} /> Remove</button></div><p>“{item.quote}”</p>{item.note && <small>{item.note}</small>}</div>)}</div><div className="sky-rule" /><div className="sky-eyebrow">In-context tutor / glossary</div><textarea aria-label="Question for the paper tutor" className="sky-textarea" value={tutorQuestion} onChange={event => setTutorQuestion(event.target.value)} placeholder="What does this term, result, or method mean?" /><button className="sky-quiet-btn" onClick={askTutor} disabled={!active.id || !quote.trim() || !tutorQuestion.trim() || tutor.isPending}><Sparkles size={14} /> {tutor.isPending ? "Thinking…" : "Explain selected passage"}</button>{tutorAnswer && <div className="research-tutor-answer"><strong>Concierge</strong><p>{tutorAnswer}</p></div>}<p className="sky-muted research-ai-note">AI context sharing is controlled in your Profile. Outputs may be inaccurate and are not professional advice.</p></> : <div className="sky-empty">Save or open a paper to start notes, annotations, and tutor context.</div>}</aside>
    </div>
  </div>;
}
