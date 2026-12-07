import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createConnection } from "mysql2/promise";

if (process.env.SKY_BETA_PREPARE !== "APPLY_ADDITIVE_MIGRATIONS_AND_PRESERVE_INVITES") throw new Error("EXPLICIT_PREPARATION_REQUIRED");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_REQUIRED");
const connection = await createConnection(process.env.DATABASE_URL);
let applicationDb: { $client?: { end: () => Promise<void> } } | undefined;
try {
  const [history] = await connection.query("SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1");
  const latest = Number((history as Array<{ created_at: number }>)[0]?.created_at);
  assert.equal(latest, 1796636216732, "Expected reviewed migration head 0014; inspect actual state before another attempt");
  const [duplicates] = await connection.query("SELECT COUNT(*) AS n FROM (SELECT LOWER(TRIM(email)) normalized FROM users WHERE email IS NOT NULL GROUP BY normalized HAVING COUNT(*)>1) duplicates");
  assert.equal(Number((duplicates as Array<{ n: number }>)[0].n), 0, "Duplicate email groups require manual review, never deletion");
  const [bindings] = await connection.query("SELECT id,codeHash,usedBy,usedAt FROM betaInvites WHERE usedBy IS NOT NULL OR usedAt IS NOT NULL ORDER BY id");
  const [beforeCounts] = await connection.query("SELECT (SELECT COUNT(*) FROM users) usersCount,(SELECT COUNT(*) FROM articles) articlesCount,(SELECT COUNT(*) FROM feedback) feedbackCount,(SELECT COUNT(*) FROM betaInvites) inviteCount");
  const migration = spawnSync("pnpm", ["db:migrate"], { cwd: process.cwd(), encoding: "utf8", env: process.env, timeout: 120000 });
  if (migration.status !== 0) throw new Error("ADDITIVE_MIGRATION_FAILED: inspect schema and migration head before retrying");
  console.log("Reviewed additive migrations 0015–0017 applied.");
  const { ensureBetaInvites } = await import("../server/beta");
  const { getDb } = await import("../server/db");
  applicationDb = await getDb() as unknown as typeof applicationDb;
  await ensureBetaInvites();
  for (const binding of bindings as Array<{ id: number; codeHash: string; usedBy: number; usedAt: Date }>) {
    const [after] = await connection.execute("SELECT id,codeHash,usedBy,usedAt FROM betaInvites WHERE id=?", [binding.id]);
    assert.deepEqual((after as unknown[])[0], binding, "An existing consumed binding must never be altered");
  }
  const [afterCounts] = await connection.query("SELECT (SELECT COUNT(*) FROM users) usersCount,(SELECT COUNT(*) FROM articles) articlesCount,(SELECT COUNT(*) FROM feedback) feedbackCount,(SELECT COUNT(*) FROM betaInvites) inviteCount");
  const before = (beforeCounts as any[])[0]; const after = (afterCounts as any[])[0];
  for (const key of ["usersCount", "articlesCount", "feedbackCount"]) assert.ok(Number(after[key]) >= Number(before[key]), "Preparation must not remove application rows");
  assert.equal(Number(after.inviteCount), 25);
  const [consumed] = await connection.query("SELECT COUNT(*) n FROM betaInvites WHERE usedBy IS NOT NULL OR usedAt IS NOT NULL");
  const [head] = await connection.query("SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1");
  console.log(JSON.stringify({ addedInvites: Number(after.inviteCount) - Number(before.inviteCount), totalInvites: after.inviteCount, existingConsumedBindingsPreserved: (bindings as unknown[]).length, consumedNow: (consumed as any[])[0].n, researchAndUserRowCountsPreserved: true, migrationHead: (head as any[])[0].created_at }, null, 2));
} finally { await connection.end(); await applicationDb?.$client?.end(); }
