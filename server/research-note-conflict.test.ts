import {
  storageBudgetGlobals,
  withStorageBudgetQueries,
  clearStorageTestEnvironment,
} from "./storage-budget-compat";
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
    { $name: "articleReactions" },
    {
      get: (target, key: string) =>
        key === "$name" ? target.$name : { table: "articleReactions", key },
    }
  ),
  paperAnnotationOperations: new Proxy(
    { $name: "paperAnnotationOperations" },
    {
      get: (target, key: string) =>
        key === "$name"
          ? target.$name
          : { table: "paperAnnotationOperations", key },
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
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: vi.fn(() => makeNoteDb()) }));
vi.mock("mysql2/promise", () => ({ createPool: vi.fn(() => ({})) }));
import { loadIntegratedSource } from "./tests-integration-fix-runtime.mjs";
import { createPool as mockedCreatePool } from "mysql2/promise";
import { drizzle as mockedDrizzle } from "drizzle-orm/mysql2";
import * as mockedSchema from "../drizzle/schema";
// Only the isolated process has a synthetic DSN; host configuration stays empty.
const storageGlobals = {
  ...mockedSchema,
  ...Object.fromEntries(
    ["eq", "and", "or", "gte", "gt", "isNull"].map(op => [
      op,
      (...args: unknown[]) => expression(op, ...args),
    ])
  ),
  desc: (column: unknown) => column,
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

// Extend the existing in-memory test seam with the note unique-key upsert.
// Its transaction queue simulates serialization; it cannot validate MySQL locks.
function makeNoteDb() {
  const mock = makeDb();
  const insert = mock.insert.bind(mock);
  mock.insert = (table: any) => {
    if (table.$name !== "researchNotes") return insert(table);
    return {
      values(input: any) {
        return {
          async onDuplicateKeyUpdate({ set }: any) {
            state.operations.push({
              kind: "upsert",
              table: table.$name,
              input,
            });
            const existing = state.rows.researchNotes.find(
              row =>
                row.userId === input.userId && row.paperId === input.paperId
            );
            if (existing) Object.assign(existing, set);
            else
              state.rows.researchNotes.push({
                id: 1,
                ...input,
                updatedAt: new Date(),
              });
            return [{ insertId: 1, affectedRows: 1 }];
          },
        };
      },
    };
  };
  return withStorageBudgetQueries(
    mock,
    () => state.rows,
    () => state.operations
  );
}

const note = (content: string) => ({
  id: 7,
  userId: 1,
  paperId: 42,
  content,
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
});
const upserts = () => state.operations.filter(op => op.kind === "upsert");

beforeEach(() => {
  clearStorageTestEnvironment(vi.stubEnv);
  reset();
  expect(process.env.DATABASE_URL).toBe("");
  state.rows.users.push(
    { id: 1, email: "one@example.invalid" },
    { id: 2, email: "two@example.invalid" },
    { id: 3, email: null }
  );
  state.rows.savedPapers.push({ id: 42, userId: 1 }, { id: 43, userId: 2 });
});

describe("research notes optimistic concurrency (mocked database)", () => {
  it("allows one of two competing edits and rejects the other before upsert", async () => {
    state.rows.researchNotes.push(note("original"));
    const results = await Promise.allSettled([
      db.saveResearchNote(1, 42, "edit one", "original"),
      db.saveResearchNote(1, 42, "edit two", "original"),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    const rejected = results.filter(result => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toBe(
      "NOTE_CONFLICT"
    );
    expect(upserts()).toHaveLength(1);
    expect(["edit one", "edit two"]).toContain(
      state.rows.researchNotes[0].content
    );
    expect(
      state.operations
        .filter(op => op.kind === "lock" && !op.storageBudget)
        .map(op => op.table)
    ).toEqual([
      "users",
      "savedPapers",
      "researchNotes",
      "users",
      "savedPapers",
      "researchNotes",
    ]);
  });

  it("accepts a null expectation for a missing row and returns the saved row", async () => {
    const saved = await db.saveResearchNote(1, 42, "new", null);
    expect(saved).toMatchObject({ userId: 1, paperId: 42, content: "new" });
    expect(await db.getResearchNote(1, 42)).toEqual(saved);
  });

  it("rejects the loser when two first-time writes use the absent expectation", async () => {
    const results = await Promise.allSettled([
      db.saveResearchNote(1, 42, "first", null),
      db.saveResearchNote(1, 42, "second", null),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    const rejected = results.filter(result => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toBe(
      "NOTE_CONFLICT"
    );
    expect(upserts()).toHaveLength(1);
  });

  it("distinguishes a missing note from an empty note", async () => {
    await expect(db.saveResearchNote(1, 42, "", "")).rejects.toThrow(
      "NOTE_CONFLICT"
    );
    expect(upserts()).toHaveLength(0);
    await db.saveResearchNote(1, 42, "", null);
    await expect(db.saveResearchNote(1, 42, "different", null)).rejects.toThrow(
      "NOTE_CONFLICT"
    );
    expect(upserts()).toHaveLength(1);
    expect((await db.saveResearchNote(1, 42, "different", "")).content).toBe(
      "different"
    );
  });

  it("rejects stale values without changing content or metadata", async () => {
    state.rows.researchNotes.push(note("current"));
    await expect(db.saveResearchNote(1, 42, "other", "stale")).rejects.toThrow(
      "NOTE_CONFLICT"
    );
    expect(upserts()).toHaveLength(0);
    expect(state.rows.researchNotes).toEqual([note("current")]);
  });

  it("permits a stale same-content replay without rewriting the row", async () => {
    state.rows.researchNotes.push(note("current"));
    expect(await db.saveResearchNote(1, 42, "current", "stale")).toEqual(
      note("current")
    );
    expect(upserts()).toHaveLength(0);
    expect(state.rows.researchNotes).toEqual([note("current")]);
  });

  it("permits the same empty content to be retried with a stale absent expectation", async () => {
    state.rows.researchNotes.push(note(""));
    expect(await db.saveResearchNote(1, 42, "", null)).toEqual(note(""));
    expect(upserts()).toHaveLength(0);
  });

  it("keeps three-argument and explicitly undefined saves unconditional", async () => {
    state.rows.researchNotes.push(note("current"));
    expect((await db.saveResearchNote(1, 42, "legacy")).content).toBe("legacy");
    expect(
      (await db.saveResearchNote(1, 42, "legacy again", undefined)).content
    ).toBe("legacy again");
    expect(upserts()).toHaveLength(2);
  });

  it("rejects unowned papers and inactive users before inspecting or writing a note", async () => {
    state.rows.researchNotes.push(note("private"));
    await expect(
      db.saveResearchNote(2, 42, "steal", "private")
    ).rejects.toThrow("PAPER_NOT_FOUND");
    await expect(
      db.saveResearchNote(3, 42, "steal", "private")
    ).rejects.toThrow("USER_NOT_FOUND");
    expect(
      state.operations.filter(
        op =>
          op.kind === "lock" &&
          !op.storageBudget &&
          op.table === "researchNotes"
      )
    ).toHaveLength(0);
    expect(upserts()).toHaveLength(0);
    expect(state.rows.researchNotes).toEqual([note("private")]);
  });

  it("provides distinct absent and empty edit states only for the owner", async () => {
    expect(await db.getResearchNoteForEdit(1, 42)).toEqual({ exists: false });
    state.rows.researchNotes.push(note(""));
    expect(await db.getResearchNoteForEdit(1, 42)).toEqual({
      exists: true,
      content: "",
    });
    await expect(db.getResearchNoteForEdit(2, 42)).rejects.toThrow(
      "PAPER_NOT_FOUND"
    );
    await expect(db.getResearchNoteForEdit(3, 42)).rejects.toThrow(
      "USER_NOT_FOUND"
    );
  });

  it("fails explicitly when the database is unavailable", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.resetModules();
    const unavailable = await import("./db");
    await expect(unavailable.getResearchNoteForEdit(1, 42)).rejects.toThrow(
      "Database is not available"
    );
  });
});

afterEach(() => {
  expect(process.env.DRIZZLE_DATABASE_URL).toBe("");
  expect(process.env.DATABASE_URL).toBe("");
  vi.unstubAllEnvs();
});
