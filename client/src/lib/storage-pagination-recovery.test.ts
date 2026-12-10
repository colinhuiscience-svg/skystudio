import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import ComposerWorkspace from "../components/ComposerWorkspace";
import { storageErrorMessage } from "./storageErrors";

// Real component and DraftSession, with only hooks/time and local RPC fixtures intercepted.
const f = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effectCursor: 0,
  deps: [] as any[],
  effects: [] as (() => void)[],
  cleanups: [] as any[],
  writes: 0,
  save: vi.fn(),
  publish: vi.fn(),
  latest: null as any,
  dirty: vi.fn(),
  onDone: vi.fn(),
  saved: vi.fn(),
  toasts: [] as string[],
  outbound: vi.fn(),
  blob: null as Blob | null,
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: any) => {
      const i = f.cursor++;
      if (!(i in f.slots))
        f.slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        f.slots[i],
        (value: any) => {
          const next = typeof value === "function" ? value(f.slots[i]) : value;
          if (!Object.is(next, f.slots[i])) f.writes++;
          f.slots[i] = next;
        },
      ];
    },
    useRef: (initial: any) => {
      const i = f.cursor++;
      if (!(i in f.slots)) f.slots[i] = { current: initial };
      return f.slots[i];
    },
    useEffect: (effect: () => any, deps?: any[]) => {
      const i = f.effectCursor++;
      const previous = f.deps[i];
      if (
        !previous ||
        !deps ||
        deps.some((value, j) => !Object.is(value, previous[j]))
      ) {
        f.deps[i] = deps;
        f.effects.push(() => {
          f.cleanups[i]?.();
          f.cleanups[i] = effect();
        });
      }
    },
  };
});
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      articles: {
        revisions: { fetch: vi.fn(async () => (f.latest ? [f.latest] : [])) },
        byId: { fetch: vi.fn(async () => undefined) },
      },
    }),
    articles: {
      saveDraft: { useMutation: () => ({ mutateAsync: f.save }) },
      publish: { useMutation: () => ({ mutateAsync: f.publish }) },
      revisions: {
        useQuery: () => ({ data: [], refetch: vi.fn(), isError: false }),
      },
    },
  },
}));
let tree: any;
function render() {
  for (let cycle = 0; cycle < 10; cycle++) {
    f.cursor = 0;
    f.effectCursor = 0;
    f.effects = [];
    f.writes = 0;
    tree = ComposerWorkspace({
      user: { id: 1, focus: "Astronomy", coins: 3, focusValidated: true },
      setView: vi.fn(),
      showToast: text => f.toasts.push(text),
      onDone: f.onDone,
      onDraftSaved: f.saved,
      onDirtyChange: f.dirty,
    });
    f.effects.forEach(effect => effect());
    if (!f.writes) return;
  }
  throw new Error("HOOK_EFFECTS_DID_NOT_SETTLE");
}
function nodes(value?: any): any[] {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.flatMap(child => nodes(child));
  if (!React.isValidElement(value)) return [];
  return [value, ...nodes((value.props as any).children)];
}
function text(value?: any): string {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.map(child => text(child)).join("");
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  return React.isValidElement(value) ? text((value.props as any).children) : "";
}
function field(id: string) {
  const result = nodes().find(node => node.props.id === id);
  if (!result) throw new Error(`MISSING_FIELD:${id}`);
  return result;
}
function change(id: string, value: string) {
  field(id).props.onChange({ target: { value } });
  render();
}
function click(label: string) {
  const result = nodes().find(
    node => node.type === "button" && text(node.props.children).includes(label)
  );
  if (!result) throw new Error(`MISSING_BUTTON:${label}`);
  expect(result.props.disabled).not.toBeTruthy();
  result.props.onClick();
  render();
}
async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
  render();
}
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  render();
  await flush();
}
beforeEach(() => {
  f.slots = [];
  f.deps = [];
  f.effects = [];
  f.cleanups = [];
  f.latest = null;
  f.toasts = [];
  f.blob = null;
  f.dirty.mockReset();
  f.onDone.mockReset();
  f.saved.mockReset();
  f.save.mockReset();
  f.publish.mockReset();
  f.outbound.mockReset();
  f.outbound.mockImplementation(() => {
    throw new Error("OUTBOUND_SERVICES_FORBIDDEN");
  });
  f.save.mockImplementation(async (input: any) => {
    f.latest = { ...input, id: 9, tags: JSON.stringify(input.tags) };
    return 7;
  });
  f.publish.mockResolvedValue({ articleId: 7, coins: 2 });
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", f.outbound);
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    confirm: vi.fn(() => true),
  });
  vi.stubGlobal("document", { createElement: () => ({ click: vi.fn() }) });
  vi.spyOn(URL, "createObjectURL").mockImplementation(blob => {
    f.blob = blob as Blob;
    return "blob:local-fixture";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  render();
  change("article-title", "My question");
  change("article-body", "My unsaved evidence");
});
afterEach(() => {
  f.cleanups.forEach(cleanup => cleanup?.());
  expect(f.outbound).not.toHaveBeenCalled();
  expect(process.env.DATABASE_URL).toBe("");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Composer capacity denial and deliberate recovery", () => {
  it.each([
    "STORAGE_LIMIT_REACHED",
    "WRITE_RATE_LIMITED",
    "STORAGE_CHECK_UNAVAILABLE",
  ])(
    "pauses autosave after %s, even as the user edits, and keeps an exportable draft",
    async code => {
      f.save.mockRejectedValueOnce(new Error(code));
      await advance(3500);
      expect(f.save).toHaveBeenCalledTimes(1);
      expect(text()).toContain(storageErrorMessage(code)!);
      expect(text()).toContain("Autosave paused");
      change("article-body", "Newer evidence after denial");
      await advance(60_000);
      expect(f.save).toHaveBeenCalledTimes(1);
      expect(field("article-body").props.value).toBe(
        "Newer evidence after denial"
      );
      expect(f.dirty).toHaveBeenLastCalledWith(true);
      expect(f.publish).not.toHaveBeenCalled();
      click("Download copy");
      expect(await f.blob!.text()).toContain("Newer evidence after denial");
      click("Retry saving draft");
      await flush();
      expect(f.save).toHaveBeenCalledTimes(2);
      expect(f.save.mock.calls[1][0].body).toBe("Newer evidence after denial");
      expect(f.save.mock.calls[1][0].clientDraftId).toBe(
        f.save.mock.calls[0][0].clientDraftId
      );
      expect(text()).not.toContain("Autosave paused");
      expect(f.dirty).toHaveBeenLastCalledWith(false);
    }
  );

  it("an explicit retry denied again does not re-arm autosave or erase work", async () => {
    f.save.mockRejectedValue(new Error("WRITE_RATE_LIMITED"));
    await advance(3500);
    click("Retry saving draft");
    await flush();
    change("article-body", "Still retained after a deliberate retry");
    await advance(30_000);
    expect(f.save).toHaveBeenCalledTimes(2);
    expect(field("article-body").props.value).toBe(
      "Still retained after a deliberate retry"
    );
    expect(text()).toContain("Autosave paused");
    expect(f.saved).not.toHaveBeenCalled();
  });

  it("keeps ambiguous failure behavior manual or edit-driven, without repeatedly saving the same failed snapshot", async () => {
    f.save.mockRejectedValueOnce(new Error("transport lost response"));
    await advance(3500);
    expect(text()).toContain("Save failed");
    expect(text()).not.toContain("Autosave paused");
    await advance(30_000);
    expect(f.save).toHaveBeenCalledTimes(1);
    change("article-body", "Deliberately edited new evidence");
    await advance(3500);
    expect(f.save).toHaveBeenCalledTimes(2);
    expect(f.dirty).toHaveBeenLastCalledWith(false);
  });

  it("a late save never marks newer editor content saved or replaces it", async () => {
    let resolve!: (id: number) => void;
    f.save.mockImplementationOnce(input => {
      f.latest = { ...input, id: 9, tags: JSON.stringify(input.tags) };
      return new Promise<number>(done => {
        resolve = done;
      });
    });
    await advance(3500);
    change("article-body", "Edited while the old save is pending");
    await advance(8000);
    expect(f.save).toHaveBeenCalledTimes(1);
    resolve(7);
    await flush();
    expect(field("article-body").props.value).toBe(
      "Edited while the old save is pending"
    );
    expect(f.dirty).toHaveBeenLastCalledWith(true);
    await advance(3500);
    expect(f.save).toHaveBeenCalledTimes(2);
    expect(f.save.mock.calls[1][0].body).toBe(
      "Edited while the old save is pending"
    );
  });

  it("a final-save quota denial cannot invoke publication or clear the work", async () => {
    f.save.mockRejectedValueOnce(new Error("STORAGE_LIMIT_REACHED"));
    click("Publish · 1 coin");
    await flush();
    expect(f.publish).not.toHaveBeenCalled();
    expect(f.onDone).not.toHaveBeenCalled();
    expect(field("article-body").props.value).toBe("My unsaved evidence");
    expect(text()).toContain("Autosave paused");
    await advance(30_000);
    expect(f.save).toHaveBeenCalledTimes(1);
  });
});
