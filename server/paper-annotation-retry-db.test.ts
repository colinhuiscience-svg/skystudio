import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  desc: (a: any) => a,
  sql: tagged,
}));
vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() => makeAnnotationDb()),
}));
vi.mock("mysql2/promise", () => ({ createPool: vi.fn(() => ({})) }));
import * as db from "./db";

// The shared fake serializes transactions and rolls back rows; it is not a
// substitute for an integration test against actual MySQL locking semantics.
let nextAnnotationId = 1;
let forcedCount: number | undefined;
let countCondition: any;
let probeError: unknown;
let probeLimits: number[];
let deleteError: unknown;
function makeAnnotationDb() {
  const mock = makeDb();
  const select = mock.select.bind(mock);
  mock.select = (spec?: any) => {
    const query = select(spec);
    const from = query.from;
    query.from = (table: any) => {
      from(table);
      if (table.$name === "paperAnnotationOperations") {
        if (spec?.total?.op === "sql" && forcedCount !== undefined) {
          query.where = (condition: any) => {
            countCondition = condition;
            return Promise.resolve([{ total: forcedCount }]);
          };
        }
        const limit = query.limit;
        query.limit = (n: number) => {
          if (n === 0) {
            probeLimits.push(n);
            if (probeError) return Promise.reject(probeError);
          }
          return limit(n);
        };
      }
      return query;
    };
    return query;
  };
  const insert = mock.insert.bind(mock);
  mock.insert = (table: any) => {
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
  return mock;
}

const op1 = "123e4567-e89b-42d3-a456-426614174000";
const op2 = "123e4567-e89b-42d3-a456-426614174001";
const op3 = "123e4567-e89b-42d3-a456-426614174002";
const payload = {
  operationId: op1,
  quote: "  sample quote  ",
  color: "yellow" as const,
};

beforeEach(() => {
  reset();
  state.rows.paperAnnotationOperations = [];
  vi.stubEnv("DATABASE_URL", "mysql://mock-only.invalid/test");
  nextAnnotationId = 1;
  forcedCount = undefined;
  countCondition = undefined;
  probeError = undefined;
  probeLimits = [];
  deleteError = undefined;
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
      requestFingerprint: createHash("sha256")
        .update(
          JSON.stringify([1, 42, "sample quote", "yellow", "highlight", null])
        )
        .digest("hex"),
    });
    expect(Object.keys(ledger).sort()).toEqual([
      "annotationId",
      "operationId",
      "paperId",
      "requestFingerprint",
      "userId",
    ]);
    expect(
      state.operations.filter(op => op.kind === "lock").map(op => op.table)
    ).toEqual(["users", "savedPapers"]);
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
    expect(state.operations.map(op => op.table)).toEqual([
      "users",
      "savedPapers",
      "users",
    ]);
    expect(state.rows.paperAnnotationOperations).toEqual(before);
  });

  it("permits the last allocation below the per-paper ceiling", async () => {
    forcedCount = db.PAPER_ANNOTATION_OPERATION_LIMIT - 1;
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
  });

  it("checks the allocation limit only for new keys, including after a deletion", async () => {
    await db.addPaperAnnotationOnce(1, 42, payload);
    expect(db.PAPER_ANNOTATION_OPERATION_LIMIT).toBe(100_000);
    forcedCount = db.PAPER_ANNOTATION_OPERATION_LIMIT;
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "saved",
      id: 1,
    });
    await expect(
      db.addPaperAnnotationOnce(1, 42, { ...payload, operationId: op2 })
    ).rejects.toThrow("ANNOTATION_OPERATION_LIMIT");
    expect(countCondition).toEqual(
      expression(
        "and",
        expression(
          "eq",
          { table: "paperAnnotationOperations", key: "userId" },
          1
        ),
        expression(
          "eq",
          { table: "paperAnnotationOperations", key: "paperId" },
          42
        )
      )
    );
    await db.removePaperAnnotation(1, 1);
    expect(await db.addPaperAnnotationOnce(1, 42, payload)).toEqual({
      status: "deleted",
      id: 1,
    });
    expect(state.rows.paperAnnotationOperations).toHaveLength(1);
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

describe("ledger readiness (mock database only)", () => {
  it("performs a zero-row probe and reports success", async () => {
    expect(await db.annotationRetryReady()).toEqual({ ready: true });
    expect(probeLimits).toEqual([0]);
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
