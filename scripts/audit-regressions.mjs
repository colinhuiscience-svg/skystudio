// Replays local mocked regressions only. Does not test live providers or migrate data.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = {
  ...process.env,
  DATABASE_URL: "",
  DRIZZLE_DATABASE_URL: "",
  NODE_ENV: "test",
  QWEN_BASE_URL: "",
  QWEN_MODEL: "",
  QWEN_API_KEY: "",
  RESEND_API_KEY: "",
  RESEND_FROM_EMAIL: "",
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
};
const commands = [
  ["pnpm", ["test"]],
  [process.execPath, ["server/database-fix-regression.mjs"]],
  [
    process.execPath,
    [
      "--experimental-vm-modules",
      "--test",
      "server/billing-fix.regression.mjs",
    ],
  ],
  [process.execPath, ["server/auth-fix-regressions.mjs"]],
  [process.execPath, ["client/src/components/composer-fix-regressions.mjs"]],
];
for (const [command, args] of commands) {
  console.log(
    `\nAUDIT: ${command} ${args.join(" ")} (shared database disconnected)`
  );
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error || result.status !== 0) {
    if (result.error) console.error(result.error.message);
    process.exit(result.status || 1);
  }
}
console.log(
  "\nAll local mocked audit runners passed. Live services, persistence and production capacity remain unverified."
);
