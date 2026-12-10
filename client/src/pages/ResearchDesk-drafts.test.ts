import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { TRPCClientError } from "@trpc/client";
import ResearchDesk from "./ResearchDesk";

type Paper = {
  id: number;
  source: "arxiv" | "pubmed";
  externalId: string;
  title: string;
  authors: string;
  abstract: string;
  year: number;
  url: string;
  pdfUrl: null;
};
type Mark = {
  id: number;
  paperId: number;
  quote: string;
  color: "yellow" | "green";
  style: "highlight" | "underline";
  note: string | null;
};
type Mutation = {
  name: string;
  input: Record<string, unknown>;
  hook: {
    onSuccess?: (...args: any[]) => void;
    onError?: (...args: any[]) => void;
  };
  call: {
    onSuccess?: (...args: any[]) => void;
    onError?: (...args: any[]) => void;
  };
};

// A tiny hook harness drives the real component callbacks, without a DOM, browser,
// network or backend. RPC completions are explicitly controlled by each test.
const fixture = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  pending: {} as Record<string, boolean>,
  sent: [] as Mutation[],
  papers: [] as Paper[],
  marks: [] as Mark[],
  retryReady: false,
  hasOlderMarks: false,
  retryResponse: undefined as unknown,
  toasts: [] as string[],
  effects: [] as { effect: () => void | (() => void); deps?: unknown[] }[],
  dirtyChange: vi.fn(),
  refetch: vi.fn(async () => ({})),
  fetchAnnotations: vi.fn(
    async (_input: { paperId: number }, _options?: unknown) => [] as Mark[]
  ),
}));

vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = fixture.cursor++;
      if (!(index in fixture.slots)) {
        fixture.slots[index] =
          typeof initial === "function" ? initial() : initial;
      }
      return [
        fixture.slots[index],
        (value: unknown) => {
          fixture.slots[index] =
            typeof value === "function" ? value(fixture.slots[index]) : value;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const index = fixture.cursor++;
      if (!(index in fixture.slots))
        fixture.slots[index] = { current: initial };
      return fixture.slots[index];
    },
    useMemo: (factory: () => unknown) => factory(),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      fixture.effects.push({ effect, deps });
    },
  };
});

vi.mock("@/lib/trpc", () => {
  const mutation = (name: string, hook: Mutation["hook"] = {}) => ({
    isPending: Boolean(fixture.pending[name]),
    mutate: (input: Mutation["input"], call: Mutation["call"] = {}) => {
      fixture.pending[name] = true;
      fixture.sent.push({ name, input, hook, call });
    },
    mutateAsync: vi.fn(),
  });
  const query = (data: unknown) => ({
    data,
    isFetching: false,
    isError: false,
    refetch: fixture.refetch,
  });
  return {
    trpc: {
      useUtils: () => ({
        profile: { me: { invalidate: vi.fn() } },
        client: {
          research: {
            annotationsPage: {
              query: async (input: any) => ({
                items: await fixture.fetchAnnotations(input),
                nextCursor: null,
              }),
            },
          },
        },
        research: {
          noteForEdit: { fetch: vi.fn() },
          annotationsPage: {
            invalidate: fixture.refetch,
            cancel: vi.fn(async () => undefined),
            setInfiniteData: vi.fn(),
          },
        },
      }),
      research: {
        search: { useQuery: () => query([]) },
        libraryPage: {
          useInfiniteQuery: () => ({
            ...query({
              pages: [{ items: fixture.papers, nextCursor: null }],
              pageParams: [0],
            }),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        annotationsPage: {
          useInfiniteQuery: ({ paperId }: { paperId: number }) => ({
            ...query({
              pages: [
                {
                  items: fixture.marks.filter(mark => mark.paperId === paperId),
                  nextCursor: fixture.hasOlderMarks ? 30 : null,
                },
              ],
              pageParams: [0],
            }),
            hasNextPage: fixture.hasOlderMarks,
            fetchNextPage: vi.fn(),
          }),
        },
        annotationRetryReady: {
          useQuery: () => ({
            ...query(
              fixture.retryResponse === undefined
                ? { ready: fixture.retryReady }
                : fixture.retryResponse
            ),
            isSuccess: true,
          }),
        },
        noteForEdit: {
          useQuery: () => ({
            ...query({ exists: true, content: "" }),
            isSuccess: true,
          }),
        },
        save: {
          useMutation: (hook: Mutation["hook"]) => mutation("save", hook),
        },
        annotate: {
          useMutation: (hook: Mutation["hook"]) => mutation("annotate", hook),
        },
        annotateOnce: {
          useMutation: (hook: Mutation["hook"]) =>
            mutation("annotateOnce", hook),
        },
        removeAnnotation: {
          useMutation: (hook: Mutation["hook"]) => mutation("delete", hook),
        },
        saveNoteConditional: { useMutation: () => mutation("saveNote") },
        tutor: { useMutation: () => mutation("tutor") },
      },
    },
  };
});

type Node = { type: unknown; props: Record<string, any> };
let tree: unknown;
function render() {
  fixture.cursor = 0;
  fixture.effects = [];
  tree = ResearchDesk({
    user: {},
    showToast: text => fixture.toasts.push(text),
    onDirtyChange: fixture.dirtyChange,
  });
}
function nodes(value?: any): Node[] {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.flatMap(child => nodes(child));
  if (!React.isValidElement(value)) return [];
  const node = value as unknown as Node;
  return [node, ...nodes(node.props.children)];
}
function text(value: any): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  return React.isValidElement(value) ? text((value.props as any).children) : "";
}
function button(label: string): Node {
  const found = nodes().find(
    node => node.type === "button" && text(node.props.children).includes(label)
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}
function field(label: string): Node {
  const found = nodes().find(node => node.props["aria-label"] === label);
  if (!found) throw new Error(`Missing field: ${label}`);
  return found;
}
const passage = () => field("Selected passage for annotation");
const note = () => field("Annotation note (optional)");
function change(target: Node, value: string) {
  target.props.onChange({ target: { value } });
  render();
}
function openPaper(title: string) {
  const item = nodes().find(
    node =>
      node.type === "button" &&
      node.props.className === "research-result saved" &&
      text(node.props.children).includes(title)
  );
  if (!item) throw new Error(`Missing paper: ${title}`);
  item.props.onClick();
  render();
}
function click(label: string) {
  const item = button(label);
  expect(item.props.disabled).not.toBeTruthy();
  item.props.onClick();
  render();
}
async function refreshLegacyList() {
  click("Refresh saved marks to check");
  await vi.waitFor(() => {
    render();
    expect(text(tree)).toContain("Saved marks refreshed.");
  });
}
function settle(
  name: string,
  result: unknown,
  success = true,
  error = new Error("synthetic error")
) {
  const request = fixture.sent.filter(item => item.name === name).at(-1);
  if (!request) throw new Error(`Missing mutation: ${name}`);
  fixture.pending[name] = false;
  if (success) {
    request.hook.onSuccess?.(result, request.input);
    request.call.onSuccess?.(result, request.input);
  } else {
    request.hook.onError?.(error, request.input);
    request.call.onError?.(error, request.input);
  }
  render();
}
function compose(quote: string, comment: string) {
  change(passage(), quote);
  change(note(), comment);
}
function expectDraft(quote: string, comment: string) {
  expect(passage().props.value).toBe(quote);
  expect(note().props.value).toBe(comment);
}
function expectNavigationWarning(dirty: boolean) {
  fixture.dirtyChange.mockClear();
  const add = window.addEventListener as ReturnType<typeof vi.fn>;
  add.mockClear();
  const effect = fixture.effects.find(
    item => item.deps?.[1] === fixture.dirtyChange
  );
  expect(effect).toBeDefined();
  const cleanup = effect!.effect();
  expect(fixture.dirtyChange).toHaveBeenCalledWith(dirty);
  const listener = add.mock.calls.find(call => call[0] === "beforeunload")?.[1];
  expect(listener).toBeTypeOf("function");
  const event = { preventDefault: vi.fn(), returnValue: undefined as unknown };
  listener(event);
  expect(event.preventDefault).toHaveBeenCalledTimes(dirty ? 1 : 0);
  if (dirty) expect(event.returnValue).toBe("");
  cleanup?.();
}
function rejectedSaveNotices() {
  return nodes().filter(
    node =>
      node.props.role === "status" &&
      text(node.props.children).includes("This mark save was rejected")
  );
}
const quotaError = () =>
  TRPCClientError.from({
    error: {
      code: -32012,
      message: "ANNOTATION_OPERATION_LIMIT",
      data: {
        code: "PRECONDITION_FAILED",
        httpStatus: 412,
        path: "research.annotateOnce",
      },
    },
  });
function prepareRemoval() {
  fixture.marks = [
    {
      id: 9,
      paperId: 1,
      quote: "Alpha finding",
      color: "yellow",
      style: "highlight",
      note: "original",
    },
  ];
  render();
  const remove = field("Delete annotation: Alpha finding");
  remove.props.onClick();
  render();
  fixture.marks = [];
  settle("delete", { status: "removed" });
}

beforeEach(() => {
  fixture.slots = [];
  fixture.cursor = 0;
  fixture.pending = {};
  fixture.sent = [];
  fixture.marks = [];
  fixture.retryReady = false;
  fixture.hasOlderMarks = false;
  fixture.retryResponse = undefined;
  fixture.toasts = [];
  fixture.effects = [];
  fixture.dirtyChange.mockReset();
  fixture.refetch.mockClear();
  fixture.refetch.mockImplementation(async () => ({
    isSuccess: true,
    data: fixture.marks,
  }));
  fixture.fetchAnnotations.mockReset();
  fixture.fetchAnnotations.mockImplementation(async ({ paperId }) =>
    fixture.marks.filter(mark => mark.paperId === paperId)
  );
  fixture.papers = [
    {
      id: 1,
      source: "arxiv",
      externalId: "one",
      title: "Paper One",
      authors: "Writer",
      abstract: "Alpha finding and Beta method plus Gamma",
      year: 2026,
      url: "https://example.invalid/1",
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
      url: "https://example.invalid/2",
      pdfUrl: null,
    },
  ];
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", {
    speechSynthesis: { cancel: vi.fn() },
    getSelection: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  render();
  openPaper("Paper One");
});
afterEach(() => vi.unstubAllGlobals());

describe("Paper Desk annotation drafts, synthetic RPC completion", () => {
  it("never authorizes a legacy retry using a refresh that crossed paper changes", async () => {
    compose("Alpha finding", "Keep this");
    click("Save mark");
    settle("annotate", null, false);
    let resolve!: (items: Mark[]) => void;
    fixture.fetchAnnotations.mockImplementationOnce(
      () =>
        new Promise<Mark[]>(done => {
          resolve = done;
        })
    );
    click("Refresh saved marks to check");
    await Promise.resolve(); // Exact-paper cached reads are canceled first.
    expect(fixture.fetchAnnotations).toHaveBeenLastCalledWith({
      paperId: 1,
      limit: 30,
      cursor: 0,
    });
    openPaper("Paper Two");
    openPaper("Paper One");
    resolve([]);
    await Promise.resolve();
    await Promise.resolve();
    render();
    expect(text(tree)).not.toContain("Saved marks refreshed.");
    expect(button("Save mark").props.disabled).toBe(true);
    expect(button("Retry previous mark").props.disabled).toBe(true);
    await refreshLegacyList();
    expect(button("Save mark").props.disabled).toBe(false);
  });

  it("retains an unconfirmed deletion even when the list refreshes and the user switches papers", () => {
    fixture.marks = [
      {
        id: 9,
        paperId: 1,
        quote: "Alpha finding",
        color: "yellow",
        style: "highlight",
        note: "recover me",
      },
    ];
    render();
    field("Delete annotation: Alpha finding").props.onClick();
    render();
    settle("delete", null, false);
    fixture.marks = [];
    render();
    expect(text(tree)).toContain(
      "Removal of “Alpha finding” was not confirmed"
    );
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    openPaper("Paper Two");
    openPaper("Paper One");
    click("Retry mark removal");
    expect(fixture.sent.at(-1)?.input.id).toBe(9);
    settle("delete", { status: "absent" });
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.note).toBe("recover me");
  });

  it("retains a failed safe restoration and its operation ID across paper switches", () => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    click("Undo removal");
    const id = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false);
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    openPaper("Paper Two");
    openPaper("Paper One");
    expect(text(tree)).toContain("original mark and its note are retained");
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(id);
    expect(fixture.sent.at(-1)?.input.note).toBe("original");
    settle("annotateOnce", { status: "saved", id: 55 });
    expect(button("Undo removal").props.disabled).toBe(true);
  });

  it("resolves a quota-rejected undo, retaining its details while allowing other marks to be removed", () => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    fixture.marks = [
      {
        id: 10,
        paperId: 1,
        quote: "Beta method",
        color: "green",
        style: "underline",
        note: "another mark",
      },
    ];
    render();
    compose("Gamma", "A separate draft");
    click("Undo removal");
    openPaper("Paper Two");
    settle("annotateOnce", null, false, quotaError());
    expect(text(tree)).not.toContain("original");
    openPaper("Paper One");
    expect(fixture.toasts.some(message => message.includes("limit"))).toBe(
      true
    );
    expect(button("Save mark").props.disabled).toBe(false);
    expect(field("Delete annotation: Beta method").props.disabled).toBe(false);
    expect(text(tree)).toContain("Undo could not restore");
    expect(text(tree)).toContain("Alpha finding");
    expect(text(tree)).toContain("original");
    expect(text(tree)).toContain("yellow");
    expect(text(tree)).toContain("highlight");
    expectDraft("Gamma", "A separate draft");
    field("Delete annotation: Beta method").props.onClick();
    render();
    expect(fixture.sent.at(-1)).toMatchObject({
      name: "delete",
      input: { id: 10 },
    });
    fixture.marks = [];
    settle("delete", { status: "removed" });
    expect(text(tree)).toContain("Alpha finding");
    expect(text(tree)).toContain("original");
    openPaper("Paper Two");
    expect(text(tree)).not.toContain("Undo could not restore");
    openPaper("Paper One");
    expect(text(tree)).toContain("Alpha finding");
    expect(text(tree)).toContain("original");
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input).toMatchObject({
      paperId: 1,
      quote: "Beta method",
      color: "green",
      style: "underline",
      note: "another mark",
    });
  });

  it("retains multiple rejected marks independently until dismissed", () => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    click("Undo removal");
    settle("annotateOnce", null, false, quotaError());
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    openPaper("Paper Two");
    const one = nodes().find(
      node =>
        node.props.className === "research-result saved" &&
        text(node.props.children).includes("Paper One")
    );
    expect(text(one?.props.children)).toContain("Unsaved or unconfirmed edits");
    expect(text(tree)).not.toContain("Undo could not restore");
    openPaper("Paper One");
    fixture.marks = [
      {
        id: 10,
        paperId: 1,
        quote: "Beta method",
        color: "green",
        style: "underline",
        note: "another mark",
      },
    ];
    render();
    field("Delete annotation: Beta method").props.onClick();
    render();
    fixture.marks = [];
    settle("delete", { status: "removed" });
    click("Undo removal");
    settle("annotateOnce", null, false, quotaError());
    expect(text(tree)).toContain("original");
    expect(text(tree)).toContain("another mark");
    field("Dismiss retained details: Alpha finding").props.onClick();
    render();
    expect(text(tree)).not.toContain("original");
    expect(text(tree)).toContain("another mark");
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    field("Dismiss retained details: Beta method").props.onClick();
    render();
    expect(text(tree)).not.toContain("Undo could not restore");
    expect(text(tree)).not.toContain("unsaved or unconfirmed changes");
  });

  it("clears retained quota details if the mark is later restored", () => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    click("Undo removal");
    const rejectedId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false, quotaError());
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.operationId).not.toBe(rejectedId);
    settle("annotateOnce", { status: "saved", id: 55 });
    expect(text(tree)).not.toContain("Undo could not restore");
    expect(text(tree)).not.toContain("unsaved or unconfirmed changes");
    expect(button("Undo removal").props.disabled).toBe(true);
  });

  it("keeps an uncertain restore's ID until a later definitive quota rejection", () => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    fixture.marks = [
      {
        id: 10,
        paperId: 1,
        quote: "Beta method",
        color: "green",
        style: "underline",
        note: null,
      },
    ];
    render();
    click("Undo removal");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false, new Error("connection dropped"));
    expect(field("Delete annotation: Beta method").props.disabled).toBe(true);
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    settle("annotateOnce", null, false, quotaError());
    expect(field("Delete annotation: Beta method").props.disabled).toBe(false);
    expect(text(tree)).toContain("Undo could not restore");
    expect(text(tree)).toContain("original");
  });

  it.each([
    new Error("connection dropped"),
    new Error("ANNOTATION_OPERATION_LIMIT"),
    Object.assign(new Error("ANNOTATION_OPERATION_LIMIT"), {
      data: { code: "INTERNAL_SERVER_ERROR" },
    }),
    Object.assign(new Error("request failed: ANNOTATION_OPERATION_LIMIT"), {
      data: { code: "PRECONDITION_FAILED" },
    }),
  ])("retains the safe restore identity for ambiguous errors: %s", error => {
    fixture.retryReady = true;
    render();
    prepareRemoval();
    click("Undo removal");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false, error);
    expect(text(tree)).toContain("original mark and its note are retained");
    expect(text(tree)).not.toContain("Undo could not restore");
    openPaper("Paper Two");
    openPaper("Paper One");
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    expect(fixture.sent.at(-1)?.input.note).toBe("original");
  });

  it("does not allow a legacy retry until the saved list has been refreshed", async () => {
    compose("Alpha finding", "Keep this");
    click("Save mark");
    settle("annotate", null);
    expect(fixture.refetch).toHaveBeenCalled();
    expect(button("Save mark").props.disabled).toBe(true);
    expect(button("Retry previous mark").props.disabled).toBe(true);
    expect(text(tree)).toContain("late commit");
    await refreshLegacyList();
    expect(button("Save mark").props.disabled).toBe(false);
    click("Save mark");
    settle("annotate", 56);
    expectDraft("", "");
  });

  it("keeps separate annotation drafts across paper switches and reopening the same paper", () => {
    compose("Alpha finding", "First note");
    openPaper("Paper One");
    expectDraft("Alpha finding", "First note");
    openPaper("Paper Two");
    expectDraft("", "");
    compose("Delta method", "Second note");
    openPaper("Paper One");
    expectDraft("Alpha finding", "First note");
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    openPaper("Paper Two");
    expectDraft("Delta method", "Second note");
  });

  it("fails closed on malformed readiness and retains a draft after malformed acknowledgement", () => {
    fixture.retryResponse = null;
    render();
    compose("Alpha finding", "Keep this");
    expect(button("Save mark").props.disabled).toBe(true);
    expect(text(tree)).toContain("Mark-saving readiness could not be checked");
    fixture.retryResponse = {};
    render();
    expect(button("Save mark").props.disabled).toBe(true);
    fixture.retryResponse = { ready: true };
    render();
    click("Save mark");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null);
    expectDraft("Alpha finding", "Keep this");
    expect(text(tree)).toContain("previous mark save was not confirmed");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    settle("annotateOnce", { status: "saved", id: 53 });
    expectDraft("", "");
  });

  it("resolves a definitive quota rejection without discarding the submitted draft", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Keep this");
    click("Save mark");
    const rejectedId = fixture.sent.at(-1)?.input.operationId;

    settle("annotateOnce", null, false, quotaError());
    expectDraft("Alpha finding", "Keep this");
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    expect(text(tree)).not.toContain("previous mark save was not confirmed");
    expect(fixture.toasts.at(-1)).toContain("mark-operation limit");

    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).not.toBe(rejectedId);
    expect(fixture.sent.at(-1)?.input).toMatchObject({
      quote: "Alpha finding",
      note: "Keep this",
    });
  });

  it("keeps newer draft fields and other paper edits when a save is quota-rejected", () => {
    fixture.retryReady = true;
    fixture.marks = [
      {
        id: 10,
        paperId: 1,
        quote: "Gamma",
        color: "yellow",
        style: "highlight",
        note: null,
      },
    ];
    render();
    compose("Alpha finding", "Original");
    click("Method");
    change(
      nodes().find(node => node.props.id === "annotation-style")!,
      "underline"
    );
    click("Save mark");
    const rejectedId = fixture.sent.at(-1)?.input.operationId;
    compose("Beta method", "Newer note");
    click("Finding");
    change(
      nodes().find(node => node.props.id === "annotation-style")!,
      "highlight"
    );
    openPaper("Paper Two");
    compose("Delta method", "Other paper");

    settle("annotateOnce", null, false, quotaError());
    expectDraft("Delta method", "Other paper");
    openPaper("Paper One");
    expectDraft("Beta method", "Newer note");
    expect(button("Finding").props["aria-pressed"]).toBe(true);
    expect(
      nodes().find(node => node.props.id === "annotation-style")?.props.value
    ).toBe("highlight");
    expect(rejectedSaveNotices()).toHaveLength(1);
    const retained = text(rejectedSaveNotices()[0].props.children);
    expect(retained).toContain("not saved");
    expect(retained).toContain("Passage: Alpha finding");
    expect(retained).toContain("Note: Original");
    expect(retained).toContain("Color: green; style: underline");
    expect(text(tree)).not.toContain("previous mark save was not confirmed");
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    expect(field("Delete annotation: Gamma").props.disabled).toBe(false);
    field("Delete annotation: Gamma").props.onClick();
    render();
    fixture.marks = [];
    settle("delete", { status: "removed" });
    expect(rejectedSaveNotices()).toHaveLength(1);
    expectDraft("Beta method", "Newer note");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).not.toBe(rejectedId);
    expect(fixture.sent.at(-1)?.input).toMatchObject({
      paperId: 1,
      quote: "Beta method",
      note: "Newer note",
      color: "yellow",
      style: "highlight",
    });
  });

  it("retains a cleared submitted draft and warns on navigation until dismissal", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    compose("", "");
    click("Method");
    change(
      nodes().find(node => node.props.id === "annotation-style")!,
      "underline"
    );
    expect(text(tree)).toContain("unsaved or unconfirmed changes");
    openPaper("Paper Two");
    click("Finding");
    change(
      nodes().find(node => node.props.id === "annotation-style")!,
      "highlight"
    );
    settle("annotateOnce", null, false, quotaError());
    expectDraft("", "");
    expect(button("Finding").props["aria-pressed"]).toBe(true);
    expect(rejectedSaveNotices()).toHaveLength(0);
    expectNavigationWarning(true);
    const one = nodes().find(
      node =>
        node.props.className === "research-result saved" &&
        text(node.props.children).includes("Paper One")
    );
    expect(text(one?.props.children)).toContain("Unsaved or unconfirmed edits");
    openPaper("Paper One");
    expectDraft("", "");
    expect(button("Method").props["aria-pressed"]).toBe(true);
    expect(
      nodes().find(node => node.props.id === "annotation-style")?.props.value
    ).toBe("underline");
    expect(text(rejectedSaveNotices()[0]?.props.children)).toContain(
      "Passage: Alpha finding"
    );
    expect(text(rejectedSaveNotices()[0]?.props.children)).toContain(
      "Note: Original"
    );
    expect(text(rejectedSaveNotices()[0]?.props.children)).toContain(
      "Color: yellow; style: highlight"
    );
    expect(text(tree)).not.toContain("previous mark save was not confirmed");
    field("Dismiss rejected save details: Alpha finding").props.onClick();
    render();
    expect(rejectedSaveNotices()).toHaveLength(0);
    expect(text(tree)).not.toContain("unsaved or unconfirmed changes");
    expectNavigationWarning(false);
  });

  it("keeps the rejected snapshot after later edits and even a successful new save until dismissed", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    settle("annotateOnce", null, false, quotaError());
    expect(rejectedSaveNotices()).toHaveLength(1);
    compose("Beta method", "New draft");
    expect(text(rejectedSaveNotices()[0].props.children)).toContain(
      "Note: Original"
    );
    click("Save mark");
    settle("annotateOnce", { status: "saved", id: 55 });
    expectDraft("", "");
    expect(rejectedSaveNotices()).toHaveLength(1);
    expectNavigationWarning(true);
    field("Dismiss rejected save details: Alpha finding").props.onClick();
    render();
    expectNavigationWarning(false);
  });

  it("keeps quota-rejected saves independently scoped to each paper", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "First snapshot");
    click("Save mark");
    compose("", "");
    settle("annotateOnce", null, false, quotaError());
    openPaper("Paper Two");
    expect(rejectedSaveNotices()).toHaveLength(0);
    compose("Delta method", "Second snapshot");
    click("Save mark");
    compose("", "");
    settle("annotateOnce", null, false, quotaError());
    expect(text(rejectedSaveNotices()[0].props.children)).toContain(
      "Note: Second snapshot"
    );
    field("Dismiss rejected save details: Delta method").props.onClick();
    render();
    expectNavigationWarning(true);
    openPaper("Paper One");
    expect(rejectedSaveNotices()).toHaveLength(1);
    expect(text(rejectedSaveNotices()[0].props.children)).toContain(
      "Note: First snapshot"
    );
    field("Dismiss rejected save details: Alpha finding").props.onClick();
    render();
    expectNavigationWarning(false);
  });

  it("only resolves the rejected paper's operation and retains another paper's retry ID", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "First paper");
    click("Save mark");
    const firstId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false, new Error("connection dropped"));
    openPaper("Paper Two");
    compose("Delta method", "Second paper");
    click("Save mark");
    settle("annotateOnce", null, false, quotaError());
    expectDraft("Delta method", "Second paper");
    expect(text(tree)).not.toContain("previous mark save was not confirmed");

    openPaper("Paper One");
    expectDraft("Alpha finding", "First paper");
    expect(text(tree)).toContain("previous mark save was not confirmed");
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(firstId);
    settle("annotateOnce", null, false, quotaError());
    expectDraft("Alpha finding", "First paper");
    expect(text(tree)).not.toContain("previous mark save was not confirmed");
  });

  it("retains same-payload rejections separately by operation identity, without stale duplicates", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    const first = fixture.sent.at(-1)!;
    settle("annotateOnce", null, false, new Error("connection dropped"));
    click("Retry previous mark");
    const retry = fixture.sent.at(-1)!;
    expect(retry.input.operationId).toBe(first.input.operationId);
    compose("", "");
    settle("annotateOnce", null, false, quotaError());
    first.call.onError?.(quotaError(), first.input);
    render();
    expect(rejectedSaveNotices()).toHaveLength(1);

    compose("Alpha finding", "Original");
    click("Save mark");
    const second = fixture.sent.at(-1)!;
    expect(second.input.operationId).not.toBe(first.input.operationId);
    compose("", "");
    settle("annotateOnce", null, false, quotaError());
    expect(rejectedSaveNotices()).toHaveLength(2);
    const dismissButtons = nodes().filter(
      node =>
        node.props["aria-label"] ===
        "Dismiss rejected save details: Alpha finding"
    );
    expect(dismissButtons).toHaveLength(2);
    dismissButtons[0].props.onClick();
    render();
    retry.call.onError?.(quotaError(), retry.input);
    render();
    expect(rejectedSaveNotices()).toHaveLength(1);
    expectNavigationWarning(true);
    field("Dismiss rejected save details: Alpha finding").props.onClick();
    render();
    expect(rejectedSaveNotices()).toHaveLength(0);
    expectNavigationWarning(false);
  });

  it("ignores stale success and quota callbacks without clearing a newer save or its composer", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    const first = fixture.sent.at(-1)!;
    settle("annotateOnce", null, false, quotaError());
    click("Save mark");
    const second = fixture.sent.at(-1)!;
    expect(second.input.operationId).not.toBe(first.input.operationId);
    first.call.onSuccess?.({ status: "saved", id: 54 }, first.input);
    first.call.onError?.(quotaError(), first.input);
    render();
    expectDraft("Alpha finding", "Original");
    expect(rejectedSaveNotices()).toHaveLength(1);
    settle("annotateOnce", null, false, new Error("connection dropped"));
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(
      second.input.operationId
    );
  });

  it.each(["save", "restore"])(
    "dismisses the %s rejection without losing the other kind of retained details",
    first => {
      fixture.retryReady = true;
      render();
      prepareRemoval();
      click("Undo removal");
      settle("annotateOnce", null, false, quotaError());
      compose("Alpha finding", "Different submitted note");
      click("Save mark");
      compose("", "");
      settle("annotateOnce", null, false, quotaError());
      expect(rejectedSaveNotices()).toHaveLength(1);
      expect(text(tree)).toContain("Undo could not restore");
      const dismissSave = () =>
        field("Dismiss rejected save details: Alpha finding").props.onClick();
      const dismissRestore = () =>
        field("Dismiss retained details: Alpha finding").props.onClick();
      (first === "save" ? dismissSave : dismissRestore)();
      render();
      expectNavigationWarning(true);
      if (first === "save") {
        expect(rejectedSaveNotices()).toHaveLength(0);
        expect(text(tree)).toContain("Undo could not restore");
        dismissRestore();
      } else {
        expect(rejectedSaveNotices()).toHaveLength(1);
        expect(text(tree)).not.toContain("Undo could not restore");
        dismissSave();
      }
      render();
      expectNavigationWarning(false);
    }
  );

  it.each([
    new Error("connection dropped"),
    new Error("ANNOTATION_OPERATION_LIMIT"),
    Object.assign(new Error("ANNOTATION_OPERATION_LIMIT"), {
      data: { code: "INTERNAL_SERVER_ERROR" },
    }),
    Object.assign(new Error("request failed: ANNOTATION_OPERATION_LIMIT"), {
      data: { code: "PRECONDITION_FAILED" },
    }),
  ])("retains a normal save's identity for an ambiguous error: %s", error => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    compose("Beta method", "Newer note");

    settle("annotateOnce", null, false, error);
    expectDraft("Beta method", "Newer note");
    expect(text(tree)).toContain("previous mark save was not confirmed");
    expect(fixture.toasts.at(-1)).toContain("could not be confirmed");
    const count = fixture.sent.length;
    click("Save mark");
    expect(fixture.sent).toHaveLength(count);
    openPaper("Paper Two");
    openPaper("Paper One");
    expectDraft("Beta method", "Newer note");
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input).toMatchObject({
      operationId,
      quote: "Alpha finding",
      note: "Original",
    });
  });

  it("does not clear a newer pending save on a stale quota callback", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    const rejected = fixture.sent.at(-1)!;
    settle("annotateOnce", null, false, quotaError());
    compose("Beta method", "Newer note");
    click("Save mark");
    const newerId = fixture.sent.at(-1)?.input.operationId;
    expect(newerId).not.toBe(rejected.input.operationId);

    rejected.call.onError?.(quotaError(), rejected.input);
    render();
    settle("annotateOnce", null, false, new Error("connection dropped"));
    expectDraft("Beta method", "Newer note");
    expect(text(tree)).toContain("previous mark save was not confirmed");
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(newerId);
  });

  it("reuses the unresolved key after editing and reverting, and reconciles different drafts separately", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original");
    click("Save mark");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false);
    change(note(), "Modified");
    change(note(), "Original");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    settle("annotateOnce", null, false);
    compose("Beta method", "New draft");
    const before = fixture.sent.length;
    click("Save mark");
    expect(fixture.sent).toHaveLength(before);
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    expect(fixture.sent.at(-1)?.input.quote).toBe("Alpha finding");
    settle("annotateOnce", { status: "saved", id: 54 });
    expectDraft("Beta method", "New draft");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).not.toBe(operationId);
  });

  it("reuses a safe operation ID after an uncertain result but creates a new ID for a new intent", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Original note");
    click("Save mark");
    const first = fixture.sent.at(-1)?.input.operationId;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    settle("annotateOnce", null, false);
    expectDraft("Alpha finding", "Original note");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(first);
    settle("annotateOnce", { status: "saved", id: 42 });
    expectDraft("", "");
    compose("Alpha finding", "Original note");
    click("Save mark");
    expect(fixture.sent.at(-1)?.input.operationId).not.toBe(first);
  });

  it("clears an unchanged submitted draft on success and makes the saved mark undoable", () => {
    compose("Alpha finding", "Original note");
    click("Save mark");
    expect(button("Save mark").props.disabled).toBe(true);
    expect(fixture.sent.at(-1)?.input).toMatchObject({
      paperId: 1,
      quote: "Alpha finding",
      note: "Original note",
    });
    settle("annotate", 42);
    expectDraft("", "");
    expect(button("Undo last saved mark").props.disabled).toBe(false);
  });

  it("retains both newer fields if either field changes during the save", () => {
    compose("Alpha finding", "Original note");
    click("Save mark");
    compose("Beta method", "New note");
    settle("annotate", 42);
    expectDraft("Beta method", "New note");
  });

  it.each(["passage", "note"])(
    "retains the newer draft after editing the %s back to its original text",
    which => {
      compose("Alpha finding", "Original note");
      click("Save mark");
      if (which === "passage") {
        change(passage(), "Something else");
        change(passage(), "Alpha finding");
      } else {
        change(note(), "Something else");
        change(note(), "Original note");
      }
      settle("annotate", 42);
      expectDraft("Alpha finding", "Original note");
    }
  );

  it("treats a new abstract selection as an edit, even if the selected text matches", () => {
    compose("Alpha finding", "Original note");
    click("Save mark");
    const abstract = nodes().find(
      node => node.props.className === "research-abstract"
    )!;
    abstract.props.ref.current = { contains: () => true };
    (window.getSelection as any).mockReturnValue({
      anchorNode: {},
      focusNode: {},
      toString: () => "Alpha finding",
    });
    abstract.props.onMouseUp();
    render();
    settle("annotate", 42);
    expectDraft("Alpha finding", "Original note");
  });

  it.each(["color", "style"])(
    "retains the composer when the %s changes while saving",
    option => {
      compose("Alpha finding", "Original note");
      click("Save mark");
      if (option === "color") click("Method");
      else {
        const select = nodes().find(
          node => node.props.id === "annotation-style"
        )!;
        change(select, "underline");
      }
      settle("annotate", 42);
      expectDraft("Alpha finding", "Original note");
    }
  );

  it("never clears a composer when undoing removal, including edits during the restore", () => {
    prepareRemoval();
    compose("Beta method", "Unrelated draft");
    click("Undo removal");
    expect(button("Undo removal").props.disabled).toBe(true);
    compose("New draft during undo", "New note during undo");
    settle("annotate", 43);
    expectDraft("New draft during undo", "New note during undo");
    expect(button("Undo removal").props.disabled).toBe(true);
  });

  it("keeps the original composer on restore failure and verifies the list before legacy retry", async () => {
    prepareRemoval();
    compose("Beta method", "Unrelated draft");
    click("Undo removal");
    settle("annotate", null, false);
    expectDraft("Beta method", "Unrelated draft");
    expect(fixture.toasts).toContain(
      "Mark save could not be confirmed. Check saved marks before retrying; your draft remains here."
    );
    await refreshLegacyList();
    click("Undo removal");
    settle("annotate", 44);
    expectDraft("Beta method", "Unrelated draft");
  });

  it("retains failed saves for retry after checking saved marks", async () => {
    compose("Alpha finding", "Please keep this");
    click("Save mark");
    settle("annotate", null, false);
    expectDraft("Alpha finding", "Please keep this");
    await refreshLegacyList();
    click("Save mark");
    settle("annotate", 45);
    expectDraft("", "");
  });

  it("does not clear a draft or enable undo on a different paper after late completion", () => {
    compose("Alpha finding", "First paper");
    click("Save mark");
    openPaper("Paper Two");
    compose("Delta method", "Second paper");
    settle("annotate", 46);
    expectDraft("Delta method", "Second paper");
    expect(button("Undo last saved mark").props.disabled).toBe(true);
  });

  it("invalidates the old draft snapshot on paper switch and return, even when text matches", () => {
    compose("Alpha finding", "Original note");
    click("Save mark");
    openPaper("Paper Two");
    openPaper("Paper One");
    compose("Alpha finding", "Original note");
    settle("annotate", 47);
    expectDraft("Alpha finding", "Original note");
  });
});

describe("Paper Desk highlight source styles", () => {
  it("warns about extreme rendering work and lets the user display every mark", () => {
    fixture.papers[0].abstract = "a".repeat(10000);
    fixture.marks = Array.from({ length: 3001 }, (_, i) => ({
      id: i + 1,
      paperId: 1,
      quote: "a",
      color: "green" as const,
      style: "highlight" as const,
      note: null,
    }));
    openPaper("Paper Two");
    openPaper("Paper One");
    expect(text(tree)).toContain("Mark display is paused");
    expect(nodes().filter(node => node.type === "mark")).toHaveLength(0);
    click("Show loaded marks (may slow this page)");
    expect(nodes().filter(node => node.type === "mark")).toHaveLength(1);
    expect(text(tree)).not.toContain("Mark display is paused");
  });

  it("uses distinct colors, leaves highlight-only undecorated and keeps underline combinations", () => {
    const upgraded = postcss.parse(
      readFileSync(
        new URL("../styles/studio-upgrade.css", import.meta.url),
        "utf8"
      )
    );
    const base = postcss.parse(
      readFileSync(new URL("../index.css", import.meta.url), "utf8")
    );
    const declarations = (root: postcss.Root, selector: string) => {
      const values: Record<string, string> = {};
      root.walkRules(selector, rule =>
        rule.walkDecls(decl => {
          values[decl.prop] = decl.value;
        })
      );
      return values;
    };
    const yellow = declarations(
      upgraded,
      ".sky-app .research-highlight.yellow"
    );
    const green = declarations(upgraded, ".sky-app .research-highlight.green");
    expect(yellow.background).toBeTruthy();
    expect(green.background).toBeTruthy();
    expect(yellow.background).not.toBe(green.background);
    expect(
      declarations(upgraded, ".sky-app .research-highlight")["text-decoration"]
    ).toBeUndefined();
    expect(
      declarations(
        upgraded,
        ".sky-app .research-highlight:not(.research-underline)"
      )["text-decoration-line"]
    ).toBe("none");
    expect(
      declarations(base, ".research-underline")["text-decoration-line"]
    ).toBe("underline");
  });

  it("emits distinct highlight classes and underline-only/combined classes for saved marks", () => {
    fixture.marks = [
      {
        id: 1,
        paperId: 1,
        quote: "Alpha finding",
        color: "yellow",
        style: "highlight",
        note: null,
      },
      {
        id: 2,
        paperId: 1,
        quote: "Beta method",
        color: "green",
        style: "highlight",
        note: null,
      },
      {
        id: 3,
        paperId: 1,
        quote: "finding",
        color: "green",
        style: "underline",
        note: null,
      },
      {
        id: 4,
        paperId: 1,
        quote: "Gamma",
        color: "green",
        style: "underline",
        note: null,
      },
    ];
    render();
    const marked = nodes().filter(
      node =>
        node.type === "mark" ||
        (node.type === "span" && node.props.className === "research-underline")
    );
    expect(
      marked.find(node => text(node.props.children) === "Alpha ")?.props
        .className
    ).toContain("yellow");
    expect(
      marked.find(node => text(node.props.children) === "finding")?.props
        .className
    ).toContain("yellow research-underline");
    expect(
      marked.find(node => text(node.props.children) === "Beta method")?.props
        .className
    ).toContain("green");
    expect(
      marked.find(node => text(node.props.children) === "Gamma")?.props
        .className
    ).toBe("research-underline");
  });
});

describe("Deployment storage denial recovery on the real Paper Desk", () => {
  it.each([
    [true, "STORAGE_LIMIT_REACHED"],
    [true, "WRITE_RATE_LIMITED"],
    [false, "STORAGE_LIMIT_REACHED"],
    [false, "WRITE_RATE_LIMITED"],
  ])(
    "retains a separate submitted snapshot and retires a definitive denial (safe=%s, %s)",
    (safe, code) => {
      fixture.retryReady = safe;
      render();
      compose("Alpha finding", "Submitted note to retain");
      click("Save mark");
      compose("Beta method", "Newer local draft");
      openPaper("Paper Two");
      settle(safe ? "annotateOnce" : "annotate", null, false, new Error(code));
      expectDraft("", "");
      openPaper("Paper One");
      expectDraft("Beta method", "Newer local draft");
      expect(text(tree)).toContain("Passage: Alpha finding");
      expect(text(tree)).toContain("Note: Submitted note to retain");
      expect(text(tree)).not.toContain("previous mark save was not confirmed");
      expect(button("Save mark").props.disabled).toBe(false);
      expectNavigationWarning(true);
      const before = fixture.sent.length;
      render();
      render();
      expect(fixture.sent).toHaveLength(before); // No capacity-triggered retry.
      click("Save mark");
      expect(fixture.sent.at(-1)?.input).toMatchObject({
        paperId: 1,
        quote: "Beta method",
        note: "Newer local draft",
      });
    }
  );

  it.each([
    "STORAGE_CHECK_UNAVAILABLE",
    "STORAGE_LIMIT_REACHED:driver detail",
    "connection dropped",
  ])("does not retire an ambiguous save identity for %s", code => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "Keep the retry identity");
    click("Save mark");
    const operationId = fixture.sent.at(-1)?.input.operationId;
    settle("annotateOnce", null, false, new Error(code));
    expect(text(tree)).toContain("previous mark save was not confirmed");
    expectDraft("Alpha finding", "Keep the retry identity");
    click("Retry previous mark");
    expect(fixture.sent.at(-1)?.input.operationId).toBe(operationId);
    expect(fixture.toasts.join(" ")).not.toContain("driver detail");
  });

  it.each([true, false])(
    "a definitive restore denial preserves details but does not block other removals (safe=%s)",
    safe => {
      fixture.retryReady = safe;
      render();
      prepareRemoval();
      fixture.marks = [
        {
          id: 10,
          paperId: 1,
          quote: "Beta method",
          color: "green",
          style: "underline",
          note: "other mark",
        },
      ];
      render();
      compose("Gamma", "Unrelated local draft");
      click("Undo removal");
      settle(
        safe ? "annotateOnce" : "annotate",
        null,
        false,
        new Error("STORAGE_LIMIT_REACHED")
      );
      expectDraft("Gamma", "Unrelated local draft");
      expect(text(tree)).toContain("Passage: Alpha finding");
      expect(text(tree)).toContain("Note: original");
      expect(text(tree)).not.toContain(
        "Undo removal of “Alpha finding” was not confirmed"
      );
      expect(field("Delete annotation: Beta method").props.disabled).toBe(
        false
      );
      expectNavigationWarning(true);
    }
  );

  it("invalidates the submitted paper's paginated marks after a late save, not the active observer", () => {
    fixture.retryReady = true;
    render();
    compose("Alpha finding", "First paper");
    click("Save mark");
    openPaper("Paper Two");
    fixture.refetch.mockClear();
    settle("annotateOnce", { status: "saved", id: 61 });
    expect(fixture.refetch).toHaveBeenCalledWith({ paperId: 1 });
    expect(fixture.refetch).not.toHaveBeenCalledWith({ paperId: 2 });
  });

  it("invalidates all loaded pages for the removed mark's exact paper after selection changes", () => {
    fixture.marks = [
      {
        id: 9,
        paperId: 1,
        quote: "Alpha finding",
        color: "yellow",
        style: "highlight",
        note: "retain for undo",
      },
    ];
    render();
    field("Delete annotation: Alpha finding").props.onClick();
    render();
    openPaper("Paper Two");
    fixture.refetch.mockClear();
    settle("delete", { status: "removed" });
    expect(fixture.refetch).toHaveBeenCalledWith({ paperId: 1 });
    expect(fixture.refetch).not.toHaveBeenCalledWith({ paperId: 2 });
    openPaper("Paper One");
    click("Undo removal");
    expect(fixture.sent.at(-1)?.input.note).toBe("retain for undo");
  });
});

it("explains that older marks are not loaded or highlighted and shows the accurate loaded count", () => {
  fixture.hasOlderMarks = true;
  fixture.marks = [
    {
      id: 1,
      paperId: 1,
      quote: "Alpha finding",
      color: "yellow",
      style: "highlight",
      note: null,
    },
  ];
  render();
  expect(text(tree)).toContain("1 saved marks loaded.");
  expect(text(tree)).toContain("Older marks are not yet loaded or highlighted");
  expect(nodes().filter(node => node.type === "mark")).toHaveLength(1);
  const control = nodes().find(
    node =>
      typeof node.type === "function" &&
      node.type.name === "HistoryPagination" &&
      node.props.noun === "marks"
  );
  expect(control?.props).toMatchObject({ count: 1, hasNextPage: true });
  expect(fixture.fetchAnnotations).not.toHaveBeenCalled();
});
