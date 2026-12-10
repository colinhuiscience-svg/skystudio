import {
  storageBudgetGlobals,
  withStorageBudgetQueries,
  clearStorageTestEnvironment,
} from "./storage-budget-compat";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expression,
  tagged,
  makeDb,
  reset,
  schema,
  state,
} from "./db-beta-mock";

vi.mock("../drizzle/schema", () => ({
  ...schema,
  articleReactions: new Proxy(
    { $name: "articleReactions" } as Record<string, any>,
    {
      get(target, key: string) {
        return key in target ? target[key] : { table: "articleReactions", key };
      },
    }
  ),
  paperAnnotationOperations: new Proxy(
    { $name: "paperAnnotationOperations" } as Record<string, any>,
    {
      get(target, key: string) {
        return key in target
          ? target[key]
          : { table: "paperAnnotationOperations", key };
      },
    }
  ),
}));
vi.mock("drizzle-orm", () => ({
  eq: (...a: any[]) => expression("eq", ...a),
  and: (...a: any[]) => expression("and", ...a),
  or: (...a: any[]) => expression("or", ...a),
  gte: (...a: any[]) => expression("gte", ...a),
  gt: (...a: any[]) => expression("gt", ...a),
  isNull: (...a: any[]) => expression("isNull", ...a),
  desc: (a: any) => expression("desc", a),
  sql: tagged,
}));
vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() => makeAnnotationDb()),
}));
vi.mock("mysql2/promise", () => ({ createPool: vi.fn(() => ({})) }));
import { loadIntegratedSource } from "./tests-integration-fix-runtime.mjs";
import { createPool as mockedCreatePool } from "mysql2/promise";
import { drizzle as mockedDrizzle } from "drizzle-orm/mysql2";
import * as mockedSchema from "../drizzle/schema";
// Only the VM process has a synthetic DSN; real getDb and transaction bodies
// run unchanged against the mocked driver. The host environment stays empty.
const storageGlobals = {
  ...mockedSchema,
  ...Object.fromEntries(
    ["eq", "and", "or", "gte", "gt", "isNull"].map(op => [
      op,
      (...args: unknown[]) => expression(op, ...args),
    ])
  ),
  inArray: (column: unknown, values: unknown[]) =>
    expression("or", ...values.map(value => expression("eq", column, value))),
  notInArray: () => {
    throw new Error("UNEXPECTED_NOT_IN_ARRAY_PREDICATE");
  },
  like: () => {
    throw new Error("UNEXPECTED_LIKE_PREDICATE");
  },
  desc: (column: unknown) => expression("desc", column),
  sql: tagged,
  ENV: {},
  drizzle: mockedDrizzle,
  createPool: mockedCreatePool,
};
const db: typeof import("./db") = loadIntegratedSource(
  "./db.ts",
  { ...storageGlobals, ...storageBudgetGlobals(storageGlobals) },
  { DATABASE_URL: "mysql://mock-only.invalid/test" }
);

// The shared fake serializes transactions and rolls back rows; it is not a
// substitute for an integration test against actual MySQL locking semantics.
let nextAnnotationId = 1;
type SelectTrace = {
  table: string;
  spec: any;
  condition: any;
  limit: number | undefined;
  offset: number | undefined;
  orderBy: any[] | undefined;
  lockMode: string | undefined;
  steps: string[];
};
let selectTrace: SelectTrace[];
// A group represents the allocation numbers 1..count in one ledger scope,
// without allocating 100,000 rows. Real rows can extend that sequence.
let virtualLedger: Array<{ userId: number; paperId: number; count: number }>;
let probeError: unknown;
let probeLimits: number[];
let deleteError: unknown;
let transactionAttempts: number;
let transactionStarts: Array<{ annotations: any[]; ledger: any[] }>;
let transactionFailures: unknown[];
let ledgerInsertFailures: unknown[];
let beforeTransactionFailure: (() => void) | undefined;

function matchesLedger(condition: any, row: Record<string, any>): boolean {
  if (!condition) return true;
  if (condition.op === "and")
    return condition.args.every((arg: any) => matchesLedger(arg, row));
  if (condition.op === "eq") {
    const value = (arg: any) =>
      arg?.table === "paperAnnotationOperations" ? row[arg.key] : arg;
    return value(condition.args[0]) === value(condition.args[1]);
  }
  throw new Error("Unsupported simulated ledger predicate");
}

function includesLedgerKey(condition: any, key: string): boolean {
  if (condition?.table === "paperAnnotationOperations")
    return condition.key === key;
  return (condition?.args ?? []).some((arg: any) =>
    includesLedgerKey(arg, key)
  );
}

function quotaRows(trace: SelectTrace) {
  const { spec, condition, limit, offset, orderBy } = trace;
  // Fail instead of materializing unbounded virtual rows on a broken query.
  if (limit === undefined || limit < 0 || limit > 10)
    throw new Error("TEST_QUOTA_PROBE_MUST_BE_BOUNDED");
  if (offset !== undefined) throw new Error("TEST_QUOTA_PROBE_HAS_OFFSET");
  const descending =
    orderBy?.length === 1 &&
    orderBy[0]?.op === "desc" &&
    orderBy[0]?.args[0]?.table === "paperAnnotationOperations" &&
    orderBy[0]?.args[0]?.key === "allocationNumber";
  const rows = state.rows.paperAnnotationOperations.filter(row =>
    matchesLedger(condition, row)
  );
  for (const group of virtualLedger) {
    const base = {
      userId: group.userId,
      paperId: group.paperId,
      operationId: "virtual-operation",
    };
    if (!matchesLedger(condition, base)) continue;
    for (let i = 0; i < Math.min(group.count, limit); i++) {
      rows.push({
        ...base,
        allocationNumber: descending ? group.count - i : i + 1,
      });
    }
  }
  if (descending) rows.sort((a, b) => b.allocationNumber - a.allocationNumber);
  return rows
    .slice(0, limit)
    .map(row =>
      spec
        ? Object.fromEntries(
            Object.entries(spec).map(([key, column]: [string, any]) => [
              key,
              column?.table === "paperAnnotationOperations"
                ? row[column.key]
                : undefined,
            ])
          )
        : { ...row }
    );
}

function assertUniqueLedgerInsert(input: any) {
  if (!Number.isInteger(input.allocationNumber))
    throw new Error("TEST_ALLOCATION_NUMBER_REQUIRED");
  if (
    state.rows.paperAnnotationOperations.some(
      row =>
        (row.userId === input.userId &&
          row.operationId === input.operationId) ||
        (row.userId === input.userId &&
          row.paperId === input.paperId &&
          row.allocationNumber === input.allocationNumber)
    ) ||
    virtualLedger.some(
      group =>
        group.userId === input.userId &&
        group.paperId === input.paperId &&
        input.allocationNumber >= 1 &&
        input.allocationNumber <= group.count
    )
  )
    throw new Error("TEST_DUPLICATE_LEDGER_KEY");
}

function makeAnnotationDb() {
  const mock = makeDb();
  const select = mock.select.bind(mock);
  mock.select = (spec?: any) => {
    const query = select(spec);
    const trace: SelectTrace = {
      table: "",
      spec,
      condition: undefined,
      limit: undefined,
      offset: undefined,
      orderBy: undefined,
      lockMode: undefined,
      steps: [],
    };
    const from = query.from;
    query.from = (table: any) => {
      from(table);
      trace.table = table.$name;
      trace.steps.push("from");
      return query;
    };
    const where = query.where;
    query.where = (condition: any) => {
      trace.condition = condition;
      trace.steps.push("where");
      return where(condition);
    };
    const orderBy = query.orderBy;
    query.orderBy = (...columns: any[]) => {
      trace.orderBy = columns;
      trace.steps.push("orderBy");
      return orderBy(...columns);
    };
    const limit = query.limit;
    query.limit = (n: number) => {
      trace.limit = n;
      trace.steps.push("limit");
      if (trace.table === "paperAnnotationOperations" && n === 0) {
        probeLimits.push(n);
        if (probeError) return Promise.reject(probeError);
      }
      return limit(n);
    };
    query.offset = (n: number) => {
      trace.offset = n;
      trace.steps.push("offset");
      return query;
    };
    const lock = query.for;
    query.for = (mode: string) => {
      trace.lockMode = mode;
      trace.steps.push("for");
      return lock(mode);
    };
    const then = query.then;
    query.then = (resolve: any, reject: any) => {
      selectTrace.push({ ...trace });
      if (
        trace.table === "paperAnnotationOperations" &&
        trace.condition &&
        !includesLedgerKey(trace.condition, "operationId")
      ) {
        try {
          return Promise.resolve(quotaRows(trace)).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      }
      return then(resolve, reject);
    };
    return query;
  };
  const insert = mock.insert.bind(mock);
  mock.insert = (table: any) => {
    if (table.$name === "paperAnnotationOperations")
      return {
        async values(input: any) {
          assertUniqueLedgerInsert(input);
          if (ledgerInsertFailures.length) throw ledgerInsertFailures.shift();
          return await insert(table).values(input);
        },
      };
    if (table.$name !== "paperAnnotations") return insert(table);
    return {
      async values(input: any) {
        const result = await insert(table).values(input);
        // Model an auto-increment counter which is not reused after DELETE or
        // rollback, unlike the generic in-memory mock's row-based allocator.
        const id = nextAnnotationId++;
        state.rows.paperAnnotations[state.rows.paperAnnotations.length - 1].id =
          id;
        result[0].insertId = id;
        return result;
      },
    };
  };
  const remove = mock.delete.bind(mock);
  mock.delete = (table: any) => {
    if (table.$name === "paperAnnotations" && deleteError)
      return {
        where: async () => {
          throw deleteError;
        },
      };
    return remove(table);
  };
  const transaction = mock.transaction.bind(mock);
  mock.transaction = (fn: any) => {
    transactionAttempts++;
    return transaction(async (tx: any) => {
      transactionStarts.push({
        annotations: structuredClone(state.rows.paperAnnotations),
        ledger: structuredClone(state.rows.paperAnnotationOperations),
      });
      const result = await fn(tx);
      if (transactionFailures.length) {
        // Fail after the callback has written both rows but still inside the
        // fake transaction, so the shared mock must roll them both back.
        const error = transactionFailures.shift();
        beforeTransactionFailure?.();
        throw error;
      }
      return result;
    });
  };
  return withStorageBudgetQueries(
    mock,
    () => state.rows,
    () => state.operations,
    () => virtualLedger
  );
}

const op1 = "123e4567-e89b-42d3-a456-426614174000";
const op2 = "123e4567-e89b-42d3-a456-426614174001";
const op3 = "123e4567-e89b-42d3-a456-426614174002";
const payload = {
  operationId: op1,
  quote: "  sample quote  ",
  color: "yellow" as const,
};
const field = (table: string, key: string) => ({ table, key });
const exactOperation = (userId: number, operationId: string) =>
  expression(
    "and",
    expression("eq", field("paperAnnotationOperations", "userId"), userId),
    expression(
      "eq",
      field("paperAnnotationOperations", "operationId"),
      operationId
    )
  );
const paperLedger = (userId: number, paperId: number) =>
  expression(
    "and",
    expression("eq", field("paperAnnotationOperations", "userId"), userId),
    expression("eq", field("paperAnnotationOperations", "paperId"), paperId)
  );
const annotationById = (userId: number, paperId: number, id: number) =>
  expression(
    "and",
    expression("eq", field("paperAnnotations", "id"), id),
    expression("eq", field("paperAnnotations", "userId"), userId),
    expression("eq", field("paperAnnotations", "paperId"), paperId)
  );

beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  reset();
  state.rows.paperAnnotationOperations = [];
  expect(process.env.DATABASE_URL).toBe("");
  nextAnnotationId = 1;
  selectTrace = [];
  virtualLedger = [];
  probeError = undefined;
  probeLimits = [];
  deleteError = undefined;
  transactionAttempts = 0;
  transactionStarts = [];
  transactionFailures = [];
  ledgerInsertFailures = [];
  beforeTransactionFailure = undefined;
  state.rows.users.push(
    { id: 1, email: "one@example.invalid" },
    { id: 2, email: "two@example.invalid" },
    { id: 3, email: null }
  );
  state.rows.savedPapers.push(
    { id: 42, userId: 1 },
    { id: 43, userId: 1 },
    { id: 44, userId: 2 }
  );
});

describe("idempotent paper annotations (mock database only)", () => {
  it("atomically inserts a normalized mark and only its fingerprint in the ledger", async () => {
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotations[0]).toMatchObject({
      userId: 1,
      paperId: 42,
      quote: "sample quote",
      color: "yellow",
      style: "highlight",
      note: null,
    });
    const ledger = state.operations.find(
      op => op.kind === "insert" && op.table === "paperAnnotationOperations"
    ).input;
    expect(ledger).toEqual({
      userId: 1,
      paperId: 42,
      operationId: op1,
      annotationId: 1,
      allocationNumber: 1,
      requestFingerprint: createHash("sha256")
        .update(
          JSON.stringify([1, 42, "sample quote", "yellow", "highlight", null])
        )
        .digest("hex"),
    });
    expect(Object.keys(ledger).sort()).toEqual([
      "allocationNumber",
      "annotationId",
      "operationId",
      "paperId",
      "requestFingerprint",
      "userId",
    ]);
    expect(
      state.operations
        .filter(op => !op.storageBudget)
        .map(op => [op.kind, op.table, op.mode])
    ).toEqual([
      ["lock", "users", "update"],
      ["lock", "savedPapers", "update"],
      ["lock", "paperAnnotationOperations", "update"],
      ["lock", "paperAnnotationOperations", "update"],
      ["insert", "paperAnnotations", undefined],
      ["insert", "paperAnnotationOperations", undefined],
    ]);
  });

  it("uses locked exact-key lookup before the descending bounded latest-allocation read", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    expect(selectTrace.map(query => query.table)).toEqual([
      "users",
      "savedPapers",
      "paperAnnotationOperations",
      "paperAnnotationOperations",
    ]);
    expect(selectTrace[0]).toMatchObject({
      condition: expression("eq", field("users", "id"), 1),
      limit: 1,
      lockMode: "update",
    });
    expect(selectTrace[1]).toMatchObject({
      condition: expression(
        "and",
        expression("eq", field("savedPapers", "id"), 42),
        expression("eq", field("savedPapers", "userId"), 1)
      ),
      limit: 1,
      lockMode: "update",
    });
    expect(selectTrace[2]).toMatchObject({
      spec: {
        requestFingerprint: field(
          "paperAnnotationOperations",
          "requestFingerprint"
        ),
        annotationId: field("paperAnnotationOperations", "annotationId"),
      },
      condition: exactOperation(1, op1),
      limit: 1,
      offset: undefined,
      orderBy: undefined,
      lockMode: "update",
      steps: ["from", "where", "limit", "for"],
    });
    expect(selectTrace[3]).toEqual({
      table: "paperAnnotationOperations",
      spec: {
        allocationNumber: field(
          "paperAnnotationOperations",
          "allocationNumber"
        ),
      },
      condition: paperLedger(1, 42),
      limit: 1,
      offset: undefined,
      orderBy: [
        expression(
          "desc",
          field("paperAnnotationOperations", "allocationNumber")
        ),
      ],
      lockMode: "update",
      steps: ["from", "where", "orderBy", "limit", "for"],
    });
  });

  it("does not let caller mutation desynchronize the key, row and fingerprint", async () => {
    const changing: {
      operationId: string;
      quote: string;
      color: "yellow" | "green";
      note?: string;
      style?: "highlight" | "underline";
    } = { ...payload };
    const pending = db.addPaperAnnotationOnce(1, 42, changing);
    Object.assign(changing, {
      operationId: op2,
      quote: "altered",
      color: "green",
      style: "underline",
      note: "changed",
    });
    expect(await pending).toEqual({ status: "saved", id: 1 });
    expect(state.rows.paperAnnotations[0]).toMatchObject({
      quote: "sample quote",
      color: "yellow",
      style: "highlight",
      note: null,
    });
    expect(state.rows.paperAnnotationOperations[0].operationId).toBe(op1);
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
  });

  it("replays concurrently and after a lost response without duplicates", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        db.addPaperAnnotationOnce(1, 42, payload)
      )
    );
    expect(results).toEqual(
      Array.from({ length: 12 }, () => ({ status: "saved", id: 1 }))
    );
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(
      await db.addPaperAnnotationOnce(1, 42, {
        ...payload,
        quote: "sample quote",
        style: "highlight",
        note: "",
      })
    ).toEqual({ status: "saved", id: 1 });
  });

  it("creates distinct intentional identical marks with different operation IDs", async () => {
    const [a, b] = await Promise.all([
      db.addPaperAnnotationOnce(1, 42, payload),
      db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 }),
    ]);
    expect(a).toEqual({ status: "saved", id: 1 });
    expect(b).toEqual({ status: "saved", id: 2 });
    expect(state.rows.paperAnnotations).toHaveLength(2);
    expect(state.rows.paperAnnotationOperations).toHaveLength(2);
    expect(
      state.rows.paperAnnotationOperations.map(row => row.allocationNumber)
    ).toEqual([1, 2]);
  });

  it.each([
    ["quote", { quote: "different" }],
    ["color", { color: "green" }],
    ["style", { style: "underline" }],
    ["note", { note: "text" }],
  ])("rejects reuse with a different %s", async (_field, change) => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, ...change } as any)
    ).rejects.toThrow("ANNOTATION_OPERATION_CONFLICT");
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
  });

  it("detects cross-paper reuse but permits the same operation ID for another user", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    await expect(db.addPaperAnnotationOnce(1, 43, payload)).rejects.toThrow(
      "ANNOTATION_OPERATION_CONFLICT"
    );
    expect(await db.addPaperAnnotationOnce(2, 44, payload)).toEqual({
      status: "saved",
      id: 2,
    });
    expect(state.rows.paperAnnotationOperations).toHaveLength(2);
  });

  it("starts each user and paper at one and advances each independently", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    await db.addPaperAnnotationOnce(1, 43, { ...payload, operationId: op2 });
    await db.addPaperAnnotationOnce(2, 44, payload);
    await db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op3 });
    await db.addPaperAnnotationOnce(2, 44, { ...payload, operationId: op2 });
    expect(
      state.rows.paperAnnotationOperations.map(row => [
        row.userId,
        row.paperId,
        row.allocationNumber,
      ])
    ).toEqual([
      [1, 42, 1],
      [1, 43, 1],
      [2, 44, 1],
      [1, 42, 2],
      [2, 44, 2],
    ]);
  });

  it("never resurrects a deleted mark; old and new delete both retain replay state", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    expect(await db.removePaperAnnotation(1, 1)).toEqual({ status: "removed" });
    expect(await db.removePaperAnnotation(1, 1)).toEqual({ status: "absent" });
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "deleted",
      id: 1,
    });
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, quote: "different" })
    ).rejects.toThrow("ANNOTATION_OPERATION_CONFLICT");
    expect(
      await db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 })
    ).toEqual({ status: "saved", id: 2 });
    expect(await db.deletePaperAnnotation(1, 2)).toEqual({ success: true });
    expect(
      await db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 })
    ).toEqual({ status: "deleted", id: 2 });
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toHaveLength(2);
    expect(
      state.rows.paperAnnotationOperations.map(row => row.allocationNumber)
    ).toEqual([1, 2]);
  });

  it("makes absent, deleted and other-user IDs indistinguishable without deleting the other user's mark", async () => {
    await db.addPaperAnnotationOnce(2, 44, payload);
    expect(await db.removePaperAnnotation(1, 1)).toEqual({ status: "absent" });
    expect(await db.removePaperAnnotation(1, 999)).toEqual({
      status: "absent",
    });
    expect(state.rows.paperAnnotations).toHaveLength(1);
    deleteError = new Error("TEST_DELETE_FAILURE");
    await expect(db.removePaperAnnotation(1, 1)).rejects.toThrow(
      "TEST_DELETE_FAILURE"
    );
  });

  it("does not inspect or mutate a ledger for an unowned paper or retired user", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    const before = structuredClone(state.rows.paperAnnotationOperations);
    state.operations = [];
    await expect(db.addPaperAnnotationOnce(2, 42, payload)).rejects.toThrow(
      "PAPER_NOT_FOUND"
    );
    await expect(db.addPaperAnnotationOnce(3, 42, payload)).rejects.toThrow(
      "USER_NOT_FOUND"
    );
    expect(
      state.operations.filter(op => !op.storageBudget).map(op => op.table)
    ).toEqual(["users", "savedPapers", "users"]);
    expect(state.rows.paperAnnotationOperations).toEqual(before);
  });

  it("allocates after the greatest sequence, not the row count or insertion order", async () => {
    state.rows.paperAnnotationOperations.push(
      { userId: 1, paperId: 42, operationId: "seed-a", allocationNumber: 2 },
      { userId: 1, paperId: 42, operationId: "seed-b", allocationNumber: 9 },
      { userId: 1, paperId: 42, operationId: "seed-c", allocationNumber: 4 }
    );
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    expect(state.rows.paperAnnotationOperations.at(-1)).toMatchObject({
      operationId: op1,
      allocationNumber: 10,
    });
  });

  it("allows allocation at 99,999 and blocks the next new operation at 100,000", async () => {
    expect(db.PAPER_ANNOTATION_OPERATION_LIMIT).toBe(100_000);
    virtualLedger = [{ userId: 1, paperId: 42, count: 99_999 }];
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 })
    ).rejects.toThrow("ANNOTATION_OPERATION_LIMIT");
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(
      100_000
    );
  });

  it("blocks a new operation when the paper already has 100,000 ledger records", async () => {
    virtualLedger = [{ userId: 1, paperId: 42, count: 100_000 }];
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toThrow(
      "ANNOTATION_OPERATION_LIMIT"
    );
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
  });

  it("serializes competing new operations at the last available slot", async () => {
    virtualLedger = [{ userId: 1, paperId: 42, count: 99_999 }];
    const results = await Promise.allSettled([
      db.addPaperAnnotationOnce(1, 42, payload),
      db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    const rejection = results.find(result => result.status === "rejected") as
      PromiseRejectedResult | undefined;
    expect(rejection?.reason).toHaveProperty(
      "message",
      "ANNOTATION_OPERATION_LIMIT"
    );
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(
      100_000
    );
    const winner = state.rows.paperAnnotationOperations[0].operationId;
    expect(
      await db.addPaperAnnotationOnce(1, 42, {
        ...payload,
        operationId: winner,
      })
    ).toEqual({
      status: "saved",
      id: 1,
    });
  });

  it("lets concurrent retries of the same last-slot operation all replay", async () => {
    virtualLedger = [{ userId: 1, paperId: 42, count: 99_999 }];
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        db.addPaperAnnotationOnce(1, 42, payload)
      )
    );
    expect(results).toEqual(
      Array.from({ length: 12 }, () => ({ status: "saved", id: 1 }))
    );
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(
      100_000
    );
  });

  it("scopes allocation sequences to both the owner and the paper", async () => {
    virtualLedger = [
      { userId: 1, paperId: 42, count: 99_980 },
      // The same paper ID under another user catches a missing user predicate.
      { userId: 2, paperId: 43, count: 99_980 },
      { userId: 1, paperId: 43, count: 7 },
      { userId: 2, paperId: 44, count: 3 },
    ];
    expect(await db.addPaperAnnotationOnce(1, 43, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    expect(await db.addPaperAnnotationOnce(2, 44, payload)).toEqual({
      status: "saved",
      id: 2,
    });
    // Independently exercise the unchanged per-paper ceiling after successful
    // allocations below the new account-wide retained ledger cap.
    virtualLedger[0].count = 100_000;
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 })
    ).rejects.toThrow("ANNOTATION_OPERATION_LIMIT");
    const probes = selectTrace.filter(
      query =>
        query.table === "paperAnnotationOperations" &&
        query.spec?.allocationNumber !== undefined
    );
    expect(probes.map(query => query.condition)).toEqual([
      paperLedger(1, 43),
      paperLedger(2, 44),
      paperLedger(1, 42),
    ]);
    expect(state.rows.paperAnnotations).toHaveLength(2);
    expect(state.rows.paperAnnotationOperations).toHaveLength(2);
    expect(
      state.rows.paperAnnotationOperations.map(row => ({
        userId: row.userId,
        paperId: row.paperId,
        allocationNumber: row.allocationNumber,
      }))
    ).toEqual([
      { userId: 1, paperId: 43, allocationNumber: 8 },
      { userId: 2, paperId: 44, allocationNumber: 4 },
    ]);
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["above the limit", 100_001],
    ["non-finite", Number.POSITIVE_INFINITY],
    ["NaN", Number.NaN],
    ["null", null],
    ["missing", undefined],
    ["string", "9"],
    ["boolean", true],
    ["array", [9]],
  ])(
    "fails closed on %s latest allocation",
    async (_label, allocationNumber) => {
      state.rows.paperAnnotationOperations.push({
        userId: 1,
        paperId: 42,
        operationId: "seed-invalid",
        allocationNumber,
      });
      await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toThrow();
      expect(state.rows.paperAnnotations).toEqual([]);
      expect(state.rows.paperAnnotationOperations).toHaveLength(1);
      expect(state.operations.filter(op => op.kind === "insert")).toEqual([]);
    }
  );

  it.each([false, true])(
    "replays before quota using locked operation and annotation reads (deleted: %s)",
    async deleted => {
      virtualLedger = [{ userId: 1, paperId: 42, count: 99_999 }];
      await db.addPaperAnnotationOnce(1, 42, payload);
      expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(
        100_000
      );
      if (deleted) await db.removePaperAnnotation(1, 1);
      selectTrace = [];
      state.operations = [];

      expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
        status: deleted ? "deleted" : "saved",
        id: 1,
      });
      expect(selectTrace.map(query => query.table)).toEqual([
        "users",
        "savedPapers",
        "paperAnnotationOperations",
        "paperAnnotations",
      ]);
      expect(selectTrace[2]).toMatchObject({
        spec: {
          requestFingerprint: field(
            "paperAnnotationOperations",
            "requestFingerprint"
          ),
          annotationId: field("paperAnnotationOperations", "annotationId"),
        },
        condition: exactOperation(1, op1),
        limit: 1,
        offset: undefined,
        orderBy: undefined,
        lockMode: "update",
        steps: ["from", "where", "limit", "for"],
      });
      expect(selectTrace[3]).toMatchObject({
        spec: { id: field("paperAnnotations", "id") },
        condition: annotationById(1, 42, 1),
        limit: 1,
        offset: undefined,
        orderBy: undefined,
        lockMode: "update",
        steps: ["from", "where", "limit", "for"],
      });
      expect(
        state.operations
          .filter(op => !op.storageBudget)
          .map(op => [op.kind, op.table, op.mode])
      ).toEqual([
        ["lock", "users", "update"],
        ["lock", "savedPapers", "update"],
        ["lock", "paperAnnotationOperations", "update"],
        ["lock", "paperAnnotations", "update"],
      ]);
      expect(state.rows.paperAnnotationOperations).toHaveLength(1);
      expect(state.rows.paperAnnotations).toHaveLength(deleted ? 0 : 1);
    }
  );

  it("rejects a conflicting replay before checking quota or reading the annotation", async () => {
    virtualLedger = [{ userId: 1, paperId: 42, count: 99_999 }];
    await db.addPaperAnnotationOnce(1, 42, payload);
    expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(
      100_000
    );
    selectTrace = [];
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, quote: "different" })
    ).rejects.toThrow("ANNOTATION_OPERATION_CONFLICT");
    expect(selectTrace.map(query => query.table)).toEqual([
      "users",
      "savedPapers",
      "paperAnnotationOperations",
    ]);
    expect(selectTrace[2]).toMatchObject({
      condition: exactOperation(1, op1),
      limit: 1,
      lockMode: "update",
    });
  });

  it("rolls back the mark if the ledger insert fails, and permits a later retry", async () => {
    state.failInsertTable = "paperAnnotationOperations";
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toThrow(
      "TEST_INSERT_FAILURE"
    );
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
    state.failInsertTable = null;
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 2,
    });
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0].allocationNumber).toBe(1);
  });

  it("also rolls back on annotation insert failure", async () => {
    state.failInsertTable = "paperAnnotations";
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toThrow(
      "TEST_INSERT_FAILURE"
    );
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
  });

  it.each([
    "",
    op1.toUpperCase(),
    "not-a-uuid",
    "123e4567-e89b-02d3-a456-426614174000",
    "123e4567-e89b-42d3-0456-426614174000",
  ])(
    "rejects noncanonical or invalid operation ID %s in the helper",
    async operationId => {
      await expect(
        db.addPaperAnnotationOnce(1, 42, { ...payload, operationId })
      ).rejects.toThrow("ANNOTATION_OPERATION_ID_INVALID");
      expect(state.rows.paperAnnotations).toEqual([]);
    }
  );

  it("validates payload even for direct helper calls", async () => {
    for (const change of [
      { quote: " " },
      { quote: "a".repeat(5001) },
      { color: "red" },
      { style: "erase" },
      { note: "a".repeat(1001) },
      { note: null },
    ]) {
      await expect(
        db.addPaperAnnotationOnce(1, 42, { ...payload, ...change } as any)
      ).rejects.toThrow("ANNOTATION_INPUT_INVALID");
    }
    expect(state.rows.paperAnnotations).toEqual([]);
  });

  it("rejects a same-key concurrent payload mismatch rather than allocating two marks", async () => {
    const results = await Promise.allSettled([
      db.addPaperAnnotationOnce(1, 42, payload),
      db.addPaperAnnotationOnce(1, 42, { ...payload, quote: "other" }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find(r => r.status === "rejected") as PromiseRejectedResult)
        .reason.message
    ).toBe("ANNOTATION_OPERATION_CONFLICT");
    expect(state.rows.paperAnnotations).toHaveLength(1);
  });
});

describe("annotation transaction deadlock retries (mock database only)", () => {
  it.each([
    [
      "numeric errno",
      () =>
        new Error("drizzle wrapper", {
          cause: new Error("driver wrapper", { cause: { errno: 1213 } }),
        }),
    ],
    [
      "driver code",
      () =>
        new Error("drizzle wrapper", {
          cause: { cause: { code: "ER_LOCK_DEADLOCK" } },
        }),
    ],
  ])(
    "retries a nested %s once with the same snapshotted request and no duplicate rows",
    async (_label, makeError) => {
      const original = {
        ...payload,
        style: "underline" as const,
        note: "memo",
      };
      const changing: {
        operationId: string;
        quote: string;
        color: "yellow" | "green";
        style: "highlight" | "underline";
        note: string;
      } = { ...original };
      transactionFailures = [makeError()];
      beforeTransactionFailure = () => {
        Object.assign(changing, {
          operationId: op2,
          quote: "altered",
          color: "green",
          style: "highlight",
          note: "changed",
        });
      };

      expect(await db.addPaperAnnotationOnce(1, 42, changing)).toEqual({
        status: "saved",
        id: 2,
      });
      expect(transactionAttempts).toBe(2);
      expect(transactionStarts).toEqual([
        { annotations: [], ledger: [] },
        { annotations: [], ledger: [] },
      ]);
      expect(
        state.operations
          .filter(op => op.kind === "lock" && !op.storageBudget)
          .map(op => op.table)
      ).toEqual([
        "users",
        "savedPapers",
        "paperAnnotationOperations",
        "paperAnnotationOperations",
        "users",
        "savedPapers",
        "paperAnnotationOperations",
        "paperAnnotationOperations",
      ]);

      const annotations = state.operations
        .filter(op => op.kind === "insert" && op.table === "paperAnnotations")
        .map(op => op.input);
      expect(annotations).toEqual([
        {
          userId: 1,
          paperId: 42,
          quote: "sample quote",
          color: "yellow",
          style: "underline",
          note: "memo",
        },
        {
          userId: 1,
          paperId: 42,
          quote: "sample quote",
          color: "yellow",
          style: "underline",
          note: "memo",
        },
      ]);
      const ledger = state.operations
        .filter(
          op => op.kind === "insert" && op.table === "paperAnnotationOperations"
        )
        .map(op => op.input);
      const requestFingerprint = createHash("sha256")
        .update(
          JSON.stringify([1, 42, "sample quote", "yellow", "underline", "memo"])
        )
        .digest("hex");
      expect(ledger).toEqual([
        {
          userId: 1,
          paperId: 42,
          operationId: op1,
          annotationId: 1,
          allocationNumber: 1,
          requestFingerprint,
        },
        {
          userId: 1,
          paperId: 42,
          operationId: op1,
          annotationId: 2,
          allocationNumber: 1,
          requestFingerprint,
        },
      ]);
      expect(state.rows.paperAnnotations).toHaveLength(1);
      expect(state.rows.paperAnnotations[0]).toMatchObject({
        id: 2,
        ...annotations[1],
      });
      expect(state.rows.paperAnnotationOperations).toHaveLength(1);
      expect(state.rows.paperAnnotationOperations[0]).toMatchObject(ledger[1]);

      expect(await db.addPaperAnnotationOnce(1, 42, original)).toEqual({
        status: "saved",
        id: 2,
      });
      expect(state.rows.paperAnnotations).toHaveLength(1);
      expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    }
  );

  it("restarts the transaction after a ledger-insert deadlock rolls back the mark", async () => {
    ledgerInsertFailures = [
      new Error("query failed", { cause: { errno: 1213 } }),
    ];
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 2,
    });
    expect(transactionAttempts).toBe(2);
    expect(transactionStarts).toEqual([
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
    ]);
    expect(
      state.operations.filter(
        op => op.kind === "insert" && op.table === "paperAnnotations"
      )
    ).toHaveLength(2);
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotations[0]).toMatchObject({
      id: 2,
      quote: "sample quote",
    });
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0]).toMatchObject({
      operationId: op1,
      annotationId: 2,
      allocationNumber: 1,
    });
  });

  it("can succeed on the third and final attempt", async () => {
    transactionFailures = [{ errno: 1213 }, { code: "ER_LOCK_DEADLOCK" }];
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 3,
    });
    expect(transactionAttempts).toBe(3);
    expect(transactionStarts).toEqual([
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
    ]);
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations[0]).toMatchObject({
      operationId: op1,
      annotationId: 3,
      allocationNumber: 1,
    });
  });

  it("does not retry a different error following a deadlock", async () => {
    const unrelated = new Error("access denied");
    transactionFailures = [{ errno: 1213 }, unrelated];
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toBe(
      unrelated
    );
    expect(transactionAttempts).toBe(2);
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
  });

  it("stops after three total deadlocked transactions and propagates the final error", async () => {
    const errors = [
      { code: "ER_LOCK_DEADLOCK" },
      new Error("second", { cause: { errno: 1213 } }),
      new Error("last", { cause: { code: "ER_LOCK_DEADLOCK" } }),
    ];
    transactionFailures = [...errors];
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toBe(
      errors[2]
    );
    expect(transactionAttempts).toBe(3);
    expect(transactionStarts).toEqual([
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
    ]);
    expect(
      state.operations.filter(
        op => op.kind === "insert" && op.table === "paperAnnotations"
      )
    ).toHaveLength(3);
    expect(
      state.operations.filter(
        op => op.kind === "insert" && op.table === "paperAnnotationOperations"
      )
    ).toHaveLength(3);
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
  });

  it.each([
    ["message text alone", new Error("ER_LOCK_DEADLOCK 1213")],
    ["lock wait timeout", { code: "ER_LOCK_WAIT_TIMEOUT", errno: 1205 }],
    ["string errno", { errno: "1213" }],
    ["numeric-looking code", { code: "1213" }],
    ["SQL state alone", { sqlState: "40001" }],
    [
      "duplicate key",
      new Error("drizzle", { cause: { code: "ER_DUP_ENTRY", errno: 1062 } }),
    ],
  ])(
    "does not retry an unrelated or ambiguous %s error",
    async (_label, error) => {
      transactionFailures = [error];
      await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toBe(
        error
      );
      expect(transactionAttempts).toBe(1);
      expect(state.rows.paperAnnotations).toEqual([]);
      expect(state.rows.paperAnnotationOperations).toEqual([]);
    }
  );

  it("terminates on cyclic cause chains without deadlock evidence", async () => {
    const cyclic: { code: string; cause?: unknown } = { code: "ECONNRESET" };
    cyclic.cause = { cause: cyclic };
    transactionFailures = [cyclic];
    await expect(db.addPaperAnnotationOnce(1, 42, payload)).rejects.toBe(
      cyclic
    );
    expect(transactionAttempts).toBe(1);
    expect(state.rows.paperAnnotations).toEqual([]);
    expect(state.rows.paperAnnotationOperations).toEqual([]);
  });

  it("still recognizes proven deadlock evidence inside a cyclic cause chain", async () => {
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = { code: "ER_LOCK_DEADLOCK", cause: cyclic };
    transactionFailures = [cyclic];
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 2,
    });
    expect(transactionAttempts).toBe(2);
    expect(transactionStarts).toEqual([
      { annotations: [], ledger: [] },
      { annotations: [], ledger: [] },
    ]);
    expect(state.rows.paperAnnotations).toHaveLength(1);
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
  });
});

describe("ledger readiness (mock database only)", () => {
  it("performs a zero-row probe and reports success", async () => {
    expect(await db.annotationRetryReady()).toEqual({ ready: true });
    expect(probeLimits).toEqual([0]);
    expect(selectTrace.at(-1)?.spec).toEqual({
      userId: field("paperAnnotationOperations", "userId"),
      operationId: field("paperAnnotationOperations", "operationId"),
      paperId: field("paperAnnotationOperations", "paperId"),
      requestFingerprint: field(
        "paperAnnotationOperations",
        "requestFingerprint"
      ),
      annotationId: field("paperAnnotationOperations", "annotationId"),
      allocationNumber: field("paperAnnotationOperations", "allocationNumber"),
      createdAt: field("paperAnnotationOperations", "createdAt"),
    });
  });
  it.each([
    { code: "ER_NO_SUCH_TABLE" },
    { errno: 1146 },
    new Error("drizzle", {
      cause: new Error("wrapper", {
        cause: { code: "ER_NO_SUCH_TABLE", errno: 1146 },
      }),
    }),
  ])("recognizes a missing table through wrapped causes", async error => {
    probeError = error;
    expect(await db.annotationRetryReady()).toEqual({ ready: false });
  });
  it("throws all unrelated or ambiguous errors, including cyclic cause chains", async () => {
    const cyclic: any = { code: "ECONNRESET" };
    cyclic.cause = cyclic;
    for (const error of [
      new Error("permission denied"),
      { code: "ER_TABLEACCESS_DENIED_ERROR", errno: 1142 },
      { code: "ER_BAD_FIELD_ERROR", errno: 1054 },
      cyclic,
      new Error("1146 is only a message"),
    ]) {
      probeError = error;
      await expect(db.annotationRetryReady()).rejects.toBe(error);
    }
  });
  it("throws rather than reporting readiness if the database is unavailable", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.resetModules();
    const unavailable = await import("./db");
    await expect(unavailable.annotationRetryReady()).rejects.toThrow(
      "Database is not available"
    );
    await expect(unavailable.removePaperAnnotation(1, 1)).rejects.toThrow(
      "Database is not available"
    );
    await expect(
      unavailable.addPaperAnnotationOnce(1, 42, {
        ...payload,
        operationId: op3,
      })
    ).rejects.toThrow("Database is not available");
  });
});

afterEach(() => {
  expect(process.env.DRIZZLE_DATABASE_URL).toBe("");
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllEnvs();
});
