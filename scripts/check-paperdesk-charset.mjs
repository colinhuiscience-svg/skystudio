#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createPool as mysqlCreatePool } from "mysql2/promise";

const TARGETS = [
  [
    "savedPapers",
    ["externalId", "title", "authors", "abstract", "url", "pdfUrl"],
  ],
  ["paperAnnotations", ["quote", "note"]],
  ["researchNotes", ["content"]],
];

// Only the requested column metadata and server identifier-case mode are read.
// On case-sensitive servers, scope to the exact database to avoid confusing
// similarly named databases. MySQL/TiDB column names are case-insensitive.
const METADATA_SQL = `
  SELECT TABLE_NAME, COLUMN_NAME, CHARACTER_SET_NAME,
         @@lower_case_table_names AS TABLE_NAME_CASE_MODE
  FROM information_schema.COLUMNS
  WHERE ((@@lower_case_table_names = 0 AND BINARY TABLE_SCHEMA = BINARY ?)
      OR (@@lower_case_table_names <> 0 AND LOWER(TABLE_SCHEMA) = LOWER(?)))
    AND (
      (LOWER(TABLE_NAME) = LOWER(?) AND LOWER(COLUMN_NAME) IN (LOWER(?), LOWER(?), LOWER(?), LOWER(?), LOWER(?), LOWER(?)))
      OR (LOWER(TABLE_NAME) = LOWER(?) AND LOWER(COLUMN_NAME) IN (LOWER(?), LOWER(?)))
      OR (LOWER(TABLE_NAME) = LOWER(?) AND LOWER(COLUMN_NAME) IN (LOWER(?)))
    )
`;

/**
 * Inspect information_schema.COLUMNS rows without I/O. Returns one issue for
 * each missing or non-utf8mb4 target. Both uppercase MySQL/TiDB metadata keys
 * and lowercase driver/fixture keys are accepted. Table names are folded only
 * when the server reports case-insensitive table lookup (mode 1 or 2).
 */
export function checkPaperdeskCharset(rows) {
  if (!Array.isArray(rows))
    throw new TypeError("Metadata rows must be an array");

  const issues = [];
  for (const [table, columns] of TARGETS) {
    for (const column of columns) {
      const matches = rows.filter(row => {
        if (!row) return false;
        const rowTable = row.TABLE_NAME ?? row.table_name;
        const rowColumn = row.COLUMN_NAME ?? row.column_name;
        const mode = row.TABLE_NAME_CASE_MODE ?? row.table_name_case_mode;
        const folded = mode === 1 || mode === 2 || mode === "1" || mode === "2";
        return (
          typeof rowTable === "string" &&
          typeof rowColumn === "string" &&
          (folded
            ? rowTable.toLowerCase() === table.toLowerCase()
            : rowTable === table) &&
          rowColumn.toLowerCase() === column.toLowerCase()
        );
      });
      if (matches.length === 0) {
        issues.push({ table, column, reason: "missing" });
        continue;
      }
      // A duplicate with a bad value is never allowed to hide behind a good one.
      const invalid = matches.find(row => {
        const charset = row.CHARACTER_SET_NAME ?? row.character_set_name;
        return (
          typeof charset !== "string" || charset.toLowerCase() !== "utf8mb4"
        );
      });
      if (invalid) {
        const charset =
          invalid.CHARACTER_SET_NAME ?? invalid.character_set_name;
        issues.push({
          table,
          column,
          reason: "non-utf8mb4",
          charset:
            typeof charset === "string" && /^[a-z0-9_]+$/i.test(charset)
              ? charset
              : null,
        });
      }
    }
  }
  return issues;
}

// Keep URL support explicit: driver debug/formatting and unknown options can
// emit connection-string fragments or change result shapes. Reject instead of
// silently changing their meaning. TLS options are passed through to mysql2.
const ALLOWED_URL_OPTIONS = new Set([
  "host",
  "port",
  "database",
  "user",
  "password",
  "password1",
  "password2",
  "password3",
  "ssl",
  "socketPath",
  "charset",
  "charsetNumber",
  "connectTimeout",
  "enableKeepAlive",
  "keepAliveInitialDelay",
  "localAddress",
  "compress",
  "connectAttributes",
  "timezone",
]);

function parseConnectionOptions(databaseUrl) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  let url;
  try {
    url = new URL(databaseUrl);
    if (url.protocol !== "mysql:") throw new Error();
    const options = {
      host: decodeURIComponent(url.hostname),
      port: url.port ? Number(url.port) : undefined,
      database: decodeURIComponent(url.pathname.slice(1)),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
    // Match mysql2 URI handling: query options override URL components and
    // JSON-looking option values are parsed before being passed to the driver.
    for (const [key, value] of url.searchParams) {
      if (!ALLOWED_URL_OPTIONS.has(key)) throw new Error();
      try {
        options[key] = JSON.parse(value);
      } catch {
        options[key] = value;
      }
    }
    if (typeof options.database !== "string" || options.database.length === 0) {
      throw new Error();
    }
    // mysql2 otherwise logs an invalid timezone verbatim.
    if (
      options.timezone &&
      (typeof options.timezone !== "string" ||
        !/^(?:local|Z|[ +-]\d\d:\d\d)$/.test(options.timezone))
    ) {
      throw new Error();
    }
    return options;
  } catch {
    // URL and driver errors may contain credentials; never echo them.
    throw new Error(
      "DATABASE_URL is invalid or uses an unsupported option; use a MySQL URL with an explicit database"
    );
  }
}

/** Run the check using a pool factory; injectable for network-free tests. */
export async function runPaperdeskCharsetCheck(
  databaseUrl,
  createPool = mysqlCreatePool
) {
  const options = parseConnectionOptions(databaseUrl);
  let pool;
  try {
    pool = createPool({
      ...options,
      connectionLimit: 1,
      multipleStatements: false,
      namedPlaceholders: false,
      rowsAsArray: false,
      nestTables: false,
      debug: false,
    });
    const parameters = [options.database, options.database];
    for (const [table, columns] of TARGETS) parameters.push(table, ...columns);
    const [rows] = await pool.execute(METADATA_SQL, parameters);
    return checkPaperdeskCharset(rows);
  } finally {
    if (pool) await pool.end();
  }
}

export async function runPaperdeskCharsetCli({
  databaseUrl,
  check = runPaperdeskCharsetCheck,
  stdout = console.log,
  stderr = console.error,
}) {
  try {
    const issues = await check(databaseUrl);
    if (issues.length) {
      stderr("Paper Desk charset check failed:");
      for (const { table, column, reason, charset } of issues) {
        stderr(
          `- ${table}.${column}: ${reason}${reason === "non-utf8mb4" ? ` (${charset ?? "NULL or invalid"})` : ""}`
        );
      }
      stderr(
        "Missing may also mean the checking account cannot see the column metadata."
      );
      return 1;
    }
    stdout(
      "Paper Desk charset check passed: all nine targeted columns are utf8mb4."
    );
    return 0;
  } catch (error) {
    // Do not output raw mysql2/URL exceptions, which may include secrets.
    const message =
      error?.message === "DATABASE_URL is required" ||
      error?.message ===
        "DATABASE_URL is invalid or uses an unsupported option; use a MySQL URL with an explicit database"
        ? error.message
        : "Connection, metadata query, or pool close failed; check configuration, TLS, connectivity, and metadata permissions.";
    stderr(`Paper Desk charset check failed: ${message}`);
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = await runPaperdeskCharsetCli({
    databaseUrl: process.env.DATABASE_URL,
  });
}
