import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { TRPCError } from "@trpc/server";
import {
  loadIntegratedSource,
  makeExtendedDb,
} from "./tests-integration-fix-runtime.mjs";
export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
process.env.DATABASE_URL = "";
process.env.STRIPE_SECRET_KEY = "sk_test_offline_fixture_never_valid";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_offline_fixture_never_valid";
const { withStorageBudgetQueries } = loadIntegratedSource(
  "./storage-budget-compat.ts",
  { TRPCError, loadIntegratedSource }
);
const importCode = code =>
  import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
export const mock = await importCode(
  stripTypeScriptTypes(
    await fs.readFile(path.join(root, "server/db-beta-mock.ts"), "utf8")
  )
);
export let requests = [];
globalThis.fetch = async (url, options = {}) => {
  requests.push({
    url: String(url),
    options,
    params: new URLSearchParams(options.body),
  });
  if (!String(url).startsWith("https://api.stripe.com/"))
    throw Error("BLOCKED_UNEXPECTED_FETCH");
  return {
    ok: true,
    status: 200,
    json: async () => ({
      id: "cs_offline_created",
      url: "https://checkout.stripe.com/c/pay/offline",
    }),
    text: async () => "",
  };
};
const schema = {
  ...mock.schema,
  paperAnnotationOperations: new Proxy(
    { $name: "paperAnnotationOperations" },
    {
      get: (target, key) =>
        key === "$name"
          ? target.$name
          : { table: "paperAnnotationOperations", key },
    }
  ),
  InsertUser: undefined,
};
const forbidden = () => {
  throw Error("BLOCKED_REAL_DATABASE_DRIVER");
};
const cache = new Map();
const synthetic = (id, obj) =>
  new vm.SyntheticModule(
    Object.keys(obj),
    function () {
      for (const [k, v] of Object.entries(obj)) this.setExport(k, v);
    },
    { identifier: id }
  );
async function load(id) {
  if (cache.has(id)) return cache.get(id);
  let mod;
  if (id === "drizzle-orm")
    mod = synthetic(id, {
      ...Object.fromEntries(
        [
          "and",
          "desc",
          "eq",
          "gt",
          "gte",
          "inArray",
          "notInArray",
          "like",
          "isNull",
          "isNotNull",
          "or",
        ].map(n => [n, (...a) => mock.expression(n, ...a)])
      ),
      sql: mock.tagged,
    });
  else if (id === "@trpc/server") mod = synthetic(id, { TRPCError });
  else if (id === "@shared/articleReactions")
    mod = synthetic(id, {
      ARTICLE_REACTION_KEYS: ["support", "curious", "useful", "inspiring"],
      ARTICLE_REACTION_EMOJI: {
        support: "❤️",
        curious: "🔎",
        useful: "💡",
        inspiring: "✨",
      },
      ARTICLE_REACTION_LABELS: {
        support: "Support",
        curious: "Curious",
        useful: "Useful",
        inspiring: "Inspiring",
      },
    });
  else if (id === "drizzle-orm/mysql2")
    mod = synthetic(id, { drizzle: forbidden });
  else if (id === "mysql2/promise")
    mod = synthetic(id, { createPool: forbidden });
  else if (id.endsWith("/drizzle/schema.ts")) mod = synthetic(id, schema);
  else if (id.endsWith("/_core/env.ts")) mod = synthetic(id, { ENV: {} });
  else if (id === "node:crypto")
    mod = synthetic(id, { default: crypto, ...crypto });
  else {
    if (!id.startsWith(root + "/"))
      throw Error("BLOCKED_UNEXPECTED_MODULE:" + id);
    let source = await fs.readFile(id, "utf8");
    if (id === root + "/server/db.ts") {
      const before = source.indexOf("export async function getDb() {"),
        after = source.indexOf(
          "// Explicitly allow self-facing fields;",
          before
        );
      if (before < 0 || after < before)
        throw Error("DB_INJECTION_BOUNDARY_CHANGED");
      source =
        source.slice(0, before) +
        'export async function getDb(){if(process.env.DATABASE_URL!=="")throw Error("NONEMPTY_DB_URL");return globalThis.billingMockDb;}\n' +
        source.slice(after);
    }
    mod = new vm.SourceTextModule(
      stripTypeScriptTypes(source, { mode: "transform" }),
      { identifier: id }
    );
  }
  cache.set(id, mod);
  return mod;
}
const entry = await load(root + "/server/stripe.ts");
await entry.link(async (spec, ref) =>
  load(
    spec.startsWith(".")
      ? path.resolve(path.dirname(ref.identifier), spec) + ".ts"
      : spec
  )
);
await entry.evaluate();
export const stripe = entry.namespace;
export const db = cache.get(root + "/server/db.ts").namespace;
export async function auth() {
  const m = await load(root + "/client/src/lib/authSession.ts");
  if (m.status === "unlinked")
    await m.link(() => {
      throw Error("UNEXPECTED_AUTH_IMPORT");
    });
  if (m.status === "linked") await m.evaluate();
  return m.namespace;
}
function memoryDb() {
  const db = withStorageBudgetQueries(
      makeExtendedDb(mock.state),
      () => mock.state.rows,
      () => mock.state.operations
    ),
    originalInsert = db.insert.bind(db);
  db.insert = table => {
    if (!["purchases", "stripeEvents"].includes(table.$name))
      return originalInsert(table);
    let input, duplicateSet;
    const q = {
      values(v) {
        input = v;
        return q;
      },
      onDuplicateKeyUpdate({ set }) {
        duplicateSet = set;
        return q;
      },
      then(resolve, reject) {
        return Promise.resolve()
          .then(() => {
            if (mock.state.failInsertTable === table.$name)
              throw Error("TEST_INSERT_FAILURE");
            const rows = mock.state.rows[table.$name];
            const existing = rows.find(r =>
              table.$name === "stripeEvents"
                ? r.id === input.id
                : (input.stripeSessionId &&
                    r.stripeSessionId === input.stripeSessionId) ||
                  (input.checkoutIdempotencyKey &&
                    r.checkoutIdempotencyKey === input.checkoutIdempotencyKey)
            );
            if (existing) {
              if (!duplicateSet) {
                const e = Error("ER_DUP_ENTRY");
                e.code = "ER_DUP_ENTRY";
                throw e;
              }
              Object.assign(existing, duplicateSet);
              return [{ insertId: 0, affectedRows: 2 }];
            }
            const id =
              input.id ?? Math.max(0, ...rows.map(r => Number(r.id) || 0)) + 1;
            rows.push({ id, createdAt: new Date(), ...input });
            return [{ insertId: id, affectedRows: 1 }];
          })
          .then(resolve, reject);
      },
    };
    return q;
  };
  return db;
}
export function reset(overrides = {}) {
  mock.reset();
  requests.length = 0;
  mock.state.rows.users.push({
    id: 1,
    email: "student1@example.invalid",
    coins: 10,
    aiCredits: 0,
    premium: false,
    planTier: "free",
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    ...overrides,
  });
  globalThis.billingMockDb = memoryDb();
}
let seq = 0;
export async function event(type, object, overrides = {}, header) {
  const ev = {
    id: "evt_offline_" + ++seq,
    created: Math.floor(Date.now() / 1000),
    type,
    livemode: false,
    data: { object },
    ...overrides,
  };
  const body = Buffer.from(JSON.stringify(ev)),
    t = Math.floor(Date.now() / 1000).toString(),
    sig = crypto
      .createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET)
      .update(`${t}.${body}`)
      .digest("hex");
  const res = {
    statusCode: 200,
    status(n) {
      this.statusCode = n;
      return this;
    },
    send(x) {
      this.body = x;
      return this;
    },
    json(x) {
      this.body = x;
      return this;
    },
  };
  await stripe.handleStripeWebhook(
    {
      body,
      headers: {
        "stripe-signature": header?.(body, t, sig) ?? `t=${t},v1=${sig}`,
      },
    },
    res
  );
  return { ev, res };
}
export function paidSession(overrides = {}) {
  return {
    id: "cs_offline_paid",
    metadata: { user_id: "1", product_id: "nebula" },
    customer: "cus_offline_plan",
    subscription: "sub_offline_plan",
    payment_status: "paid",
    amount_total: 800,
    currency: "usd",
    ...overrides,
  };
}
export const assertEmptyDb = () => {
  if (process.env.DATABASE_URL !== "") throw Error("NONEMPTY_DB_URL");
};
