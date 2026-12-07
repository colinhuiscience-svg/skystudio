import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createConnection, type Connection } from "mysql2/promise";
import { conciergeProviderStatus } from "./ai";

// Managed read-only probes measured 1.5–2.4 seconds during this beta pass.
const DATABASE_TIMEOUT_MS = 5000;
const DATABASE_CACHE_MS = 15_000;
type DatabaseStatus = {
  configured: boolean;
  reachable: boolean;
  status: "not_configured" | "reachable" | "unreachable" | "timeout";
  checkedAt: string | null;
};
let cached: { dsn: string; at: number; value: DatabaseStatus } | null = null;
let pending: { dsn: string; work: Promise<DatabaseStatus> } | null = null;

async function probeDatabase(dsn: string): Promise<DatabaseStatus> {
  let connection: Connection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let destroyed = false;
  let closed = false;
  const destroy = () => {
    if (connection && !destroyed && !closed) {
      destroyed = true;
      connection.destroy();
    }
  };
  try {
    const work = async () => {
      // A separate short-lived connection avoids interfering with application transactions.
      // URI and connection errors remain server-only. No migration, seed or write is run.
      connection = await createConnection({ uri: dsn, connectTimeout: 3000 });
      if (timedOut) {
        destroy();
        throw new Error("DATABASE_PROBE_TIMEOUT");
      }
      await connection.query({ sql: "SELECT 1", timeout: 3000 });
      await connection.end();
      closed = true;
    };
    await Promise.race([
      work(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          destroy();
          reject(new Error("DATABASE_PROBE_TIMEOUT"));
        }, DATABASE_TIMEOUT_MS);
      }),
    ]);
    return {
      configured: true,
      reachable: true,
      status: "reachable",
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return {
      configured: true,
      reachable: false,
      status: timedOut ? "timeout" : "unreachable",
      checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
    destroy();
  }
}
async function databaseStatus(): Promise<DatabaseStatus> {
  const dsn = process.env.DATABASE_URL || "";
  if (!dsn)
    return {
      configured: false,
      reachable: false,
      status: "not_configured",
      checkedAt: null,
    };
  if (cached?.dsn === dsn && Date.now() - cached.at < DATABASE_CACHE_MS)
    return cached.value;
  if (pending?.dsn === dsn) return pending.work;
  // One probe at a time per process, even while operator configuration is changing.
  while (pending) {
    if (pending.dsn === dsn) return pending.work;
    await pending.work;
  }
  if (cached?.dsn === dsn && Date.now() - cached.at < DATABASE_CACHE_MS)
    return cached.value;
  const work = probeDatabase(dsn);
  pending = { dsn, work };
  try {
    const value = await work;
    cached = { dsn, at: Date.now(), value };
    return value;
  } finally {
    if (pending?.work === work) pending = null;
  }
}

export async function getReadiness() {
  const database = await databaseStatus();
  const qwen = conciergeProviderStatus();
  const emailConfigured = Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim()
  );
  const stripeTestMode = Boolean(
    process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")
  );
  const checks = {
    databaseConfigured: database.configured,
    databaseReachable: database.reachable,
    emailConfigured,
    emailDeliveryVerified: false,
    stripeConfigured: stripeTestMode,
    stripeTestMode,
    stripeWebhookConfigured: Boolean(
      stripeTestMode && process.env.STRIPE_WEBHOOK_SECRET?.trim()
    ),
    stripeFlowVerified: false,
    qwenEndpointConfigured: qwen.endpointConfigured,
    qwenModelConfigured: qwen.modelConfigured,
    // Backwards-compatible alias-policy result; NOT identity verification.
    qwenModelIsQwen: qwen.isQwenConfigured,
    qwenConfigured: qwen.configured,
    qwenReachable: qwen.reachability === "reachable",
    qwenCompletionValidated: qwen.lastCompletionValidated,
    qwenIdentityVerified: false,
    backupDrillDocumented: existsSync(
      resolve(process.cwd(), "BETA-RESTORE-DRILL.md")
    ),
    backupRestoreVerified: false,
    capacityVerified: false,
    supportAndLegalVerified: false,
  };
  const externalBlockers = [
    ...(!database.reachable ? ["DATABASE_NOT_REACHABLE"] : []),
    ...(!emailConfigured ? ["EMAIL_NOT_CONFIGURED"] : []),
    "EMAIL_INBOX_DELIVERY_NOT_VERIFIED",
    ...(!qwen.configured ? ["QWEN_NOT_CONFIGURED"] : []),
    ...(qwen.reachability !== "reachable"
      ? ["QWEN_REACHABILITY_NOT_VERIFIED"]
      : []),
    ...(!qwen.lastCompletionValidated ? ["QWEN_COMPLETION_NOT_VERIFIED"] : []),
    "QWEN_ARTIFACT_PROVENANCE_NOT_VERIFIED",
    ...(!stripeTestMode ? ["STRIPE_TEST_MODE_NOT_CONFIGURED"] : []),
    "STRIPE_TEST_FLOW_NOT_VERIFIED",
    "BACKUP_RESTORE_NOT_VERIFIED",
    "CAPACITY_NOT_VERIFIED",
    "SUPPORT_AND_LEGAL_REVIEW_NOT_VERIFIED",
  ];
  return {
    status: "degraded" as const,
    coreStatus: "healthy" as const,
    launchReady: false,
    ready: false,
    checks,
    database,
    ai: {
      ...qwen,
      model: qwen.primaryModel,
      note: "Qwen alias configuration and observed reachability are not model-artifact provenance proof. No fallback is used; readiness never runs inference.",
    },
    externalBlockers,
    note: "Core HTTP health is separate from beta launch readiness. Email inbox delivery, Qwen artifacts, test-only payments, provider-backed restore evidence, capacity and qualified support/legal review remain operator release gates. A document or configuration flag does not certify them.",
  };
}
