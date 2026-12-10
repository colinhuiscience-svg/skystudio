import { clearStorageTestEnvironment } from "./storage-budget-compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DraftInput,
  DraftRevision,
  PersistedDraftInput,
  PublishResult,
} from "../client/src/lib/draftSession";

// Load the complete actual staging DB source, replacing only its imports and
// connection acquisition. Unknown mock SQL operations fail closed; no driver,
// provider, browser or application entrypoint is loaded.
type Scalar = string | number | boolean | null | undefined | Date;
type Row = Record<string, Scalar>;
type Column = { table: string; key: string };
type Expression = { op: string; args: unknown[]; strings?: readonly string[] };
type Table = { $name: string } & Record<string, Column>;
type SelectQuery = PromiseLike<Row[]> & {
  from: (table: Table) => SelectQuery;
  where: (condition: unknown) => SelectQuery;
  limit: (limit: number) => SelectQuery;
  offset: (offset: number) => SelectQuery;
  orderBy: (...order: Expression[]) => SelectQuery;
  for: (mode: string) => SelectQuery;
};
type WriteResult = [{ affectedRows: number; insertId?: number }];
type MemoryDb = {
  select: (spec?: Record<string, Column>) => SelectQuery;
  update: (table: Table) => {
    set: (updates: Record<string, Scalar | Expression>) => {
      where: (condition: unknown) => Promise<WriteResult>;
    };
  };
  insert: (table: Table) => { values: (input: Row) => Promise<WriteResult> };
  transaction: <T>(work: (tx: MemoryDb) => Promise<T>) => Promise<T>;
};
type Operation = {
  kind: "lock" | "select" | "update" | "insert";
  table: string;
  order?: string[];
  locked?: boolean;
};
type DbInput = DraftInput & {
  id?: number;
  clientDraftId?: string;
  expectedRevisionId?: number | null;
};
type SourceDb = {
  __setDb: (value: unknown) => void;
  saveDraft: (userId: number, input: DbInput) => Promise<number>;
  publishArticle: (userId: number, input: DbInput) => Promise<PublishResult>;
  listArticleRevisions: (
    userId: number,
    id: number
  ) => Promise<DraftRevision[]>;
};
const seam = vi.hoisted(() => ({
  source: null as SourceDb | null,
  rows: {} as Record<string, Row[]>,
  operations: [] as Operation[],
  publishInputs: [] as DbInput[],
  tail: Promise.resolve(),
  failingInsert: null as string | null,
  events: vi.fn(),
}));

vi.mock("./db", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const { stripTypeScriptTypes } = await import("node:module");
  const { createHash, randomUUID } = await import("node:crypto");
  const { storageBudgetGlobals, withStorageBudgetQueries } =
    await import("./storage-budget-compat");
  const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
  const names = [
    ...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
  ].map(match => match[1]);
  const importedTables =
    /import \{([^}]*?)\} from "\.\.\/drizzle\/schema";/.exec(source)?.[1];
  if (!importedTables) throw new Error("DB_SCHEMA_IMPORT_MISSING");
  const schemaNames = importedTables
    .split(",")
    .map(name => name.trim())
    .filter(name => /^[A-Za-z]\w*$/.test(name) && name !== "InsertUser");
  if (schemaNames[0] !== "articles") throw new Error("DB_SCHEMA_PARSE_FAILED");
  const schema = Object.fromEntries(
    schemaNames.map(name => [
      name,
      new Proxy(
        { $name: name },
        {
          get(target, key: string) {
            return key === "$name" ? target.$name : { table: name, key };
          },
        }
      ),
    ])
  );
  const isColumn = (item: unknown): item is Column =>
    Boolean(
      item && typeof item === "object" && "table" in item && "key" in item
    );
  const isExpression = (item: unknown): item is Expression =>
    Boolean(item && typeof item === "object" && "op" in item && "args" in item);
  const value = (item: unknown, context: Record<string, Row>): unknown =>
    isColumn(item) ? context[item.table]?.[item.key] : item;
  const predicate = (item: unknown, context: Record<string, Row>): boolean => {
    if (item === undefined) return true;
    if (!isExpression(item)) throw new Error("UNSUPPORTED_TEST_PREDICATE");
    const [a, b] = item.args;
    switch (item.op) {
      case "eq":
        return value(a, context) === value(b, context);
      case "gte":
        return Number(value(a, context)) >= Number(value(b, context));
      case "and":
        return item.args.every(arg => predicate(arg, context));
      case "or":
        return item.args.some(arg => predicate(arg, context));
      case "isNull":
        return value(a, context) == null;
      default:
        throw new Error(`UNSUPPORTED_TEST_PREDICATE:${item.op}`);
    }
  };
  const expression = (op: string, ...args: unknown[]): Expression => ({
    op,
    args,
  });
  const sql = (
    strings: TemplateStringsArray,
    ...args: unknown[]
  ): Expression => ({ op: "sql", strings: [...strings], args });
  (sql as any).join = (args: unknown[]) => expression("join", ...args);
  const numeric = (input: unknown): number =>
    input instanceof Date ? input.getTime() : Number(input);
  const memoryDb: MemoryDb = {
    select(spec?: Record<string, Column>) {
      let table: Table,
        condition: unknown,
        limit: number | undefined,
        offset = 0,
        order: Expression[] = [],
        locked = false;
      const query: SelectQuery = {
        from(input: Table) {
          table = input;
          return query;
        },
        where(input: unknown) {
          condition = input;
          return query;
        },
        limit(input: number) {
          limit = input;
          return query;
        },
        offset(input: number) {
          offset = input;
          return query;
        },
        orderBy(...input: Expression[]) {
          order = input;
          return query;
        },
        for(mode: string) {
          if (mode !== "update") throw new Error("UNSUPPORTED_TEST_LOCK");
          locked = true;
          seam.operations.push({ kind: "lock", table: table.$name });
          return query;
        },
        then<TResult1 = Row[], TResult2 = never>(
          resolve?: ((rows: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          reject?:
            ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ): Promise<TResult1 | TResult2> {
          try {
            const matching = (seam.rows[table.$name] || []).filter(row =>
              predicate(condition, { [table.$name]: row })
            );
            matching.sort((a, b) => {
              for (const term of order) {
                if (term.op !== "desc" || !isColumn(term.args[0]))
                  throw new Error("UNSUPPORTED_TEST_ORDER");
                const key = term.args[0].key,
                  left = numeric(a[key]),
                  right = numeric(b[key]);
                if (left !== right) return right - left;
              }
              return 0;
            });
            seam.operations.push({
              kind: "select",
              table: table.$name,
              locked,
              order: order.map(term => {
                if (!isColumn(term.args[0]))
                  throw new Error("UNSUPPORTED_TEST_ORDER");
                return `${term.args[0].key} DESC`;
              }),
            });
            const result = matching
              .slice(offset, limit === undefined ? undefined : offset + limit)
              .map(row =>
                spec
                  ? (Object.fromEntries(
                      Object.entries(spec).map(([key, column]) => [
                        key,
                        value(column, { [table.$name]: row }),
                      ])
                    ) as Row)
                  : { ...row }
              );
            return Promise.resolve(result).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        },
      };
      return query;
    },
    update(table: Table) {
      return {
        set(updates: Record<string, Scalar | Expression>) {
          return {
            async where(condition: unknown) {
              seam.operations.push({ kind: "update", table: table.$name });
              let count = 0;
              for (const row of seam.rows[table.$name] || []) {
                if (!predicate(condition, { [table.$name]: row })) continue;
                for (const [key, input] of Object.entries(updates)) {
                  if (!isExpression(input)) row[key] = input;
                  else if (
                    input.op === "sql" &&
                    input.strings?.join("").trim() === "- 1"
                  )
                    row[key] =
                      Number(value(input.args[0], { [table.$name]: row })) - 1;
                  else throw new Error("UNSUPPORTED_TEST_UPDATE");
                }
                count++;
              }
              return [{ affectedRows: count }];
            },
          };
        },
      };
    },
    insert(table: Table) {
      return {
        async values(input: Row) {
          seam.operations.push({ kind: "insert", table: table.$name });
          if (seam.failingInsert === table.$name)
            throw new Error("SYNTHETIC_INSERT_FAILURE");
          const rows = (seam.rows[table.$name] ||= []);
          const id = Math.max(0, ...rows.map(row => Number(row.id))) + 1;
          rows.push({
            id,
            createdAt: new Date("2026-12-08T00:00:00Z"),
            ...input,
          });
          return [{ insertId: id, affectedRows: 1 }];
        },
      };
    },
    async transaction<T>(work: (tx: MemoryDb) => Promise<T>): Promise<T> {
      const previous = seam.tail;
      let release!: () => void;
      seam.tail = new Promise<void>(resolve => {
        release = resolve;
      });
      await previous;
      const snapshot = structuredClone(seam.rows);
      try {
        return await work(memoryDb);
      } catch (error) {
        seam.rows = snapshot;
        throw error;
      } finally {
        release();
      }
    },
  };
  const js = stripTypeScriptTypes(
    source.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, ""),
    { mode: "transform" }
  );
  const forbidden = () => {
    throw new Error("FORBIDDEN_TEST_DEPENDENCY");
  };
  const storageGlobals = {
    console,
    Date,
    Error,
    Map,
    Set,
    Promise,
    structuredClone,
    Buffer,
    URL,
    Number,
    Math,
    JSON,
    process: { env: { DATABASE_URL: "" } },
    createHash,
    randomUUID,
    ENV: {},
    ...schema,
    sql,
    ...Object.fromEntries(
      [
        "eq",
        "and",
        "or",
        "gte",
        "gt",
        "isNull",
        "desc",
        "inArray",
        "notInArray",
        "like",
      ].map(op => [op, (...args: unknown[]) => expression(op, ...args)])
    ),
    drizzle: forbidden,
    createPool: forbidden,
    fetch: forbidden,
  };
  seam.source = runInNewContext(
    `${js}\n({${names.join(",")}, __setDb: value => { _db = value; }})`,
    {
      ...storageGlobals,
      ...storageBudgetGlobals(storageGlobals),
    }
  ) as SourceDb;
  seam.source.__setDb(
    withStorageBudgetQueries(
      memoryDb,
      () => seam.rows,
      () => seam.operations
    )
  );
  // Router read/metrics dependencies are independently mocked. Mutation and
  // revision-list implementations are the actual, unmodified staging functions.
  return {
    ...seam.source,
    saveDraft: seam.source.saveDraft,
    listArticleRevisions: seam.source.listArticleRevisions,
    publishArticle: (userId: number, input: DbInput) => {
      seam.publishInputs.push({ ...input, tags: [...input.tags] });
      return seam.source!.publishArticle(userId, input);
    },
    getUserById: async (id: number) => ({
      ...seam.rows.users.find(row => row.id === id),
    }),
    getArticleById: async (id: number, viewerId: number) => {
      const row = seam.rows.articles.find(
        row =>
          row.id === id &&
          row.authorId === viewerId &&
          row.status === "published"
      );
      return row ? { ...row } : undefined;
    },
    recordEvent: seam.events,
  };
});
vi.mock("./_core/cookies", () => ({ getSessionCookieOptions: vi.fn() }));
vi.mock("./ai", () => ({
  conciergeReply: vi.fn(),
  evaluateFocus: vi.fn(),
  reviewFeedback: vi.fn(),
}));
vi.mock("./stripe", () => ({
  createBillingPortalSession: vi.fn(),
  createCheckoutSession: vi.fn(),
  PRODUCTS: {},
}));
vi.mock("./emailAuth", () => ({
  loginWithEmail: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  resendVerificationEmail: vi.fn(),
  signupWithEmail: vi.fn(),
  verifyEmail: vi.fn(),
}));
vi.mock("./research", () => ({ searchResearch: vi.fn() }));
vi.mock("./beta", () => ({
  enforceOwnerThrottle: vi.fn(),
  getOwnerAnalytics: vi.fn(),
  getPhase: vi.fn(),
  isOwnerCode: vi.fn(),
  isOwnerRequest: vi.fn(),
  redeemBetaCode: vi.fn(),
  setPhase: vi.fn(),
  signOwnerSession: vi.fn(),
  clearOwnerSession: vi.fn(),
}));
vi.mock("./betaModeration", () => ({
  setArticleVisibility: vi.fn(),
  triageBetaBlocker: vi.fn(),
}));
vi.mock("./trustedOrigins", () => ({ isTrustedOrigin: vi.fn() }));
vi.mock("./_core/systemRouter", async () => {
  const { router } = await import("./_core/trpc");
  return { systemRouter: router({}) };
});

import { appRouter } from "./routers";
import { publicErrorMessage } from "./_core/trpc";
import { DraftSession } from "../client/src/lib/draftSession";
import { TRPCError } from "@trpc/server";

const key = "11111111-1111-4111-8111-111111111111";
const input = {
  title: "Saved research",
  abstract: "",
  body: "A final local research",
  focus: "Astronomy",
  tags: ["evidence"],
};
const db = () => {
  if (!seam.source) throw new Error("DB_NOT_LOADED");
  return seam.source;
};
const caller = (id = 1) =>
  appRouter.createCaller({
    user: { ...seam.rows.users.find(row => row.id === id) },
    req: {},
    res: {},
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
const reads = async (id: number) =>
  (await caller().articles.revisions({ id }))[0] ?? null;
const writes = () =>
  seam.operations.filter(
    operation => operation.kind === "insert" || operation.kind === "update"
  );
const session = (
  publisher: (draft: PersistedDraftInput) => Promise<PublishResult> = draft =>
    caller().articles.publish(draft),
  baseline: DraftInput = input,
  expectedRevisionId?: number | null
) =>
  new DraftSession(
    draft => caller().articles.saveDraft(draft),
    publisher,
    7,
    key,
    {
      baseline,
      expectedRevisionId,
      readLatest: reads,
      isPublished: async () => seam.rows.articles[0].status === "published",
    }
  );
const current = () => seam.rows.articles[0];
const before = () => structuredClone(seam.rows);
const expectNoWrite = (saved: Record<string, Row[]>) => {
  expect(writes()).toEqual([]);
  expect(seam.rows).toEqual(saved);
};
beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  expect(process.env.DATABASE_URL).toBe("");
  seam.rows = {
    users: [
      { id: 1, email: "offline@example.invalid", coins: 3, focus: "Astronomy" },
      { id: 2, email: "other@example.invalid", coins: 3, focus: "Astronomy" },
    ],
    articles: [
      {
        id: 7,
        authorId: 1,
        clientDraftId: key,
        status: "draft",
        ...input,
        abstract: null,
        tags: JSON.stringify(input.tags),
      },
    ],
    articleRevisions: [],
    coinTransactions: [],
  };
  seam.operations = [];
  seam.publishInputs = [];
  seam.failingInsert = null;
  seam.tail = Promise.resolve();
  seam.events.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("FORBIDDEN_TEST_NETWORK");
    })
  );
});
afterEach(() => {
  expect(process.env.DRIZZLE_DATABASE_URL).toBe("");
  expect(fetch).not.toHaveBeenCalled();
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function seedRevision() {
  const first = { ...input, body: "Initial research before A's last save" };
  await caller().articles.saveDraft({
    ...first,
    id: 7,
    clientDraftId: key,
    expectedRevisionId: null,
  });
  return (await reads(7))!.id;
}

describe("publication CAS final-save/read/publish bridge", () => {
  it("rejects A after B saves between A's final matching read and actual publish, retaining both local snapshots", async () => {
    await seedRevision();
    let acquired!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => {
      acquired = resolve;
    });
    const resume = new Promise<void>(resolve => {
      release = resolve;
    });
    const a = session(
      async draft => {
        acquired();
        await resume;
        return caller().articles.publish(draft);
      },
      { ...input, body: "Initial research before A's last save" }
    );
    const pending = a.publish(input);
    await ready;
    const aLocal = a.persistedDraft!;
    const revisionA = a.expectedRevisionId;
    const b = session(undefined, input, revisionA);
    const bText = {
      ...input,
      body: "B's newer private research",
      tags: ["B evidence"],
    };
    await expect(b.save(bText)).resolves.toBe(7);
    const bLocal = b.persistedDraft!;
    const stateBeforePublish = before();
    seam.operations = [];
    release();
    await expect(pending).rejects.toMatchObject({
      code: "CONFLICT",
      message: "DRAFT_CONFLICT",
    });
    expectNoWrite(stateBeforePublish);
    expect(current().body).toBe(bText.body);
    expect(current().status).toBe("draft");
    expect(a.persistedDraft).toEqual(aLocal);
    expect(b.persistedDraft).toEqual(bLocal);
    expect(a.expectedRevisionId).toBe(revisionA);
    expect(b.expectedRevisionId).not.toBe(revisionA);
    expect(a.needsPublishConfirmation).toBe(false);
    expect(seam.publishInputs[0].expectedRevisionId).toBe(revisionA);
    expect(seam.events).toHaveBeenCalledTimes(3); // seed, A, B saves only
  });
  it("passes the acquired token from a normal tracked session through the actual router", async () => {
    const a = session();
    const changed = { ...input, body: "A's changed final content" };
    await expect(a.publish(changed)).resolves.toEqual({
      articleId: 7,
      coins: 2,
    });
    expect(seam.publishInputs[0].expectedRevisionId).toBe(1);
    expect(current().body).toBe(changed.body);
    expect(seam.rows.coinTransactions).toHaveLength(1);
  });
  it("clears only definitive conflict confirmation, retaining stale local content and not adopting B", async () => {
    await seedRevision();
    const a = session(
      async draft => {
        await caller().articles.saveDraft({
          ...input,
          body: "B intervenes",
          id: 7,
          clientDraftId: key,
          expectedRevisionId: draft.expectedRevisionId,
        });
        return caller().articles.publish(draft);
      },
      { ...input, body: "Initial research before A's last save" }
    );
    await expect(a.publish(input)).rejects.toThrow("DRAFT_CONFLICT");
    expect(a.needsPublishConfirmation).toBe(false);
    const local = a.persistedDraft;
    await expect(
      a.save({ ...input, body: "A's still-local revision" })
    ).rejects.toThrow("DRAFT_CONFLICT");
    expect(a.persistedDraft).toEqual(local);
    expect(current().body).toBe("B intervenes");
  });
});

describe("locked publication revision and compatibility contracts", () => {
  it("rejects an explicit stale router token before the first debit/write, after acquiring user/article locks", async () => {
    const latest = await seedRevision();
    const saved = before();
    seam.operations = [];
    const error = await caller()
      .articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: latest + 1,
      })
      .catch(error => error as unknown);
    expect(error).toBeInstanceOf(TRPCError);
    expect(error).toMatchObject({
      code: "CONFLICT",
      message: "DRAFT_CONFLICT",
    });
    expect(publicErrorMessage(error as TRPCError)).toBe("DRAFT_CONFLICT");
    expectNoWrite(saved);
    const revisionIndex = seam.operations.findIndex(
      operation =>
        operation.kind === "select" && operation.table === "articleRevisions"
    );
    expect(revisionIndex).toBeGreaterThan(0);
    expect(
      seam.operations
        .slice(0, revisionIndex)
        .filter(
          operation =>
            operation.kind === "lock" && !(operation as any).storageBudget
        )
        .map(operation => operation.table)
    ).toEqual(["users", "articles", "articles", "articleRevisions"]);
    expect(seam.operations[revisionIndex].order).toEqual([
      "createdAt DESC",
      "id DESC",
    ]);
    expect(seam.events).toHaveBeenCalledTimes(1);
  });
  it.each(["id", "key"] as const)(
    "treats explicit null as no prior revision, not a missing guard (%s)",
    async mode => {
      await seedRevision();
      const saved = before();
      seam.operations = [];
      await expect(
        caller().articles.publish({
          ...input,
          id: mode === "id" ? 7 : undefined,
          clientDraftId: key,
          expectedRevisionId: null,
        })
      ).rejects.toMatchObject({ code: "CONFLICT", message: "DRAFT_CONFLICT" });
      expectNoWrite(saved);
    }
  );
  it("allows explicit null when the locked draft genuinely has no revision", async () => {
    await expect(
      caller().articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: null,
      })
    ).resolves.toEqual({ articleId: 7, coins: 2 });
  });
  it("preserves absent-token legacy publication without pretending it is guarded", async () => {
    await seedRevision();
    seam.operations = [];
    await expect(
      caller().articles.publish({ ...input, id: 7, clientDraftId: key })
    ).resolves.toEqual({ articleId: 7, coins: 2 });
    expect(seam.publishInputs[0]).not.toHaveProperty("expectedRevisionId");
    expect(
      seam.operations.filter(
        operation =>
          operation.kind === "select" && operation.table === "articleRevisions"
      )
    ).toHaveLength(0);
  });
  it("preserves legacy sessions' absent-token shape", async () => {
    const a = new DraftSession(
      draft => caller().articles.saveDraft(draft),
      draft => caller().articles.publish(draft),
      7,
      key
    );
    await expect(a.publish(input)).resolves.toEqual({ articleId: 7, coins: 2 });
    expect(seam.publishInputs[0]).not.toHaveProperty("expectedRevisionId");
  });
  it.each(["id", "key"] as const)(
    "acknowledges already-published owned content ahead of outdated token/coins/focus (%s)",
    async mode => {
      await caller().articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: null,
      });
      seam.rows.users[0].coins = 0;
      seam.rows.users[0].focus = null;
      const saved = before();
      seam.operations = [];
      await expect(
        caller().articles.publish({
          ...input,
          body: "Must not replace published content",
          id: mode === "id" ? 7 : undefined,
          clientDraftId: key,
          expectedRevisionId: 12345,
        })
      ).resolves.toEqual({ articleId: 7, coins: 0 });
      expectNoWrite(saved);
      expect(
        seam.operations.some(
          operation => operation.table === "articleRevisions"
        )
      ).toBe(false);
    }
  );
  it("preserves the lost-ack pinned publication token across retries, despite B-like later local input", async () => {
    let lose = true;
    const a = session(async draft => {
      const result = await caller().articles.publish(draft);
      if (lose) {
        lose = false;
        throw new Error("Synthetic lost acknowledgement");
      }
      return result;
    });
    await expect(
      a.publish({ ...input, body: "Approved snapshot" })
    ).rejects.toThrow("Synthetic lost acknowledgement");
    const approved = seam.publishInputs[0];
    expect(a.needsPublishConfirmation).toBe(true);
    seam.rows.users[0].coins = 0;
    seam.rows.users[0].focus = null;
    await expect(
      a.publish({ ...input, body: "Unapproved later local edit" })
    ).resolves.toEqual({ articleId: 7, coins: 0 });
    expect(seam.publishInputs[1]).toEqual(approved);
    expect(current().body).toBe("Approved snapshot");
    expect(seam.rows.coinTransactions).toHaveLength(1);
  });
  it("never acknowledges a foreign published identity", async () => {
    current().status = "published";
    const saved = before();
    seam.operations = [];
    await expect(
      caller(2).articles.publish({ ...input, id: 7, expectedRevisionId: null })
    ).rejects.toThrow("ARTICLE_NOT_FOUND");
    expectNoWrite(saved);
  });
  it("rejects an invalid direct-helper token without debit/write", async () => {
    const saved = before();
    seam.operations = [];
    await expect(
      db().publishArticle(1, {
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: -1,
      })
    ).rejects.toThrow("DRAFT_REVISION_INVALID");
    expectNoWrite(saved);
  });
  it("does not charge insufficient coins for a stale direct-helper snapshot", async () => {
    await seedRevision();
    seam.rows.users[0].coins = 0;
    seam.rows.users[0].focus = null;
    const saved = before();
    seam.operations = [];
    await expect(
      db().publishArticle(1, {
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: null,
      })
    ).rejects.toThrow("DRAFT_CONFLICT");
    expectNoWrite(saved);
  });
  it("retains numeric identical-content stale save acknowledgements without extra revisions", async () => {
    const token = await seedRevision();
    const changed = {
      ...input,
      id: 7,
      clientDraftId: key,
      expectedRevisionId: token,
    };
    await expect(caller().articles.saveDraft(changed)).resolves.toBe(7);
    const saved = before();
    seam.operations = [];
    await expect(caller().articles.saveDraft(changed)).resolves.toBe(7);
    expectNoWrite(saved);
  });
  it("requires CAS even if stale publication text happens to equal current saved content", async () => {
    const token = await seedRevision();
    await caller().articles.saveDraft({
      ...input,
      id: 7,
      clientDraftId: key,
      expectedRevisionId: token,
    });
    const saved = before();
    seam.operations = [];
    await expect(
      caller().articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: token,
      })
    ).rejects.toThrow("DRAFT_CONFLICT");
    expectNoWrite(saved);
  });
  it("rolls back all publication changes if its revision insert fails", async () => {
    seam.failingInsert = "articleRevisions";
    const saved = before();
    await expect(
      db().publishArticle(1, {
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: null,
      })
    ).rejects.toThrow("SYNTHETIC_INSERT_FAILURE");
    expect(seam.rows).toEqual(saved);
  });
  it("serializes duplicate guarded publications and debits just once", async () => {
    const draft = {
      ...input,
      id: 7,
      clientDraftId: key,
      expectedRevisionId: null,
    };
    await expect(
      Promise.all([
        caller().articles.publish(draft),
        caller().articles.publish(draft),
      ])
    ).resolves.toEqual([
      { articleId: 7, coins: 2 },
      { articleId: 7, coins: 2 },
    ]);
    expect(seam.rows.coinTransactions).toHaveLength(1);
  });
  it("uses timestamp DESC then id DESC for the locked guard and actual revision-list query, not max id", async () => {
    seam.rows.articleRevisions.push(
      {
        id: 90,
        articleId: 7,
        authorId: 1,
        createdAt: new Date("2026-12-06T00:00:00Z"),
        ...input,
        tags: JSON.stringify(input.tags),
      },
      {
        id: 8,
        articleId: 7,
        authorId: 1,
        createdAt: new Date("2026-12-07T00:00:00Z"),
        ...input,
        tags: JSON.stringify(input.tags),
      },
      {
        id: 9,
        articleId: 7,
        authorId: 1,
        createdAt: new Date("2026-12-07T00:00:00Z"),
        ...input,
        tags: JSON.stringify(input.tags),
      }
    );
    expect(
      (await caller().articles.revisions({ id: 7 })).map(row => row.id)
    ).toEqual([9, 8, 90]);
    await expect(
      caller().articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: 90,
      })
    ).rejects.toThrow("DRAFT_CONFLICT");
    await expect(
      caller().articles.publish({
        ...input,
        id: 7,
        clientDraftId: key,
        expectedRevisionId: 9,
      })
    ).resolves.toEqual({ articleId: 7, coins: 2 });
  });
});
