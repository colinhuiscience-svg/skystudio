import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  checkPaperdeskCharset,
  runPaperdeskCharsetCheck,
  runPaperdeskCharsetCli,
} from "./check-paperdesk-charset.mjs";

const columns = {
  savedPapers: ["externalId", "title", "authors", "abstract", "url", "pdfUrl"],
  paperAnnotations: ["quote", "note"],
  researchNotes: ["content"],
};

function metadata() {
  return Object.entries(columns).flatMap(([table, names]) =>
    names.map(column => ({
      TABLE_NAME: table,
      COLUMN_NAME: column,
      CHARACTER_SET_NAME: "utf8mb4",
      TABLE_NAME_CASE_MODE: 0,
    }))
  );
}

function labels(issues) {
  return issues.map(issue => `${issue.table}.${issue.column}:${issue.reason}`);
}

test("accepts all nine utf8mb4 columns with uppercase metadata keys", () => {
  const rows = metadata();
  assert.equal(rows.length, 9);
  rows[0].CHARACTER_SET_NAME = "UTF8MB4";
  assert.deepEqual(checkPaperdeskCharset(rows), []);
});

test("reports each missing, utf8mb3, latin1, and NULL charset field", () => {
  const rows = metadata().filter(row => row.COLUMN_NAME !== "title");
  rows.find(row => row.COLUMN_NAME === "authors").CHARACTER_SET_NAME =
    "utf8mb3";
  rows.find(row => row.COLUMN_NAME === "quote").CHARACTER_SET_NAME = "latin1";
  rows.find(row => row.COLUMN_NAME === "content").CHARACTER_SET_NAME = null;
  assert.deepEqual(labels(checkPaperdeskCharset(rows)), [
    "savedPapers.title:missing",
    "savedPapers.authors:non-utf8mb4",
    "paperAnnotations.quote:non-utf8mb4",
    "researchNotes.content:non-utf8mb4",
  ]);
});

test("all targets missing yields nine named issues and unrelated rows do not satisfy them", () => {
  const issues = checkPaperdeskCharset([
    {
      TABLE_NAME: "other",
      COLUMN_NAME: "title",
      CHARACTER_SET_NAME: "utf8mb4",
    },
  ]);
  assert.equal(issues.length, 9);
  assert.deepEqual(
    labels(issues),
    Object.entries(columns).flatMap(([table, names]) =>
      names.map(name => `${table}.${name}:missing`)
    )
  );
});

test("accepts lowercase metadata keys and case-insensitive column identifiers", () => {
  const rows = metadata().map(row => ({
    table_name: row.TABLE_NAME,
    column_name: row.COLUMN_NAME.toUpperCase(),
    character_set_name: row.CHARACTER_SET_NAME,
    table_name_case_mode: 0,
  }));
  assert.deepEqual(checkPaperdeskCharset(rows), []);
});

test("only case-folds table names when the server case mode permits it", () => {
  const rows = metadata().map(row => ({
    ...row,
    TABLE_NAME: row.TABLE_NAME.toLowerCase(),
  }));
  assert.equal(checkPaperdeskCharset(rows).length, 9);
  for (const mode of [1, 2, "1", "2"]) {
    assert.deepEqual(
      checkPaperdeskCharset(
        rows.map(row => ({ ...row, TABLE_NAME_CASE_MODE: mode }))
      ),
      []
    );
  }
  assert.equal(
    checkPaperdeskCharset(
      rows.map(row => ({ ...row, TABLE_NAME_CASE_MODE: undefined }))
    ).length,
    9
  );
});

test("a duplicate bad row cannot be masked by a good row", () => {
  const rows = metadata();
  rows.push({ ...rows[0], CHARACTER_SET_NAME: "utf8" });
  assert.deepEqual(labels(checkPaperdeskCharset(rows)), [
    "savedPapers.externalId:non-utf8mb4",
  ]);
});

test("rejects a malformed rows response", () => {
  assert.throws(() => checkPaperdeskCharset(null), TypeError);
});

test("pool uses a parameterized database and a single metadata-only SELECT, then closes", async () => {
  const database = "fixture' OR 1=1 --";
  const url = `mysql://fixture:secret@fixture.invalid/${encodeURIComponent(database)}?ssl=${encodeURIComponent('{"rejectUnauthorized":true}')}`;
  let config;
  let query;
  let params;
  let closed = false;
  const createPool = options => {
    config = options;
    return {
      async execute(sql, values) {
        query = sql;
        params = values;
        return [metadata()];
      },
      async end() {
        closed = true;
      },
    };
  };
  assert.deepEqual(await runPaperdeskCharsetCheck(url, createPool), []);
  assert.equal(closed, true);
  assert.equal(config.database, database);
  assert.deepEqual(config.ssl, { rejectUnauthorized: true });
  assert.equal(config.multipleStatements, false);
  assert.equal(config.debug, false);
  assert.equal(params[0], database);
  assert.equal(params[1], database);
  assert.equal(params.length, 14);
  assert.equal((query.match(/\?/g) ?? []).length, params.length);
  assert.match(query, /^\s*SELECT\b/i);
  assert.match(query, /\bFROM\s+information_schema\.COLUMNS\b/i);
  assert.doesNotMatch(
    query,
    /\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|REPLACE)\b|;/i
  );
  assert.equal(query.includes(database), false);
});

test("query-parameter database override matches mysql2 URI semantics and scope", async () => {
  let config;
  let params;
  const createPool = options => {
    config = options;
    return {
      async execute(_sql, values) {
        params = values;
        return [metadata()];
      },
      async end() {},
    };
  };
  await runPaperdeskCharsetCheck(
    "mysql://fixture:secret@fixture.invalid/path?database=overridden",
    createPool
  );
  assert.equal(config.database, "overridden");
  assert.deepEqual(params.slice(0, 2), ["overridden", "overridden"]);
});

test("pool closes when the query or metadata evaluation fails", async () => {
  for (const result of ["query error", "invalid rows"]) {
    let closed = false;
    const createPool = () => ({
      async execute() {
        if (result === "query error") throw new Error("simulated failure");
        return [null];
      },
      async end() {
        closed = true;
      },
    });
    await assert.rejects(
      runPaperdeskCharsetCheck("mysql://u:p@fixture.invalid/db", createPool)
    );
    assert.equal(closed, true);
  }
});

test("pool close failure prevents a successful result", async () => {
  const createPool = () => ({
    async execute() {
      return [metadata()];
    },
    async end() {
      throw new Error("simulated close failure");
    },
  });
  await assert.rejects(
    runPaperdeskCharsetCheck("mysql://u:p@fixture.invalid/db", createPool)
  );
});

test("CLI returns zero only for success and names affected fields on failure", async () => {
  const stdout = [];
  const stderr = [];
  const io = {
    stdout: message => stdout.push(message),
    stderr: message => stderr.push(message),
  };
  const ok = await runPaperdeskCharsetCli({
    ...io,
    databaseUrl: "fixture",
    check: async () => [],
  });
  assert.equal(ok, 0);
  assert.match(stdout.join("\n"), /all nine targeted columns are utf8mb4/);
  assert.deepEqual(stderr, []);

  const rows = metadata().filter(row => row.COLUMN_NAME !== "abstract");
  rows.find(row => row.COLUMN_NAME === "note").CHARACTER_SET_NAME = "latin1";
  const failed = await runPaperdeskCharsetCli({
    ...io,
    databaseUrl: "fixture",
    check: async () => checkPaperdeskCharset(rows),
  });
  assert.equal(failed, 1);
  assert.match(stderr.join("\n"), /savedPapers\.abstract: missing/);
  assert.match(
    stderr.join("\n"),
    /paperAnnotations\.note: non-utf8mb4 \(latin1\)/
  );
});

test("CLI redacts raw pool and driver exceptions", async () => {
  const errors = [];
  const status = await runPaperdeskCharsetCli({
    databaseUrl: "fixture",
    check: async () => {
      throw new Error("mysql://user:secret@example.invalid/db");
    },
    stderr: message => errors.push(message),
  });
  assert.equal(status, 1);
  assert.match(
    errors.join("\n"),
    /Connection, metadata query, or pool close failed/
  );
  assert.doesNotMatch(errors.join("\n"), /secret|mysql:\/\//);
});

test("CLI rejects unsafe/invalid DSNs before any connection and does not print secrets", () => {
  const script = fileURLToPath(
    new URL("./check-paperdesk-charset.mjs", import.meta.url)
  );
  for (const databaseUrl of [
    "mysql://user:extremely-secret@fixture.invalid/db?debug=true",
    "mysql://user:extremely-secret@fixture.invalid/db?timezone=extremely-secret",
    "mysql://user:extremely-secret@fixture.invalid/",
  ]) {
    const child = spawnSync(process.execPath, [script], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: "utf8",
      timeout: 3000,
    });
    assert.equal(child.status, 1, child.error?.message);
    assert.match(child.stderr, /failed/i);
    assert.doesNotMatch(
      child.stdout + child.stderr,
      /extremely-secret|mysql:\/\//
    );
  }
});

test("CLI reports missing DATABASE_URL without making a connection", () => {
  const script = fileURLToPath(
    new URL("./check-paperdesk-charset.mjs", import.meta.url)
  );
  const child = spawnSync(process.execPath, [script], {
    env: { ...process.env, DATABASE_URL: "" },
    encoding: "utf8",
    timeout: 3000,
  });
  assert.equal(child.status, 1, child.error?.message);
  assert.match(child.stderr, /DATABASE_URL is required/);
});
