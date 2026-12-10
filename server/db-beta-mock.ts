// Test-only Drizzle seam: no connection or managed database is ever used.
export const names = [
  "users",
  "articles",
  "articleReactions",
  "articleRevisions",
  "betaFeedback",
  "betaInvites",
  "blockedUsers",
  "coinTransactions",
  "conciergeMessages",
  "emailVerificationTokens",
  "feedback",
  "moderationReports",
  "notifications",
  "paperAnnotations",
  "passwordResetTokens",
  "partnershipRequests",
  "partnerships",
  "platformSettings",
  "productEvents",
  "purchases",
  "researchNotes",
  "savedPapers",
  "stripeEvents",
  "teamConciergeMessages",
  "teamMembers",
  "teams",
  "testerRegistrations",
];
export const schema: Record<string, any> = Object.fromEntries(
  names.map(name => [
    name,
    new Proxy(
      { $name: name },
      {
        get(target: any, key: string) {
          return key in target ? target[key] : { table: name, key };
        },
      }
    ),
  ])
);
export const state = {
  rows: {} as Record<string, any[]>,
  operations: [] as any[],
  tail: Promise.resolve(),
  affectedOverride: null as number | null,
  failInsertTable: null as string | null,
};
export function reset() {
  state.rows = Object.fromEntries(names.map(name => [name, []]));
  state.operations = [];
  state.tail = Promise.resolve();
  state.affectedOverride = null;
  state.failInsertTable = null;
}
export function expression(op: string, ...args: any[]) {
  return { op, args };
}
export function tagged(strings: TemplateStringsArray, ...args: any[]) {
  return { op: "sql", strings: [...strings], args };
}
(tagged as any).join = (items: any[]) => expression("join", ...items);
function value(item: any, context: any): any {
  return item?.table ? context[item.table]?.[item.key] : item;
}
function matches(condition: any, context: any): boolean {
  if (!condition) return true;
  const [a, b] = condition.args || [];
  switch (condition.op) {
    case "eq":
      return value(a, context) === value(b, context);
    case "gte":
      return value(a, context) >= value(b, context);
    case "gt":
      return value(a, context) > value(b, context);
    case "isNull":
      return value(a, context) == null;
    case "and":
      return condition.args.every((c: any) => matches(c, context));
    case "or":
      return condition.args.some((c: any) => matches(c, context));
    default:
      throw new Error("Unsupported test predicate");
  }
}
function project(spec: any, context: any): any {
  if (spec?.$name) return { ...context[spec.$name] };
  if (spec?.table) return value(spec, context);
  if (spec?.op === "sql") return undefined;
  if (spec && typeof spec === "object")
    return Object.fromEntries(
      Object.entries(spec).map(([key, val]) => [key, project(val, context)])
    );
  return spec;
}
function setValue(item: any, context: any): any {
  if (item?.op !== "sql") return item;
  const text = item.strings.join("");
  if (text.includes("+"))
    return (
      Number(value(item.args[0], context)) +
      Number(value(item.args[1] ?? text.match(/\+\s*(\d+)/)?.[1] ?? 1, context))
    );
  if (text.includes("-"))
    return (
      Number(value(item.args[0], context)) -
      Number(value(item.args[1] ?? text.match(/-\s*(\d+)/)?.[1] ?? 1, context))
    );
  throw new Error("Unsupported test update expression");
}
export function makeDb(): any {
  const db: any = {
    select(spec?: any) {
      let table: any, condition: any, limit: number | undefined;
      let groupColumns: any[] = [];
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
        orderBy() {
          return q;
        },
        groupBy(...columns: any[]) {
          groupColumns = columns;
          return q;
        },
        for(mode: string) {
          state.operations.push({
            kind: "lock",
            table: table.$name,
            mode,
            ids: state.rows[table.$name]
              .filter(row => matches(condition, { [table.$name]: row }))
              .map(row => row.id),
          });
          return q;
        },
        innerJoin(t: any, c: any) {
          joins.push([t, c]);
          return q;
        },
        then(resolve: any, reject: any) {
          try {
            let contexts = state.rows[table.$name].map(row => ({
              [table.$name]: row,
            }));
            for (const [joinTable, c] of joins)
              contexts = contexts.flatMap(ctx =>
                state.rows[joinTable.$name]
                  .map(row => ({ ...ctx, [joinTable.$name]: row }))
                  .filter(ctx => matches(c, ctx))
              );
            contexts = contexts.filter(ctx => matches(condition, ctx));
            const countSpec =
              spec &&
              Object.values(spec).some(
                (v: any) =>
                  v?.op === "sql" && v.strings.join("").includes("count(")
              );
            if (groupColumns.length) {
              const groups = new Map<string, any[]>();
              for (const ctx of contexts) {
                const key = JSON.stringify(
                  groupColumns.map(column => value(column, ctx))
                );
                const rows = groups.get(key) || [];
                rows.push(ctx);
                groups.set(key, rows);
              }
              const groupedContexts = [...groups.values()].map(rows => rows[0]);
              const groupedResult = countSpec
                ? groupedContexts.map(ctx => {
                    const key = JSON.stringify(
                      groupColumns.map(column => value(column, ctx))
                    );
                    const rows = groups.get(key) || [];
                    return Object.fromEntries(
                      Object.entries(spec).map(([field, rawExpression]) => {
                        const expression: any = rawExpression;
                        return [
                        field,
                        expression?.op === "sql" &&
                        expression.strings.join("").includes("count(")
                          ? rows.length
                          : project(expression, ctx),
                        ];
                      })
                    );
                  })
                : groupedContexts.map(ctx =>
                    spec ? project(spec, ctx) : { ...ctx[table.$name] }
                  );
              return Promise.resolve(groupedResult).then(resolve, reject);
            }
            const result = countSpec
              ? [
                  Object.fromEntries(
                    Object.entries(spec).map(([key]) => [key, contexts.length])
                  ),
                ]
              : contexts
                  .slice(0, limit)
                  .map(ctx =>
                    spec ? project(spec, ctx) : { ...ctx[table.$name] }
                  );
            return Promise.resolve(result).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        },
      };
      return q;
    },
    insert(table: any) {
      let input: any,
        duplicate = false;
      const q: any = {
        values(v: any) {
          input = v;
          return q;
        },
        onDuplicateKeyUpdate() {
          duplicate = true;
          return q;
        },
        then(resolve: any, reject: any) {
          try {
            if (state.failInsertTable === table.$name)
              throw new Error("TEST_INSERT_FAILURE");
            const rows = Array.isArray(input) ? input : [input];
            let id = 0;
            for (const row of rows) {
              if (
                table.$name === "feedback" &&
                row.submissionHash != null &&
                state.rows.feedback.some(
                  r =>
                    r.authorId === row.authorId &&
                    r.submissionHash === row.submissionHash
                )
              )
                throw new Error("DUPLICATE_FEEDBACK_SUBMISSION");
              if (
                duplicate &&
                table.$name === "blockedUsers" &&
                state.rows.blockedUsers.some(
                  r =>
                    r.blockerId === row.blockerId &&
                    r.blockedId === row.blockedId
                )
              )
                continue;
              if (
                table.$name === "users" &&
                state.rows.users.some(r => r.email && r.email === row.email)
              )
                throw new Error("DUPLICATE_EMAIL");
              id =
                Math.max(
                  0,
                  ...state.rows[table.$name].map(r => Number(r.id) || 0)
                ) + 1;
              state.rows[table.$name].push({
                id,
                createdAt: new Date(),
                sessionVersion: 0,
                rewardedAt: null,
                rewardAmount: 0,
                status:
                  table.$name === "partnershipRequests"
                    ? "pending"
                    : table.$name === "moderationReports"
                      ? "open"
                      : undefined,
                ...row,
              });
              state.operations.push({
                kind: "insert",
                table: table.$name,
                input: row,
              });
            }
            return Promise.resolve([
              { insertId: id, affectedRows: rows.length },
            ]).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        },
      };
      return q;
    },
    update(table: any) {
      let update: any;
      return {
        set(v: any) {
          update = v;
          return {
            async where(condition: any) {
              let changed = 0;
              for (const row of state.rows[table.$name])
                if (
                  matches(condition, { [table.$name]: row }) &&
                  state.affectedOverride !== 0
                ) {
                  const ctx = { [table.$name]: { ...row } };
                  for (const [key, val] of Object.entries(update))
                    row[key] = setValue(val, ctx);
                  changed++;
                }
              state.operations.push({
                kind: "update",
                table: table.$name,
                input: update,
              });
              const affectedRows = state.affectedOverride ?? changed;
              state.affectedOverride = null;
              return [{ affectedRows }];
            },
          };
        },
      };
    },
    delete(table: any) {
      return {
        async where(condition: any) {
          const before = state.rows[table.$name].length;
          state.rows[table.$name] = state.rows[table.$name].filter(
            row => !matches(condition, { [table.$name]: row })
          );
          state.operations.push({ kind: "delete", table: table.$name });
          return [{ affectedRows: before - state.rows[table.$name].length }];
        },
      };
    },
    async transaction(fn: any) {
      const previous = state.tail;
      let release!: () => void;
      state.tail = new Promise<void>(r => {
        release = r;
      });
      await previous;
      const snapshot = structuredClone(state.rows);
      try {
        return await fn(db);
      } catch (error) {
        state.rows = snapshot;
        throw error;
      } finally {
        release();
      }
    },
  };
  return db;
}
reset();
