import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { storageErrorMessage } from "./storageErrors";
import { SKY_LIMITS } from "../../../shared/validation";
import {
  DraftSession,
  hasDraftError,
  type DraftInput,
  type DraftRevision,
  type DraftRevisionTracking,
} from "./draftSession";

type ComposerProps = {
  user: { id: number; focus: string; coins: number };
  draft: Omit<DraftInput, "tags"> & {
    id: number;
    abstract: string;
    clientDraftId: string;
    tags: string;
  };
  setView: () => void;
  showToast: () => void;
  onDone: () => void;
};
const input: DraftInput = {
  title: "Local evidence",
  abstract: "",
  body: "Author's local text",
  focus: "Astronomy",
  tags: [],
};
const row = (id: number, body = input.body): DraftRevision => ({
  ...input,
  id,
  body,
  tags: "[]",
});
function realComposerTracking(rows: DraftRevision[]) {
  let created: DraftSession | undefined,
    tracking: DraftRevisionTracking | undefined;
  const persist = vi.fn(async () => 7);
  const publish = vi.fn(async () => ({ articleId: 7, coins: 2 }));
  const fetchRevisions = vi.fn(async () => rows);
  class CapturedSession extends DraftSession {
    constructor(...args: ConstructorParameters<typeof DraftSession>) {
      super(...args);
      created = this;
      tracking = args[4];
    }
  }
  const react = {
    useState<T>(value: T) {
      return [value, vi.fn()] as const;
    },
    useRef<T>(value: T) {
      return { current: value };
    },
    useEffect: vi.fn(), // No timers, browser events or UI side effects.
  };
  const jsx = {
    jsx: vi.fn(() => null),
    jsxs: vi.fn(() => null),
    Fragment: "fragment",
  };
  const trpc = {
    articles: {
      saveDraft: { useMutation: () => ({ mutateAsync: persist }) },
      publish: { useMutation: () => ({ mutateAsync: publish }) },
      revisions: { useQuery: () => ({ data: [], isError: false }) },
    },
    useUtils: () => ({
      articles: {
        revisions: { fetch: fetchRevisions },
        byId: { fetch: vi.fn(async () => undefined) },
      },
    }),
  };
  const dependencies: Record<string, unknown> = {
    react,
    "react/jsx-runtime": jsx,
    "lucide-react": {
      ArrowUpRight: "icon",
      Coins: "icon",
      Download: "icon",
      Send: "icon",
    },
    "@/lib/storageErrors": { storageErrorMessage },
    "@/lib/trpc": { trpc },
    "@/lib/draftSession": { DraftSession: CapturedSession, hasDraftError },
    "@shared/validation": { SKY_LIMITS },
  };
  const source = readFileSync(
    new URL("../components/ComposerWorkspace.tsx", import.meta.url),
    "utf8"
  );
  const js = ts.transpileModule(source, {
    fileName: "ComposerWorkspace.tsx",
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: { default?: (props: ComposerProps) => unknown } = {};
  runInNewContext(js, {
    exports,
    require(name: string) {
      if (!(name in dependencies))
        throw new Error(`UNMOCKED_COMPOSER_DEPENDENCY:${name}`);
      return dependencies[name];
    },
    console,
    Date,
    Error,
    JSON,
    Promise,
    fetch() {
      throw new Error("FORBIDDEN_TEST_NETWORK");
    },
  });
  if (!exports.default) throw new Error("COMPOSER_NOT_LOADED");
  exports.default({
    user: { id: 1, focus: "Astronomy", coins: 3 },
    draft: {
      ...input,
      id: 7,
      abstract: "",
      clientDraftId: "11111111-1111-4111-8111-111111111111",
      tags: "[]",
    },
    setView: vi.fn(),
    showToast: vi.fn(),
    onDone: vi.fn(),
  });
  if (!created || !tracking) throw new Error("COMPOSER_SESSION_NOT_CAPTURED");
  return { created, tracking, persist, publish, fetchRevisions };
}

describe("Composer authoritative publication baseline ordering", () => {
  it("takes the first authoritative timestamp/id-ordered revision even when a historical row has the maximum ID", async () => {
    const rows = [row(9), row(8), row(90, "Older timestamp despite larger ID")];
    const fixture = realComposerTracking(rows);
    await expect(fixture.tracking.readLatest(7)).resolves.toBe(rows[0]);
    expect(fixture.fetchRevisions).toHaveBeenCalledWith(
      { id: 7 },
      { staleTime: 0 }
    );
  });
  it("preserves no-revision null instead of inventing a revision token", async () => {
    const fixture = realComposerTracking([]);
    await expect(fixture.tracking.readLatest(7)).resolves.toBeNull();
  });
  it("lets the real DraftSession acquire a matching first-row baseline rather than conflicting with an older max-ID row", async () => {
    const fixture = realComposerTracking([
      row(9),
      row(90, "Historical stale text"),
    ]);
    await expect(fixture.created.save(input)).resolves.toBe(7);
    expect(fixture.persist).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevisionId: 9, body: input.body })
    );
    expect(fixture.created.expectedRevisionId).toBe(9);
  });
  it("does not adopt the first row if its content belongs to another editor, even when an older row matches locally", async () => {
    const fixture = realComposerTracking([
      row(9, "B's current newer text"),
      row(90),
    ]);
    await expect(fixture.created.save(input)).rejects.toThrow("DRAFT_CONFLICT");
    expect(fixture.persist).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.created.expectedRevisionId).toBeUndefined();
  });
  it("publishes a matching ordered baseline with its actual acquired revision guard", async () => {
    const fixture = realComposerTracking([
      row(9),
      row(90, "Historical stale text"),
    ]);
    await expect(fixture.created.publish(input)).resolves.toEqual({
      articleId: 7,
      coins: 2,
    });
    expect(fixture.publish).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevisionId: 9, body: input.body })
    );
  });
});
