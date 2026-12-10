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
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
  readCompleteHistory,
} from "@/lib/pagination";
import { isStorageDenial, storageErrorMessage } from "@/lib/storageErrors";
import { markedSegments } from "@/lib/annotatedText";
import { canAttemptAiCredit } from "@shared/aiAllowance";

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
  unavailableSources?: ("arxiv" | "pubmed")[];
};
type Annotation = {
  id: number;
  paperId: number;
  quote: string;
  color: "yellow" | "green";
  style?: string;
  note: string | null;
};
type MarkInput = {
  paperId: number;
  quote: string;
  color: "yellow" | "green";
  style: "highlight" | "underline";
  note?: string;
};
type AnnotationDraft = {
  quote: string;
  note: string;
  color: "yellow" | "green";
  style: "highlight" | "underline";
  revision: number;
};
type MarkOperation = {
  input: MarkInput;
  mode: "safe" | "legacy";
  id?: string;
  verification: "unchecked" | "checking" | "ready" | "failed";
  verificationAttempt: number;
};
type RejectedMarkSave = {
  operationId: string;
  input: MarkInput;
  rejectionMessage?: string;
};
type RestoreOperation = {
  item: Annotation;
  mode: "safe" | "legacy";
  id?: string;
  verification: MarkOperation["verification"];
  verificationAttempt: number;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isPositiveId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isAnnotationOperationLimit = (error: unknown) =>
  isRecord(error) &&
  error.message === "ANNOTATION_OPERATION_LIMIT" &&
  isRecord(error.data) &&
  error.data.code === "PRECONDITION_FAILED";
const retryCapability = (value: unknown): boolean | null =>
  isRecord(value) && typeof value.ready === "boolean" ? value.ready : null;
const noteSnapshot = (value: unknown): string | null | undefined => {
  if (!isRecord(value)) return undefined;
  if (value.exists === false && !("content" in value)) return null;
  if (value.exists === true && typeof value.content === "string")
    return value.content;
  return undefined;
};
const savedMarkResult = (
  value: unknown
): value is { status: "saved" | "deleted"; id: number } =>
  isRecord(value) &&
  (value.status === "saved" || value.status === "deleted") &&
  isPositiveId(value.id);
const sameMarkInput = (a: MarkInput, b: MarkInput) =>
  a.paperId === b.paperId &&
  a.quote === b.quote &&
  a.color === b.color &&
  a.style === b.style &&
  a.note === b.note;
type Props = {
  user: Parameters<typeof canAttemptAiCredit>[0] & {
    aiProcessingConsent?: boolean;
  };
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
    if (url.username || url.password) return undefined;
    // Display-only repair for saved HTTP arXiv records. Never broaden the
    // HTTPS-only guard to arbitrary hosts, ports or non-paper paths.
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "arxiv.org" || url.hostname === "www.arxiv.org") &&
      !url.port &&
      /^\/(?:abs|pdf)\/(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?(?:\.pdf)?$/i.test(
        url.pathname
      )
    ) {
      url.protocol = "https:";
      url.hostname = "arxiv.org";
    }
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function capSelection(text: string) {
  let end = Math.min(text.length, 5000);
  if (
    end < text.length &&
    /[\uD800-\uDBFF]/.test(text[end - 1]) &&
    /[\uDC00-\uDFFF]/.test(text[end])
  )
    end--;
  return text.slice(0, end);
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
  const paperContextVersion = useRef(0);
  const [quote, setQuote] = useState("");
  const [color, setColor] = useState<"yellow" | "green">("yellow");
  const [style, setStyle] = useState<"highlight" | "underline">("highlight");
  const [annotationNote, setAnnotationNote] = useState("");
  // A revision distinguishes newer edits even if their values later match.
  const annotationDraftRevision = useRef(0);
  const annotationDrafts = useRef(new Map<string, AnnotationDraft>());
  const annotationOptions = useRef(
    new Map<string, Pick<AnnotationDraft, "color" | "style">>()
  );
  const markOperations = useRef(new Map<string, MarkOperation>());
  const [, setMarkOperationVersion] = useState(0);
  const restoreOperations = useRef(new Map<string, RestoreOperation>());
  const pendingDeletions = useRef(new Map<string, Annotation>());
  const removedMarks = useRef(new Map<string, Annotation>());
  const quotaRejectedRestores = useRef(
    new Map<string, (Annotation & { rejectionMessage?: string })[]>()
  );
  const quotaRejectedSaves = useRef(new Map<string, RejectedMarkSave[]>());
  const [notes, setNotes] = useState("");
  const noteDrafts = useRef(new Map<string, string>());
  const noteBaselines = useRef(new Map<string, string | null>());
  const [noteReadyKey, setNoteReadyKey] = useState("");
  const [noteConflicts, setNoteConflicts] = useState<
    Record<string, { loaded: boolean; latest: string | null }>
  >({});
  const [dirty, setDirty] = useState(false);
  const [lastAdded, setLastAdded] = useState<Annotation | null>(null);
  const [showAllMarkSegments, setShowAllMarkSegments] = useState(false);
  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorAnswer, setTutorAnswer] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [citationCopied, setCitationCopied] = useState(false);
  const abstractRef = useRef<HTMLDivElement>(null);
  const utils = trpc.useUtils();
  const alive = useRef(true);
  const tutorContextVersion = useRef(0);
  const speechContextVersion = useRef(0);
  const citationContextVersion = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      tutorContextVersion.current++;
      speechContextVersion.current++;
      citationContextVersion.current++;
    };
  }, []);
  const search = trpc.research.search.useQuery(
    { query: submitted, source },
    { enabled: submitted.length >= 2 }
  );
  const library = trpc.research.libraryPage.useInfiniteQuery(
    { limit: 30 },
    { getNextPageParam: nextHistoryPage, retry: false }
  );
  const libraryItems = flattenHistoryPages(library.data);
  const annotations = trpc.research.annotationsPage.useInfiniteQuery(
    { paperId: active?.id || 1, limit: 30 },
    {
      enabled: Boolean(active?.id),
      getNextPageParam: nextHistoryPage,
      retry: false,
    }
  );
  const annotationItems = flattenHistoryPages(annotations.data).filter(
    item => item.paperId === active?.id
  );
  // Always refresh the captured paper's complete loaded page set, not a reused observer.
  const refreshMarks = (paperId: number) =>
    utils.research.annotationsPage.invalidate({ paperId });
  const annotationRetryReady = trpc.research.annotationRetryReady.useQuery(
    undefined,
    {
      retry: false,
    }
  );
  const savedNote = trpc.research.noteForEdit.useQuery(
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
    onError: error =>
      showToast(
        storageErrorMessage(error) ??
          "Paper could not be saved. Retry without closing the reader."
      ),
  });
  const saveAnnotation = trpc.research.annotate.useMutation({
    onSuccess: (id, variables) => {
      void refreshMarks(variables.paperId);
      if (!isPositiveId(id)) {
        showToast(
          "Mark save could not be confirmed. Check saved marks before retrying; your draft remains here."
        );
        return;
      }
      if (activeRef.current?.id === variables.paperId) {
        setLastAdded({ ...variables, id, note: variables.note || null });
      }
      showToast("Mark saved and available after reload");
    },
    onError: (error, variables) => {
      void refreshMarks(variables.paperId);
      showToast(
        storageErrorMessage(error) ??
          "Mark save could not be confirmed. Check saved marks before retrying; your draft remains here."
      );
    },
  });
  const saveAnnotationOnce = trpc.research.annotateOnce.useMutation({
    onSuccess: (result, variables) => {
      void refreshMarks(variables.paperId);
      if (!savedMarkResult(result)) {
        showToast(
          "Mark save could not be confirmed. Your draft is still here; retrying this same save is safe."
        );
        return;
      }
      if (activeRef.current?.id === variables.paperId) {
        if (result.status === "saved")
          setLastAdded({
            ...variables,
            id: result.id,
            note: variables.note || null,
          });
      }
      showToast(
        result.status === "saved"
          ? "Mark saved and available after reload"
          : "That earlier mark was already removed; it was not recreated."
      );
    },
    onError: (error, variables) => {
      void refreshMarks(variables.paperId);
      showToast(
        storageErrorMessage(error) ??
          (isAnnotationOperationLimit(error)
            ? "The paper has reached its mark-operation limit. New marks and restorations cannot be saved for it; existing marks can still be removed."
            : "Mark save could not be confirmed. Your draft is still here; retrying this same save is safe.")
      );
    },
  });
  const deleteAnnotation = trpc.research.removeAnnotation.useMutation({
    onSuccess: (result, variables) => {
      if (
        !isRecord(result) ||
        (result.status !== "removed" && result.status !== "absent")
      ) {
        showToast("Mark removal could not be confirmed. You can retry safely.");
        return;
      }
      if (lastAdded?.id === variables.id) setLastAdded(null);
      showToast(
        result.status === "removed"
          ? "Mark removed"
          : "That mark is no longer in your saved marks."
      );
    },
    onError: error =>
      showToast(
        storageErrorMessage(error) ??
          "Mark removal could not be confirmed. You can retry safely."
      ),
  });
  const annotationIsPending =
    saveAnnotation.isPending || saveAnnotationOnce.isPending;
  const saveNote = trpc.research.saveNoteConditional.useMutation();
  const tutor = trpc.research.tutor.useMutation();
  const papers = useMemo(() => (search.data || []) as Paper[], [search.data]);
  // Warning metadata stays on result objects so the legacy array RPC remains
  // serializable and compatible. Empty partial searches fail recoverably.
  const unavailableSources = Array.from(
    new Set(
      papers.flatMap(paper =>
        Array.isArray(paper.unavailableSources)
          ? paper.unavailableSources.filter(
              item => item === "arxiv" || item === "pubmed"
            )
          : []
      )
    )
  );
  const canAttemptTutor = canAttemptAiCredit(user);
  const retryReady = annotationRetryReady.isSuccess
    ? retryCapability(annotationRetryReady.data)
    : null;
  const loadedNote = savedNote.isSuccess
    ? noteSnapshot(savedNote.data)
    : undefined;
  const abstractText =
    active?.abstract || "No abstract was returned by this source.";
  // The fallback is explicit and reversible, never a silent mark-count cutoff.
  // User-requested rendering can still be slow at pathological scales.
  const deferLargeMarkWork =
    !showAllMarkSegments &&
    annotationItems.length * abstractText.length > 30_000_000;
  const markedAbstract = useMemo(
    () =>
      deferLargeMarkWork
        ? []
        : markedSegments(abstractText, annotationItems, quote),
    [abstractText, annotations.data, active?.id, quote, deferLargeMarkWork]
  );
  const deferManySegments =
    !showAllMarkSegments && markedAbstract.length > 3000;
  const activeKey = paperKey(active);
  const canExportNotes =
    Boolean(active) &&
    (noteDrafts.current.has(activeKey) ||
      (noteReadyKey === activeKey && loadedNote !== undefined));
  const lastRemoved = removedMarks.current.get(activeKey) || null;
  const pendingDelete = pendingDeletions.current.get(activeKey);
  const pendingRestore = restoreOperations.current.get(activeKey);
  const pendingMark = markOperations.current.get(activeKey);
  const updateDirty = () =>
    setDirty(
      noteDrafts.current.size > 0 ||
        annotationDrafts.current.size > 0 ||
        markOperations.current.size > 0 ||
        pendingDeletions.current.size > 0 ||
        restoreOperations.current.size > 0 ||
        quotaRejectedRestores.current.size > 0 ||
        quotaRejectedSaves.current.size > 0
    );
  const refreshLegacyMarks = async (
    key: string,
    operation: MarkOperation | RestoreOperation
  ) => {
    operation.verification = "checking";
    const attempt = ++operation.verificationAttempt;
    setMarkOperationVersion(value => value + 1);
    const contextVersion = paperContextVersion.current;
    try {
      const paperId =
        "input" in operation ? operation.input.paperId : operation.item.paperId;
      // A query observer may be reused for a different paper while awaiting a
      // refresh. Fetch by the explicit query key, and reject even that result
      // if the reader was switched away and back during the request.
      await utils.research.annotationsPage.cancel({ paperId, limit: 30 });
      const isCurrent = () =>
        alive.current &&
        paperContextVersion.current === contextVersion &&
        operation.verificationAttempt === attempt &&
        paperKey(activeRef.current) === key &&
        activeRef.current?.id === paperId;
      const result = await readCompleteHistory(
        cursor =>
          utils.client.research.annotationsPage.query({
            paperId,
            limit: 30,
            cursor,
          }),
        item =>
          isPositiveId(item.id) &&
          item.paperId === paperId &&
          typeof item.quote === "string",
        isCurrent
      );
      if (
        paperContextVersion.current !== contextVersion ||
        operation.verificationAttempt !== attempt ||
        paperKey(activeRef.current) !== key ||
        activeRef.current?.id !== paperId ||
        !isCurrent()
      )
        throw new Error("INVALID_MARK_LIST_RESPONSE");
      utils.research.annotationsPage.setInfiniteData(
        { paperId, limit: 30 },
        result
      );
      operation.verification = "ready";
    } catch {
      if (operation.verificationAttempt === attempt)
        operation.verification = "failed";
    }
    if (
      alive.current &&
      (markOperations.current.get(key) === operation ||
        restoreOperations.current.get(key) === operation)
    )
      setMarkOperationVersion(value => value + 1);
  };

  useEffect(() => {
    const key = paperKey(active);
    if (!key || !active?.id || loadedNote === undefined) return;
    if (!noteDrafts.current.has(key)) {
      noteBaselines.current.set(key, loadedNote);
      setNotes(loadedNote ?? "");
    }
    setNoteReadyKey(key);
  }, [loadedNote, active?.id, active?.source, active?.externalId]);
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
      speechContextVersion.current++;
      window.speechSynthesis?.cancel();
      onDirtyChange?.(false);
    },
    []
  );
  const openPaper = (paper: Paper) => {
    speechContextVersion.current++;
    citationContextVersion.current++;
    window.speechSynthesis?.cancel();
    setIsReading(false);
    setCitationCopied(false);
    const saved = libraryItems.find(
      item =>
        item.source === paper.source && item.externalId === paper.externalId
    );
    const next = (saved || paper) as Paper;
    if (paperKey(next) === paperKey(activeRef.current)) {
      if (!activeRef.current?.id && next.id) {
        paperContextVersion.current++;
        activeRef.current = next;
        setActive(next);
      }
      return;
    }
    const previousKey = paperKey(activeRef.current);
    const previousMark = markOperations.current.get(previousKey);
    const previousRestore = restoreOperations.current.get(previousKey);
    if (previousMark?.mode === "legacy") {
      previousMark.verification = "unchecked";
      previousMark.verificationAttempt++;
    }
    if (previousRestore?.mode === "legacy") {
      previousRestore.verification = "unchecked";
      previousRestore.verificationAttempt++;
    }
    paperContextVersion.current++;
    activeRef.current = next;
    tutorContextVersion.current++;
    setActive(next);
    setShowAllMarkSegments(false);
    setNoteReadyKey("");
    setNotes(noteDrafts.current.get(paperKey(next)) || "");
    const draft = annotationDrafts.current.get(paperKey(next));
    setQuote(draft?.quote || "");
    setAnnotationNote(draft?.note || "");
    const options = draft || annotationOptions.current.get(paperKey(next));
    if (options) {
      setColor(options.color);
      setStyle(options.style);
    }
    setTutorAnswer("");
    setLastAdded(null);
  };
  const updateNotes = (text: string) => {
    setNotes(text);
    noteDrafts.current.set(paperKey(active), text);
    setDirty(true);
  };
  const updateAnnotationDraft = (
    change: Partial<Omit<AnnotationDraft, "revision">>
  ) => {
    const key = paperKey(activeRef.current);
    if (!key) return;
    const previous = annotationDrafts.current.get(key) || {
      quote,
      note: annotationNote,
      color,
      style,
      revision: 0,
    };
    const next = {
      ...previous,
      ...change,
      revision: ++annotationDraftRevision.current,
    };
    if (next.quote || next.note) annotationDrafts.current.set(key, next);
    else annotationDrafts.current.delete(key);
    annotationOptions.current.set(key, {
      color: next.color,
      style: next.style,
    });
    setQuote(next.quote);
    setAnnotationNote(next.note);
    setColor(next.color);
    setStyle(next.style);
    updateDirty();
  };
  const loadLatestNote = async (key: string, paperId: number) => {
    setNoteConflicts(previous => ({
      ...previous,
      [key]: { loaded: false, latest: null },
    }));
    try {
      const latest = await utils.research.noteForEdit.fetch({ paperId });
      const snapshot = noteSnapshot(latest);
      if (snapshot === undefined) throw new Error("INVALID_NOTE_RESPONSE");
      if (!alive.current) return;
      setNoteConflicts(previous => ({
        ...previous,
        [key]: { loaded: true, latest: snapshot },
      }));
    } catch {
      if (alive.current)
        showToast(
          "The latest saved notes could not be loaded. Your draft is still here."
        );
    }
  };
  const persistNotes = async () => {
    if (!active?.id) return;
    const key = paperKey(active);
    if (!noteBaselines.current.has(key) || noteConflicts[key]) {
      showToast("Review the latest saved notes before saving this draft.");
      return;
    }
    const paperId = active.id;
    const content = notes;
    noteDrafts.current.set(key, content);
    setDirty(true);
    try {
      const result: unknown = await saveNote.mutateAsync({
        paperId,
        content,
        expectedContent: noteBaselines.current.get(key)!,
      });
      if (
        !isRecord(result) ||
        result.paperId !== paperId ||
        result.content !== content
      )
        throw new Error("INVALID_NOTE_SAVE_RESPONSE");
      noteBaselines.current.set(key, content);
      if (noteDrafts.current.get(key) === content)
        noteDrafts.current.delete(key);
      updateDirty();
      // A captured observer can now point at another paper. Reconcile only
      // this validated saved snapshot under its captured query key.
      utils.research.noteForEdit.setData(
        { paperId },
        { exists: true, content }
      );
      showToast("Notes saved. New edits, if any, remain unsaved.");
    } catch (error) {
      if (String(error).includes("NOTE_CONFLICT")) {
        showToast(
          "A newer saved note was found. Your draft has been kept for review."
        );
        void loadLatestNote(key, paperId);
      } else {
        showToast(
          storageErrorMessage(error) ??
            "Save could not be confirmed. Your draft remains here; check the latest notes or download a copy."
        );
      }
    }
  };
  const downloadNotes = () => {
    if (!canExportNotes) return;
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
        updateAnnotationDraft({ quote: capSelection(text) });
        setTutorAnswer("");
      }
    }
  };
  const sendMarkOperation = (key: string, operation: MarkOperation) => {
    if (operation.mode === "legacy") operation.verification = "unchecked";
    const currentDraft = annotationDrafts.current.get(key);
    const currentInput: MarkInput | undefined = currentDraft && {
      paperId: operation.input.paperId,
      quote: currentDraft.quote.trim(),
      color: currentDraft.color,
      style: currentDraft.style,
      note: currentDraft.note.trim() || undefined,
    };
    const revision =
      currentInput && sameMarkInput(currentInput, operation.input)
        ? currentDraft!.revision
        : undefined;
    const complete = (saved: boolean) => {
      if (markOperations.current.get(key) !== operation) return;
      markOperations.current.delete(key);
      if (
        saved &&
        revision !== undefined &&
        annotationDrafts.current.get(key)?.revision === revision
      ) {
        annotationDrafts.current.delete(key);
        if (alive.current && paperKey(activeRef.current) === key) {
          tutorContextVersion.current++;
          setTutorAnswer("");
          setQuote("");
          setAnnotationNote("");
        }
      }
      if (alive.current) {
        setMarkOperationVersion(value => value + 1);
        updateDirty();
      }
    };
    const retainDeniedSave = (error: unknown) => {
      if (
        (!isAnnotationOperationLimit(error) && !isStorageDenial(error)) ||
        markOperations.current.get(key) !== operation
      )
        return;
      const operationId =
        operation.id ?? `legacy:${JSON.stringify(operation.input)}`;
      const retained = quotaRejectedSaves.current.get(key) || [];
      if (!retained.some(item => item.operationId === operationId))
        quotaRejectedSaves.current.set(key, [
          ...retained,
          {
            operationId,
            input: { ...operation.input },
            rejectionMessage: storageErrorMessage(error) ?? undefined,
          },
        ]);
      complete(false);
    };
    if (operation.mode === "safe") {
      saveAnnotationOnce.mutate(
        { ...operation.input, operationId: operation.id! },
        {
          onSuccess: result => {
            if (savedMarkResult(result)) complete(result.status === "saved");
          },
          onError: retainDeniedSave,
        }
      );
    } else {
      saveAnnotation.mutate(operation.input, {
        onSuccess: id => {
          if (isPositiveId(id)) complete(true);
        },
        onError: retainDeniedSave,
      });
    }
  };
  const addAnnotation = () => {
    if (!active?.id || !quote.trim() || retryReady === null) return;
    const key = paperKey(active);
    if (
      pendingDeletions.current.has(key) ||
      restoreOperations.current.has(key)
    ) {
      showToast("Resolve the previous unconfirmed mark operation first.");
      return;
    }
    const input: MarkInput = {
      paperId: active.id,
      quote: quote.trim(),
      color,
      style,
      note: annotationNote.trim() || undefined,
    };
    let operation = markOperations.current.get(key);
    if (operation && !sameMarkInput(operation.input, input)) {
      showToast(
        "Resolve the previous unconfirmed mark before saving this different draft."
      );
      return;
    }
    if (operation?.mode === "legacy" && operation.verification !== "ready") {
      showToast(
        "Refresh saved marks and check them before retrying this unprotected save."
      );
      return;
    }
    if (!operation) {
      const mode = retryReady ? "safe" : "legacy";
      if (mode === "safe" && !globalThis.crypto?.randomUUID) {
        showToast("Secure mark saving is not available in this browser.");
        return;
      }
      operation = {
        input,
        mode,
        id: mode === "safe" ? crypto.randomUUID() : undefined,
        verification: "unchecked",
        verificationAttempt: 0,
      };
      markOperations.current.set(key, operation);
      setMarkOperationVersion(value => value + 1);
      updateDirty();
    }
    sendMarkOperation(key, operation);
  };
  const removeMark = (item: Annotation) => {
    const key = paperKey(activeRef.current);
    if (!key || activeRef.current?.id !== item.paperId) return;
    const pending = pendingDeletions.current.get(key);
    if (
      restoreOperations.current.has(key) ||
      (pending && pending.id !== item.id)
    ) {
      showToast("Resolve the previous unconfirmed mark operation first.");
      return;
    }
    if (!pending) {
      pendingDeletions.current.set(key, item);
      setMarkOperationVersion(value => value + 1);
      updateDirty();
    }
    deleteAnnotation.mutate(
      { id: item.id },
      {
        onSuccess: result => {
          void refreshMarks(item.paperId);
          if (
            !isRecord(result) ||
            (result.status !== "removed" && result.status !== "absent")
          )
            return;
          if (pendingDeletions.current.get(key)?.id === item.id) {
            pendingDeletions.current.delete(key);
            removedMarks.current.set(key, item);
            if (alive.current) {
              setMarkOperationVersion(value => value + 1);
              updateDirty();
            }
          }
        },
      }
    );
  };
  const undoRemoval = () => {
    if (
      !lastRemoved ||
      active?.id !== lastRemoved.paperId ||
      retryReady === null
    )
      return;
    const key = paperKey(active);
    let operation = restoreOperations.current.get(key);
    if (operation?.mode === "legacy" && operation.verification !== "ready") {
      showToast(
        "Refresh saved marks and check them before retrying this unprotected restoration."
      );
      return;
    }
    if (!operation) {
      const mode = retryReady ? "safe" : "legacy";
      if (mode === "safe" && !globalThis.crypto?.randomUUID) {
        showToast("Secure mark restoration is not available in this browser.");
        return;
      }
      operation = {
        item: lastRemoved,
        mode,
        id: mode === "safe" ? crypto.randomUUID() : undefined,
        verification: "unchecked",
        verificationAttempt: 0,
      };
      restoreOperations.current.set(key, operation);
      setMarkOperationVersion(value => value + 1);
      updateDirty();
    }
    const selectedOperation = operation;
    if (selectedOperation.mode === "legacy")
      selectedOperation.verification = "unchecked";
    const item = selectedOperation.item;
    const input = {
      paperId: item.paperId,
      quote: item.quote,
      color: item.color,
      style:
        item.style === "underline"
          ? ("underline" as const)
          : ("highlight" as const),
      note: item.note || undefined,
    };
    const complete = (saved: boolean) => {
      if (restoreOperations.current.get(key) === selectedOperation)
        restoreOperations.current.delete(key);
      if (saved && removedMarks.current.get(key)?.id === item.id)
        removedMarks.current.delete(key);
      if (saved) {
        const retained = quotaRejectedRestores.current.get(key);
        if (retained) {
          const remaining = retained.filter(mark => mark.id !== item.id);
          if (remaining.length)
            quotaRejectedRestores.current.set(key, remaining);
          else quotaRejectedRestores.current.delete(key);
        }
      }
      if (alive.current) {
        setMarkOperationVersion(value => value + 1);
        updateDirty();
      }
    };
    const retainDeniedRestore = (error: unknown) => {
      if (
        (!isAnnotationOperationLimit(error) && !isStorageDenial(error)) ||
        restoreOperations.current.get(key) !== selectedOperation
      )
        return;
      const retained = quotaRejectedRestores.current.get(key) || [];
      if (!retained.some(mark => mark.id === item.id))
        quotaRejectedRestores.current.set(key, [
          ...retained,
          {
            ...item,
            rejectionMessage: storageErrorMessage(error) ?? undefined,
          },
        ]);
      complete(false);
    };
    if (selectedOperation.mode === "safe") {
      saveAnnotationOnce.mutate(
        { ...input, operationId: selectedOperation.id! },
        {
          onSuccess: result => {
            if (!savedMarkResult(result)) return;
            complete(result.status === "saved");
          },
          onError: retainDeniedRestore,
        }
      );
    } else {
      saveAnnotation.mutate(input, {
        onSuccess: id => {
          if (isPositiveId(id)) complete(true);
        },
        onError: retainDeniedRestore,
      });
    }
  };
  const askTutor = () => {
    if (
      !active?.id ||
      !quote.trim() ||
      !tutorQuestion.trim() ||
      !user.aiProcessingConsent ||
      !canAttemptTutor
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
            showToast(
              storageErrorMessage(error) ??
                formatAiError(error.message, "paper tutor")
            );
        },
      }
    );
  };
  const toggleReadAloud = () => {
    if (!active) return;
    if (isReading) {
      speechContextVersion.current++;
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
    const version = ++speechContextVersion.current;
    utterance.rate = 0.96;
    const complete = () => {
      if (alive.current && speechContextVersion.current === version)
        setIsReading(false);
    };
    utterance.onend = complete;
    utterance.onerror = complete;
    setIsReading(true);
    window.speechSynthesis.speak(utterance);
  };
  const copyCitation = async () => {
    if (!active) return;
    const key = paperKey(active);
    const version = ++citationContextVersion.current;
    const isCurrent = () =>
      alive.current &&
      paperKey(activeRef.current) === key &&
      citationContextVersion.current === version;
    try {
      await navigator.clipboard.writeText(
        `${active.authors || "Unknown author"} (${active.year || "n.d."}). ${active.title}. ${active.source}. ${active.url}`
      );
      if (!isCurrent()) return;
      setCitationCopied(true);
      showToast(
        "Citation copied. Check the source's required citation format."
      );
    } catch {
      if (isCurrent())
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
          <BookOpen size={12} /> {libraryItems.length} saved papers loaded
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
          Notes, annotation drafts, or retained mark details have unsaved or
          unconfirmed changes. They stay in this desk while you switch papers;
          save or copy them before leaving.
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
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sky-muted"
          >
            {submitted
              ? search.isFetching
                ? "Searching sources…"
                : search.isError
                  ? ""
                  : papers.length
                    ? `Search complete: ${papers.length} papers found${unavailableSources.length ? " from available sources" : ""}.`
                    : "Search complete: no papers found. Try another topic or source."
              : ""}
          </p>
          {submitted && unavailableSources.length > 0 && (
            <p role="alert">
              Partial results:{" "}
              {unavailableSources
                .map(item => (item === "arxiv" ? "ArXiv" : "PubMed"))
                .join(" and ")}{" "}
              could not be searched. These results are from the available
              source.{" "}
              <button
                className="sky-quiet-btn"
                onClick={() => search.refetch()}
              >
                Retry unavailable sources
              </button>
            </p>
          )}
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
          {libraryItems.map(paper => (
            <button
              key={paper.id}
              className="research-result saved"
              onClick={() => openPaper(paper as Paper)}
            >
              <span className={sourceTone(paper.source)}>{paper.source}</span>
              <strong>{paper.title}</strong>
              {(noteDrafts.current.has(paperKey(paper as Paper)) ||
                annotationDrafts.current.has(paperKey(paper as Paper)) ||
                markOperations.current.has(paperKey(paper as Paper)) ||
                pendingDeletions.current.has(paperKey(paper as Paper)) ||
                restoreOperations.current.has(paperKey(paper as Paper)) ||
                quotaRejectedRestores.current.has(paperKey(paper as Paper)) ||
                quotaRejectedSaves.current.has(paperKey(paper as Paper))) && (
                <small>Unsaved or unconfirmed edits</small>
              )}
            </button>
          ))}
          <HistoryPagination
            count={libraryItems.length}
            noun="papers"
            hasNextPage={library.hasNextPage}
            isFetching={library.isFetching}
            loadMore={() => library.fetchNextPage()}
          />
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
                  {deferLargeMarkWork || deferManySegments
                    ? abstractText
                    : markedAbstract.map((segment, index) =>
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
                {(deferLargeMarkWork || deferManySegments) && (
                  <div className="sky-consent-banner" role="status">
                    <p>
                      Mark display is paused for this unusually large set to
                      keep the reader responsive. Your saved marks are
                      unchanged.
                    </p>
                    <button
                      className="sky-quiet-btn"
                      onClick={() => setShowAllMarkSegments(true)}
                    >
                      Show loaded marks (may slow this page)
                    </button>
                  </div>
                )}
                {active.id && (
                  <p className="sky-muted" role="status">
                    {annotationItems.length} saved marks loaded.{" "}
                    {annotations.hasNextPage
                      ? "Older marks are not yet loaded or highlighted; load older marks below to include them."
                      : annotations.isError
                        ? "The saved mark list could not be confirmed; highlights include only loaded marks."
                        : "Highlights include the loaded saved marks."}
                  </p>
                )}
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
              {active.id &&
                noteReadyKey !== paperKey(active) &&
                !savedNote.isError &&
                !(savedNote.isSuccess && loadedNote === undefined) && (
                  <p role="status">Loading saved notes before editing…</p>
                )}
              <textarea
                id="research-notes"
                className="sky-textarea research-notes-input"
                value={notes}
                maxLength={30000}
                onChange={event => updateNotes(event.target.value)}
                disabled={!active.id || noteReadyKey !== paperKey(active)}
                placeholder="Claim · method · caveat · source evidence · next question"
              />
              <div className="sky-modal-actions">
                <button
                  className="sky-quiet-btn"
                  onClick={() => void persistNotes()}
                  disabled={
                    !active.id ||
                    saveNote.isPending ||
                    noteReadyKey !== paperKey(active) ||
                    loadedNote === undefined ||
                    Boolean(noteConflicts[paperKey(active)])
                  }
                >
                  <Save size={14} />{" "}
                  {saveNote.isPending ? "Saving…" : "Save notes"}
                </button>
                <button
                  className="sky-quiet-btn"
                  onClick={downloadNotes}
                  disabled={!canExportNotes}
                >
                  <Download size={14} /> Copy as file
                </button>
              </div>
              {active.id &&
                (savedNote.isError ||
                  (savedNote.isSuccess && loadedNote === undefined)) && (
                  <p role="alert">
                    Saved notes could not be loaded. Your draft is still here.{" "}
                    <button
                      className="sky-quiet-btn"
                      onClick={() => void savedNote.refetch()}
                    >
                      Retry loading notes
                    </button>
                  </p>
                )}
              {noteConflicts[paperKey(active)] && (
                <div className="sky-consent-banner" role="alert">
                  <strong>A newer version was saved elsewhere.</strong>
                  <p>
                    Your draft above is unchanged. Compare it with the latest
                    saved version before choosing what to keep.
                  </p>
                  {noteConflicts[paperKey(active)].loaded ? (
                    <>
                      <label
                        className="sky-label"
                        htmlFor="latest-research-notes"
                      >
                        Latest saved notes
                      </label>
                      <textarea
                        id="latest-research-notes"
                        className="sky-textarea"
                        readOnly
                        value={noteConflicts[paperKey(active)].latest ?? ""}
                      />
                      <p>
                        Keeping your draft as the next version will replace the
                        saved version only if it has not changed again.
                      </p>
                      <button
                        className="sky-quiet-btn"
                        onClick={() => {
                          const key = paperKey(active);
                          noteBaselines.current.set(
                            key,
                            noteConflicts[key].latest
                          );
                          setNoteConflicts(previous => {
                            const next = { ...previous };
                            delete next[key];
                            return next;
                          });
                        }}
                      >
                        Keep my draft and use latest as base
                      </button>
                    </>
                  ) : (
                    <button
                      className="sky-quiet-btn"
                      onClick={() =>
                        void loadLatestNote(paperKey(active), active.id!)
                      }
                    >
                      Retry loading latest notes
                    </button>
                  )}
                </div>
              )}
              {!active.id && (
                <p className="sky-muted">
                  Save the paper first to persist notes and marks.
                </p>
              )}
              <div className="sky-rule" />
              <div className="sky-eyebrow">
                Highlight / underline / annotate
              </div>
              {retryReady === false && (
                <p className="sky-muted" role="status">
                  Retry protection is not installed yet. If a mark save cannot
                  be confirmed, check saved marks before retrying to avoid a
                  duplicate.
                </p>
              )}
              {(annotationRetryReady.isError ||
                (annotationRetryReady.isSuccess && retryReady === null)) && (
                <p role="alert">
                  Mark-saving readiness could not be checked.{" "}
                  <button
                    className="sky-quiet-btn"
                    onClick={() => void annotationRetryReady.refetch()}
                  >
                    Retry check
                  </button>
                </p>
              )}
              <textarea
                aria-label="Selected passage for annotation"
                className="sky-textarea"
                value={quote}
                maxLength={5000}
                onChange={event => {
                  tutorContextVersion.current++;
                  updateAnnotationDraft({ quote: event.target.value });
                  setTutorAnswer("");
                }}
                placeholder="Select abstract text or paste a quote…"
              />
              <div className="research-color-row">
                <button
                  aria-pressed={color === "yellow"}
                  className={`research-color yellow ${color === "yellow" ? "selected" : ""}`}
                  onClick={() => {
                    if (color !== "yellow")
                      updateAnnotationDraft({ color: "yellow" });
                  }}
                  type="button"
                >
                  Finding
                </button>
                <button
                  aria-pressed={color === "green"}
                  className={`research-color green ${color === "green" ? "selected" : ""}`}
                  onClick={() => {
                    if (color !== "green")
                      updateAnnotationDraft({ color: "green" });
                  }}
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
                onChange={event => {
                  updateAnnotationDraft({
                    style: event.target.value as typeof style,
                  });
                }}
              >
                <option value="highlight">Highlight</option>
                <option value="underline">Underline</option>
              </select>
              <input
                aria-label="Annotation note (optional)"
                className="sky-input"
                value={annotationNote}
                maxLength={1000}
                onChange={event => {
                  updateAnnotationDraft({ note: event.target.value });
                }}
                placeholder="Why does this matter?"
              />
              <button
                className="sky-primary-btn"
                onClick={addAnnotation}
                disabled={
                  !active.id ||
                  !quote.trim() ||
                  retryReady === null ||
                  Boolean(pendingDelete || pendingRestore) ||
                  (pendingMark?.mode === "legacy" &&
                    pendingMark.verification !== "ready") ||
                  annotationIsPending ||
                  deleteAnnotation.isPending
                }
              >
                <Highlighter size={14} /> Save mark
              </button>
              {!annotationIsPending &&
                markOperations.current.has(paperKey(active)) && (
                  <div className="sky-consent-banner" role="status">
                    <p>
                      A previous mark save was not confirmed. Retry the previous
                      attempt before saving a different draft. Your current
                      draft will be kept.
                    </p>
                    <p>
                      Previous passage:{" "}
                      {
                        markOperations.current.get(paperKey(active))!.input
                          .quote
                      }
                    </p>
                    {pendingMark?.mode === "legacy" && (
                      <>
                        <p>
                          Refresh and check saved marks before retrying. Even a
                          fresh list cannot rule out a late commit, so retrying
                          may still create a duplicate.
                        </p>
                        <button
                          className="sky-quiet-btn"
                          disabled={pendingMark.verification === "checking"}
                          onClick={() =>
                            void refreshLegacyMarks(activeKey, pendingMark)
                          }
                        >
                          {pendingMark.verification === "checking"
                            ? "Refreshing saved marks…"
                            : "Refresh saved marks to check"}
                        </button>
                        {pendingMark.verification === "ready" && (
                          <p>
                            Saved marks refreshed. Check the list below before
                            deciding.
                          </p>
                        )}
                        {pendingMark.verification === "failed" && (
                          <p role="alert">
                            Saved marks could not be refreshed. Try again before
                            retrying.
                          </p>
                        )}
                      </>
                    )}
                    <button
                      className="sky-quiet-btn"
                      disabled={
                        pendingMark?.mode === "legacy" &&
                        pendingMark.verification !== "ready"
                      }
                      onClick={() => {
                        const key = paperKey(active);
                        const operation = markOperations.current.get(key);
                        if (operation) sendMarkOperation(key, operation);
                      }}
                    >
                      Retry previous mark
                    </button>
                    <button
                      className="sky-quiet-btn"
                      disabled={
                        pendingMark?.mode === "legacy" &&
                        pendingMark.verification !== "ready"
                      }
                      onClick={() => {
                        markOperations.current.delete(paperKey(active));
                        setMarkOperationVersion(value => value + 1);
                        updateDirty();
                      }}
                    >
                      Dismiss after checking saved marks
                    </button>
                    <p>
                      Dismissing loses the retry identity; a new save of the
                      same mark may create a duplicate.
                    </p>
                  </div>
                )}
              {pendingDelete && !deleteAnnotation.isPending && (
                <div className="sky-consent-banner" role="status">
                  <p>
                    Removal of “{pendingDelete.quote}” was not confirmed. Its
                    original details are retained here even if it disappears
                    from the saved list.
                  </p>
                  <button
                    className="sky-quiet-btn"
                    disabled={annotationIsPending}
                    onClick={() => removeMark(pendingDelete)}
                  >
                    Retry mark removal
                  </button>
                </div>
              )}
              {pendingRestore && !annotationIsPending && (
                <div className="sky-consent-banner" role="status">
                  <p>
                    Undo removal of “{pendingRestore.item.quote}” was not
                    confirmed. The original mark and its note are retained for
                    retry.
                  </p>
                  {pendingRestore.mode === "legacy" && (
                    <>
                      <p>
                        Refresh and check saved marks before retrying. A late
                        commit can still create a duplicate.
                      </p>
                      <button
                        className="sky-quiet-btn"
                        disabled={pendingRestore.verification === "checking"}
                        onClick={() =>
                          void refreshLegacyMarks(activeKey, pendingRestore)
                        }
                      >
                        {pendingRestore.verification === "checking"
                          ? "Refreshing saved marks…"
                          : "Refresh saved marks to check"}
                      </button>
                      {pendingRestore.verification === "ready" && (
                        <>
                          <p>
                            Saved marks refreshed. Check the list below before
                            deciding. If the original is already there, you can
                            stop retrying without creating another copy.
                          </p>
                          <button
                            className="sky-quiet-btn"
                            onClick={() => {
                              restoreOperations.current.delete(activeKey);
                              removedMarks.current.delete(activeKey);
                              setMarkOperationVersion(value => value + 1);
                              updateDirty();
                            }}
                          >
                            I found the restored mark; stop retrying
                          </button>
                        </>
                      )}
                      {pendingRestore.verification === "failed" && (
                        <p role="alert">
                          Saved marks could not be refreshed. Try again before
                          retrying.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
              {quotaRejectedSaves.current.get(activeKey)?.map(item => (
                <div
                  className="sky-consent-banner"
                  role="status"
                  key={item.operationId}
                >
                  <p>
                    {item.rejectionMessage ??
                      "This mark save was rejected because this paper has reached its mark-operation limit. These submitted details were not saved by this attempt; copy them before leaving the desk. Existing marks can still be removed."}
                  </p>
                  <p
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    Passage: {item.input.quote}
                  </p>
                  <p>
                    Color: {item.input.color}; style: {item.input.style}
                  </p>
                  <p
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    Note: {item.input.note ?? "(none)"}
                  </p>
                  <button
                    className="sky-quiet-btn"
                    aria-label={`Dismiss rejected save details: ${item.input.quote}`}
                    onClick={() => {
                      const retained =
                        quotaRejectedSaves.current.get(activeKey) || [];
                      const remaining = retained.filter(
                        save => save.operationId !== item.operationId
                      );
                      if (remaining.length)
                        quotaRejectedSaves.current.set(activeKey, remaining);
                      else quotaRejectedSaves.current.delete(activeKey);
                      setMarkOperationVersion(value => value + 1);
                      updateDirty();
                    }}
                  >
                    Dismiss rejected save details
                  </button>
                </div>
              ))}
              {quotaRejectedRestores.current.get(activeKey)?.map(item => (
                <div className="sky-consent-banner" role="status" key={item.id}>
                  <p>
                    {item.rejectionMessage ??
                      "Undo could not restore this mark because this paper has reached its mark-operation limit. Existing marks can still be removed. These details are not saved; copy them before leaving the desk."}
                  </p>
                  <p
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    Passage: {item.quote}
                  </p>
                  <p>
                    Color: {item.color}; style: {item.style || "highlight"}
                  </p>
                  {item.note !== null && (
                    <p
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      Note: {item.note}
                    </p>
                  )}
                  <button
                    className="sky-quiet-btn"
                    aria-label={`Dismiss retained details: ${item.quote}`}
                    onClick={() => {
                      const retained =
                        quotaRejectedRestores.current.get(activeKey) || [];
                      const remaining = retained.filter(
                        mark => mark.id !== item.id
                      );
                      if (remaining.length)
                        quotaRejectedRestores.current.set(activeKey, remaining);
                      else quotaRejectedRestores.current.delete(activeKey);
                      setMarkOperationVersion(value => value + 1);
                      updateDirty();
                    }}
                  >
                    Dismiss retained details
                  </button>
                </div>
              ))}
              <div className="sky-modal-actions">
                <button
                  className="sky-quiet-btn"
                  disabled={
                    !lastAdded ||
                    Boolean(pendingDelete || pendingRestore) ||
                    deleteAnnotation.isPending ||
                    annotationIsPending
                  }
                  onClick={() => lastAdded && removeMark(lastAdded)}
                >
                  Undo last saved mark
                </button>
                <button
                  className="sky-quiet-btn"
                  disabled={
                    !lastRemoved ||
                    lastRemoved.paperId !== active.id ||
                    retryReady === null ||
                    Boolean(pendingDelete) ||
                    (pendingRestore?.mode === "legacy" &&
                      pendingRestore.verification !== "ready") ||
                    annotationIsPending ||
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
              {active.id && (
                <HistoryPagination
                  count={annotationItems.length}
                  noun="marks"
                  hasNextPage={annotations.hasNextPage}
                  isFetching={annotations.isFetching}
                  loadMore={() => annotations.fetchNextPage()}
                />
              )}
              <div className="research-annotation-list">
                {annotationItems.map(item => (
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
                          deleteAnnotation.isPending ||
                          annotationIsPending ||
                          Boolean(pendingDelete || pendingRestore)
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
                  !canAttemptTutor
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
                  : !canAttemptTutor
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
