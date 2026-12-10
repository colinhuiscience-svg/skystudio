import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import ResearchDesk from "./ResearchDesk";
import { markedSegments } from "../lib/annotatedText";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

// Adapted from the project's existing tiny hook seam; every RPC, browser API,
// side effect and async completion is intercepted. No browser or real service.
const f = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effectCursor: 0,
  effectDeps: [] as any[],
  effectQueue: [] as (() => any)[],
  cleanups: [] as any[],
  stateWrites: [] as any[],
  pending: {} as Record<string, boolean>,
  sent: [] as any[],
  papers: [] as any[],
  marks: [] as any[],
  searchData: [] as any[],
  searchRefetch: vi.fn(),
  noteData: {} as Record<number, any>,
  noteSuccess: true,
  noteError: false,
  ready: true,
  user: { aiProcessingConsent: true, aiCredits: 10 },
  noteSave: vi.fn(),
  fetchNote: vi.fn(),
  refetchNote: vi.fn(),
  updateNoteCache: vi.fn(),
  refetchAnnotations: vi.fn(),
  fetchAnnotations: vi.fn(),
  toasts: [] as string[],
  blob: null as Blob | null,
  dirty: false,
}));
vi.mock("react", async importOriginal => {
  const real = await importOriginal<typeof import("react")>();
  return {
    ...real,
    useState: (initial: any) => {
      const i = f.cursor++;
      if (!(i in f.slots))
        f.slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        f.slots[i],
        (value: any) => {
          f.stateWrites.push(i);
          f.slots[i] = typeof value === "function" ? value(f.slots[i]) : value;
        },
      ];
    },
    useRef: (initial: any) => {
      const i = f.cursor++;
      if (!(i in f.slots)) f.slots[i] = { current: initial };
      return f.slots[i];
    },
    useMemo: (factory: () => any) => factory(),
    useEffect: (effect: () => any, deps: any[]) => {
      const i = f.effectCursor++;
      const old = f.effectDeps[i];
      if (
        !old ||
        !deps ||
        old.length !== deps.length ||
        deps.some((v, j) => !Object.is(v, old[j]))
      ) {
        f.effectDeps[i] = deps;
        f.effectQueue.push(() => {
          f.cleanups[i]?.();
          f.cleanups[i] = effect();
        });
      }
    },
  };
});
vi.mock("@/lib/trpc", () => {
  const mutation = (name: string, hook = {}) => ({
    isPending: Boolean(f.pending[name]),
    mutate: (input: any, call = {}) => {
      f.pending[name] = true;
      f.sent.push({ name, input, hook, call });
    },
    mutateAsync: (input: any) => f.noteSave(input),
  });
  const query = (data: any) => ({
    data,
    isFetching: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  });
  return {
    trpc: {
      useUtils: () => ({
        profile: { me: { invalidate: vi.fn() } },
        client: {
          research: {
            annotationsPage: {
              query: async (input: any) => ({
                items: await f.fetchAnnotations(input),
                nextCursor: null,
              }),
            },
          },
        },
        research: {
          noteForEdit: {
            fetch: f.fetchNote,
            setData: (input: any, snapshot: any) => {
              f.noteData[input.paperId] = snapshot;
              f.updateNoteCache(input, snapshot);
            },
          },
          annotationsPage: {
            invalidate: f.refetchAnnotations,
            cancel: vi.fn(async () => undefined),
            setInfiniteData: vi.fn(),
          },
        },
      }),
      research: {
        search: {
          useQuery: () => ({
            ...query(f.searchData),
            refetch: f.searchRefetch,
          }),
        },
        libraryPage: {
          useInfiniteQuery: () => ({
            ...query({
              pages: [{ items: f.papers, nextCursor: null }],
              pageParams: [0],
            }),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        annotationsPage: {
          useInfiniteQuery: ({ paperId }: any) => ({
            ...query({
              pages: [
                {
                  items: f.marks.filter(m => m.paperId === paperId),
                  nextCursor: null,
                },
              ],
              pageParams: [0],
            }),
            refetch: f.refetchAnnotations,
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        annotationRetryReady: { useQuery: () => query({ ready: f.ready }) },
        noteForEdit: {
          useQuery: ({ paperId }: any) => ({
            ...query(f.noteData[paperId]),
            isSuccess: f.noteSuccess,
            isError: f.noteError,
            refetch: f.refetchNote,
          }),
        },
        save: { useMutation: (hook: any) => mutation("save", hook) },
        annotate: { useMutation: (hook: any) => mutation("annotate", hook) },
        annotateOnce: {
          useMutation: (hook: any) => mutation("annotateOnce", hook),
        },
        removeAnnotation: {
          useMutation: (hook: any) => mutation("delete", hook),
        },
        saveNoteConditional: { useMutation: () => mutation("saveNote") },
        tutor: { useMutation: () => mutation("tutor") },
      },
    },
  };
});
let tree: any;
const onDirty = (dirty: boolean) => {
  f.dirty = dirty;
};
function render() {
  for (let cycle = 0; cycle < 8; cycle++) {
    f.cursor = 0;
    f.effectCursor = 0;
    f.effectQueue = [];
    tree = ResearchDesk({
      user: f.user,
      showToast: text => f.toasts.push(text),
      onDirtyChange: onDirty,
    });
    const effects = f.effectQueue.slice();
    if (!effects.length) return;
    effects.forEach(effect => effect());
  }
  throw new Error("Effect harness failed to settle");
}
function nodes(value?: any): any[] {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.flatMap(v => nodes(v));
  if (!React.isValidElement(value)) return [];
  return [value, ...nodes((value as any).props.children)];
}
function text(value: any): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  return React.isValidElement(value) ? text((value as any).props.children) : "";
}
function button(label: string) {
  const found = nodes().find(
    n => n.type === "button" && text(n.props.children).includes(label)
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
function field(label: string) {
  const found = nodes().find(
    n => n.props["aria-label"] === label || n.props.id === label
  );
  if (!found) throw new Error(`Missing field ${label}`);
  return found;
}
function click(label: string) {
  const b = button(label);
  expect(b.props.disabled).not.toBeTruthy();
  b.props.onClick();
  render();
}
function change(label: string, value: string) {
  field(label).props.onChange({ target: { value } });
  render();
}
function open(title: string) {
  const p = nodes().find(
    n =>
      n.type === "button" &&
      n.props.className === "research-result saved" &&
      text(n.props.children).includes(title)
  );
  if (!p) throw new Error(`Missing paper ${title}`);
  p.props.onClick();
  render();
}
function settle(name: string, result: any, error?: Error) {
  const request = f.sent.filter(s => s.name === name).at(-1);
  expect(request).toBeDefined();
  f.pending[name] = false;
  if (error) {
    request.hook.onError?.(error, request.input);
    request.call.onError?.(error, request.input);
  } else {
    request.hook.onSuccess?.(result, request.input);
    request.call.onSuccess?.(result, request.input);
  }
  render();
}
async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  render();
}
function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (v: any) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  f.slots = [];
  f.cursor = 0;
  f.effectCursor = 0;
  f.effectDeps = [];
  f.effectQueue = [];
  f.pending = {};
  f.sent = [];
  f.marks = [];
  f.toasts = [];
  f.ready = true;
  f.cleanups = [];
  f.stateWrites = [];
  f.searchData = [];
  f.searchRefetch.mockReset();
  f.user = { aiProcessingConsent: true, aiCredits: 10 };
  f.noteData = {
    1: { exists: true, content: "Original One" },
    2: { exists: true, content: "Original Two" },
  };
  f.noteSuccess = true;
  f.noteError = false;
  f.dirty = false;
  f.blob = null;
  f.papers = [
    {
      id: 1,
      source: "arxiv",
      externalId: "one",
      title: "Paper One",
      authors: "Writer",
      abstract: "Alpha finding and Beta method",
      year: 2026,
      url: "https://example.invalid/one",
      pdfUrl: null,
    },
    {
      id: 2,
      source: "pubmed",
      externalId: "two",
      title: "Paper Two",
      authors: "Writer",
      abstract: "Delta method",
      year: 2026,
      url: "https://example.invalid/two",
      pdfUrl: null,
    },
  ];
  f.noteSave.mockReset();
  f.noteSave.mockImplementation(async input => ({
    paperId: input.paperId,
    content: input.content,
  }));
  f.fetchNote.mockReset();
  f.fetchNote.mockImplementation(async ({ paperId }) => f.noteData[paperId]);
  f.updateNoteCache.mockReset();
  f.refetchNote.mockReset();
  f.refetchNote.mockResolvedValue({});
  f.fetchAnnotations.mockReset();
  f.fetchAnnotations.mockImplementation(async ({ paperId }) =>
    f.marks.filter(m => m.paperId === paperId)
  );
  f.refetchAnnotations.mockReset();
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("AUDIT_NETWORK_FORBIDDEN");
    })
  );
  vi.stubGlobal("window", {
    speechSynthesis: { cancel: vi.fn(), speak: vi.fn() },
    getSelection: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn(async () => {}) },
  });
  vi.stubGlobal("document", {
    createElement: vi.fn(() => ({ click: vi.fn(), href: "", download: "" })),
  });
  vi.spyOn(URL, "createObjectURL").mockImplementation(blob => {
    f.blob = blob as Blob;
    return "blob:audit";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  render();
  open("Paper One");
  expect(process.env.DATABASE_URL).toBe("");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("paperdesk-fix reusable existing safe coverage", () => {
  it("hydrates notes separately on each paper and retains a newer edit during save", async () => {
    expect(field("research-notes").props.value).toBe("Original One");
    change("research-notes", "Saved One");
    const wait = deferred<any>();
    f.noteSave.mockReturnValueOnce(wait.promise);
    click("Save notes");
    change("research-notes", "Newer One");
    open("Paper Two");
    expect(field("research-notes").props.value).toBe("Original Two");
    change("research-notes", "Draft Two");
    wait.resolve({ paperId: 1, content: "Saved One" });
    await flush();
    expect(field("research-notes").props.value).toBe("Draft Two");
    open("Paper One");
    expect(field("research-notes").props.value).toBe("Newer One");
    click("Save notes");
    await flush();
    expect(f.noteSave.mock.calls.at(-1)?.[0]).toMatchObject({
      expectedContent: "Saved One",
      content: "Newer One",
    });
  });
  it("retains notes on malformed saves, empty notes, conflict and latest-base review", async () => {
    change("research-notes", "");
    f.noteSave.mockResolvedValueOnce(null);
    click("Save notes");
    await flush();
    expect(field("research-notes").props.value).toBe("");
    expect(f.dirty).toBe(true);
    f.noteSave.mockRejectedValueOnce(new Error("NOTE_CONFLICT"));
    f.fetchNote.mockResolvedValueOnce({ exists: true, content: "Elsewhere" });
    click("Save notes");
    await flush();
    await flush();
    expect(field("research-notes").props.value).toBe("");
    expect(field("latest-research-notes").props.value).toBe("Elsewhere");
    expect(button("Save notes").props.disabled).toBe(true);
    click("Keep my draft and use latest as base");
    click("Save notes");
    await flush();
    expect(f.noteSave.mock.calls.at(-1)?.[0]).toMatchObject({
      content: "",
      expectedContent: "Elsewhere",
    });
  });
  it("fails closed on malformed or failed note loading and exports the active working note only", async () => {
    f.noteData[1] = null;
    render();
    expect(button("Save notes").props.disabled).toBe(true);
    expect(text(tree)).toContain("Saved notes could not be loaded");
    f.noteData[1] = { exists: true, content: "Restored" };
    render();
    change("research-notes", "Draft <literal> 😀");
    click("Copy as file");
    expect(await f.blob!.text()).toContain("Draft <literal> 😀");
    expect(await f.blob!.text()).toContain("# Paper One");
    expect(f.dirty).toBe(true);
  });
  it("rejects stale tutor replies after passage/question/paper changes and gates consent/credits", () => {
    change("Selected passage for annotation", "Alpha finding");
    change("Question for the paper tutor", "What is it?");
    click("Explain selected passage");
    change("Question for the paper tutor", "Different?");
    settle("tutor", { answer: "Old answer" });
    expect(text(tree)).not.toContain("Old answer");
    click("Explain selected passage");
    open("Paper Two");
    settle("tutor", { answer: "Wrong paper answer" });
    expect(text(tree)).not.toContain("Wrong paper answer");
    change("Selected passage for annotation", "Delta method");
    f.user.aiProcessingConsent = false;
    render();
    expect(button("Explain selected passage").props.disabled).toBe(true);
    f.user.aiProcessingConsent = true;
    f.user.aiCredits = 0;
    render();
    expect(button("Explain selected passage").props.disabled).toBe(true);
  });
  it("never captures an out-of-abstract selection and keeps repeated saved quote rendering", () => {
    const a = nodes().find(n => n.props.className === "research-abstract");
    a.props.ref.current = { contains: () => false };
    (window.getSelection as any).mockReturnValue({
      anchorNode: {},
      focusNode: {},
      toString: () => "Outside",
    });
    a.props.onMouseUp();
    render();
    expect(field("Selected passage for annotation").props.value).toBe("");
    expect(
      markedSegments("Alpha Alpha", [{ quote: "alpha", style: "underline" }])
        .filter(s => s.underline)
        .map(s => s.text)
    ).toEqual(["Alpha", "Alpha"]);
  });
});

describe("paperdesk-fix original red-capable defect regressions", () => {
  it("PD-01 displays an exact selected uppercase Greek final sigma", () => {
    const result = markedSegments("ΟΣ", [], "Σ");
    expect(result.filter(s => s.selected).map(s => s.text)).toEqual(["Σ"]);
  });
  it("PD-02 truncates a 5001-unit selection without creating an invalid surrogate", () => {
    const a = nodes().find(n => n.props.className === "research-abstract");
    a.props.ref.current = { contains: () => true };
    (window.getSelection as any).mockReturnValue({
      anchorNode: {},
      focusNode: {},
      toString: () => "a".repeat(4999) + "😀",
    });
    a.props.onMouseUp();
    render();
    const selected = field("Selected passage for annotation").props
      .value as string;
    expect(
      new TextDecoder().decode(new TextEncoder().encode(selected)) === selected
    ).toBe(true);
  });
  it("PD-03 discards a tutor response after successful mark saving clears the selected passage", () => {
    change("Selected passage for annotation", "Alpha finding");
    change("Question for the paper tutor", "Explain alpha");
    click("Explain selected passage");
    click("Save mark");
    settle("annotateOnce", { status: "saved", id: 9 });
    expect(field("Selected passage for annotation").props.value).toBe("");
    settle("tutor", { answer: "Obsolete alpha answer" });
    expect(text(tree)).not.toContain("Obsolete alpha answer");
  });
  it("PD-04 resets an already visible tutor answer when the saved passage is cleared", () => {
    change("Selected passage for annotation", "Alpha finding");
    change("Question for the paper tutor", "Explain alpha");
    click("Explain selected passage");
    settle("tutor", { answer: "Obsolete alpha answer" });
    click("Save mark");
    settle("annotateOnce", { status: "saved", id: 9 });
    expect(text(tree)).not.toContain("Obsolete alpha answer");
  });
  it("PD-05 does not mark a different paper citation as copied on stale clipboard completion", async () => {
    const wait = deferred<void>();
    (navigator.clipboard.writeText as any).mockReturnValueOnce(wait.promise);
    click("Copy citation");
    open("Paper Two");
    wait.resolve();
    await flush();
    expect(
      nodes()
        .filter(n => n.type === "button")
        .some(n => text(n.props.children).trim() === "Copied")
    ).toBe(false);
  });
  it("PD-06 ignores the canceled prior paper utterance error while a new paper is speaking", () => {
    const utterances: any[] = [];
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        text: string;
        rate = 1;
        onend: any;
        onerror: any;
        constructor(text: string) {
          this.text = text;
          utterances.push(this);
        }
      }
    );
    click("Read abstract");
    open("Paper Two");
    click("Read abstract");
    expect(button("Stop reading").props["aria-pressed"]).toBe(true);
    utterances[0].onerror({ error: "interrupted" });
    render();
    expect(
      nodes()
        .filter(n => n.type === "button")
        .some(n => text(n.props.children).trim() === "Stop reading")
    ).toBe(true);
  });
  it("PD-07 exposes a safe source link for a valid stored HTTP arXiv paper instead of hiding its only full-text navigation", () => {
    f.papers[0].url = "http://arxiv.org/abs/2601.00001";
    f.papers[0].pdfUrl = "http://arxiv.org/pdf/2601.00001";
    open("Paper Two");
    open("Paper One");
    const source = nodes().find(
      n => n.type === "a" && text(n.props.children).includes("Source")
    );
    expect(source).toBeDefined();
    expect(source?.props.href).toBe("https://arxiv.org/abs/2601.00001");
  });
  it("PD-08 prevents exporting an empty placeholder while saved notes have not loaded", async () => {
    f.noteSuccess = false;
    f.noteData[2] = undefined;
    open("Paper Two");
    expect(field("research-notes").props.disabled).toBe(true);
    expect(field("research-notes").props.value).toBe("");
    expect(text(tree)).toContain("Loading saved notes before editing");
    if (!button("Copy as file").props.disabled) click("Copy as file");
    console.info(
      "PD-08 generated unloaded-note export:",
      JSON.stringify(await f.blob?.text())
    );
    expect(f.blob).toBeNull();
  });
  it("PD-09 reconciles the saved paper cache rather than refetching the newly active paper observer", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = (paperId: number) => ["research.noteForEdit", { paperId }];
    client.setQueryData(key(1), { exists: true, content: "Original One" });
    client.setQueryData(key(2), { exists: true, content: "Original Two" });
    const fetched: number[] = [];
    const options = (paperId: number) => ({
      queryKey: key(paperId),
      enabled: false,
      queryFn: async () => {
        fetched.push(paperId);
        return f.noteData[paperId];
      },
    });
    const observer = new QueryObserver(client, options(1));
    const staleRefetch = observer.getCurrentResult().refetch;
    f.refetchNote.mockImplementation(staleRefetch);
    f.updateNoteCache.mockImplementation(({ paperId }, snapshot) =>
      client.setQueryData(key(paperId), snapshot)
    );
    change("research-notes", "Saved One");
    const wait = deferred<any>();
    f.noteSave.mockReturnValueOnce(wait.promise);
    click("Save notes");
    open("Paper Two");
    observer.setOptions(options(2));
    wait.resolve({ paperId: 1, content: "Saved One" });
    await flush();
    await flush();
    console.info(
      "PD-09 intercepted refetch paper IDs:",
      JSON.stringify(fetched)
    );
    try {
      expect(client.getQueryData(key(1))).toMatchObject({
        content: "Saved One",
      });
    } finally {
      observer.destroy();
      client.clear();
    }
  });
});

describe("paperdesk-fix extended real callback boundaries", () => {
  it("exports explicit absent snapshots but rejects malformed/unavailable initial notes even if the callback is invoked directly", () => {
    f.noteData[2] = { exists: false };
    open("Paper Two");
    expect(button("Copy as file").props.disabled).toBe(false);
    click("Copy as file");
    expect(f.blob).not.toBeNull();
    open("Paper One");
    f.blob = null;
    f.noteData[2] = null;
    open("Paper Two");
    expect(button("Copy as file").props.disabled).toBe(true);
    button("Copy as file").props.onClick();
    expect(f.blob).toBeNull();
    f.noteSuccess = false;
    f.noteError = true;
    render();
    expect(button("Copy as file").props.disabled).toBe(true);
  });
  it("exports a retained empty draft during failed reloading without enabling saving", async () => {
    change("research-notes", "");
    open("Paper Two");
    f.noteSuccess = false;
    f.noteError = true;
    open("Paper One");
    expect(button("Copy as file").props.disabled).toBe(false);
    click("Copy as file");
    expect(await f.blob!.text()).toContain("# Paper One");
    expect(f.dirty).toBe(true);
    expect(button("Save notes").props.disabled).toBe(true);
  });
  it("never writes the captured note cache from malformed acknowledgements", async () => {
    change("research-notes", "Retained");
    f.noteSave.mockResolvedValueOnce({ paperId: 2, content: "Retained" });
    click("Save notes");
    await flush();
    expect(f.updateNoteCache).not.toHaveBeenCalled();
    expect(f.dirty).toBe(true);
  });
  it("preserves a newer tutor context when an old saved mark no longer owns the composer", () => {
    change("Selected passage for annotation", "Alpha finding");
    click("Save mark");
    change("Selected passage for annotation", "Beta method");
    change("Question for the paper tutor", "Explain beta");
    click("Explain selected passage");
    settle("annotateOnce", { status: "saved", id: 9 });
    expect(field("Selected passage for annotation").props.value).toBe(
      "Beta method"
    );
    settle("tutor", { answer: "Current beta answer" });
    expect(text(tree)).toContain("Current beta answer");
  });
  it("invalidates citation completions on A to B to A navigation including obsolete error notices", async () => {
    const first = deferred<void>();
    (navigator.clipboard.writeText as any).mockReturnValueOnce(first.promise);
    click("Copy citation");
    open("Paper Two");
    open("Paper One");
    first.resolve();
    await flush();
    expect(
      nodes().some(
        n => n.type === "button" && text(n.props.children).trim() === "Copied"
      )
    ).toBe(false);
    expect(f.toasts.some(t => t.startsWith("Citation copied"))).toBe(false);
    const second = deferred<void>();
    (navigator.clipboard.writeText as any).mockReturnValueOnce(second.promise);
    click("Copy citation");
    open("Paper Two");
    second.reject(new Error("clipboard unavailable"));
    await flush();
    expect(f.toasts.some(t => t.startsWith("Clipboard unavailable"))).toBe(
      false
    );
  });
  it("accepts only the latest same-paper clipboard request", async () => {
    const first = deferred<void>(),
      second = deferred<void>();
    (navigator.clipboard.writeText as any)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    click("Copy citation");
    click("Copy citation");
    first.resolve();
    await flush();
    expect(
      nodes().some(
        n => n.type === "button" && text(n.props.children).trim() === "Copied"
      )
    ).toBe(false);
    second.resolve();
    await flush();
    expect(button("Copied")).toBeDefined();
  });
  it("ignores old speech callbacks after stop/restart but accepts the current completion", () => {
    const utterances: any[] = [];
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        onend: any;
        onerror: any;
        constructor(_: string) {
          utterances.push(this);
        }
      }
    );
    click("Read abstract");
    click("Stop reading");
    click("Read abstract");
    utterances[0].onend();
    utterances[0].onerror();
    render();
    expect(button("Stop reading").props["aria-pressed"]).toBe(true);
    utterances[1].onend();
    render();
    expect(button("Read abstract").props["aria-pressed"]).toBe(false);
  });
  it("invalidates before cancel and never updates speech/citation state after unmount", async () => {
    const utterances: any[] = [];
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        onend: any;
        onerror: any;
        constructor(_: string) {
          utterances.push(this);
        }
      }
    );
    click("Read abstract");
    (window.speechSynthesis.cancel as any).mockImplementation(() =>
      utterances[0].onerror()
    );
    const wait = deferred<void>();
    (navigator.clipboard.writeText as any).mockReturnValueOnce(wait.promise);
    click("Copy citation");
    f.cleanups.forEach(cleanup => cleanup?.());
    f.stateWrites = [];
    utterances[0].onend();
    utterances[0].onerror();
    wait.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.stateWrites).toEqual([]);
    expect(f.toasts.some(t => t.startsWith("Citation copied"))).toBe(false);
  });
  it.each([
    "http://example.invalid/abs/2601.12345",
    "http://arxiv.org.evil.invalid/abs/2601.12345",
    "http://arxiv.org:8080/abs/2601.12345",
    "http://arxiv.org/login",
    "https://user:password@arxiv.org/abs/2601.12345",
    "javascript:alert(1)",
  ])("keeps unsafe source/PDF URL %s blocked", url => {
    f.papers[0].url = url;
    f.papers[0].pdfUrl = url;
    open("Paper Two");
    open("Paper One");
    expect(
      nodes().find(
        n => n.type === "a" && text(n.props.children).includes("Source")
      )
    ).toBeUndefined();
    expect(nodes().find(n => n.type === "iframe")).toBeUndefined();
  });
  it("canonicalizes the PDF at rendering without mutating stored records", () => {
    f.papers[0].url = "http://arxiv.org/abs/2601.12345v2";
    f.papers[0].pdfUrl = "http://arxiv.org/pdf/2601.12345v2";
    open("Paper Two");
    open("Paper One");
    expect(nodes().find(n => n.type === "iframe")?.props.src).toBe(
      "https://arxiv.org/pdf/2601.12345v2"
    );
    expect(f.papers[0].url).toBe("http://arxiv.org/abs/2601.12345v2");
  });
  it.each(["arxiv", "pubmed"])(
    "shows and retries nonempty partial-source warnings for %s",
    unavailable => {
      f.searchData = [{ ...f.papers[0], unavailableSources: [unavailable] }];
      change("Search ArXiv and PubMed", "robotics");
      nodes()
        .find(n => n.type === "form")
        .props.onSubmit({ preventDefault: vi.fn() });
      render();
      const warning = nodes().find(
        n =>
          n.props.role === "alert" &&
          text(n.props.children).includes("Partial results")
      );
      expect(text(warning?.props.children)).toContain(
        unavailable === "arxiv" ? "ArXiv" : "PubMed"
      );
      click("Retry unavailable sources");
      expect(f.searchRefetch).toHaveBeenCalledOnce();
      expect(text(tree)).not.toContain("No papers found");
    }
  );
  it.each(["nebula", "supernova"])(
    "uses the shared attempt helper for expired zero-credit %s without bypassing consent",
    tier => {
      f.user = {
        aiProcessingConsent: true,
        aiCredits: 0,
        premium: true,
        planTier: tier,
        aiCreditsResetAt: "2020-01-01",
      } as any;
      change("Selected passage for annotation", "Alpha finding");
      change("Question for the paper tutor", "Explain");
      expect(button("Explain selected passage").props.disabled).toBe(false);
      click("Explain selected passage");
      expect(f.sent.at(-1)?.name).toBe("tutor");
      settle("tutor", { answer: "Current answer" });
      f.user.aiProcessingConsent = false;
      render();
      expect(button("Explain selected passage").props.disabled).toBe(true);
    }
  );
  it.each(["free", "wisp"])(
    "keeps zero-credit %s disabled even when reset is expired",
    tier => {
      f.user = {
        aiProcessingConsent: true,
        aiCredits: 0,
        planTier: tier,
        aiCreditsResetAt: "2020-01-01",
      } as any;
      change("Selected passage for annotation", "Alpha finding");
      change("Question for the paper tutor", "Explain");
      expect(button("Explain selected passage").props.disabled).toBe(true);
      button("Explain selected passage").props.onClick();
      expect(f.sent.some(s => s.name === "tutor")).toBe(false);
    }
  );
  it("retains complete supplementary characters within the existing 5000 UTF-16-unit cap", () => {
    const a = nodes().find(n => n.props.className === "research-abstract");
    a.props.ref.current = { contains: () => true };
    for (const input of [
      "a".repeat(4999) + "😀",
      "a".repeat(4998) + "😀",
      "😀".repeat(2501),
    ]) {
      (window.getSelection as any).mockReturnValue({
        anchorNode: {},
        focusNode: {},
        toString: () => input,
      });
      a.props.onMouseUp();
      render();
      const value = field("Selected passage for annotation").props.value;
      expect(value.length).toBeLessThanOrEqual(5000);
      expect(input.startsWith(value)).toBe(true);
      expect(new TextDecoder().decode(new TextEncoder().encode(value))).toBe(
        value
      );
    }
  });
});
