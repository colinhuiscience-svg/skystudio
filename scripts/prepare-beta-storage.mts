import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createConnection } from "mysql2/promise";

// One-shot deployment preparation, NOT a test or a seed/provisioning script.
if (
  process.env.SKY_BETA_STORAGE_PREPARE !==
  "APPLY_REVIEWED_STORAGE_AND_FEEDBACK_MIGRATION_18"
) {
  throw new Error("EXPLICIT_REVIEWED_PREPARATION_REQUIRED");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_REQUIRED");
const journal = JSON.parse(
  readFileSync("drizzle/meta/_journal.json", "utf8")
) as {
  entries: Array<{ idx: number; when: number; tag: string }>;
};
const next = journal.entries.find(entry => entry.idx === 18);
assert.ok(next, "Reviewed migration 18 must exist");
assert.equal(
  journal.entries.at(-1)?.idx,
  18,
  "Do not apply unreviewed later migrations"
);
const connection = await createConnection(process.env.DATABASE_URL);
try {
  const [history] = await connection.query(
    "SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1"
  );
  assert.equal(
    Number((history as Array<{ created_at: number }>)[0]?.created_at),
    1796643949358,
    "Expected already-prepared head 17; inspect actual state before any retry"
  );
  const [columns] = await connection.query(
    "SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME IN ('articles','articleRevisions') AND COLUMN_NAME='body') OR (TABLE_NAME='researchNotes' AND COLUMN_NAME='content') OR (TABLE_NAME='feedback' AND COLUMN_NAME='submissionHash')) ORDER BY TABLE_NAME,COLUMN_NAME"
  );
  assert.equal(
    (columns as unknown[]).length,
    3,
    "Expected original three text columns and no submissionHash"
  );
  assert.ok(
    (columns as Array<{ DATA_TYPE: string }>).every(
      row => row.DATA_TYPE === "text"
    ),
    "Inspect unexpected column types before altering"
  );
  const [invites] = await connection.query(
    "SELECT id, codeHash, usedBy, usedAt FROM betaInvites ORDER BY id"
  );
  assert.equal(
    (invites as unknown[]).length,
    25,
    "Expected preserved 25 invite identities"
  );
  const [counts] = await connection.query(
    "SELECT (SELECT COUNT(*) FROM users) usersCount,(SELECT COUNT(*) FROM articles) articlesCount,(SELECT COUNT(*) FROM feedback) feedbackCount,(SELECT COUNT(*) FROM articleRevisions) revisionsCount,(SELECT COUNT(*) FROM researchNotes) notesCount"
  );
  const before = (counts as Array<Record<string, number>>)[0];
  console.log(
    "Preflight: expected head17, three TEXT columns, 25 invite identities; no fixtures or provisioning."
  );
  const migration = spawnSync("pnpm", ["db:migrate"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: process.env,
    timeout: 120000,
  });
  if (migration.status !== 0)
    throw new Error("MIGRATION_FAILED_INSPECT_STATE_BEFORE_RETRY");
  const [afterInvites] = await connection.query(
    "SELECT id, codeHash, usedBy, usedAt FROM betaInvites ORDER BY id"
  );
  assert.deepEqual(
    afterInvites,
    invites,
    "Every invite identity and consumed binding must remain unchanged"
  );
  const [afterCounts] = await connection.query(
    "SELECT (SELECT COUNT(*) FROM users) usersCount,(SELECT COUNT(*) FROM articles) articlesCount,(SELECT COUNT(*) FROM feedback) feedbackCount,(SELECT COUNT(*) FROM articleRevisions) revisionsCount,(SELECT COUNT(*) FROM researchNotes) notesCount"
  );
  const after = (afterCounts as Array<Record<string, number>>)[0];
  for (const key of Object.keys(before))
    assert.ok(
      Number(after[key]) >= Number(before[key]),
      "No research or user rows may be removed"
    );
  const [afterColumns] = await connection.query(
    "SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME IN ('articles','articleRevisions') AND COLUMN_NAME='body') OR (TABLE_NAME='researchNotes' AND COLUMN_NAME='content'))"
  );
  assert.equal((afterColumns as unknown[]).length, 3);
  assert.ok(
    (afterColumns as Array<{ DATA_TYPE: string }>).every(
      row => row.DATA_TYPE === "longtext"
    )
  );
  const [newColumn] = await connection.query(
    "SELECT IS_NULLABLE,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='feedback' AND COLUMN_NAME='submissionHash'"
  );
  assert.equal(
    (newColumn as Array<{ IS_NULLABLE: string }>)[0]?.IS_NULLABLE,
    "YES"
  );
  const [index] = await connection.query(
    "SELECT COLUMN_NAME,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='feedback' AND INDEX_NAME='feedback_author_submission_idx' ORDER BY SEQ_IN_INDEX"
  );
  assert.deepEqual(
    (index as Array<{ COLUMN_NAME: string; NON_UNIQUE: number }>).map(row => [
      row.COLUMN_NAME,
      Number(row.NON_UNIQUE),
    ]),
    [
      ["authorId", 0],
      ["submissionHash", 0],
    ]
  );
  const [head] = await connection.query(
    "SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1"
  );
  assert.equal(
    Number((head as Array<{ created_at: number }>)[0]?.created_at),
    next.when
  );
  console.log(
    JSON.stringify(
      {
        migrationTag: next.tag,
        migrationHead: next.when,
        storageColumnsWidened: 3,
        feedbackHashNullableUnique: true,
        allInviteIdentitiesAndConsumedBindingsUnchanged: true,
        totalInvites: 25,
        consumedInvites: (
          invites as Array<{ usedBy: number | null; usedAt: Date | null }>
        ).filter(row => row.usedBy !== null || row.usedAt !== null).length,
        rowCountsBefore: before,
        rowCountsAfter: after,
        fixturesOrProvisioningRun: false,
      },
      null,
      2
    )
  );
} finally {
  await connection.end();
}
