// Storage-only persistence seam. Executes the actual db.ts/budget source with
// deterministic Drizzle expressions, serialized transactions and rollback.
import { readFileSync, existsSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { TRPCError } from "@trpc/server";
export type Row = Record<string, any>;
export function storageHarness() {
  const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
  const names = /import \{([^}]*?)\} from "\.\.\/drizzle\/schema";/
    .exec(source)![1]
    .split(",")
    .map(s => s.trim())
    .filter(s => s && s !== "InsertUser");
  const tables = Object.fromEntries(
    names.map(name => [
      name,
      new Proxy(
        { $name: name },
        {
          get: (t, key: string) =>
            key === "$name" ? t.$name : { table: name, key },
        }
      ),
    ])
  );
  const state = {
    rows: Object.fromEntries(names.map(n => [n, []])) as Record<string, Row[]>,
    trace: [] as Row[],
    tail: Promise.resolve(),
    failInsert: "",
    invalidBytes: false,
  };
  const expr = (op: string, ...args: any[]) => ({ op, args });
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...args: any[]) => ({
      op: "sql",
      strings: [...strings],
      args,
    }),
    {
      join: (args: any[], separator?: any) => ({ op: "join", args, separator }),
    }
  );
  function value(item: any, ctx: Row): any {
    if (item?.table) return ctx[item.table]?.[item.key];
    if (item?.op === "join")
      return item.args.reduce(
        (total: number, term: any) => total + Number(value(term, ctx)),
        0
      );
    if (item?.op === "sql") {
      const text = item.strings.join("");
      if (text.trim() === "0") return 0;
      if (/octet_length/i.test(text))
        return Buffer.byteLength(
          String(value(item.args[0], ctx) ?? ""),
          "utf8"
        );
      if (/\+/.test(text))
        return (
          Number(value(item.args[0], ctx)) +
          Number(value(item.args[1] ?? text.match(/\+\s*(\d+)/)?.[1] ?? 1, ctx))
        );
      if (/-/.test(text))
        return (
          Number(value(item.args[0], ctx)) -
          Number(value(item.args[1] ?? text.match(/-\s*(\d+)/)?.[1] ?? 1, ctx))
        );
      if (item.args.length === 1) return value(item.args[0], ctx);
      throw new Error(`UNSUPPORTED_STORAGE_SQL:${text}`);
    }
    return item;
  }
  function matches(item: any, ctx: Row): boolean {
    if (!item) return true;
    const [a, b] = item.args;
    switch (item.op) {
      case "sql": {
        const text = item.strings.join("");
        const first = value(a, ctx);
        if (text.includes("is not null")) return first != null;
        if (text.includes("<> ''")) return first !== "";
        if (text.includes("not like"))
          return !String(first ?? "").startsWith("Human review (rejected):");
        throw new Error(`UNSUPPORTED_STORAGE_SQL_PREDICATE:${text}`);
      }
      case "like": {
        const pattern = String(b)
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/%/g, ".*")
          .replace(/_/g, ".");
        return new RegExp(`^${pattern}$`).test(String(value(a, ctx) ?? ""));
      }
      case "and":
        return item.args.every((i: any) => matches(i, ctx));
      case "or":
        return item.args.some((i: any) => matches(i, ctx));
      case "eq":
        return value(a, ctx) === value(b, ctx);
      case "gte":
        return (
          value(a, ctx) != null &&
          value(b, ctx) != null &&
          value(a, ctx) >= value(b, ctx)
        );
      case "gt":
        return (
          value(a, ctx) != null &&
          value(b, ctx) != null &&
          value(a, ctx) > value(b, ctx)
        );
      case "isNull":
        return value(a, ctx) == null;
      case "inArray":
        return b.includes(value(a, ctx));
      case "notInArray":
        return !b.includes(value(a, ctx));
      default:
        throw new Error(`UNSUPPORTED_STORAGE_PREDICATE:${item.op}`);
    }
  }
  function project(spec: any, ctx: Row): any {
    if (spec?.$name) return { ...ctx[spec.$name] };
    if (spec?.table || spec?.op) return value(spec, ctx);
    return Object.fromEntries(
      Object.entries(spec).map(([key, item]) => [key, project(item, ctx)])
    );
  }
  const highWater: Record<string, number> = {};
  const db: any = {
    select(spec?: any) {
      let table: any,
        condition: any,
        limit: number | undefined,
        offset = 0,
        order: any[] = [],
        locked = false;
      const joins: any[] = [];
      const q: any = {
        from(t: any) {
          table = t;
          return q;
        },
        where(c: any) {
          condition = c;
          return q;
        },
        limit(n: number) {
          limit = n;
          return q;
        },
        offset(n: number) {
          offset = n;
          return q;
        },
        orderBy(...items: any[]) {
          order = items;
          return q;
        },
        for(mode: string) {
          if (mode !== "update") throw new Error("BAD_LOCK");
          locked = true;
          return q;
        },
        innerJoin(t: any, c: any) {
          joins.push([t, c]);
          return q;
        },
        then(resolve: any, reject: any) {
          try {
            state.trace.push({
              kind: "select",
              table: table.$name,
              spec,
              limit,
              offset,
              order,
              locked,
              condition,
            });
            let contexts = state.rows[table.$name].map(row => ({
              [table.$name]: row,
            }));
            for (const [t, c] of joins)
              contexts = contexts.flatMap(ctx =>
                state.rows[t.$name]
                  .map(row => ({ ...ctx, [t.$name]: row }))
                  .filter(ctx => matches(c, ctx))
              );
            contexts = contexts.filter(ctx => matches(condition, ctx));
            contexts.sort((a, b) => {
              for (const term of order) {
                const col = term.op === "desc" ? term.args[0] : term;
                const x = value(col, a),
                  y = value(col, b);
                if (x < y) return term.op === "desc" ? 1 : -1;
                if (x > y) return term.op === "desc" ? -1 : 1;
              }
              return 0;
            });
            const result = contexts
              .slice(offset, limit === undefined ? undefined : offset + limit)
              .map(ctx =>
                spec ? project(spec, ctx) : { ...ctx[table.$name] }
              );
            if (state.invalidBytes && spec?.storageBytes)
              for (const row of result) row.storageBytes = "invalid";
            return Promise.resolve(result).then(resolve, reject);
          } catch (e) {
            return Promise.reject(e).then(resolve, reject);
          }
        },
      };
      return q;
    },
    insert(table: any) {
      let input: any, update: any;
      const q: any = {
        values(v: any) {
          input = v;
          return q;
        },
        onDuplicateKeyUpdate(v: any) {
          update = v.set;
          return q;
        },
        then(resolve: any, reject: any) {
          try {
            if (state.failInsert === table.$name)
              throw new Error("STORAGE_TEST_INSERT_FAILURE");
            let id = 0;
            for (const row of Array.isArray(input) ? input : [input]) {
              const rows = state.rows[table.$name];
              const prior =
                update &&
                rows.find(r =>
                  table.$name === "savedPapers"
                    ? r.userId === row.userId &&
                      r.source === row.source &&
                      r.externalId === row.externalId
                    : table.$name === "researchNotes"
                      ? r.userId === row.userId && r.paperId === row.paperId
                      : false
                );
              if (prior) {
                Object.assign(prior, update);
                id = prior.id;
              } else {
                id =
                  Math.max(
                    highWater[table.$name] || 0,
                    ...rows.map(r => Number(r.id) || 0)
                  ) + 1;
                highWater[table.$name] = id;
                rows.push({
                  id,
                  stripeSessionId: null,
                  stripeCheckoutUrl: null,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  status:
                    table.$name === "partnershipRequests" ? "pending" : "draft",
                  ...row,
                });
              }
              state.trace.push({
                kind: "insert",
                table: table.$name,
                input: row,
              });
            }
            return Promise.resolve([{ insertId: id, affectedRows: 1 }]).then(
              resolve,
              reject
            );
          } catch (e) {
            return Promise.reject(e).then(resolve, reject);
          }
        },
      };
      return q;
    },
    update(table: any) {
      return {
        set(updates: any) {
          return {
            async where(condition: any) {
              let count = 0;
              for (const row of state.rows[table.$name])
                if (matches(condition, { [table.$name]: row })) {
                  const ctx = { [table.$name]: { ...row } };
                  for (const [key, item] of Object.entries(updates))
                    row[key] = value(item, ctx);
                  count++;
                }
              state.trace.push({ kind: "update", table: table.$name });
              return [{ affectedRows: count }];
            },
          };
        },
      };
    },
    delete(table: any) {
      return {
        async where(condition: any) {
          const old = state.rows[table.$name];
          highWater[table.$name] = Math.max(
            highWater[table.$name] || 0,
            ...old.map(row => Number(row.id) || 0)
          );
          state.rows[table.$name] = old.filter(
            row => !matches(condition, { [table.$name]: row })
          );
          state.trace.push({ kind: "delete", table: table.$name });
          return [
            { affectedRows: old.length - state.rows[table.$name].length },
          ];
        },
      };
    },
    async transaction(work: any) {
      const previous = state.tail;
      let release!: () => void;
      state.tail = new Promise<void>(resolve => {
        release = resolve;
      });
      await previous;
      const snapshot = structuredClone(state.rows);
      try {
        return await work(db);
      } catch (e) {
        state.rows = snapshot;
        throw e;
      } finally {
        release();
      }
    },
  };
  const forbidden = () => {
    throw new Error("STORAGE_TEST_NETWORK_FORBIDDEN");
  };
  const globals: Row = {
    __storageDb: db,
    ...tables,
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
      ].map(op => [op, (...args: any[]) => expr(op, ...args)])
    ),
    TRPCError,
    Buffer,
    URL,
    console,
    Date,
    Error,
    Map,
    Set,
    Promise,
    Number,
    Math,
    JSON,
    structuredClone,
    createHash,
    randomUUID,
    setTimeout,
    process: { env: {} },
    ENV: {},
    drizzle: forbidden,
    createPool: forbidden,
    fetch: forbidden,
  };
  function evaluate(text: string, suffix: string) {
    const js = stripTypeScriptTypes(
      text.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, ""),
      { mode: "transform" }
    );
    return runInNewContext(`${js}\n${suffix}`, globals);
  }
  const budgetFile = new URL("./storageBudget.ts", import.meta.url);
  let budget: any = {};
  if (existsSync(budgetFile)) {
    const text = readFileSync(budgetFile, "utf8");
    const exports = [
      ...text.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
    ].map(m => m[1]);
    budget = evaluate(text, `({${exports.join(",")}})`);
    Object.assign(globals, budget);
  }
  const exports = [
    ...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
  ].map(m => m[1]);
  const actual = evaluate(
    source,
    `_db = injectedDb; ({${exports.join(",")}})`.replace(
      "injectedDb",
      "__storageDb"
    )
  );
  return { state, actual, budget, db };
}
