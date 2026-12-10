// Test-only compatibility for older source-evaluation persistence suites. No
// production policy is mocked: load the actual storageBudget.ts and evaluate
// OCTET_LENGTH/current bounded projections missing from the old fake driver.
import { TRPCError } from "@trpc/server";
// @ts-expect-error Existing test-only VM loader is JavaScript.
import { loadIntegratedSource } from "./tests-integration-fix-runtime.mjs";
export function storageBudgetGlobals(globals: Record<string, any>) {
  const articleReactions =
    globals.articleReactions ??
    new Proxy(
      { $name: "articleReactions" },
      {
        get: (target, key: string) =>
          key === "$name"
            ? target.$name
            : { table: "articleReactions", key },
      }
    );
  const paperAnnotationOperations =
    globals.paperAnnotationOperations ??
    new Proxy(
      { $name: "paperAnnotationOperations" },
      {
        get: (target, key: string) =>
          key === "$name"
            ? target.$name
            : { table: "paperAnnotationOperations", key },
      }
    );
  return loadIntegratedSource(
    "./storageBudget.ts",
    { ...globals, articleReactions, paperAnnotationOperations, TRPCError },
    {}
  );
}
export function withStorageBudgetQueries(
  db: any,
  getRows: () => Record<string, any[]>,
  getOperations: () => any[],
  getVirtual: () => Array<{
    userId: number;
    paperId: number;
    count: number;
  }> = () => []
) {
  const original = db.select.bind(db);
  function value(input: any, row: any): any {
    if (input?.table) return row[input.key];
    if (input?.op === "join")
      return input.args.reduce(
        (sum: number, term: any) => sum + Number(value(term, row)),
        0
      );
    if (input?.op === "sql") {
      const text = input.strings.join("");
      if (/octet_length/i.test(text))
        return Buffer.byteLength(
          String(value(input.args[0], row) ?? ""),
          "utf8"
        );
      if (text.trim() === "0") return 0;
      if (input.args.length === 1) return value(input.args[0], row);
      throw new Error("UNSUPPORTED_STORAGE_COMPAT_SQL");
    }
    return input;
  }
  function matches(input: any, row: any): boolean {
    if (!input) return true;
    const [a, b] = input.args;
    if (input.op === "and")
      return input.args.every((c: any) => matches(c, row));
    if (input.op === "or") return input.args.some((c: any) => matches(c, row));
    if (input.op === "eq") return value(a, row) === value(b, row);
    if (input.op === "gte") return value(a, row) >= value(b, row);
    throw new Error("UNSUPPORTED_STORAGE_COMPAT_PREDICATE");
  }
  db.select = (spec?: any) => {
    if (!spec?.storageId && !spec?.storageBytes) return original(spec);
    let table: any,
      condition: any,
      limit: number | undefined,
      order: any[] = [],
      locked = false;
    const query: any = {
      from(t: any) {
        table = t;
        return query;
      },
      where(c: any) {
        condition = c;
        return query;
      },
      orderBy(...c: any[]) {
        order = c;
        return query;
      },
      limit(n: number) {
        limit = n;
        return query;
      },
      for(mode: string) {
        if (mode !== "update") throw new Error("STORAGE_CURRENT_READ_REQUIRED");
        locked = true;
        getOperations().push({
          kind: "lock",
          table: table.$name,
          mode,
          storageBudget: true,
        });
        return query;
      },
      then(resolve: any, reject: any) {
        try {
          if (!locked || limit === undefined || limit > 100_001)
            throw new Error("STORAGE_BOUNDED_CURRENT_READ_REQUIRED");
          let rows = [...(getRows()[table.$name] ?? [])];
          if (table.$name === "paperAnnotationOperations")
            for (const group of getVirtual()) {
              const base = {
                userId: group.userId,
                paperId: group.paperId,
                createdAt: new Date("2020-01-01"),
                operationId: "a".repeat(36),
                requestFingerprint: "a".repeat(64),
              };
              if (!matches(condition, base)) continue;
              for (let i = 0; i < Math.min(group.count, limit); i++)
                rows.push(base);
            }
          rows = rows.filter(row => matches(condition, row));
          rows.sort((a, b) => {
            for (const item of order) {
              const x = value(item, a),
                y = value(item, b);
              if (x < y) return -1;
              if (x > y) return 1;
            }
            return 0;
          });
          const result = rows
            .slice(0, limit)
            .map(row =>
              Object.fromEntries(
                Object.entries(spec).map(([key, input]) => [
                  key,
                  value(input, row),
                ])
              )
            );
          return Promise.resolve(result).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return query;
  };
  return db;
}

export function clearStorageTestEnvironment(
  stubEnv: (key: string, value: string) => unknown
) {
  for (const key of Object.keys(process.env))
    if (
      /DATABASE_URL|DRIZZLE_DATABASE_URL|API_KEY|SECRET|ACCESS_TOKEN|QWEN|RESEND|STRIPE|OPENAI|OLLAMA|BUILT_IN_FORGE|AWS_|ANTHROPIC|GEMINI|LLM_/i.test(
        key
      )
    )
      stubEnv(key, "");
  stubEnv("DATABASE_URL", "");
  stubEnv("DRIZZLE_DATABASE_URL", "");
}
