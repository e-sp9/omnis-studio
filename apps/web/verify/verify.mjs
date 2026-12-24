// Headless check of the production build, served by `wrangler dev` with the
// production headers. Chromium headless only; nothing opens on screen.
//
//   pnpm --filter @omnis/web build
//   node apps/web/verify/verify.mjs [--quick] [--out DIR]
//
// --quick      header, CSP, console and a short walk through the main screens
// --out        where screenshots and report.json go
//              (default: $OMNIS_SCRATCH/verify, else a temp folder)
// --url        check a deployed site instead of serving dist locally
//              (use with --quick after a deploy)
// --dist       check another build than apps/web/dist (served the same way)
//
// Exit code 0 only when every gate passes.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runnerImport } from "vite";
import { serve, webDir } from "./serve.mjs";
import assert from "node:assert/strict";
import { contrast, layout } from "./visual.mjs";
import { edit, firmware, liveRules, tabConflict } from "./scenarios.mjs";
import { auditDist } from "./audit-dist.mjs";
import { security, immutable } from "../deploy/headers.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const quick = flag("--quick");
const OUT = path.resolve(
  opt("--out") ??
    (process.env.OMNIS_SCRATCH ? path.join(process.env.OMNIS_SCRATCH, "verify") : path.join(tmpdir(), "omnis-verify")),
);
const repo = path.resolve(webDir, "../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const load = async (file) =>
  (await runnerImport(path.join(repo, file), { root: webDir, configFile: false, logLevel: "silent" })).module;
const core = await load("packages/core/src/index.ts");
const desktop = await load("apps/desktop/src/keymap.ts");
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(...a);
const report = { generatedAt: new Date().toISOString(), quick, gates: {}, screens: {}, runtime: {} };
const fail = [];
const gate = (name, ok, detail) => {
  report.gates[name] = { ok, ...detail };
  if (!ok) fail.push(name);
  log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " " + JSON.stringify(detail).slice(0, 300) : ""}`);
};

// 1. The build, read statically
const dist = opt("--dist") ? path.resolve(opt("--dist")) : path.join(webDir, "dist");
if (!existsSync(path.join(dist, "index.html"))) throw new Error("Build first: pnpm --filter @omnis/web build");
const staticAudit = auditDist(dist);
gate("dist: inline code, data: URLs and origins match the CSP", staticAudit.problems.length === 0, {
  problems: staticAudit.problems,
  resources: staticAudit.resources.length,
  inline: staticAudit.inline.length,
});
const js = readdirSync(path.join(dist, "assets")).filter((f) => f.endsWith(".js"));
const bundle = js.map((f) => readFileSync(path.join(dist, "assets", f), "utf8")).join("\n");
const jitlessAt = bundle.indexOf("jitless:!0"),
  firstSchema = bundle.indexOf("QWERTYUIOPASDFGHJKL");
gate(
  "bundle: zod is configured jitless before the first schema, one copy of zod",
  jitlessAt > 0 &&
    jitlessAt < firstSchema &&
    bundle.split("Encountered unidirectional transform during encode").length === 2,
  {
    jitlessAt,
    firstSchema,
    zodCopies: bundle.split("Encountered unidirectional transform during encode").length - 1,
  },
);

// 2. Served with the production configuration
const server = opt("--url")
  ? { url: opt("--url").replace(/\/$/, ""), stop: async () => {} }
  : await serve({ dist, log });
const URL0 = server.url;
let browser;
try {
  const expectHeaders = async (pathname, extra = {}, nav = false) => {
    const r = await fetch(URL0 + pathname, { headers: nav ? { "Sec-Fetch-Mode": "navigate" } : {} });
    const got = Object.fromEntries(
      [...Object.keys(security), "Cache-Control", "Content-Type"].map((h) => [h, r.headers.get(h)]),
    );
    const want = { ...security, ...extra };
    const wrong = Object.entries(want).filter(([h, v]) => got[h] !== v);
    return {
      path: pathname,
      status: r.status,
      ok: r.ok && wrong.length === 0,
      wrong: wrong.map(([h, v]) => `${h}: got ${got[h]} want ${v}`),
      cacheControl: got["Cache-Control"],
      type: got["Content-Type"],
    };
  };
  const assetJs = "/assets/" + js[0],
    font = "/assets/" + readdirSync(path.join(dist, "assets")).find((f) => f.endsWith(".woff2"));
  const headerChecks = [
    await expectHeaders("/", { "Cache-Control": "public, max-age=0, must-revalidate" }),
    await expectHeaders("/?view=firmware&theme=dark", { "Cache-Control": "public, max-age=0, must-revalidate" }, true),
    await expectHeaders("/no/such/page", { "Cache-Control": "public, max-age=0, must-revalidate" }, true),
    await expectHeaders(assetJs, { "Cache-Control": immutable }),
    await expectHeaders(font, { "Cache-Control": immutable }),
    await expectHeaders("/theme-init.js", { "Cache-Control": "public, max-age=0, must-revalidate" }),
    // A file that is not in the build gets index.html, never cached for long
    await expectHeaders("/assets/index-DEADBEEF.js", { "Cache-Control": "public, max-age=0, must-revalidate" }),
    await expectHeaders("/assets/", { "Cache-Control": "public, max-age=0, must-revalidate" }),
    ...(await Promise.all(
      readdirSync(path.join(dist, "assets")).map((f) => expectHeaders("/assets/" + f, { "Cache-Control": immutable })),
    )),
  ];
  const headersFileServed = (await (await fetch(URL0 + "/_headers")).text()).includes("Content-Security-Policy:");
  gate(
    "headers: every response carries the security headers; hashed assets are immutable, HTML revalidates",
    headerChecks.every((h) => h.ok) && !headersFileServed,
    { checks: headerChecks, headersFileServed },
  );
  report.headers = headerChecks;

  browser = await chromium.launch({ headless: true });
  for (const [width, height] of quick
    ? [[1440, 900]]
    : [
        [1440, 900],
        [1024, 768],
        [390, 844],
      ]) {
    await check(`${width}x${height}`, { viewport: { width, height } }, async (page) => {
      await open(page, "3d");
      await page.locator(".device > button").filter({ hasText: "デモ接続中" }).waitFor();
      assert.equal(await page.locator(".cap").count(), 39);
      assert.ok(
        await page.evaluate(
          () => document.fonts.check('14px "Geist Variable"') && document.fonts.check('12px "IBM Plex Mono"'),
        ),
      );
      await inspect(page, "keymap", 39);
      if (!quick) {
        await layers(page, "3d");
        await page.locator(".camera").getByText("立体").click();
        await page.locator(".board-area.inspect").waitFor();
        await page.locator(".camera").getByText("俯瞰").click();
        await page.locator(".cap").first().waitFor();
        await page.locator(".theme").click();
        await page.getByRole("button", { name: "OFF-WHITE" }).click();
        await inspect(page, "offwhite-dark", 39);
        await page.locator(".camera").getByText("2D").click();
        await inspect(page, "flat-dark", 39);
        await page.getByRole("button", { name: "CHARCOAL" }).click();
        await page.locator(".theme").click();
        await inspect(page, "flat", 39);
        await layers(page, "2d");
        await page.locator(".camera").getByText("俯瞰").click();
      }
      for (const part of ["dial", "ball"]) {
        await page.locator(`[data-part="${part}"]`).click();
        await page.locator(".inspect .axis").waitFor();
        await inspect(page, part);
        await page.locator(".back").click();
      }
      await page.locator("nav").getByText("ファームウェア").click();
      await inspect(page, "firmware");
      await page.locator("nav").getByText("キーマップ").click();
      if (width === 1440 || quick) await edit(page, core, desktop);
      else {
        await page.locator(".categories").getByText("操作").click();
        await page.locator(".palette").getByText("音声切替").click();
        await inspect(page, "pending", 39);
      }
    });
  }
  if (!quick) {
    await check("WebGL unavailable", { noWebGL: true }, async (page) => {
      await page.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return type.includes("webgl") ? null : original.call(this, type, ...args);
        };
      });
      await open(page, "2d");
      assert.equal(await page.locator(".camera").count(), 0);
      assert.equal(await page.locator("canvas").isVisible(), false);
      await inspect(page, "fallback", 39);
      await edit(page, core, desktop);
      await firmware(page);
    });
    await check("reduced motion", { reducedMotion: "reduce" }, async (page) => {
      await open(page, "2d");
      await page.locator(".theme").click();
      await page.locator(".accessories button").last().click();
      await page.locator(".switches button").first().click();
      await noMotion(page);
      await page.locator("nav").getByText("ファームウェア").click();
      await page.locator(".firmware .primary").click();
      await page.locator("progress").waitFor();
      await noMotion(page);
    });
    await check("firmware progress, interruption, recovery", {}, async (page) => {
      await open(page, "3d", "?view=firmware&demo=trial&fast=1");
      await firmware(page);
    });
    await check("unsupported browser", {}, async (page) => {
      await page.addInitScript(() => {
        delete Navigator.prototype.hid;
        delete Navigator.prototype.usb;
      });
      await open(page, "3d");
      await page.locator("footer [role=status]").filter({ hasText: "WebHID と WebUSB" }).waitFor();
      await inspect(page, "unsupported", 39);
      await page.locator("nav").getByText("ファームウェア").click();
      await page
        .locator("aside")
        .getByText(/WebHID と WebUSB/)
        .waitFor();
    });
    await check("unwritten changes across tabs", {}, async (page) => {
      await open(page, "3d");
      await tabConflict(page);
    });
    await check("live and batch writes", {}, async (page) => {
      await open(page, "3d");
      await liveRules(page, core);
    });
  }
} finally {
  await browser?.close();
  await server.stop();
  writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
}
if (fail.length) throw Error("Failed: " + fail.join(", "));
log(`PASS ${Object.keys(report.gates).length} checks · ${OUT}`);

async function check(name, { noWebGL, ...options }, run) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
    ...options,
  });
  context.setDefaultTimeout(10000);
  const events = { consoleErrors: [], pageErrors: [], violations: [], external: [], failed: [], models: [] };
  report.runtime[name] = events;
  context.on("console", (m) => {
    if (m.type() === "error") events.consoleErrors.push(m.text());
  });
  context.on("weberror", (e) => events.pageErrors.push(String(e.error())));
  context.on("requestfailed", (r) => events.failed.push([r.url(), r.failure()?.errorText]));
  context.on("response", (r) => {
    if (r.status() >= 400) events.failed.push([r.url(), r.status()]);
    if (r.url().endsWith(".bin")) events.models.push(r.url());
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(URL0).origin) return route.continue();
    events.external.push(url.href);
    return route.abort();
  });
  await context.routeWebSocket("**/*", (ws) => {
    events.external.push(ws.url());
    return ws.close();
  });
  await context.exposeBinding("reportViolation", (_, v) => events.violations.push(v));
  await context.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (e) =>
      window.reportViolation([e.violatedDirective, e.blockedURI, e.lineNumber]),
    ),
  );
  const page = await context.newPage();
  try {
    await run(page);
    const flat = noWebGL || options.reducedMotion === "reduce";
    assert.equal(events.models.length === 0, flat, "load the model only for 3D");
    gate(name, true);
  } catch (error) {
    gate(name, false, { error: String(error), stack: error.stack });
    await page.screenshot({ path: path.join(OUT, name + "-failure.png") });
    console.error(error);
  } finally {
    await context.close();
    const { models, ...errors } = events;
    gate(
      name + " runtime",
      Object.values(errors).every((a) => !a.length),
      errors,
    );
  }
}

async function open(page, mode, query = "?fast=1") {
  await page.goto(URL0 + "/" + query);
  await page.locator(`[data-ready="${mode}"]`).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

async function layers(page, mode) {
  const buttons = page.locator(".layers > div:first-child button");
  for (const index of [1, 2, 3]) {
    await buttons.nth(index).click();
    const result = await page.evaluate(layout);
    gate(`${page.viewportSize().width} ${mode} layer ${index + 1}`, !result.issues.length, result);
  }
  await buttons.first().click();
}

async function noMotion(page) {
  const moving = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll("*")];
    const timed = nodes.filter((n) =>
      [null, "::before", "::after"].some((p) => {
        const c = getComputedStyle(n, p);
        return [c.transitionDuration, c.animationDuration].some((v) => v.split(",").some((t) => parseFloat(t) > 0));
      }),
    );
    return {
      timed: timed.map((e) => e.tagName),
      active: document.getAnimations().length,
      flat: !!document.querySelector(".board-area.flat"),
    };
  });
  assert.deepEqual(moving, { timed: [], active: 0, flat: true });
}

async function inspect(page, state, legends = 0) {
  const { width, height } = page.viewportSize();
  const id = `${width}x${height}-${state}`;
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    document.querySelector(".inspector").scrollTop = 0;
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map((a) => a.finished));
  });
  const geometry = await page.evaluate(layout);
  const screen = (report.screens[id] = { geometry });
  gate(id + " layout", geometry.controls > 0 && !geometry.issues.length, geometry);
  if (quick) return;
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  screen.axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target) }));
  });
  gate(id + " axe", !screen.axe.some((v) => ["critical", "serious"].includes(v.impact)), { issues: screen.axe });
  await page.screenshot({ path: path.join(OUT, id + ".png") });
  const rows = await contrast(page);
  if (await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    rows.push(...(await contrast(page)));
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  screen.contrast = rows;
  const caps = rows.filter((r) => r.key !== undefined);
  const issues = rows.filter((r) => r.ratio < r.threshold);
  const count = new Set(caps.map((r) => r.key)).size;
  const min = (rows) => (rows.length ? +Math.min(...rows.map((r) => r.ratio)).toFixed(2) : null);
  gate(id + " WCAG AA", !issues.length && rows.length > 10 && count === legends, {
    lines: rows.length,
    keys: count,
    minimum: min(rows),
    keyMinimum: min(caps),
    issues,
  });
}
