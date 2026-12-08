import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// Pages is a public static preview, not a backend or an alternate account host.
// Only essential build environment variables are passed to Vite.
const root = process.cwd();
const out = path.join(root, "dist/public");
const env = Object.fromEntries(
  ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NO_COLOR", "FORCE_COLOR"]
    .filter(name => process.env[name] !== undefined)
    .map(name => [name, process.env[name]])
);
env.NODE_ENV = "production";
env.VITE_SKY_STATIC_PREVIEW = "true";
env.VITE_API_BASE_URL = "";
const build = spawnSync(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "build", "--base=/skystudio/"],
  {
    cwd: root,
    env,
    stdio: "inherit",
  }
);
if (build.status !== 0) throw new Error("Static Pages build failed.");

const config = readFileSync(path.join(out, "api/platform/config.js"), "utf8");
const emptyConfig =
  'window.__MANUS_CONFIG__={"projectId":"","oauthPortalUrl":"","apiUrl":"","apiBrowserKey":""};';
if (config !== emptyConfig)
  throw new Error(
    "Refusing Pages artifact with nonempty platform configuration."
  );
const index = path.join(out, "index.html");
let html = readFileSync(index, "utf8");
if (
  !html.includes("/skystudio/assets/") ||
  !html.includes("/skystudio/api/platform/config.js")
) {
  throw new Error("Refusing Pages artifact with an incorrect base path.");
}
const notice =
  '<noscript>\n      <p style="padding: 12px 20px; background: #f6e8b4; color: #273438; font: 500 14px/1.5 sans-serif; text-align: center;">Public static preview: sign-in, accounts, research data, Concierge and payments are unavailable here. Do not enter passwords or invite codes.</p>';
if (!html.includes("<noscript>"))
  throw new Error("Missing no-JavaScript fallback.");
html = html.replace("<noscript>", notice);
writeFileSync(index, html);
writeFileSync(path.join(out, "404.html"), html);
writeFileSync(path.join(out, ".nojekyll"), "");

// Route-specific copies give direct links and reloads a real index document;
// 404.html also supports unknown/deep paths without exposing account forms.
for (const route of [
  "features",
  "education",
  "pricing",
  "updates",
  "events",
  "help",
  "about",
  "testers",
  "status",
  "auth",
  "verify-email",
  "dashboard",
  "admin/payments",
  "owner",
  "404",
  "legal/terms",
  "legal/privacy",
  "legal/acceptable",
  "legal/refunds",
  "legal/cookies",
  "legal/dmca",
  "legal/ai",
  "legal/launch",
]) {
  const directory = path.join(out, route);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "index.html"), html);
}

const files = [];
function walk(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) walk(file);
    else if (item.isFile()) files.push(file);
    else throw new Error("Refusing unexpected Pages artifact entry.");
  }
}
walk(out);
const clientScript = html.match(/src="\/skystudio\/(assets\/index-[^"]+\.js)"/);
if (!clientScript || !existsSync(path.join(out, clientScript[1]))) {
  throw new Error("Missing Pages client bundle.");
}
const js = readFileSync(path.join(out, clientScript[1]), "utf8");
if (
  !js.includes("Public static preview.") ||
  !js.includes("This feature needs the SKY server.")
) {
  throw new Error("Refusing Pages artifact without static-only guards.");
}
const secrets = Object.entries(process.env)
  .filter(
    ([name, value]) =>
      /(?:TOKEN|SECRET|PASSWORD|API_KEY|BROWSER_KEY|DATABASE_URL)/i.test(
        name
      ) &&
      value &&
      value.length >= 16
  )
  .map(([, value]) => Buffer.from(value));
for (const file of files) {
  const relative = path.relative(out, file);
  if (
    relative
      .split(path.sep)
      .some(
        part =>
          ["server", "drizzle", "scripts", ".git"].includes(part) ||
          part.startsWith(".env")
      )
  ) {
    throw new Error(`Refusing private source or environment path: ${relative}`);
  }
  const bytes = readFileSync(file);
  if (secrets.some(secret => bytes.includes(secret))) {
    throw new Error(
      `Refusing artifact containing a configured credential: ${relative}`
    );
  }
}
console.log(
  `Pages artifact ready: ${files.length} static files; empty project configuration; static-only guards and no-JavaScript notice present.`
);
