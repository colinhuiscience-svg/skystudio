import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";

// This test seam does not modify source or the host environment. It evaluates
// the integrated source with synthetic dependencies and an isolated process.
export function loadIntegratedSource(relativeFile, globals = {}, env = {}) {
  assert.equal(
    process.env.DATABASE_URL,
    "",
    "Host DATABASE_URL must remain empty"
  );
  const source = readFileSync(new URL(relativeFile, import.meta.url), "utf8");
  const names = [
    ...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm),
  ].map(match => match[1]);
  const javascript = stripTypeScriptTypes(
    source.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, ""),
    { mode: "transform" }
  );
  return vm.runInNewContext(
    `${javascript}\n({${names.join(",")}})`,
    {
      console,
      Date,
      Error,
      Map,
      Set,
      Promise,
      structuredClone,
      Buffer,
      AbortController,
      URL,
      URLSearchParams,
      createHash,
      randomUUID,
      process: { env, cwd: () => process.cwd() },
      setTimeout: (...args) => setTimeout(...args),
      clearTimeout: (...args) => clearTimeout(...args),
      fetch() {
        throw new Error("UNMOCKED_NETWORK_FORBIDDEN");
      },
      ...globals,
    },
    { filename: new URL(relativeFile, import.meta.url).pathname }
  );
}

export function makeExtendedDb(externalState) {
  // Reuse the reviewed fake without editing it; bind its operations to the same
  // test state. These additions evaluate queries, never waive storage policy.
  let source = readFileSync(
    new URL("./db-beta-mock.ts", import.meta.url),
    "utf8"
  );
  const start = source.indexOf("export const state = {");
  const end = source.indexOf("export function reset()", start);
  assert.ok(
    start >= 0 && end > start,
    "Shared test-state injection boundary changed"
  );
  source =
    source.slice(0, start) +
    "const state = externalState;\n" +
    source.slice(end);
  source = source.replace(/\nreset\(\);\s*$/, "\n");
  source = source.replace(
    'case "gte":',
    `case 'inArray': return b.includes(value(a, context));
    case 'notInArray': return !b.includes(value(a, context));
    case 'like': return sqlLike(String(value(a, context) ?? ''), String(b));
    case 'sql': {
      const text = condition.strings.join('').trim();
      const current = value(a, context);
      if (/^is not null$/i.test(text)) return current != null;
      if (/^<>\\s*''$/.test(text)) return current != null && current !== '';
      const excluded = text.match(/^not like\\s+'([^']+)'$/i);
      if (excluded) return current != null && !sqlLike(String(current), excluded[1]);
      throw new Error('UNSUPPORTED_TEST_SQL_PREDICATE');
    }
    case "gte":`
  );
  const replace = (before, after) => {
    assert.ok(
      source.includes(before),
      `Extended fake boundary changed: ${before}`
    );
    source = source.replace(before, after);
  };
  replace(
    "let table: any, condition: any, limit: number | undefined;",
    "let table: any, condition: any, limit: number | undefined, offset = 0, ordering: any[] = [];"
  );
  replace(
    "orderBy() {\n          return q;\n        },",
    "orderBy(...args: any[]) { ordering = args; return q; },\n        offset(n: number) { offset = n; return q; },"
  );
  replace(
    "contexts = contexts.filter(ctx => matches(condition, ctx));",
    `contexts = contexts.filter(ctx => matches(condition, ctx));
            contexts.sort((a, b) => {
              for (const term of ordering) {
                const descending = term?.op === 'desc';
                const column = descending ? term.args[0] : term;
                const rawA = value(column, a), rawB = value(column, b);
                const av = rawA instanceof Date ? rawA.getTime() : rawA;
                const bv = rawB instanceof Date ? rawB.getTime() : rawB;
                if (av !== bv) return (av == null ? -1 : bv == null ? 1 : av < bv ? -1 : 1) * (descending ? -1 : 1);
              }
              return 0;
            });`
  );
  replace(
    ".slice(0, limit)",
    ".slice(offset, limit === undefined ? undefined : offset + limit)"
  );
  replace(
    "return item?.table ? context[item.table]?.[item.key] : item;",
    "return scalarValue(item, context);"
  );
  replace(
    'if (spec?.op === "sql") return undefined;',
    'if (spec?.op === "sql" || spec?.op === "join") return value(spec, context);'
  );
  replace(
    'v?.op === "sql" && v.strings.join("").includes("count(")',
    'v?.op === "sql" && !/select/i.test(v.strings.join("")) && v.strings.join("").includes("count(")'
  );
  // Older fixtures predate the durable annotation-operation table.
  externalState.rows.paperAnnotationOperations ??= [];
  const scalarValue = (item, context) => {
    if (item?.table) return context[item.table]?.[item.key];
    if (item?.op === "join")
      return item.args.reduce(
        (sum, term) => sum + Number(scalarValue(term, context)),
        0
      );
    if (item?.op !== "sql") return item;
    const text = item.strings.join("");
    if (/octet_length/i.test(text))
      return Buffer.byteLength(
        String(scalarValue(item.args[0], context) ?? ""),
        "utf8"
      );
    if (text.trim() === "0") return 0;
    if (/select[\s\S]*count\(\*\)/i.test(text)) {
      const excluded =
        item.args.find(arg => arg?.op === "notInArray")?.args[1] ?? [];
      return externalState.rows.feedback.filter(
        row =>
          row.articleId === context.articles?.id &&
          row.status === "approved" &&
          !excluded.includes(row.authorId)
      ).length;
    }
    if (item.args.length === 1) return scalarValue(item.args[0], context);
    throw new Error("UNSUPPORTED_TEST_SCALAR_SQL");
  };
  const javascript = stripTypeScriptTypes(source.replace(/^export /gm, ""), {
    mode: "transform",
  });
  const sqlLike = (value, pattern) => {
    let regex = "^";
    for (const char of pattern)
      regex +=
        char === "%"
          ? ".*"
          : char === "_"
            ? "."
            : /[.*+?^${}()|[\]\\]/.test(char)
              ? "\\" + char
              : char;
    return new RegExp(regex + "$", "i").test(value);
  };
  const makeDb = vm.runInNewContext(`${javascript}\nmakeDb`, {
    externalState,
    sqlLike,
    scalarValue,
    structuredClone,
    Date,
    Error,
    Promise,
  });
  return makeDb();
}
