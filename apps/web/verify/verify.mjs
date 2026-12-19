// Headless check of the production build, served by `wrangler dev` with the
// production headers. Chromium headless only; nothing opens on screen.
//
//   pnpm --filter @omnis/web build
//   node apps/web/verify/verify.mjs [--quick] [--out DIR] [--baseline DIR]
//
// --quick      header, CSP, console and a short walk through the main screens
// --out        where screenshots and report.json go
//              (default: $OMNIS_SCRATCH/verify, else a temp folder)
// --baseline   folder with the PROOF prototype shots (1440x900/, 1024x768/);
//              side-by-side images are written for every state both have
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
import { checkLiveRules } from "./live-rules.mjs";
import { auditDist } from "./audit-dist.mjs";
import { security, immutable } from "../deploy/headers.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const quick = flag("--quick");
// Largest max(R,G,B) - min(R,G,B) a pixel outside the status light may have.
// Greys are 0; 8 of 255 (3 %) leaves room for rounding in blending, nothing a
// reader would see as a hue.
const CHROMA = 8;
const OUT = path.resolve(opt("--out") ?? (process.env.OMNIS_SCRATCH ? path.join(process.env.OMNIS_SCRATCH, "verify") : path.join(tmpdir(), "omnis-verify")));
const BASELINE = opt("--baseline");
const repo = path.resolve(webDir, "../..");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const { module: core } = await runnerImport(path.join(repo, "packages/core/src/index.ts"), { root: webDir, configFile: false, logLevel: "silent" });
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(...a);
const report = { generatedAt: new Date().toISOString(), headless: true, quick, out: OUT, gates: {}, viewports: {}, steps: {} };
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
gate("bundle: zod is configured jitless before the first schema, one copy of zod", jitlessAt > 0 && jitlessAt < firstSchema && bundle.split("Encountered unidirectional transform during encode").length === 2, {
  jitlessAt,
  firstSchema,
  zodCopies: bundle.split("Encountered unidirectional transform during encode").length - 1,
});

// 2. Served with the production configuration
const server = opt("--url") ? { url: opt("--url").replace(/\/$/, ""), stop: async () => {} } : await serve({ dist, log });
const URL0 = server.url;
let browser;
try {
  const expectHeaders = async (pathname, extra = {}, nav = false) => {
    const r = await fetch(URL0 + pathname, { headers: nav ? { "Sec-Fetch-Mode": "navigate" } : {} });
    const got = Object.fromEntries([...Object.keys(security), "Cache-Control", "Content-Type"].map((h) => [h, r.headers.get(h)]));
    const want = { ...security, ...extra };
    const wrong = Object.entries(want).filter(([h, v]) => got[h] !== v);
    return { path: pathname, status: r.status, ok: r.ok && wrong.length === 0, wrong: wrong.map(([h, v]) => `${h}: got ${got[h]} want ${v}`), cacheControl: got["Cache-Control"], type: got["Content-Type"] };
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
    ...(await Promise.all(readdirSync(path.join(dist, "assets")).map((f) => expectHeaders("/assets/" + f, { "Cache-Control": immutable })))),
  ];
  const headersFileServed = (await (await fetch(URL0 + "/_headers")).text()).includes("Content-Security-Policy:");
  gate("headers: every response carries the security headers; hashed assets are immutable, HTML revalidates", headerChecks.every((h) => h.ok) && !headersFileServed, { checks: headerChecks, headersFileServed });
  report.headers = headerChecks;

  browser = await chromium.launch({ headless: true });
  const viewports = quick ? [[1440, 900]] : [[1440, 900], [1024, 768]];
  for (const [w, h] of viewports) await runViewport(w, h);
  if (!quick) await runExtras();
  if (!quick) report.liveRules = await checkLiveRules(browser, URL0);
  if (!quick) report.smallScreens = await smallScreens();
} finally {
  await browser?.close();
  await server.stop();
}

// Summary
const all = Object.values(report.viewports);
const sum = (k) => all.reduce((n, v) => n + v[k], 0);
gate("console.error 0, pageerror 0, failed requests 0", sum("consoleErrors") + sum("pageErrors") + sum("requestFailed") === 0, {
  consoleErrors: sum("consoleErrors"),
  pageErrors: sum("pageErrors"),
  requestFailed: sum("requestFailed"),
});
gate("securitypolicyviolation 0", sum("cspViolations") === 0, { violations: sum("cspViolations") });
if (!quick) {
  const c = all.flatMap((v) => v.contrast.rows);
  const low = c.filter((r) => r.ratio < 4.5);
  gate("text contrast >= 4.5:1 (pixels behind each line)", low.length === 0, { textRuns: c.length, min: Math.min(...c.map((r) => r.ratio)), failures: low.slice(0, 10) });
  const fc = all.flatMap((v) => v.focus);
  gate("focus and selection indicators >= 3:1", fc.every((f) => f.ratio >= 3), { checked: fc.length, min: Math.min(...fc.map((f) => f.ratio)), lowest: fc.sort((a, b) => a.ratio - b.ratio).slice(0, 4) });
  const axe = all.flatMap((v) => v.axe);
  gate("axe-core: serious and critical 0", axe.every((a) => a.serious === 0), { runs: axe.length, issues: axe.filter((a) => a.serious).map((a) => ({ state: a.state, ids: a.ids })) });
  const radius = all.flatMap((v) => v.radius);
  gate("square corners: computed border-radius 0 everywhere", radius.every((r) => r.rounded.length === 0), { states: radius.length, rounded: radius.flatMap((r) => r.rounded).slice(0, 10) });
  const chroma = all.flatMap((v) => v.chroma);
  gate(`monochrome: no pixel outside the status light has chroma > ${CHROMA}`, chroma.every((c) => c.pixels === 0) && all.every((v) => v.colours.length === 0), {
    states: chroma.length,
    maxOutsideLamp: Math.max(...chroma.map((c) => c.max)),
    computedColours: all.flatMap((v) => v.colours).slice(0, 10),
  });
  gate("fonts: Jost and Share Tech Mono loaded from this site", all.every((v) => v.fonts.ok), { fonts: all.map((v) => v.fonts) });
  gate("diagram: 39 keys, homing bars, lights, dial, clicks, voice key and trackball where core puts them", all.every((v) => v.geometry.ok), { geometry: all.map((v) => v.geometry.summary) });
  gate("targets >= 24 x 24 CSS px", all.every((v) => v.targets.small.length === 0), { checked: sum("targetCount"), small: all.flatMap((v) => v.targets.small).slice(0, 10) });
  const steps = report.steps["1440x900"];
  gate("operations: no more than the PROOF prototype", steps.remapAndWrite <= 3 && steps.remapLive <= 2 && steps.changeHold <= 3 && steps.assignByPressingAKey <= 3 && steps.changeDial <= 2 && steps.firmwareUpdate <= 2 && steps.zeroStateToEditingWithoutDevice <= 1 && steps.connect <= 3, steps);
  const r2 = report.steps["1024x768"],
    r2w = report.steps["1440x900"];
  const live = report.liveRules ?? [];
  gate("M1 and M2: live writing holds for bulk changes and failures, and resumes when nothing is unwritten", live.length > 0 && live.every((r) => r.ok), { checks: live });
  const t1024 = report.viewports["1024x768"]?.textSizes;
  gate(
    "1024x768: hold legends >= 9.5 px, notes >= 9 px, drawing, band and editor within the first 768 px",
    t1024 && t1024.keymap.holdPx >= 9.5 && t1024.keymap.notePx >= 9 && t1024.firmware.notePx >= 9 && t1024.keymap.paletteBottom <= 768 && t1024.keymap.bandBottom <= 768,
    t1024,
  );
  gate(
    "focus never falls to <body> (drawer closed, connected, update finished: badge 完了, focus on the band's message) and follows a picked key",
    [r2, r2w].every((x) => x.focusAfterDrawerEscape === "device" && x.focusAfterConnect !== "body" && x.badgeAtFocusAfterUpdate === "完了" && x.focusAfterUpdate === "bmsg" && x.focusFollowsPick === "1"),
    { "1024x768": { drawer: r2.focusAfterDrawerEscape, connect: r2.focusAfterConnect, update: r2.focusAfterUpdate, badge: r2.badgeAtFocusAfterUpdate, pick: r2.focusFollowsPick } },
  );
  gate(
    "press-a-key-to-assign, real key order: shortcuts and IME pass and waiting goes on; Shift+1 and Shift+/ assign ! and ?; Shift and Cmd alone are assigned on release",
    [r2, r2w].every(
      (x) =>
        x.captureLeavesAlone.every((c) => c.label === "Q" && c.waiting && c.prevented.length === 0 && c.events > 0) &&
        x.captureAssigns.map((c) => `${c.label}:${c.waiting}:${c.prevented.join("+")}`).join(" ") === "!:false:keydown ! ?:false:keydown ? Shift:false:keyup Shift Cmd:false:keyup Meta",
    ),
    { "1024x768": { leavesAlone: r2.captureLeavesAlone, assigns: r2.captureAssigns } },
  );
  gate("disconnecting keeps unwritten changes; ending a trial with changes asks first", r2.disconnectKeeps.unwritten === 1 && r2.endTrialAsks.asked === 1 && r2.endTrialAsks.keptAfterCancel === 1, { disconnect: r2.disconnectKeeps, endTrial: r2.endTrialAsks });
  gate(
    "another tab: opening it says nothing to this one; saving different changes there is announced here",
    [r2, r2w].every((x) => x.otherTabOpenOnly.note === false && x.otherTabOpenOnly.restoredInOther === 1 && x.otherTabNote === true && x.otherTabErrors.length === 0),
    { "1024x768": { openOnly: r2.otherTabOpenOnly, announced: r2.otherTabNote, text: r2.otherTabText, errors: r2.otherTabErrors } },
  );
  gate("the palette is one Tab stop; arrow keys move inside it", r2.paletteTabStops.stops === 1 && r2.paletteTabStops.right !== r2.paletteTabStops.from && !!r2.paletteTabStops.down, r2.paletteTabStops);
  const small = report.smallScreens ?? [];
  gate("small screens: FIRMWARE and the connection chip can be pressed", small.length > 0 && small.every((x) => x.ok), { small });
  const kh = report.viewports["1024x768"]?.keyEditHeight;
  gate("1024x768: the drawing, the band and the whole key editor fit in the first 768 px", kh?.every((k) => k.editorBottom <= 768 && k.bandBottom <= 768), { keyEditHeight: kh });
}
report.failed = fail;
writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
log(`report ${path.join(OUT, "report.json")}`);
log(fail.length ? `FAILED: ${fail.join(" | ")}` : "ALL GATES PASSED");
process.exit(fail.length ? 1 : 0);

// ---------------------------------------------------------------------------

async function newContext(w, h, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: "no-preference", acceptDownloads: true, ...extra });
  // Listen before any page script runs
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      window.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber, sample: e.sample }),
    );
  });
  return ctx;
}

function watch(page, sink) {
  page.on("console", (m) => m.type() === "error" && sink.console.push(m.text()));
  page.on("pageerror", (e) => sink.pageErrors.push(String(e)));
  page.on("requestfailed", (r) => sink.failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => r.status() >= 400 && sink.failed.push(`${r.url()} ${r.status()}`));
}


async function runViewport(w, h) {
  const name = `${w}x${h}`,
    dir = path.join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const ctx = await newContext(w, h);
  const page = await ctx.newPage(),
    decoder = await ctx.newPage();
  const sink = { console: [], pageErrors: [], failed: [], csp: [] };
  watch(page, sink);
  const v = { consoleErrors: 0, pageErrors: 0, requestFailed: 0, cspViolations: 0, contrast: { rows: [] }, focus: [], axe: [], radius: [], chroma: [], colours: [], targets: { small: [] }, targetCount: 0, shots: [], keyEditHeight: [] };
  report.viewports[name] = v;
  const steps = (report.steps[name] = {});
  let clicks = 0;
  const click = async (sel) => {
    await page.click(sel);
    clicks++;
  };
  const collectCsp = async () => {
    const got = await page.evaluate(() => window.__csp.splice(0));
    sink.csp.push(...got);
  };
  const shot = async (file, { check = true, full = false, axe = false } = {}) => {
    const p = path.join(dir, file + ".png");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(1, 1);
    await page.screenshot({ path: p, fullPage: full });
    v.shots.push(p);
    if (check && !quick) await auditState(page, decoder, file, v, axe);
    await collectCsp();
  };
  const demo = async (k, val) => {
    await page.evaluate(() => (document.querySelector("#demo").open = true));
    await page.click(`#demo [data-k="${k}"][data-v="${val}"]`);
    await page.evaluate(() => (document.querySelector("#demo").open = false));
  };
  const bandText = () => page.textContent(".band");
  const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout });
  const keyLabel = (id) => page.getAttribute(`[data-key="${id}"]`, "data-label");

  await page.goto(URL0 + "/");
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => "hid" in navigator && "usb" in navigator))) await demo("browser", "ok");
  if (!quick) {
    v.fonts = await fontsCheck(page);
    v.geometry = await geometryCheck(page);
  }

  // Zero state, unsupported browser, connecting
  await shot("01-zero-state", { axe: true });
  await shot("01-zero-state-full", { check: false, full: true });
  await demo("browser", "no");
  await shot("02-unsupported-browser", { axe: true });
  await demo("browser", "auto");
  clicks = 0;
  await click(".sheet [data-act=connect]");
  await shot("03-connect-browser-chooser", { axe: true });
  await click("[data-act=pick]");
  await click("[data-act=pickgo]");
  steps.connect = clicks;
  await page.waitForTimeout(380);
  await shot("04-connected-status-light", { check: false });
  await page.waitForTimeout(2700);
  await shot("04b-connected", { axe: true });

  // Batch mode for the PROOF states 05-11: change, then write
  await page.click("[data-act=live]");
  clicks = 0;
  await click('[data-key="0"]');
  await click('.pk[data-v="Esc"]');
  if ((await keyLabel(0)) !== "Esc" || !(await page.$('[data-key="0"].is-changed'))) throw new Error("the change should be on screen and unwritten");
  await shot("05-keymap-unwritten-change", { axe: true });
  await shot("05-keymap-unwritten-change-full", { check: false, full: true });
  await click(".band [data-act=write]");
  steps.remapAndWrite = clicks;
  await until(() => !document.querySelector(".is-changed") && /書き込み済み/.test(document.querySelector(".band").textContent));
  await shot("06-keymap-written");

  clicks = 0;
  await click('[data-key="34"]');
  await click("[data-act=slot][data-v=hold]");
  await click('.pk[data-v="Shift"]');
  steps.changeHold = clicks;
  await shot("07-key-tap-and-hold");
  await page.click("[data-act=revert]");
  await page.click("[data-act=layer][data-v='1']");
  await shot("08-layer-numbers");
  await page.click("[data-act=layer][data-v='0']");

  clicks = 0;
  await click('[data-key="1"]');
  await click("[data-act=capture]");
  await page.keyboard.press("Tab");
  clicks++;
  if ((await keyLabel(1)) !== "Tab") throw new Error("pressing a key should assign it");
  steps.assignByPressingAKey = clicks;
  await page.click("[data-act=revert]");

  await page.click('[data-key="32"]');
  await shot("09-voice-key");
  clicks = 0;
  await click('[data-part="dial"]');
  await click('[data-act=dial][data-k=normal][data-v="音量"]');
  steps.changeDial = clicks;
  await shot("10-dial", { axe: true });
  await page.click('[data-part="ball"]');
  const cmp = await page.locator("#cmp").boundingBox();
  const cx = cmp.x + cmp.width / 2,
    cy = cmp.y + cmp.height / 2;
  await page.mouse.move(cx + 50, cy + 10);
  await page.mouse.down();
  await page.mouse.move(cx + 45, cy + 45, { steps: 6 });
  await page.mouse.up();
  const pad = await page.locator("#pad").boundingBox();
  await page.mouse.move(pad.x + 60, pad.y + 110);
  await page.mouse.down();
  await page.mouse.move(pad.x + 60, pad.y + 40, { steps: 10 });
  await page.mouse.move(pad.x + 130, pad.y + 40, { steps: 10 });
  await page.mouse.up();
  steps.trackballAngleAfterDrag = await page.inputValue("#ang");
  steps.autoClickOutlines = await page.locator(".key .auto").count();
  await shot("11-trackball", { axe: true });
  await page.click(".band [data-act=discard]");
  if (quick) {
    // Live write and the firmware screen are enough for a smoke run
    await page.click("[data-act=live]");
    await page.click('[data-key="2"]');
    await page.click('.pk[data-v="Del"]');
    await until(() => /反映済み/.test(document.querySelector(".band").textContent));
    await page.click(".nv[data-v=firmware]");
    await shot("12-firmware-ready");
    return finish();
  }

  // Firmware: ready, left, right, done
  clicks = 0;
  await click(".nv[data-v=firmware]");
  await shot("12-firmware-ready", { axe: true });
  await shot("12-firmware-ready-full", { check: false, full: true });
  await click(".band [data-act=fwstart]");
  steps.firmwareUpdate = clicks;
  await until(() => /左手 ([4-9]\d)%/.test(document.querySelector("#fwtag")?.textContent ?? ""));
  await shot("13-firmware-left-updating", { check: false });
  await until(() => /右手 ([4-9]\d)%/.test(document.querySelector("#fwtag")?.textContent ?? ""), null, 30000);
  await shot("14-firmware-right-wireless", { check: false });
  await until(() => [...document.querySelectorAll(".band .btag")].some((t) => t.textContent.trim() === "完了"), null, 30000);
  if (!/0\.9\.1 · UP TO DATE/.test(await page.textContent(".sub"))) throw new Error("firmware did not finish");
  steps.clicksBetweenStartAndDone = 0;
  await page.evaluate(() => (document.querySelector("details.tech").open = true));
  await shot("15-firmware-done");

  // A fresh virtual keyboard at 0.9.0 for the failures
  await page.goto(URL0 + "/?demo=connected&view=firmware&fast=1");
  await until(() => /準備完了/.test(document.querySelector(".band").textContent));
  await demo("fault", "右手転送中断");
  await page.click(".band [data-act=fwstart]");
  await until(() => /元のまま 0\.9\.0/.test(document.querySelector(".band").textContent), null, 30000);
  await shot("16-firmware-interrupted-rolled-back", { axe: true });
  await demo("fault", "なし");
  await demo("cable", "charge");
  await shot("17-firmware-charge-only-cable");
  await demo("cable", "usb");
  await demo("rightLow", "true");
  await shot("18-firmware-low-battery");
  await page.click(".nv[data-v=keymap]");
  await page.click(".chip");
  await page.waitForTimeout(100);
  await shot("19-device-sheet-low-battery", { axe: true });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(".drawer [data-act=export]")]);
  steps.backupFile = dl.suggestedFilename();
  await page.setInputFiles(".drawer input[type=file]", { name: "broken.json", mimeType: "application/json", buffer: Buffer.from('{"version":2}') });
  await until(() => /読み取れません/.test(document.querySelector(".drawer .msg")?.textContent ?? ""));
  steps.brokenFileMessage = await page.textContent(".drawer .msg");
  await page.setInputFiles(".drawer input[type=file]", { name: "omnis.json", mimeType: "application/json", buffer: readFileSync(await dl.path()) });
  await until(() => /読み込みました/.test(document.querySelector(".drawer .msg")?.textContent ?? ""));
  await page.click(".drawer [data-act=closeoverlay]");
  await demo("rightLow", "false");

  // Dark, charcoal (batch mode is still on from 05), at normal speed
  await page.goto(URL0 + "/?demo=connected");
  await until(() => document.querySelector("[data-act=live]"));
  await page.waitForTimeout(2700); // let the light pulse after connecting finish
  await page.click("[data-act=theme]");
  await page.click("[data-act=case][data-v=charcoal]");
  await page.waitForTimeout(400);
  await page.click('[data-key="34"]');
  await page.click('[data-key="12"]');
  await page.click('.pk[data-v="Tab"]');
  await shot("20-dark-keymap-unwritten-change", { axe: true });
  await page.click('[data-part="ball"]');
  await shot("21-dark-trackball");
  await page.click(".band [data-act=discard]");
  await page.click(".nv[data-v=firmware]");
  await page.click(".band [data-act=fwstart]");
  await until(() => /左手 ([6-9]\d)%/.test(document.querySelector("#fwtag")?.textContent ?? ""));
  await shot("22-dark-firmware-left-updating", { check: false });
  await page.click(".band [data-act=fwcancel]");
  await until(() => /元のまま/.test(document.querySelector(".band").textContent));
  await shot("23-dark-firmware-cancelled");
  await page.click(".nv[data-v=keymap]");
  await page.click(".chip");
  await page.click(".drawer [data-act=disconnect]");
  await shot("24-dark-zero-state");
  clicks = 0;
  await click('[data-key="16"]');
  steps.zeroStateToEditingWithoutDevice = clicks;
  if (!/試用/.test(await bandText())) throw new Error("choosing a key before connecting should start trial mode");
  await shot("25-dark-trial-mode", { axe: true });
  await page.click("[data-act=case][data-v=offwhite]");
  await shot("26-dark-offwhite-case");

  // New in this implementation ----------------------------------------
  await page.click("[data-act=theme]");
  await page.click("[data-act=case][data-v=charcoal]");
  await shot("27-light-charcoal-trial");
  await page.click("[data-act=case][data-v=offwhite]");
  await page.goto(URL0 + "/?demo=connected");
  await until(() => document.querySelector("[data-act=live]"));
  if ((await page.getAttribute("[data-act=live]", "aria-checked")) !== "true") await page.click("[data-act=live]");
  clicks = 0;
  await click('[data-key="0"]');
  await click('.pk[data-v="Esc"]');
  steps.remapLive = clicks;
  await shot("28-live-writing", { check: false });
  await until(() => /反映済み/.test(document.querySelector(".band").textContent));
  if (await page.$(".is-changed")) throw new Error("live mode should leave nothing unwritten");
  await shot("29-live-written", { axe: true });
  await page.click(".band [data-act=undo]");
  await until(() => /反映済み/.test(document.querySelector(".band").textContent) && document.querySelector('[data-key="0"]').dataset.label === "Q");
  await shot("30-live-undone");
  await demo("write", "timeout");
  await page.click('[data-key="1"]');
  await page.click('.pk[data-v="Tab"]');
  await until(() => /時間切れ/.test(document.querySelector(".band").textContent), null, 8000);
  await shot("31-live-failed-timeout", { axe: true });
  await page.click('[data-key="2"]');
  await page.click('.pk[data-v="Del"]');
  await page.waitForTimeout(400);
  steps.liveAfterFailureWritesNothing = !/書き込み中/.test(await bandText());
  await demo("write", "ok");
  await page.click(".band [data-act=retry]");
  await until(() => !document.querySelector(".is-changed") && /反映済み/.test(document.querySelector(".band").textContent));
  // Batch that stops half way
  await page.click("[data-act=live]");
  for (const [id, v] of [[3, "Esc"], [4, "Tab"], [5, "Del"]]) {
    await page.click(`[data-key="${id}"]`);
    await page.click(`.pk[data-v="${v}"]`);
  }
  await page.evaluate(() => (document.querySelector("#demo").open = true));
  await page.click(".band [data-act=write]");
  await until(() => /書き込み中 2\/3/.test(document.querySelector(".band").textContent));
  await page.click('#demo [data-k="write"][data-v="timeout"]');
  await page.evaluate(() => (document.querySelector("#demo").open = false));
  await until(() => /3 件のうち 1 件は書き込み済み/.test(document.querySelector(".band").textContent), null, 8000);
  await shot("32-batch-stopped-half-way");
  await demo("write", "disconnect");
  await page.click(".band [data-act=retry]");
  await until(() => /切断/.test(document.querySelector(".band").textContent), null, 8000);
  await shot("33-disconnected-with-unwritten");
  await demo("write", "ok");
  await page.click(".band [data-act=reconnect]");
  await until(() => /未書き込み 2/.test(document.querySelector(".band").textContent));
  await page.click(".band [data-act=write]");
  await until(() => !document.querySelector(".is-changed"));
  // Choosing a key by pressing it on the keyboard in use
  await page.click(".sheet .ph");
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("j");
  steps.physicalSelect = 1;
  if ((await page.getAttribute('[data-key="16"]', "aria-pressed")) !== "true") throw new Error("pressing J should select J");
  await shot("34-physical-key-select");
  await page.click("[data-act=layer][data-v='1']");
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  const second = await page.getAttribute('[data-key="16"]', "aria-pressed");
  steps.physicalDuplicateCycles = second === "true";
  await shot("35-physical-key-duplicate");
  await page.click("[data-act=layer][data-v='0']");
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("1");
  steps.physicalMissingHint = await page.textContent(".cap-note");
  await shot("36-physical-key-elsewhere");
  // Keys the feature must not take: shortcuts, function keys, Tab, IME
  steps.physicalLeavesAlone = await page.evaluate(() => {
    document.activeElement?.blur();
    const sel = () => document.querySelector('[aria-pressed="true"][data-key]')?.dataset.key ?? null;
    const before = sel();
    const press = (init) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(e);
      return { key: init.key, prevented: e.defaultPrevented, selectionKept: sel() === before };
    };
    return [
      press({ key: "r", metaKey: true }),
      press({ key: "r", ctrlKey: true }),
      press({ key: "F5" }),
      press({ key: "Tab" }),
      press({ key: "a", isComposing: true }),
      press({ key: "Process", keyCode: 229 }),
      press({ key: "a", repeat: true }),
    ];
  });
  if (steps.physicalLeavesAlone.some((x) => x.prevented || !x.selectionKept)) throw new Error("a reserved key was taken: " + JSON.stringify(steps.physicalLeavesAlone));
  // Release notes and manual recovery on a fresh keyboard
  await page.goto(URL0 + "/?demo=connected&view=firmware&fast=1");
  await until(() => /準備完了/.test(document.querySelector(".band").textContent));
  await page.evaluate(() => (document.querySelector("details.tech").open = true));
  await shot("37-whats-new-and-technical-details", { axe: true });
  await demo("fault", "手動復旧");
  await page.click(".band [data-act=fwstart]");
  await until(() => /手動で切り替え/.test(document.querySelector(".band").textContent));
  await shot("38-firmware-manual-recovery");
  await page.click("[data-act=fwmanual]");
  await until(() => [...document.querySelectorAll(".band .btag")].some((t) => t.textContent.trim() === "完了"), null, 30000);
  // Unwritten edits survive a reload; broken saved data is discarded with a reason
  await page.goto(URL0 + "/?demo=trial");
  await page.click('[data-key="9"]');
  await page.click('.pk[data-v="Bksp"]');
  await page.reload();
  await until(() => /前回の未書き込みの変更 1 件を戻しました/.test(document.querySelector(".band").textContent));
  await shot("39-restored-after-reload");
  await page.evaluate(() => localStorage.setItem("omnis-studio:draft", '{"format":1,"broken":true}'));
  await page.reload();
  await until(() => /破棄しました/.test(document.querySelector(".band").textContent));
  steps.discardedMessage = await page.textContent(".band .bmsg");
  await shot("40-restore-discarded");
  // Keyboard only: Tab into the diagram, move with arrows, choose with Enter
  await page.goto(URL0 + "/?demo=connected");
  await until(() => document.querySelector("[data-act=live]"));
  await page.focus('[data-part="dial"]');
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  steps.keyboardOnlySelected = await page.evaluate(() => document.querySelector('[aria-pressed="true"][data-part]')?.dataset.part ?? null);
  await shot("41-keyboard-focus-on-diagram");
  v.focus.push(...(await focusCheck(page)));
  // Key editor height (page should not scroll at 1024x768)
  // The footer (demo controls, font credits, what DEMO means) may sit below
  const editorBottom = () =>
    page.evaluate(() => ({
      editorBottom: Math.round(document.querySelector(".keycols, .ballgrid, .sheet .rows").getBoundingClientRect().bottom),
      bandBottom: Math.round(document.querySelector(".band").getBoundingClientRect().bottom),
      pageHeight: document.documentElement.scrollHeight,
    }));
  for (const [id, label] of [[0, "letter"], [34, "thumb with hold"], [32, "voice key"], ["ball", "trackball"], ["dial", "dial"]]) {
    await page.click(typeof id === "number" ? `[data-key="${id}"]` : `[data-part="${id}"]`);
    v.keyEditHeight.push({ key: label, ...(await editorBottom()) });
  }
  // A changed key adds the before/after row; waiting for a key press
  // replaces the palette label with the prompt
  await page.click('[data-key="34"]');
  if ((await page.getAttribute("[data-act=live]", "aria-checked")) === "true") await page.click("[data-act=live]");
  await page.click('.pk[data-v="Tab"]');
  await page.click("[data-act=capture]");
  v.keyEditHeight.push({ key: "thumb, changed, waiting for a key", ...(await editorBottom()) });
  await page.keyboard.press("Escape");
  await page.click(".band [data-act=discard]");
  await page.click("[data-act=live]");
  await roundTwo(page, v, steps, until);
  return finish();

  async function finish() {
    await collectCsp();
    v.consoleErrors = sink.console.length;
    v.pageErrors = sink.pageErrors.length;
    v.requestFailed = sink.failed.length;
    v.cspViolations = sink.csp.length;
    v.consoleErrorTexts = sink.console;
    v.pageErrorTexts = sink.pageErrors;
    v.failedRequests = sink.failed;
    v.cspSamples = sink.csp.slice(0, 10);
    const rows = v.contrast.rows;
    v.contrastSummary = { textRuns: rows.length, min: rows.length ? Math.min(...rows.map((r) => r.ratio)) : null, smallestTextPx: rows.length ? Math.min(...rows.map((r) => r.px)) : null };
    if (BASELINE) await compare(decoder, name, dir);
    await ctx.close();
    log(`${name}: console.error ${v.consoleErrors}, pageerror ${v.pageErrors}, failed ${v.requestFailed}, CSP ${v.cspViolations}, shots ${v.shots.length}`);
  }
}

// m5: phones and zoomed small screens; the header must stay pressable
async function smallScreens() {
  const out = [];
  for (const [w, h] of [[390, 700], [512, 384], [390, 844], [560, 820]]) {
    const ctx = await newContext(w, h);
    const page = await ctx.newPage();
    await page.goto(URL0 + "/?demo=connected");
    await page.waitForSelector(".chip");
    const hit = await page.evaluate(() =>
      ["[data-v=firmware].nv", ".chip"].map((sel) => {
        const el = document.querySelector(sel),
          r = el.getBoundingClientRect(),
          top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { sel, hit: !!top && (top === el || el.contains(top)) };
      }),
    );
    await page.click(".nv[data-v=firmware]", { timeout: 3000 }).catch(() => {});
    const view = await page.evaluate(() => document.querySelector("h1").textContent);
    const p = path.join(OUT, "extras", `small-${w}x${h}.png`);
    mkdirSync(path.dirname(p), { recursive: true });
    await page.screenshot({ path: p });
    out.push({ size: `${w}x${h}`, ok: hit.every((x) => x.hit) && view === "FIRMWARE", hit, view, shot: p });
    await ctx.close();
  }
  return out;
}

// Checks added after review round 1 (m2, m6, m7, m9, m10, n1, n7)
async function roundTwo(page, v, steps, until) {
  const active = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return "body";
      return a.dataset?.act ?? a.dataset?.key ?? a.dataset?.part ?? String(a.className?.baseVal ?? a.className ?? a.tagName);
    });
  // m7: text sizes and where the editing area ends, with a thumb key chosen
  await page.click('[data-key="34"]');
  const sizes = async () =>
    page.evaluate(() => {
      const px = (sel) =>
        [...document.querySelectorAll(sel)].filter((e) => e.textContent.trim()).map((e) => +(parseFloat(getComputedStyle(e).fontSize) * Math.hypot(e.getScreenCTM().a, e.getScreenCTM().b)).toFixed(2));
      const bottom = (sel) => Math.round(Math.max(...[...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect().bottom)));
      const targets = [...document.querySelectorAll(".sheet button, .band button, .edge button")].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
      return {
        holdPx: Math.min(...px(".board .key .h")),
        tapPx: Math.min(...px(".board .key .t")),
        notePx: Math.min(...px(".board .note")),
        keyPx: +document.querySelector('.board [data-key="5"] .rim').getBoundingClientRect().width.toFixed(1),
        boardBottom: bottom(".photo"),
        bandBottom: bottom(".band"),
        paletteBottom: bottom(".sheet .pal, .sheet .rows, .sheet .ballgrid, .sheet .guide"),
        pageHeight: document.documentElement.scrollHeight,
        smallestTarget: +Math.min(...targets.map((r) => Math.min(r.width, r.height))).toFixed(1),
      };
    });
  v.textSizes = { keymap: await sizes() };
  await page.click(".nv[data-v=firmware]");
  v.textSizes.firmware = await sizes();
  await page.click(".nv[data-v=keymap]");
  // m6: focus goes back to the chip when the drawer is closed with Escape
  await page.focus(".chip");
  await page.keyboard.press("Enter");
  await page.waitForSelector("dialog.drawer[open]");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  steps.focusAfterDrawerEscape = await active();
  // m6: connecting with the keyboard only; focus must not fall to <body>
  await page.goto(URL0 + "/");
  await page.focus(".sheet [data-act=connect]");
  await page.keyboard.press("Enter");
  await page.waitForSelector("dialog.chooser[open]");
  await page.focus("[data-act=pick]");
  await page.keyboard.press("Enter");
  await page.focus("[data-act=pickgo]");
  await page.keyboard.press("Enter");
  await until(() => document.querySelector("[data-act=live]"));
  await page.waitForTimeout(150);
  steps.focusAfterConnect = await active();
  // m6: after an update finishes, focus is on the band's next step
  await page.goto(URL0 + "/?demo=connected&view=firmware&fast=1");
  await until(() => /準備完了/.test(document.querySelector(".band").textContent));
  await page.focus(".band [data-act=fwstart]");
  await page.keyboard.press("Enter");
  await until(() => [...document.querySelectorAll(".band .btag")].some((t) => t.textContent.trim() === "完了"), null, 30000);
  await page.waitForTimeout(150);
  steps.focusAfterUpdate = await active();
  steps.badgeAtFocusAfterUpdate = await page.evaluate(() => [...document.querySelectorAll(".band .btag:not(.ghost)")].map((t) => t.textContent.trim()).join(" "));
  // m9, R2-2: "press a key to assign" with keys sent the way a browser sends
  // them (the modifier goes down first). Shortcuts pass and waiting goes on;
  // Shift+1 assigns "!"; a modifier pressed on its own is assigned on release.
  await page.goto(URL0 + "/?demo=connected");
  await until(() => document.querySelector("[data-act=live]"));
  if ((await page.getAttribute("[data-act=live]", "aria-checked")) === "true") await page.click("[data-act=live]");
  await page.evaluate(() => {
    window.__keys = [];
    // After the page's own handlers, so defaultPrevented is final
    for (const type of ["keydown", "keyup"]) window.addEventListener(type, (e) => window.__keys.push({ type, key: e.key, prevented: e.defaultPrevented }));
  });
  await page.click('[data-key="0"]');
  const capturePress = async (combo, send) => {
    await page.click("[data-act=capture]");
    await page.evaluate(() => (window.__keys = []));
    await send();
    await page.waitForTimeout(150);
    const r = {
      combo,
      label: await page.getAttribute('[data-key="0"]', "data-label"),
      waiting: (await page.getAttribute("[data-act=capture]", "aria-pressed")) === "true",
      prevented: await page.evaluate(() => window.__keys.filter((k) => k.prevented).map((k) => `${k.type} ${k.key}`)),
      events: await page.evaluate(() => window.__keys.length),
    };
    if (r.waiting) await page.keyboard.press("Escape");
    if (r.label !== "Q") await page.click('.pk[data-v="Q"]');
    return r;
  };
  steps.captureLeavesAlone = [];
  for (const combo of ["Meta+r", "Control+c", "Alt+q", "Meta+Shift+r"]) steps.captureLeavesAlone.push(await capturePress(combo, () => page.keyboard.press(combo)));
  const cdp = await page.context().newCDPSession(page);
  steps.captureLeavesAlone.push(
    await capturePress("IME composition", async () => {
      await cdp.send("Input.imeSetComposition", { selectionStart: 1, selectionEnd: 1, text: "か" });
      await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "a", isComposing: true })));
    }),
  );
  await cdp.detach();
  steps.captureAssigns = [];
  // Shift+Digit1 is Shift+1 on a US layout: the key comes as "!", as in a browser
  for (const combo of ["Shift+Digit1", "Shift+Slash", "Shift", "Meta"]) steps.captureAssigns.push(await capturePress(combo, () => page.keyboard.press(combo)));
  // Back to where the next checks start: key 0 chosen, nothing waiting
  if ((await page.getAttribute("[data-act=capture]", "aria-pressed")) === "true") await page.keyboard.press("Escape");
  if (!(await page.$('[data-key="0"][aria-pressed="true"]'))) await page.click('[data-key="0"]');
  // n7: the palette is one Tab stop and arrow keys move inside it
  const stops = await page.locator('.pal [tabindex="0"]').count();
  await page.focus('.pal [tabindex="0"]');
  const from = await page.evaluate(() => document.activeElement.dataset.v);
  await page.keyboard.press("ArrowRight");
  const to = await page.evaluate(() => document.activeElement.dataset.v);
  await page.keyboard.press("ArrowDown");
  const down = await page.evaluate(() => document.activeElement.dataset.v);
  steps.paletteTabStops = { stops, from, right: to, down };
  // n1: picking a key on the keyboard in use moves focus with it
  await page.focus('.board-area [data-key="0"]');
  await page.keyboard.press("w");
  await page.waitForTimeout(100);
  steps.focusFollowsPick = await active();
  // m2: disconnecting keeps unwritten changes as trial changes
  if ((await page.getAttribute("[data-act=live]", "aria-checked")) === "true") await page.click("[data-act=live]");
  await page.click('[data-key="0"]');
  await page.click('.pk[data-v="Esc"]');
  await page.click(".chip");
  await page.click(".drawer [data-act=disconnect]");
  await until(() => /試用/.test(document.querySelector(".band").textContent));
  steps.disconnectKeeps = { band: (await page.textContent(".band")).slice(0, 80), unwritten: await page.locator(".board .is-changed").count() };
  // m2: ending a trial with unwritten changes asks first
  await page.click(".chip");
  await page.click(".drawer [data-act=endtrial]");
  const asked = await page.locator(".drawer .msg.confirm").count();
  await page.click(".drawer [data-act=endtrial-cancel]");
  const kept = await page.locator(".board .is-changed").count();
  await page.click(".drawer [data-act=endtrial]");
  await page.click(".drawer [data-act=endtrial-confirm]");
  steps.endTrialAsks = { asked, keptAfterCancel: kept, afterConfirm: (await page.textContent(".band")).slice(0, 40) };
  // m10, R2-3: a second tab that only opens (and restores the same changes)
  // says nothing to the first; one that saves different changes is announced
  await page.goto(URL0 + "/?demo=trial");
  await page.click('[data-key="3"]');
  await page.click('.pk[data-v="Esc"]');
  const other = await page.context().newPage();
  const otherErrors = [];
  other.on("pageerror", (e) => otherErrors.push(String(e)));
  other.on("console", (m) => m.type() === "error" && otherErrors.push(m.text()));
  await other.goto(URL0 + "/");
  await other.waitForSelector(".board .is-changed");
  await other.waitForTimeout(300);
  await page.waitForTimeout(300);
  steps.otherTabOpenOnly = { note: /別のタブ/.test(await page.textContent(".band")), restoredInOther: await other.locator(".board .is-changed").count() };
  await other.click('[data-key="4"]');
  await other.click('.pk[data-v="Tab"]');
  await page.waitForTimeout(300);
  steps.otherTabNote = /別のタブ/.test(await page.textContent(".band"));
  steps.otherTabText = await page.textContent(".band .bmsg small");
  steps.otherTabErrors = otherErrors;
  await other.close();
  await page.evaluate(() => localStorage.clear());
}

// Other environments: a browser without WebHID/WebUSB, reduced motion
async function runExtras() {
  const v = { consoleErrors: 0, pageErrors: 0, requestFailed: 0, cspViolations: 0, contrast: { rows: [] }, focus: [], axe: [], radius: [], chroma: [], colours: [], targets: { small: [] }, targetCount: 0, shots: [], fonts: { ok: true }, geometry: { ok: true, summary: "n/a" } };
  report.viewports["extras"] = v;
  const dir = path.join(OUT, "extras");
  mkdirSync(dir, { recursive: true });
  const sink = { console: [], pageErrors: [], failed: [], csp: [] };
  // Safari and Firefox have no navigator.hid / navigator.usb
  const ctx = await newContext(1440, 900);
  await ctx.addInitScript(() => {
    delete Navigator.prototype.hid;
    delete Navigator.prototype.usb;
  });
  let page = await ctx.newPage();
  const decoder = await ctx.newPage();
  watch(page, sink);
  await page.goto(URL0 + "/");
  await page.evaluate(() => document.fonts.ready);
  const s1 = path.join(dir, "42-unsupported-browser-real.png");
  await page.screenshot({ path: s1 });
  await auditState(page, decoder, "42-unsupported-browser-real", v, true);
  await page.click(".sheet [data-act=trial]");
  await page.click('[data-key="0"]');
  await page.click('.pk[data-v="Esc"]');
  const s2 = path.join(dir, "43-unsupported-trial-save-to-file.png");
  await page.screenshot({ path: s2 });
  await auditState(page, decoder, "43-unsupported-trial-save-to-file", v, true);
  report.steps.unsupported = { saveOffered: !!(await page.$(".band [data-act=export]")), connectOffered: !!(await page.$(".band [data-act=connect]")) };
  sink.csp.push(...(await page.evaluate(() => window.__csp.splice(0))));
  v.shots.push(s1, s2);
  await ctx.close();
  // prefers-reduced-motion: the light stays on without animating
  const rctx = await newContext(1440, 900, { reducedMotion: "reduce" });
  page = await rctx.newPage();
  watch(page, sink);
  await page.goto(URL0 + "/?demo=connected");
  await page.waitForSelector(".lamp.is-on");
  const anim = await page.evaluate(() => [...document.querySelectorAll(".lamp, .wave")].map((e) => getComputedStyle(e).animationName).filter((n) => n !== "none"));
  report.steps.reducedMotion = { animated: anim, lampOn: await page.locator(".lamp.is-on").count() };
  const s3 = path.join(dir, "44-reduced-motion-connected.png");
  await page.screenshot({ path: s3 });
  v.shots.push(s3);
  sink.csp.push(...(await page.evaluate(() => window.__csp.splice(0))));
  await rctx.close();
  v.consoleErrors = sink.console.length;
  v.pageErrors = sink.pageErrors.length;
  v.requestFailed = sink.failed.length;
  v.cspViolations = sink.csp.length;
  v.consoleErrorTexts = sink.console;
  v.cspSamples = sink.csp;
  gate("unsupported browser: guidance and copy shown, trial still edits and offers a file", report.steps.unsupported.saveOffered && !report.steps.unsupported.connectOffered, report.steps.unsupported);
  gate("reduced motion: no animation on the light or the transfer waves", anim.length === 0 && report.steps.reducedMotion.lampOn === 2, report.steps.reducedMotion);
}

// ---------------------------------------------------------------------------
// Checks run on a page

async function auditState(page, decoder, label, v, axe) {
  await contrast(page, decoder, label, v);
  if (axe) {
    await page.evaluate(axeSource);
    const r = await page.evaluate(async () => {
      const res = await window.axe.run(document, { resultTypes: ["violations"] });
      return res.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, target: x.nodes[0]?.target?.join(" ") }));
    });
    const serious = r.filter((x) => x.impact === "serious" || x.impact === "critical");
    v.axe.push({ state: label, serious: serious.length, ids: serious.map((x) => `${x.id} (${x.nodes}) ${x.target}`), minor: r.filter((x) => !serious.includes(x)).map((x) => `${x.impact} ${x.id}`) });
  }
  v.radius.push({ state: label, rounded: await page.evaluate(radiusCheck) });
  const t = await page.evaluate(targetCheck);
  v.targetCount += t.count;
  v.targets.small.push(...t.small.map((s) => ({ state: label, ...s })));
  v.colours.push(...(await page.evaluate(colourCheck)).map((c) => ({ state: label, ...c })));
}

// Text is made invisible, the viewport is captured, and each text line box
// is compared with the pixels behind it (the method of the PROOF prototype).
// The same capture, with text visible, is scanned for colour.
async function contrast(page, decoder, label, v) {
  const vh = page.viewportSize().height;
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < total; y += Math.round(vh / 2)) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    const { targets, lamps } = await page.evaluate(() => {
      const out = [],
        w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT),
        r = document.createRange();
      for (let n; (n = w.nextNode()); ) {
        const text = n.nodeValue.trim(),
          el = n.parentElement;
        if (!text || !el || el.closest("script,style,noscript,.sr,[disabled]")) continue;
        // Under an open modal dialog the page is inert and covered
        const modal = document.querySelector("dialog:modal");
        if (modal && !modal.contains(el)) continue;
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const cs = getComputedStyle(el),
          svg = el instanceof SVGElement;
        let opacity = 1;
        for (let a = el; a; a = a.parentElement) opacity *= +getComputedStyle(a).opacity;
        r.selectNodeContents(n);
        for (const b of r.getClientRects()) {
          if (b.width < 2 || b.height < 2 || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;
          // Text that ignores the pointer (the caption on the drawing) cannot
          // be found with elementFromPoint; it is measured without that test
          if (cs.pointerEvents !== "none") {
            const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            if (!top || !(el === top || el.contains(top) || top.contains(el))) continue;
          }
          out.push({
            text: text.slice(0, 40),
            color: svg ? cs.fill : cs.color,
            opacity,
            x: b.left,
            y: b.top,
            w: b.width,
            h: b.height,
            px: svg ? +(parseFloat(cs.fontSize) * Math.hypot(el.getScreenCTM().a, el.getScreenCTM().b)).toFixed(1) : parseFloat(cs.fontSize),
            where: el.closest("[id],[class]")?.className?.baseVal ?? el.closest("[id],[class]")?.className ?? "",
          });
        }
      }
      const lamps = [...document.querySelectorAll("[data-lamp]")].map((e) => e.getBoundingClientRect()).map((b) => ({ x: b.left - 10, y: b.top - 10, w: b.width + 20, h: b.height + 20 }));
      return { targets: out, lamps };
    });
    const plain = await page.screenshot({ animations: "disabled" });
    await page.evaluate(() => {
      const s = new CSSStyleSheet();
      s.replaceSync("*{-webkit-text-fill-color:transparent!important;caret-color:transparent!important}svg text{fill:transparent!important}");
      window.__hide = s;
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
    });
    const png = await page.screenshot({ animations: "disabled" });
    await page.evaluate(() => (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__hide)));
    const res = await decoder.evaluate(
      async ({ b64, plain, targets, lamps, CHROMA }) => {
        const load = async (data) => {
          const img = new Image();
          img.src = "data:image/png;base64," + data;
          await img.decode();
          const c = new OffscreenCanvas(img.width, img.height),
            g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(img, 0, 0);
          return { img, g };
        };
        const { img, g } = await load(b64);
        const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
        const rows = targets
          .map((t) => {
            const m = t.color.match(/[\d.]+/g).map(Number),
              a = (m[3] ?? 1) * t.opacity;
            const ix = t.w * 0.12,
              iy = t.h * 0.22;
            const x0 = Math.max(0, Math.floor(t.x + ix)),
              y0 = Math.max(0, Math.floor(t.y + iy));
            const x1 = Math.min(img.width, Math.ceil(t.x + t.w - ix)),
              y1 = Math.min(img.height, Math.ceil(t.y + t.h - iy));
            const w = x1 - x0,
              h = y1 - y0;
            if (w < 1 || h < 1 || y1 - y0 < (t.h - 2 * iy) * 0.9) return null;
            const d = g.getImageData(x0, y0, w, h).data,
              ratios = [];
            for (let i = 0; i < d.length; i += 4) {
              const fr = m[0] * a + d[i] * (1 - a),
                fg = m[1] * a + d[i + 1] * (1 - a),
                fb = m[2] * a + d[i + 2] * (1 - a);
              const l1 = lum(fr, fg, fb),
                l2 = lum(d[i], d[i + 1], d[i + 2]);
              ratios.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05));
            }
            ratios.sort((p, q) => p - q);
            return { text: t.text, where: String(t.where).slice(0, 40), px: t.px, ratio: +ratios[Math.floor(ratios.length * 0.1)].toFixed(2) };
          })
          .filter(Boolean);
        // Colour: chroma (max - min of R, G, B) outside the status light
        const p = await load(plain);
        const all = p.g.getImageData(0, 0, p.img.width, p.img.height).data;
        let pixels = 0,
          max = 0;
        const inLamp = (x, y) => lamps.some((l) => x >= l.x && x < l.x + l.w && y >= l.y && y < l.y + l.h);
        for (let i = 0, n = 0; i < all.length; i += 4, n++) {
          const c = Math.max(all[i], all[i + 1], all[i + 2]) - Math.min(all[i], all[i + 1], all[i + 2]);
          if (c === 0) continue;
          const x = n % p.img.width,
            y = Math.floor(n / p.img.width);
          if (inLamp(x, y)) continue;
          if (c > max) max = c;
          if (c > CHROMA) pixels++;
        }
        return { rows, chroma: { pixels, max } };
      },
      { b64: png.toString("base64"), plain: plain.toString("base64"), targets, lamps, CHROMA },
    );
    v.contrast.rows.push(...res.rows.map((r) => ({ ...r, state: label })));
    v.chroma.push({ state: label, y, ...res.chroma });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

function radiusCheck() {
  const rounded = [];
  for (const el of document.querySelectorAll("*")) {
    if (el instanceof SVGElement) continue;
    for (const pseudo of [null, "::before", "::after", "::backdrop"]) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && cs.content === "none" && pseudo !== "::backdrop") continue;
      const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
      if (r.some((x) => parseFloat(x) !== 0)) rounded.push({ el: el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ")[0] : ""), pseudo, radius: r.join(" ") });
    }
  }
  return rounded;
}

// Computed colours with any chroma, except the status light and its gradient
function colourCheck() {
  const out = [];
  const chroma = (c) => {
    const m = c && c.match(/[\d.]+/g);
    if (!m || m.length < 3) return 0;
    if (m.length > 3 && +m[3] === 0) return 0;
    return Math.max(+m[0], +m[1], +m[2]) - Math.min(+m[0], +m[1], +m[2]);
  };
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[data-lamp], radialGradient")) continue;
    if (!el.checkVisibility?.()) continue;
    const cs = getComputedStyle(el);
    for (const p of ["color", "backgroundColor", "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor", "outlineColor", "fill", "stroke"]) {
      const v = cs[p];
      if (chroma(v) > 0 && !(p === "fill" && /url\(/.test(v))) out.push({ el: el.tagName.toLowerCase() + "." + String(el.className?.baseVal ?? el.className).split(" ")[0], prop: p, value: v });
    }
  }
  return out;
}

function targetCheck() {
  const sel = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=switch], [role=tab], [role=option], [tabindex]:not([tabindex='-1'])";
  const small = [];
  let count = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (el.classList.contains("sr") || !el.checkVisibility({ checkVisibilityCSS: true })) continue;
    if (el.closest("[inert]")) continue;
    const modal = document.querySelector("dialog:modal");
    if (modal && !modal.contains(el)) continue;
    const t = el.closest("label") ?? el;
    const b = t.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    count++;
    if (b.width < 24 - 0.01 || b.height < 24 - 0.01) small.push({ el: el.tagName.toLowerCase() + (el.dataset.act ? `[${el.dataset.act}]` : ""), text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 20), w: +b.width.toFixed(1), h: +b.height.toFixed(1) });
  }
  return { count, small };
}

async function fontsCheck(page) {
  return page.evaluate(() => {
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
    const files = performance.getEntriesByType("resource").filter((r) => /\.woff2$/.test(r.name)).map((r) => ({ url: new URL(r.name).pathname, sameOrigin: new URL(r.name).origin === location.origin, bytes: r.transferSize || r.encodedBodySize }));
    const ok = loaded.includes("Jost") && loaded.includes("Share Tech Mono") && document.fonts.check('800 20px "Jost"') && document.fonts.check('13px "Share Tech Mono"') && files.length > 0 && files.every((f) => f.sameOrigin);
    return { ok, loaded: [...new Set(loaded)], files };
  });
}

async function geometryCheck(page) {
  const want = core.keys.map((k) => ({ id: k.id, ...core.project(k), w: k.width, d: k.depth }));
  const dial = { ...core.projectCorner(core.dial), r: core.dial.diameter / 2 };
  const got = await page.evaluate(() => {
    const keys = [...document.querySelectorAll(".board [data-key]")].map((g) => {
      const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/.exec(g.getAttribute("transform"));
      const rim = g.querySelector(".rim");
      return { id: +g.dataset.key, x: +m[1], y: +m[2], angle: +m[3], w: +rim.getAttribute("width"), d: +rim.getAttribute("height"), homing: !!g.querySelector("[data-homing]"), lamp: !!g.querySelector(".lamp"), side: g.closest("[data-side]").dataset.side, px: rim.getBoundingClientRect().width };
    });
    const tr = (el) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute("transform")).slice(1).map(Number);
    const dialEl = document.querySelector(".board [data-dial]"),
      ballEl = document.querySelector(".board [data-ball]");
    return { keys, dial: { at: tr(dialEl), r: +dialEl.querySelector(".dial-body").getAttribute("r") }, ball: { at: tr(ballEl), r: +ballEl.querySelector("circle:nth-of-type(2)").getAttribute("r") } };
  });
  const off = [];
  for (const k of want) {
    const g = got.keys.find((x) => x.id === k.id);
    if (!g) off.push(`key ${k.id} missing`);
    else if (Math.abs(g.x - k.x) > 1e-6 || Math.abs(g.y - k.y) > 1e-6 || Math.abs(g.angle - k.angle) > 1e-6 || Math.abs(g.w - k.w) > 1e-6 || Math.abs(g.d - k.d) > 1e-6) off.push(`key ${k.id}`);
  }
  const homing = got.keys.filter((k) => k.homing).map((k) => k.id);
  const lamps = got.keys.filter((k) => k.lamp).map((k) => k.id);
  const left = got.keys.filter((k) => k.side === "L").length,
    right = got.keys.filter((k) => k.side === "R").length;
  const clicks = got.keys.filter((k) => k.id === 30 || k.id === 31).map((k) => k.w);
  const voice = got.keys.find((k) => k.id === 32);
  const ok =
    got.keys.length === 39 &&
    off.length === 0 &&
    homing.join() === "13,16" &&
    lamps.join() === "34,38" &&
    left === 21 &&
    right === 18 &&
    clicks.every((w) => w === 17 * 1.75 - 0.5) &&
    voice.w === 14 &&
    voice.d === 14 &&
    got.dial.at[0] === dial.x &&
    got.dial.at[1] === dial.y &&
    got.dial.r === dial.r &&
    got.ball.r === core.ball.diameter / 2 &&
    got.ball.at[0] === core.ballOnDrawing.x &&
    got.ball.at[1] === core.ballOnDrawing.y;
  return { ok, summary: { keys: got.keys.length, mismatched: off, homing, lamps, left, right, clickWidthMm: clicks, voiceMm: [voice.w, voice.d], dial: got.dial, ball: got.ball, smallestKeyPx: Math.min(...got.keys.map((k) => k.px)).toFixed(1) } };
}

// Focus ring and selection colours against what they sit on (3:1)
async function focusCheck(page) {
  return page.evaluate(() => {
    const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = (a, b) => {
      const x = L(rgb(a)),
        y = L(rgb(b));
      return +((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2);
    };
    const bg = (el) => {
      for (let e = el.parentElement; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (!/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(c)) return c;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    const out = [];
    // HTML controls: the outline drawn for :focus-visible
    for (const el of document.querySelectorAll(".hdr button, .edge button, .band button, .sheet button, .foot summary")) {
      const before = document.activeElement;
      el.focus({ focusVisible: true });
      if (!el.matches(":focus-visible")) continue;
      const cs = getComputedStyle(el);
      out.push({ what: `outline ${el.className || el.tagName}`.slice(0, 40), ratio: ratio(cs.outlineColor, bg(el)) });
      before?.focus?.();
    }
    // Diagram: focus stroke on the key face, selected face against the case
    const board = document.querySelector(".board");
    const keyEl = board.querySelector('[data-key="5"]');
    const face = getComputedStyle(keyEl.querySelector(".face"));
    const caseFill = getComputedStyle(board.querySelector(".case path")).fill;
    const bs = getComputedStyle(board);
    out.push({ what: "key focus stroke vs key face", ratio: ratio(bs.getPropertyValue("--k-ink"), face.fill) });
    out.push({ what: "selected key face vs case", ratio: ratio(bs.getPropertyValue("--k-sel"), caseFill) });
    out.push({ what: "selected key face vs unselected face", ratio: ratio(bs.getPropertyValue("--k-sel"), face.fill) });
    out.push({ what: "crop marks vs photo ground", ratio: ratio(getComputedStyle(document.querySelector(".crop")).color, "rgb(233, 233, 233)") });
    return out;
  });
}

// Side by side with the PROOF prototype, same state and size
async function compare(decoder, name, dir) {
  const base = path.join(BASELINE, name);
  if (!existsSync(base)) return;
  const outDir = path.join(OUT, "compare", name);
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(base).filter((f) => f.endsWith(".png"))) {
    const ours = path.join(dir, f);
    if (!existsSync(ours)) continue;
    const png = await decoder.evaluate(
      async ({ a, b }) => {
        const load = async (d) => {
          const i = new Image();
          i.src = "data:image/png;base64," + d;
          await i.decode();
          return i;
        };
        const [x, y] = [await load(a), await load(b)];
        const c = new OffscreenCanvas(x.width + y.width + 12, Math.max(x.height, y.height) + 28),
          g = c.getContext("2d");
        g.fillStyle = "#808080";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(x, 0, 28);
        g.drawImage(y, x.width + 12, 28);
        g.fillStyle = "#fff";
        g.font = "16px monospace";
        g.fillText("PROOF prototype", 8, 19);
        g.fillText("this build", x.width + 20, 19);
        const blob = await c.convertToBlob({ type: "image/png" });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = "";
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(s);
      },
      { a: readFileSync(path.join(base, f)).toString("base64"), b: readFileSync(ours).toString("base64") },
    );
    writeFileSync(path.join(outDir, f), Buffer.from(png, "base64"));
  }
}
