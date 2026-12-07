// Run against an already-started loopback dev server: pnpm test:contrast.
// All API responses are synthetic; API writes and external requests are blocked.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";

const base = process.env.SKY_TEST_URL || "http://127.0.0.1:3000";
const origin = new URL(base);
if (!["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)) {
  throw new Error("Only a loopback dev server is allowed for this test.");
}
const evidenceDir = process.env.SKY_EVIDENCE_DIR;
if (evidenceDir) fs.mkdirSync(evidenceDir, { recursive: true });
const syntheticUser = {
  id: 9001,
  name: "Synthetic tester",
  email: "synthetic@example.invalid",
  role: "user",
  focus: "Source evaluation",
  focusValidated: false,
  coins: 10,
  aiCredits: 300,
  planTier: "supernova",
  premium: true,
  badges: [],
  notificationsEnabled: true,
  aiProcessingConsent: false,
  betaMetricsConsent: false,
  onboardingCompletedAt: "2026-12-01T00:00:00.000Z",
};
const papers = [
  {
    id: 501,
    source: "arxiv",
    externalId: "fixture-one",
    title: "Synthetic paper one",
    authors: "Fixture writer",
    abstract: "Method and evidence are distinct.",
    year: 2026,
    url: "https://arxiv.org/",
    pdfUrl: null,
  },
];
const checks = [];
const safety = {
  syntheticQueries: 0,
  blockedWrites: 0,
  blockedApiGets: 0,
  blockedExternal: 0,
  forwardedApi: 0,
};
async function check(label, action) {
  try {
    await action();
    checks.push({ label, ok: true });
    console.log(`PASS ${label}`);
  } catch (error) {
    checks.push({ label, ok: false });
    console.error(`FAIL ${label}: ${error.message}`);
  }
}
async function contrast(locator, pseudo = null) {
  return locator.evaluate((element, pseudoElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    function rgba(value) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].map((v, i) =>
        i === 3 ? v / 255 : v
      );
    }
    function over(fg, bg) {
      return fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3]));
    }
    const style = getComputedStyle(element, pseudoElement),
      fg = rgba(style.color);
    let bg = [255, 255, 255];
    const chain = [];
    for (let node = element; node; node = node.parentElement)
      chain.unshift(node);
    for (const node of chain) {
      const computed = getComputedStyle(node);
      if (Number(computed.opacity) < 1)
        throw new Error("Contrast calculation requires opaque element groups");
      bg = over(rgba(computed.backgroundColor), bg);
    }
    const text = over(fg, bg);
    function luminance(rgb) {
      const [r, g, b] = rgb.map(v => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const a = luminance(text),
      b = luminance(bg);
    return {
      ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      color: style.color,
      background: getComputedStyle(element).backgroundColor,
    };
  }, pseudo);
}
async function readable(locator, minimum = 4.5, pseudo = null) {
  const result = await contrast(locator, pseudo);
  assert.ok(
    result.ratio >= minimum,
    `${result.ratio.toFixed(2)}:1 (${result.color} on ${result.background}; minimum ${minimum}:1)`
  );
}
async function photoContrast(page, surface, text) {
  // Evaluate the actual photo pixels plus the declared uniform overlay. This
  // does not claim to cover text rendered over arbitrary content or images.
  return page.evaluate(
    async ({ surface, text }) => {
      const container = document.querySelector(surface),
        element = document.querySelector(text);
      if (!container || !element)
        throw new Error("Missing photo surface or text");
      const bg = getComputedStyle(container).backgroundImage;
      const match = bg.match(
        /linear-gradient\(rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/
      );
      if (!match || !bg.includes("sky-clouds.webp"))
        throw new Error(`Unexpected photo overlay: ${bg}`);
      const overlay = match.slice(1, 4).map(Number),
        alpha = Number(match[4]);
      const foreground = getComputedStyle(element)
        .color.match(/\d+(?:\.\d+)?/g)
        .slice(0, 3)
        .map(Number);
      const image = new Image();
      image.src = "/sky-clouds.webp";
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const luminance = rgb => {
        const [r, g, b] = rgb.map(v => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const fg = luminance(foreground);
      let min = Infinity;
      for (let i = 0; i < pixels.length; i += 4) {
        const composed = overlay.map(
          (v, k) => v * alpha + pixels[i + k] * (1 - alpha)
        );
        const l = luminance(composed),
          ratio = (Math.max(fg, l) + 0.05) / (Math.min(fg, l) + 0.05);
        if (ratio < min) min = ratio;
      }
      return min;
    },
    { surface, text }
  );
}
async function screenshot(page, name) {
  if (evidenceDir)
    await page.screenshot({ path: `${evidenceDir}/${name}.png` });
}
async function setup(browser, theme, width, failIncoming = false) {
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 812 : 800 },
    serviceWorkers: "block",
  });
  await context.addInitScript(initialTheme => {
    if (!localStorage.getItem("theme"))
      localStorage.setItem("theme", initialTheme);
    localStorage.setItem("sky.welcome-guide-seen:9001", "1");
  }, theme);
  await context.route("**/*", async route => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== origin.origin) {
      safety.blockedExternal++;
      return route.abort();
    }
    if (url.pathname.startsWith("/api/trpc/")) {
      if (request.method() !== "GET") {
        safety.blockedWrites++;
        return route.abort();
      }
      const names = decodeURIComponent(
        url.pathname.split("/api/trpc/")[1]
      ).split(",");
      safety.syntheticQueries += names.length;
      const result = names.map(name => {
        if (failIncoming && name === "partnerships.incoming") {
          return {
            error: {
              json: {
                message: "Synthetic unavailable",
                code: -32603,
                data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
              },
            },
          };
        }
        let value = [];
        if (name === "auth.me" || name === "profile.me") value = syntheticUser;
        if (name === "beta.phase") value = "beta";
        if (name === "partnerships.usage")
          value = { active: 0, pending: 0, limit: 3 };
        if (name === "testers.status")
          value = {
            eligibility: { eligible: true },
            planTier: "supernova",
            registration: null,
          };
        if (name === "research.library") value = papers;
        if (name === "research.note")
          value = { paperId: 501, content: "Synthetic note" };
        return { result: { data: { json: value } } };
      });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
    }
    if (request.method() !== "GET") {
      safety.blockedWrites++;
      return route.abort();
    }
    if (url.pathname.startsWith("/api/")) {
      safety.blockedApiGets++;
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { context, page, errors };
}
async function openDashboard(page) {
  await page.goto(`${base}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.locator(".sky-app").waitFor({ timeout: 15000 });
  await page
    .locator(".sky-profile-mini strong")
    .filter({ hasText: "Synthetic tester" })
    .waitFor({ state: "attached" });
}
async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  for (const theme of ["dark", "light"]) {
    for (const width of [1280, 375]) {
      const label = `${theme}/${width}`;
      const { context, page, errors } = await setup(
        browser,
        theme,
        width,
        theme === "dark"
      );
      try {
        await openDashboard(page);
        await check(`${label} dark/light preference is applied`, async () =>
          assert.equal(
            await page
              .locator("html")
              .evaluate(e => e.classList.contains("dark")),
            theme === "dark"
          )
        );
        await check(
          `${label} Concierge navigation and feed action show reception bells`,
          async () => {
            assert.equal(
              await page
                .locator(
                  '.sky-nav button:has-text("AI Concierge") svg.lucide-concierge-bell'
                )
                .count(),
              1
            );
            assert.equal(
              await page
                .getByRole("button", { name: "Open Concierge" })
                .locator("svg.lucide-concierge-bell")
                .count(),
              1
            );
          }
        );
        if (theme === "dark")
          await check(
            `${label} feed subtitle over the cloud photo stays readable`,
            async () => {
              const ratio = await photoContrast(
                page,
                ".sky-main",
                ".sky-view-subtitle"
              );
              assert.ok(
                ratio >= 4.5,
                `worst cloud pixel: ${ratio.toFixed(2)}:1`
              );
            }
          );
        await page
          .getByRole("button", { name: "Settings", exact: true })
          .click();
        const settings = page.getByRole("dialog", {
          name: "Workspace settings",
        });
        await settings.waitFor();
        await check(
          `${label} settings text and primary button contrast`,
          async () => {
            await readable(
              settings.getByRole("button", { name: "Save settings" })
            );
            await readable(settings.locator("p").first());
            await readable(settings.locator(".sky-toggle"));
          }
        );
        await check(
          `${label} dialog retains focus and closes on Escape`,
          async () => {
            await page.keyboard.press("Tab");
            assert.equal(
              await page.evaluate(
                () => !!document.activeElement?.closest('[role="dialog"]')
              ),
              true,
              "keyboard focus escaped the dialog"
            );
            await closeDialog(page);
            // BetaDialog restores focus in a zero-delay cleanup timer after unmount.
            await page.waitForFunction(
              () =>
                document.activeElement?.getAttribute("aria-label") ===
                "Settings",
              null,
              { timeout: 2000 }
            );
            assert.equal(
              await page
                .getByRole("button", { name: "Settings", exact: true })
                .evaluate(e => e === document.activeElement),
              true,
              "focus did not return to the Settings opener"
            );
          }
        );
        await page.getByRole("button", { name: "Edit focus" }).click();
        const focus = page.getByRole("dialog", {
          name: "Name the field you keep returning to.",
        });
        await focus.waitFor();
        await check(
          `${label} focus dialog labels, input, placeholder and buttons`,
          async () => {
            await readable(focus.locator(".sky-label"));
            await readable(focus.locator("#custom-focus"));
            await readable(
              focus.locator("#custom-focus"),
              4.5,
              "::placeholder"
            );
            const fieldClearance = await focus
              .locator("#custom-focus")
              .evaluate(
                input =>
                  input.nextElementSibling.getBoundingClientRect().top -
                  input.getBoundingClientRect().bottom
              );
            assert.ok(
              fieldClearance >= 7,
              "focus outline overlaps the human-review checkbox"
            );
            await readable(focus.getByRole("button", { name: "Save focus" }));
            const later = focus.getByRole("button", { name: "Later" });
            await readable(later);
            await later.hover();
            await readable(later);
            await focus.locator("#custom-focus").fill("");
            const disabledSave = focus.getByRole("button", {
              name: "Save focus",
            });
            assert.equal(await disabledSave.isDisabled(), true);
            await readable(disabledSave);
            await focus.locator("#custom-focus").fill("Source evaluation");
          }
        );
        await screenshot(page, `focus-${theme}-${width}`);
        await closeDialog(page);
        await page
          .getByRole("button", { name: "Help and focus setup" })
          .click();
        const help = page.getByRole("dialog", { name: "How SKY works" });
        await help.waitFor();
        await check(
          `${label} help dialog and replay-tour controls`,
          async () => {
            await readable(help.locator(".sky-activity-row").first());
            await readable(
              help.getByRole("button", { name: "Replay full tour" })
            );
            await readable(
              help.getByRole("button", { name: "Set my custom focus" })
            );
          }
        );
        await help.getByRole("button", { name: "Replay full tour" }).click();
        const guide = page.getByRole("dialog");
        await guide.waitFor();
        await check(`${label} welcome guide text and buttons`, async () => {
          await readable(guide.locator(".sky-guide-label"));
          await readable(guide.getByRole("button", { name: /Next/ }));
          await readable(guide.getByRole("button", { name: "Skip guide" }));
        });
        await check(
          `${label} final tour step remains legible and contained`,
          async () => {
            for (let step = 0; step < 8; step++)
              await guide.getByRole("button", { name: /Next/ }).click();
            const finish = guide.getByRole("button", {
              name: /Enter workspace/,
            });
            await readable(finish);
            await readable(guide.getByRole("button", { name: "Back" }));
            const withinViewport = await guide.evaluate(element => {
              const controls = [
                ...element.querySelectorAll(".sky-guide-nav button"),
              ];
              return controls.every(button => {
                const r = button.getBoundingClientRect();
                return r.left >= 0 && r.right <= innerWidth;
              });
            });
            assert.equal(
              withinViewport,
              true,
              "tour controls overflow the viewport"
            );
          }
        );
        await closeDialog(page);
        for (const view of [
          "Write an article",
          "Paper desk",
          "AI Concierge",
          "My library",
          "Partnerships",
          "Cloud plans",
          "Coin shop",
          "Profile",
        ]) {
          await check(`${label} Studio view: ${view}`, async () => {
            await page
              .locator(".sky-nav")
              .getByRole("button", { name: view, exact: true })
              .click();
            await page
              .locator(".sky-view-title, .research-title, .sky-content h1")
              .first()
              .waitFor();
            assert.ok(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth
              ),
              "horizontal page overflow"
            );
            if (view === "Paper desk") {
              await page
                .locator(".research-result.saved")
                .filter({ hasText: "Synthetic paper one" })
                .click();
              assert.equal(
                await page
                  .getByRole("button", { name: "Explain selected passage" })
                  .locator("svg.lucide-concierge-bell")
                  .count(),
                1,
                "paper tutor must display the Concierge reception bell"
              );
            }
            if (view === "Partnerships" && theme === "dark") {
              const error = page.locator(".sky-intentional-error").first();
              await error.waitFor();
              await readable(error);
            }
          });
        }
        await screenshot(page, `studio-${theme}-${width}`);
        await check(`${label} no unexpected runtime exceptions`, async () =>
          assert.deepEqual(errors, [])
        );
        if (theme === "dark" && width === 1280) {
          await check("theme toggles and persists through reload", async () => {
            await page
              .getByRole("button", { name: "Switch to light mode" })
              .click();
            assert.equal(
              await page.evaluate(() => localStorage.getItem("theme")),
              "light"
            );
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.locator(".sky-app").waitFor({ timeout: 15000 });
            assert.equal(
              await page
                .locator("html")
                .evaluate(e => e.classList.contains("dark")),
              false
            );
            await page
              .getByRole("button", { name: "Switch to dark mode" })
              .click();
            assert.equal(
              await page.evaluate(() => localStorage.getItem("theme")),
              "dark"
            );
          });
        }
      } finally {
        await context.close();
      }
    }
  }
  for (const width of [1280, 375]) {
    const { context, page, errors } = await setup(browser, "dark", width);
    try {
      for (const path of [
        "/",
        "/features",
        "/pricing",
        "/updates",
        "/events",
        "/help",
        "/about",
        "/testers",
      ]) {
        await check(`dark/${width} public ${path}`, async () => {
          await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
          await page.locator(".site-shell").waitFor({ timeout: 15000 });
          assert.equal(
            await page
              .locator("html")
              .evaluate(e => e.classList.contains("dark")),
            true
          );
          assert.ok(await page.locator("h1").count(), "missing heading");
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth
            ),
            "horizontal page overflow"
          );
          if (path === "/events") {
            const disabled = page.locator(".site-secondary-button:disabled");
            assert.equal(await disabled.count(), 1);
            await readable(disabled);
          }
          if (path === "/features") {
            assert.equal(
              await page
                .locator(".site-feature-row svg.lucide-concierge-bell")
                .count(),
              1
            );
            const ratio = await photoContrast(
              page,
              ".site-shell",
              ".site-page-intro p"
            );
            assert.ok(ratio >= 4.5, `worst cloud pixel: ${ratio.toFixed(2)}:1`);
          }
          if (path === "/") await readable(page.locator(".site-header-cta"));
        });
      }
      await screenshot(page, `public-dark-${width}`);
      await page.goto(`${base}/auth`, { waitUntil: "domcontentloaded" });
      await page.locator(".sky-floating-concierge").waitFor({ timeout: 15000 });
      await check(`dark/${width} auth Concierge bell and panel`, async () => {
        const trigger = page.getByRole("button", {
          name: "Concierge",
          exact: true,
        });
        assert.equal(
          await trigger.locator("svg.lucide-concierge-bell").count(),
          1
        );
        await trigger.click();
        await page.locator("#auth-concierge-panel").waitFor();
        await page.keyboard.press("Escape");
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      });
      await check(
        `dark/${width} public pages no unexpected runtime exceptions`,
        async () => assert.deepEqual(errors, [])
      );
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log(
  `Safety: ${safety.forwardedApi} API requests forwarded; ${safety.syntheticQueries} synthetic queries, ${safety.blockedWrites} writes, ${safety.blockedApiGets} other API GETs, and ${safety.blockedExternal} external requests blocked.`
);
console.log(
  `Results: ${checks.filter(c => c.ok).length}/${checks.length} checks passed.`
);
if (checks.some(c => !c.ok)) process.exitCode = 1;
