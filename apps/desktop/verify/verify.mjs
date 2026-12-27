// Headless check of the desktop build (apps/desktop/dist) in Chromium.
// The build is served from 127.0.0.1 on a free port with the CSP from
// src-tauri/tauri.conf.json as a response header, and each page has the size
// of its window there (tray, hud). Nothing opens on screen: no browser
// window, no Tauri process, no tray icon. In a browser the app keeps its
// state in localStorage (src/backend.ts), so the tray and the HUD are two
// pages of one origin; the Rust side of the same behaviour is covered by
// `cargo test`.
//
//   pnpm --filter @omnis/desktop build
//   pnpm --filter @omnis/desktop verify [--out DIR]
//
// --out   screenshots and report.json (default: $OMNIS_SCRATCH/desktop-verify,
//         else a temp folder)
//
// Exit code 0 only when every gate passes.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");
const repo = path.resolve(desktop, "../..");
const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const OUT = path.resolve(opt("--out") ?? path.join(process.env.OMNIS_SCRATCH ?? tmpdir(), "desktop-verify"));
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const { module: core } = await runnerImport(path.join(repo, "packages/core/src/index.ts"), { root: desktop, configFile: false, logLevel: "silent" });
const conf = JSON.parse(readFileSync(path.join(desktop, "src-tauri/tauri.conf.json"), "utf8"));
const CSP = conf.app.security.csp;
const win = Object.fromEntries(conf.app.windows.map((w) => [w.label, w]));
const DIST = path.join(desktop, "dist");
const DPR = 2;
const CHROMA = 8;
const PRODUCTION = "https://omnis-studio.e-sp9.dev/";
const log = (...a) => console.log(...a);
for (const d of ["tray", "hud", "sync"]) mkdirSync(path.join(OUT, d), { recursive: true });
if (!existsSync(path.join(DIST, "index.html"))) throw new Error("Build first: pnpm --filter @omnis/desktop build");

const report = {
  generatedAt: new Date().toISOString(),
  headless: true,
  csp: CSP,
  windows: { tray: [win.tray.width, win.tray.height], hud: [win.hud.width, win.hud.height] },
  out: OUT,
  gates: {},
  states: [],
  sync: {},
};
const fail = [];
const gate = (name, ok, detail) => {
  report.gates[name] = { ok, ...detail };
  if (!ok) fail.push(name);
  log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " " + JSON.stringify(detail).slice(0, 400) : ""}`);
};

// A keymap edited in the Web Studio, saved with the Web Studio's own
// settingsFile: keys, tap/hold, layer keys, dial and trackball changed
function custom() {
  const s = core.defaults();
  s.mode = "Windows";
  s.layers[0][0] = { tap: "Esc", hold: "Nav" };
  s.layers[0][10] = { tap: "A", hold: "Ctrl" };
  s.layers[0][34] = { tap: "Space", hold: "Symbols" };
  s.layers[0][38] = { tap: "Enter", hold: "Numbers" };
  s.layers[0][39] = { tap: "F9", hold: "Shift" };
  s.layers[1][5] = { tap: "F5", hold: "None" };
  s.layers[3][16] = { tap: "Home", hold: "Shift" };
  // The longest values the HUD's band has to hold
  s.dial = { normal: "横スクロール", shift: "縦スクロール", nav: "横スクロール" };
  const r = (-135 * Math.PI) / 180;
  s.pointer = { cos: Math.round(1e4 * Math.cos(r)), sin: Math.round(1e4 * Math.sin(r)), gain: 2500, swap: true, invert_x: true, invert_y: true, autoClickMs: 1500 };
  return s;
}
const customFile = Buffer.from(core.settingsFile(custom()));
// The widest band the HUD can show: both dials scrolling, -135°, ×3.00,
// 2000 ms and all three flips, for a Mac and for Windows
function widest(mode) {
  const s = core.defaults();
  s.mode = mode;
  s.dial = { normal: "横スクロール", shift: "縦スクロール", nav: "横スクロール" };
  const r = (-135 * Math.PI) / 180;
  s.pointer = { cos: Math.round(1e4 * Math.cos(r)), sin: Math.round(1e4 * Math.sin(r)), gain: 3000, swap: true, invert_x: true, invert_y: true, autoClickMs: 2000 };
  return Buffer.from(core.settingsFile(s));
}
// Names as long as the Rust side keeps (clean_name: 120 characters)
const LONG_JA = "とても長い名前の設定ファイル".repeat(8).slice(0, 115) + ".json";
const LONG_ASCII = "W".repeat(115) + ".json";
const brokenFile = (() => {
  const s = JSON.parse(core.settingsFile(core.defaults()));
  s.layers[1][34].hold = "Hyper";
  return Buffer.from(JSON.stringify(s, null, 2));
})();

// --- server: dist with the CSP of tauri.conf.json --------------------------
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };
const server = await new Promise((resolve) => {
  const s = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.resolve(DIST, "." + (rel === "/" ? "/index.html" : rel));
    if (!file.startsWith(DIST + path.sep) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404, { "Content-Security-Policy": CSP });
      return res.end();
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
    res.end(readFileSync(file));
  });
  s.listen(0, "127.0.0.1", () => resolve(s));
});
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const TRAY = ORIGIN + "/",
  HUD = ORIGIN + "/index.html?hud";
log(`serving ${DIST} at ${ORIGIN} (port 0, chosen by the OS)`);

// The build, read statically: no inline code or style for the CSP to
// refuse, and every file the HTML and CSS refer to is in dist
{
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(path.join(d, f)).isDirectory() ? walk(path.join(d, f)) : [path.join(d, f)]));
  const files = walk(DIST);
  const problems = [];
  const html = readFileSync(path.join(DIST, "index.html"), "utf8");
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) if (!/\bsrc=/.test(m[1]) || m[2].trim()) problems.push("inline <script>");
  if (/<style\b/i.test(html)) problems.push("inline <style>");
  if (/\sstyle=["']/i.test(html)) problems.push("style attribute");
  if (/\son[a-z]+=["']/i.test(html)) problems.push("inline event handler");
  for (const m of html.matchAll(/\b(?:src|href)=["']([^"']+)/gi)) {
    const u = m[1];
    if (u === "data:,") continue;
    if (/^[a-z]+:/i.test(u) || !existsSync(path.join(DIST, u.replace(/^\//, "")))) problems.push(`html refers to ${u}`);
  }
  for (const f of files.filter((f) => f.endsWith(".css")))
    for (const m of readFileSync(f, "utf8").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi))
      if (!m[1].startsWith("#") && (/^[a-z]+:/i.test(m[1]) || !existsSync(path.resolve(path.dirname(f), m[1].replace(/^\//, path.relative(path.dirname(f), DIST) + "/"))))) problems.push(`css refers to ${m[1]}`);
  const js = files.filter((f) => f.endsWith(".js")).map((f) => readFileSync(f, "utf8")).join("\n");
  const network = [...js.matchAll(/\bfetch\(|\bXMLHttpRequest\b|\bnew WebSocket\(|\bEventSource\(|\bsendBeacon\(/g)].map((m) => m[0]);
  const licences = ["licenses/jost-OFL.txt", "licenses/share-tech-mono-OFL.txt"].filter((f) => existsSync(path.join(DIST, f)));
  gate("dist: no inline code or style, every referenced file present, no network API in the bundle, font licences included", problems.length === 0 && network.length === 0 && licences.length === 2, { files: files.length, problems, network, licences });
}

const sink = { console: [], pageErrors: [], failed: [], external: [], csp: [] };
let browser;
try {
  const headers = await Promise.all(["/", "/index.html?hud"].map(async (p) => (await fetch(ORIGIN + p)).headers.get("content-security-policy")));
  gate(
    "server: every page carries the CSP of tauri.conf.json",
    headers.every((h) => h === CSP),
    { csp: CSP },
  );

  browser = await chromium.launch({ headless: true });
  await matrix();
  await states();
  await hudLayers();
  await hudBand();
  await sync();
  await systemTheme();
  await reducedMotion();
} finally {
  await browser?.close();
  server.close();
}

// --- gates over everything ------------------------------------------------
const all = report.states;
gate("console.error 0, pageerror 0, failed requests 0", sink.console.length + sink.pageErrors.length + sink.failed.length === 0, {
  console: sink.console.slice(0, 5),
  pageErrors: sink.pageErrors.slice(0, 5),
  failed: sink.failed.slice(0, 5),
});
gate("securitypolicyviolation 0", sink.csp.length === 0, { violations: sink.csp.slice(0, 5) });
gate("requests to other origins 0", sink.external.length === 0, { external: sink.external.slice(0, 5) });
gate(
  "fonts: Jost and Share Tech Mono loaded from the build",
  all.every((s) => s.fonts.ok),
  { fonts: all.map((s) => s.fonts).find((f) => f) },
);
const layout = all.flatMap((s) => s.layout.map((p) => `${s.name}: ${p}`));
gate("window size: no clipping, no overflow, no overlapping controls", layout.length === 0, { states: all.length, problems: layout.slice(0, 12) });
const rows = all.flatMap((s) => s.contrast);
const low = rows.filter((r) => r.ratio < 4.5);
const min = (wall) => Math.min(...rows.filter((r) => r.wall === wall).map((r) => r.ratio));
gate("contrast over #FFFFFF and #000000 wallpapers >= 4.5:1 (text and key legends)", low.length === 0, {
  textRuns: rows.length,
  minOnWhite: min("#FFFFFF"),
  minOnBlack: min("#000000"),
  failures: low.slice(0, 8),
});
report.contrastMin = { "#FFFFFF": min("#FFFFFF"), "#000000": min("#000000") };
gate(
  "axe-core: serious and critical 0",
  all.every((s) => s.axe.serious === 0),
  { issues: all.filter((s) => s.axe.serious).map((s) => ({ state: s.name, ids: s.axe.ids })) },
);
gate(
  "square corners: computed border-radius 0",
  all.every((s) => s.radius.length === 0),
  { rounded: all.flatMap((s) => s.radius).slice(0, 5) },
);
gate(
  `monochrome: no pixel outside the status light has chroma > ${CHROMA}`,
  all.every((s) => s.chroma.pixels === 0 && s.colours.length === 0),
  { max: Math.max(...all.map((s) => s.chroma.max)), colours: all.flatMap((s) => s.colours).slice(0, 5) },
);
gate(
  "targets >= 24 x 24 CSS px",
  all.every((s) => s.small.length === 0),
  { small: all.flatMap((s) => s.small).slice(0, 5) },
);
const hudStates = all.filter((s) => s.geometry);
gate("HUD drawing: 40 keys, homing bars, lights, dial and trackball where @omnis/core puts them", hudStates.length > 0 && hudStates.every((s) => s.geometry.ok), {
  checked: hudStates.length,
  sample: hudStates[0]?.geometry.summary,
});

report.failed = fail;
writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
log(`report ${path.join(OUT, "report.json")}`);
log(fail.length ? `FAILED: ${fail.join(" | ")}` : "ALL GATES PASSED");
process.exit(fail.length ? 1 : 0);

// --- pages ----------------------------------------------------------------
async function context(extra = {}) {
  const ctx = await browser.newContext({ deviceScaleFactor: DPR, colorScheme: "light", reducedMotion: "reduce", ...extra });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI, sample: e.sample }));
    // "Web Studio を開く" and "HUD を表示" call window.open in a browser; record, never open
    window.__opened = [];
    window.open = (u) => (window.__opened.push(String(u)), null);
  });
  await ctx.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(ORIGIN + "/")) return route.continue();
    sink.external.push(url);
    return route.abort();
  });
  return ctx;
}
async function open(ctx, url, w) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: w.width, height: w.height });
  page.on("console", (m) => m.type() === "error" && sink.console.push(m.text()));
  page.on("pageerror", (e) => sink.pageErrors.push(String(e)));
  page.on("requestfailed", (r) => r.url().startsWith(ORIGIN) && sink.failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => r.status() >= 400 && sink.failed.push(`${r.url()} ${r.status()}`));
  await page.goto(url);
  await page.waitForSelector("main");
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function click(page, act, v) {
  await page.click(v === undefined ? `[data-act="${act}"]` : `[data-act="${act}"][data-v="${v}"]`);
  await page.waitForTimeout(60);
}
function until(page, fn, arg) {
  return page.waitForFunction(fn, arg, { timeout: 3000, polling: 10 });
}
async function importFile(page, name, buffer) {
  await page.setInputFiles('input[data-act="import"]', { name, mimeType: "application/json", buffer });
  await page.waitForTimeout(80);
}

// Screenshot on a white and a black wallpaper, and every check on both
async function audit(page, decoder, dir, name, { hud = false } = {}) {
  const s = { name: `${dir}/${name}`, shots: [], contrast: [], layout: [], fonts: null, axe: null, radius: [], colours: [], small: [], chroma: { pixels: 0, max: 0 } };
  await page.mouse.move(1, 1);
  for (const wall of ["#FFFFFF", "#000000"]) {
    await page.evaluate((wall) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`html{background:${wall}!important}`);
      window.__wall = sheet;
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }, wall);
    const file = path.join(OUT, dir, `${name}${wall === "#000000" ? "-on-black" : ""}.png`);
    await page.screenshot({ path: file, animations: "disabled" });
    s.shots.push(file);
    const c = await contrast(page, decoder, wall);
    s.contrast.push(...c.rows.map((r) => ({ ...r, wall, state: s.name })));
    if (c.chroma.pixels > s.chroma.pixels || c.chroma.max > s.chroma.max) s.chroma = { pixels: Math.max(s.chroma.pixels, c.chroma.pixels), max: Math.max(s.chroma.max, c.chroma.max) };
    await page.evaluate(() => (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== window.__wall)));
  }
  s.layout = await page.evaluate(layoutCheck);
  s.fonts = await page.evaluate(fontsCheck);
  s.radius = await page.evaluate(radiusCheck);
  s.colours = await page.evaluate(colourCheck);
  s.small = await page.evaluate(targetCheck);
  await page.evaluate(axeSource);
  const ax = await page.evaluate(async () =>
    (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => ({ id: v.id, impact: v.impact, target: v.nodes[0]?.target?.join(" ") })),
  );
  const serious = ax.filter((v) => v.impact === "serious" || v.impact === "critical");
  s.axe = { serious: serious.length, ids: serious.map((v) => `${v.id} ${v.target}`), minor: ax.filter((v) => !serious.includes(v)).map((v) => `${v.impact} ${v.id}`) };
  if (hud) s.geometry = await geometry(page);
  sink.csp.push(...(await page.evaluate(() => window.__csp.splice(0))));
  s.minContrast = Math.min(...s.contrast.map((r) => r.ratio));
  report.states.push(s);
  log(`  ${s.name}: contrast min ${s.minContrast.toFixed(2)} (${s.contrast.length} runs), layout ${s.layout.length ? s.layout.join("; ") : "ok"}`);
  return s;
}

// 1. Theme x case on both windows. The tray sets them; the HUD follows.
async function matrix() {
  const ctx = await context();
  const tray = await open(ctx, TRAY, win.tray);
  const hud = await open(ctx, HUD, win.hud);
  const decoder = await ctx.newPage();
  for (const theme of ["light", "dark"])
    for (const c of ["offwhite", "charcoal"]) {
      await click(tray, "theme", theme);
      await click(tray, "case", c);
      await until(hud, ([t, c]) => document.documentElement.dataset.theme === t && !!document.querySelector(`.board.case-${c}`), [theme, c]);
      await audit(tray, decoder, "tray", `${theme}-${c}`);
      await audit(hud, decoder, "hud", `${theme}-${c}`, { hud: true });
    }
  await ctx.close();
}

// 2. Tray states: low battery (NiMH, alkaline), absent battery, a refused
//    file, an imported file
async function states() {
  const ctx = await context();
  const tray = await open(ctx, TRAY, win.tray);
  const decoder = await ctx.newPage();
  await click(tray, "theme", "light");
  await click(tray, "demo", "low");
  const lowNimh = await tray.evaluate(() => [...document.querySelectorAll(".cell")].map((c) => [c.className, c.querySelector(".pct").textContent, c.querySelector(".cell-note").textContent]));
  await audit(tray, decoder, "tray", "low-nimh");
  await click(tray, "chem", "アルカリ");
  const lowAlk = await tray.evaluate(() => [...document.querySelectorAll(".cell")].map((c) => [c.className, c.querySelector(".pct").textContent]));
  await audit(tray, decoder, "tray", "low-alkaline");
  await click(tray, "chem", "NiMH");
  await click(tray, "demo", "absent");
  const absent = await tray.evaluate(() => [...document.querySelectorAll(".cell")].map((c) => [c.className, c.querySelector(".pct").textContent, c.querySelector(".cell-note").textContent]));
  await audit(tray, decoder, "tray", "absent");
  await click(tray, "demo", "normal");
  gate(
    "tray battery: low cells inverted with 交換, NiMH/alkaline change the %, an absent battery shows —",
    lowNimh.every(([c, , n]) => c.includes("is-low") && n.includes("電池を交換")) &&
      lowNimh.map((x) => x[1]).join() === "6%,5%" &&
      lowAlk.map((x) => x[1]).join() === "8%,6%" &&
      absent[0][0].includes("is-absent") &&
      absent[0][1] === "—" &&
      absent[0][2].startsWith("未装着") &&
      !absent[1][0].includes("is-low"),
    { lowNimh, lowAlk, absent },
  );

  // A file the schema refuses leaves the keymap in use as it is
  await importFile(tray, "omnis.json", customFile);
  await until(tray, () => document.querySelector("[data-keymap]")?.dataset.keymap === "omnis.json");
  await importFile(tray, "broken.json", brokenFile);
  const refused = await tray.evaluate(() => ({
    msg: document.querySelector(".t-msg").textContent,
    error: document.querySelector(".t-msg").classList.contains("is-error"),
    keymap: document.querySelector("[data-keymap]").dataset.keymap,
  }));
  await audit(tray, decoder, "tray", "broken-json");
  await importFile(tray, "notes.json", Buffer.from("{ not json"));
  const syntax = await tray.evaluate(() => document.querySelector(".t-msg").textContent);
  await importFile(tray, "huge.json", Buffer.alloc(256 * 1024 + 1, 0x20));
  const huge = await tray.evaluate(() => document.querySelector(".t-msg").textContent);
  // The result goes once another action succeeds, or when the tray is
  // closed and opened again, so it no longer hides what comes after it
  const line = () => tray.evaluate(() => ({ text: document.querySelector(".t-msg").textContent, error: document.querySelector(".t-msg").classList.contains("is-error") }));
  await click(tray, "theme", "dark");
  const afterTheme = await line();
  await click(tray, "theme", "light");
  await importFile(tray, "broken.json", brokenFile);
  const beforeReopen = await line();
  await tray.evaluate(() => {
    window.dispatchEvent(new FocusEvent("blur"));
    window.dispatchEvent(new FocusEvent("focus"));
  });
  await tray.waitForTimeout(60);
  const afterReopen = await line();
  // Said after the blur (a file picked in the native dialog): kept on focus
  await tray.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await importFile(tray, "broken.json", brokenFile);
  await tray.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await tray.waitForTimeout(60);
  const keptAfterDialog = await line();
  await click(tray, "theme", "light");
  const idle = "Web Studio の「書き出す」で保存した JSON を読み込むと";
  gate(
    "tray message: a refusal goes once another change succeeds or the tray is opened again, and stays when said after the dialog",
    !afterTheme.text.includes("broken.json") &&
      afterTheme.text.startsWith(idle) &&
      beforeReopen.text.includes("broken.json は読み込めません") &&
      afterReopen.text.startsWith(idle) &&
      !afterReopen.error &&
      keptAfterDialog.text.includes("broken.json は読み込めません"),
    { afterTheme, beforeReopen, afterReopen, keptAfterDialog },
  );

  // A very long name is shortened in the middle: the reason stays in view
  const longNames = [];
  for (const [tag, name] of [
    ["long-ja", LONG_JA],
    ["long-ascii", LONG_ASCII],
  ]) {
    await importFile(tray, name, brokenFile);
    const got = await tray.evaluate(() => {
      const m = document.querySelector(".t-msg"),
        b = m.querySelector("b");
      const r = m.getBoundingClientRect();
      // The last line of text must be inside the box
      const range = document.createRange();
      range.selectNodeContents(m);
      const rects = [...range.getClientRects()];
      return {
        text: m.textContent,
        shown: b.textContent,
        title: b.title,
        sw: m.scrollWidth,
        cw: m.clientWidth,
        sh: m.scrollHeight,
        ch: m.clientHeight,
        // Past the box's bottom and right edges (0 or less: inside)
        below: +(Math.max(...rects.map((x) => x.bottom)) - r.bottom).toFixed(1),
        beyond: +(Math.max(...rects.map((x) => x.right)) - r.right).toFixed(1),
      };
    });
    longNames.push({ tag, name: name.length, ...got });
    await audit(tray, decoder, "tray", `${tag}-refused`);
  }
  gate(
    "tray message: a 120-character Japanese or unbroken ASCII file name is shortened to 24 (full name in the title); the reason is in view and nothing runs out sideways",
    longNames.every(
      (x, i) =>
        Array.from(x.shown).length === 24 &&
        x.shown.includes("…") &&
        x.title === [LONG_JA, LONG_ASCII][i] &&
        x.text.includes("は読み込めません。Numbers レイヤーの既定で Space があるキーで、押し続けたときの割り当て「Hyper」は使えません。") &&
        x.sw <= x.cw + 1 &&
        x.sh <= x.ch + 1 &&
        x.below <= 0.5 &&
        x.beyond <= 0.5,
    ),
    { longNames },
  );
  report.longNames = longNames;

  gate(
    "tray import: refused files give the reason in Japanese and keep the keymap in use",
    refused.error &&
      refused.keymap === "omnis.json" &&
      refused.msg.includes("broken.json は読み込めません。Numbers レイヤーの既定で Space があるキーで、押し続けたときの割り当て「Hyper」は使えません。") &&
      syntax.includes("JSON として読み取れません") &&
      huge.includes("ファイルが大きすぎます（257 KB）"),
    { refused, syntax, huge },
  );
  await importFile(tray, "omnis.json", customFile);
  const applied = await tray.evaluate(() => ({ state: document.querySelector(".t-state").textContent, msg: document.querySelector(".t-msg").textContent }));
  await audit(tray, decoder, "tray", "custom-json");
  gate(
    "tray import: an accepted file is named with its changes and time",
    /omnis\.json を適用中既定から \d+ か所 · \d+\/\d+ \d\d:\d\d に読み込み/.test(applied.state) && applied.msg.includes("HUD の図に反映しました"),
    applied,
  );

  // A shortcut without a modifier is refused and the one in use is kept
  await tray.fill("#shortcut", "K");
  await click(tray, "shortcut");
  const refusedKey = await tray.evaluate(() => ({ msg: document.querySelector(".t-msg").textContent, placeholder: document.querySelector("#shortcut").placeholder }));
  await tray.fill("#shortcut", "CmdOrCtrl+Alt+J");
  await click(tray, "shortcut");
  const newKey = await tray.evaluate(() => ({
    msg: document.querySelector(".t-msg").textContent,
    placeholder: document.querySelector("#shortcut").placeholder,
    hud: document.querySelector('[data-act="hud"] kbd').textContent,
  }));
  await tray.fill("#shortcut", "CommandOrControl+Shift+K");
  await click(tray, "shortcut");
  gate(
    "HUD shortcut: one without a modifier is refused and the old one stays; a valid one is shown on the HUD button",
    refusedKey.msg.startsWith("K は使えません（修飾キーを指定してください。）。HUD のショートカットは") &&
      refusedKey.placeholder === "CmdOrCtrl+Shift+K" &&
      newKey.placeholder === "CmdOrCtrl+Alt+J" &&
      newKey.msg.includes("HUD のショートカットを"),
    { refusedKey, newKey },
  );

  // The two links never load anything here: the Web Studio URL is recorded
  await click(tray, "studio");
  const opened = await tray.evaluate(() => window.__opened.slice());
  gate("Web Studio を開く: the production URL, nothing loaded", opened.length === 1 && opened[0] === PRODUCTION, { opened });
  await click(tray, "reset");
  await until(tray, () => document.querySelector("[data-keymap]")?.dataset.keymap === "default");
  await ctx.close();
}

// 3. HUD with the imported file: every layer, then Esc and the close button
async function hudLayers() {
  const ctx = await context();
  const tray = await open(ctx, TRAY, win.tray);
  const hud = await open(ctx, HUD, win.hud);
  const decoder = await ctx.newPage();
  await click(tray, "theme", "light");
  await click(tray, "case", "offwhite");
  await importFile(tray, "omnis.json", customFile);
  await until(hud, () => document.querySelector(".h-src")?.dataset.keymap === "omnis.json");
  const expected = custom();
  const layers = [];
  for (const l of [0, 1, 2, 3]) {
    await click(hud, "layer", l);
    await until(hud, (l) => document.querySelector("main")?.dataset.layer === String(l), l);
    const got = await hud.evaluate(() => ({
      labels: [...document.querySelectorAll(".board [data-key]")].map((g) => [+g.dataset.key, g.dataset.label]),
      caption: document.querySelector(".cap-label").textContent + " " + document.querySelector(".cap-kind").textContent,
      held: [...document.querySelectorAll(".board .heldbar")].map((r) => +r.closest("[data-key]").dataset.key),
      band: document.querySelector(".h-band").textContent,
      tab: document.querySelector('[role="tab"][aria-selected="true"]').textContent,
    }));
    const want = expected.layers[l].map((b) => [b.tap, b.hold]);
    const mismatched = got.labels.filter(([id, label]) => label !== bindingText(want[id], expected.mode));
    layers.push({ layer: l, tab: got.tab, caption: got.caption, held: got.held, mismatched: mismatched.length, band: got.band });
    await audit(hud, decoder, "hud", `custom-0${l + 1}-${["base", "numbers", "symbols", "nav"][l]}`, { hud: true });
  }
  gate(
    "HUD shows the imported keys on every layer, with its dial, trackball and layer keys",
    layers.every((x) => x.mismatched === 0) &&
      layers[2].caption === "SYMBOLS Space を押している間" &&
      layers[2].held.join() === "34" &&
      layers[1].caption === "NUMBERS Enter を押している間" &&
      layers[0].band.includes("横スクロールShift縦スクロールNav横スクロール") &&
      layers[0].band.includes("-135° · ×2.50 · 自動クリック 1500 ms · 縦横入替・左右逆・上下逆") &&
      layers[0].band.includes("Win+Space"),
    { layers },
  );
  await hud.keyboard.press("Escape");
  await until(hud, () => !document.querySelector("main"));
  const closedByEsc = await hud.evaluate(() => document.querySelector('[role="status"]')?.textContent);
  await hud.screenshot({ path: path.join(OUT, "hud", "closed-after-esc.png") });
  await hud.reload();
  await hud.waitForSelector("main");
  await click(hud, "close");
  const closedByButton = await hud.evaluate(() => !document.querySelector("main"));
  gate("HUD closes with Esc and with its close button", closedByEsc === "HUD を閉じました" && closedByButton, { closedByEsc, closedByButton });
  await ctx.close();
}

// 3b. The HUD's band with the widest values on a Mac and on Windows, and the
//     battery badges of a low battery: the 12px right margin is kept
async function hudBand() {
  const ctx = await context();
  const tray = await open(ctx, TRAY, win.tray);
  const hud = await open(ctx, HUD, win.hud);
  const decoder = await ctx.newPage();
  await click(tray, "theme", "dark");
  await click(tray, "demo", "low");
  const bands = [];
  for (const mode of ["Mac", "Windows"]) {
    const file = `wide-${mode === "Mac" ? "mac" : "win"}.json`;
    await importFile(tray, file, widest(mode));
    await until(hud, (f) => document.querySelector(".h-src")?.dataset.keymap === f, file);
    const got = await hud.evaluate(() => {
      const band = document.querySelector(".h-band"),
        items = [...band.querySelectorAll(".h-item")],
        val = band.querySelector(".h-val");
      const b = band.getBoundingClientRect(),
        last = items.at(-1).getBoundingClientRect();
      return {
        text: band.textContent,
        right: +(b.right - Math.max(...items.map((i) => i.getBoundingClientRect().right))).toFixed(1),
        toWindow: +(innerWidth - last.right).toFixed(1),
        ellipsis: val.scrollWidth > val.clientWidth + 0.5,
        title: band.querySelector('[data-info="ball"]').title,
        overflow: band.scrollWidth > band.clientWidth + 0.5,
      };
    });
    bands.push({ mode, ...got });
    await audit(hud, decoder, "hud", `widest-${mode.toLowerCase()}`, { hud: true });
  }
  report.hudBand = bands;
  gate(
    "HUD band: the widest values on a Mac and on Windows keep >= 12 px on the right, unshortened",
    bands.every((b) => b.right >= 12 && !b.ellipsis && !b.overflow && b.text.includes("-135° · ×3.00 · 自動クリック 2000 ms · 縦横入替・左右逆・上下逆") && b.title.startsWith("-135°")) &&
      bands[0].text.includes(core.shortcuts.Mac.combo) &&
      bands[1].text.includes(core.shortcuts.Windows.combo),
    { bands: bands.map(({ mode, right, toWindow, ellipsis }) => ({ mode, right, toWindow, ellipsis })) },
  );
  await ctx.close();
}

// bindingText as the drawing writes it (data-label)
function bindingText([tap, hold], mode) {
  const legend = (a) =>
    ({ None: "", Toggle: "Voice", PTT: "PTT", Left: "Click L", Middle: "Click M", Right: "Click R", Numbers: "02 Num", Symbols: "03 Sym", Nav: "04 Nav", Mac: "Mac OS", Windows: "Win OS" })[a] ??
    core.shortcuts[mode][a] ??
    a;
  return [legend(tap) || (hold === "None" ? "なし" : ""), hold === "None" ? "" : legend(hold)].filter(Boolean).join(" / ");
}

// 4. Tray and HUD open side by side: each change in the tray reaches the
//    HUD at once, and both come back the same after a reload
async function sync() {
  const ctx = await context();
  const tray = await open(ctx, TRAY, win.tray);
  const hud = await open(ctx, HUD, win.hud);
  const timed = async (what, act, check, arg) => {
    const t0 = Date.now();
    await act();
    await until(hud, check, arg);
    report.sync[what] = Date.now() - t0;
    return report.sync[what];
  };
  await timed(
    "import",
    () => importFile(tray, "omnis.json", customFile),
    () => document.querySelector('.board [data-key="0"]')?.dataset.label === "Esc / 04 Nav" && document.querySelector(".h-src")?.dataset.keymap === "omnis.json",
  );
  await hud.screenshot({ path: path.join(OUT, "sync", "hud-after-import.png") });
  await timed(
    "theme",
    () => click(tray, "theme", "dark"),
    () => document.documentElement.dataset.theme === "dark",
  );
  await timed(
    "case",
    () => click(tray, "case", "charcoal"),
    () => !!document.querySelector(".board.case-charcoal"),
  );
  await timed(
    "battery type",
    () => click(tray, "chem", "アルカリ"),
    () => document.querySelector('[data-batt="L"]')?.textContent === "L 43%",
  );
  await timed(
    "demo low",
    () => click(tray, "demo", "low"),
    () => document.querySelectorAll(".lamp.is-low").length === 2 && document.querySelector('[data-batt="R"]')?.classList.contains("low"),
  );
  await hud.screenshot({ path: path.join(OUT, "sync", "hud-after-tray-changes.png") });
  // A later launch: both pages reload and read what was saved
  await tray.reload();
  await hud.reload();
  await hud.waitForSelector("main");
  await tray.waitForSelector("main");
  const after = await hud.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    charcoal: !!document.querySelector(".board.case-charcoal"),
    keymap: document.querySelector(".h-src").dataset.keymap,
    key0: document.querySelector('.board [data-key="0"]').dataset.label,
    left: document.querySelector('[data-batt="L"]').textContent,
  }));
  const trayAfter = await tray.evaluate(() => ({
    keymap: document.querySelector("[data-keymap]").dataset.keymap,
    chem: document.querySelector('[data-act="chem"][aria-pressed="true"]').dataset.v,
    theme: document.querySelector('[data-act="theme"][aria-pressed="true"]').dataset.v,
    demo: document.querySelector('[data-act="demo"][aria-pressed="true"]').dataset.v,
  }));
  await timed(
    "reset",
    () => click(tray, "reset"),
    () => document.querySelector(".h-src")?.dataset.keymap === "default" && document.querySelector('.board [data-key="0"]')?.dataset.label === "Q",
  );
  await hud.screenshot({ path: path.join(OUT, "sync", "hud-after-reset.png") });
  report.sync.afterReload = { hud: after, tray: trayAfter };
  const slowest = Math.max(...Object.values(report.sync).filter((v) => typeof v === "number"));
  gate(
    "Tray -> HUD: import, theme, case, battery type, demo state and reset reach the HUD at once; a reload keeps all but the demo state, which starts normal",
    slowest < 1000 &&
      after.theme === "dark" &&
      after.charcoal &&
      after.keymap === "omnis.json" &&
      after.key0 === "Esc / 04 Nav" &&
      // A new launch starts the demo battery at normal, as the app does
      after.left === "L 43%" &&
      trayAfter.demo === "normal" &&
      trayAfter.keymap === "omnis.json" &&
      trayAfter.chem === "アルカリ" &&
      trayAfter.theme === "dark",
    report.sync,
  );
  await ctx.close();
}

// 5. SYSTEM follows the OS setting
async function systemTheme() {
  const ctx = await context({ colorScheme: "dark" });
  const tray = await open(ctx, TRAY, win.tray);
  await click(tray, "theme", "system");
  const dark = await tray.evaluate(() => document.documentElement.dataset.theme);
  await tray.emulateMedia({ colorScheme: "light" });
  await tray.waitForTimeout(80);
  const light = await tray.evaluate(() => document.documentElement.dataset.theme);
  gate("THEME SYSTEM follows the OS (dark, then light)", dark === "dark" && light === "light", { dark, light });
  await ctx.close();
}

// 6. prefers-reduced-motion: the light under Space and Enter stays on
//    without breathing, and the tray's switch moves without a transition.
//    The same pages with no preference animate, so the check can fail.
async function reducedMotion() {
  const out = {};
  for (const motion of ["reduce", "no-preference"]) {
    const ctx = await context({ reducedMotion: motion });
    const tray = await open(ctx, TRAY, win.tray);
    const hud = await open(ctx, HUD, win.hud);
    await click(tray, "demo", "low");
    await until(hud, () => document.querySelectorAll(".lamp.is-low").length === 2);
    const samples = [];
    for (let i = 0; i < 4; i++) {
      samples.push(
        await hud.evaluate(() =>
          [...document.querySelectorAll(".lamp.is-low")].map((e) => {
            const cs = getComputedStyle(e);
            return { opacity: +(+cs.opacity).toFixed(3), name: cs.animationName, running: e.getAnimations().length };
          }),
        ),
      );
      await hud.waitForTimeout(350);
    }
    const sw = await tray.evaluate(() => getComputedStyle(document.querySelector(".t-switch i"), "::after").transitionDuration);
    if (motion === "reduce") await hud.screenshot({ path: path.join(OUT, "hud", "reduced-motion-low.png") });
    out[motion] = { samples: samples.flat(), switchTransition: sw };
    await ctx.close();
  }
  report.reducedMotion = out;
  const r = out.reduce.samples,
    n = out["no-preference"].samples;
  gate(
    "reduced motion: the low-battery light is still (no animation, opacity 0.95) and the tray switch has no transition",
    r.length === 8 &&
      r.every((x) => x.name === "none" && x.running === 0 && x.opacity === 0.95) &&
      out.reduce.switchTransition === "0s" &&
      // Without the preference the same light does breathe
      n.some((x) => x.name === "lampLow" && x.running > 0) &&
      new Set(n.map((x) => x.opacity)).size > 1 &&
      out["no-preference"].switchTransition !== "0s",
    out,
  );
}

// --- checks run in the page ------------------------------------------------
function layoutCheck() {
  const out = [];
  const vw = innerWidth,
    vh = innerHeight;
  const name = (el) =>
    el.tagName.toLowerCase() + (el.getAttribute("class") ? "." + el.getAttribute("class").split(" ")[0] : "") + (el.dataset?.act ? `[${el.dataset.act}${el.dataset.v ? "=" + el.dataset.v : ""}]` : "");
  const de = document.documentElement;
  if (de.scrollWidth > vw || de.scrollHeight > vh) out.push(`page ${de.scrollWidth}x${de.scrollHeight} larger than the window ${vw}x${vh}`);
  const main = document.querySelector("main");
  if (!main) return ["no main"];
  if (main.scrollHeight > main.clientHeight + 0.5 || main.scrollWidth > main.clientWidth + 0.5)
    out.push(`content ${main.scrollWidth}x${main.scrollHeight} larger than ${main.clientWidth}x${main.clientHeight}`);
  const shown = (el) => !el.closest(".sr") && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  for (const el of main.querySelectorAll("*")) {
    if (el instanceof SVGElement && !(el instanceof SVGTextElement) && !el.matches(".rim, .dial-body, .ball-cup")) continue;
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push(`outside the window: ${name(el)} ${r.left | 0},${r.top | 0} ${r.width | 0}x${r.height | 0}`);
    if (el instanceof SVGElement) continue;
    const cs = getComputedStyle(el);
    // Text cut off by a box that hides overflow (ellipsis or overflow: hidden)
    if ((cs.overflowX !== "visible" || cs.overflowY !== "visible" || cs.textOverflow === "ellipsis") && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
      out.push(`cut off: ${name(el)} ${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`);
  }
  // Controls overlapping each other
  const ctrls = [...main.querySelectorAll("button, input, label.btn-d, [role=tab], [role=switch]")]
    .filter((el) => shown(el) && !el.classList.contains("sr"))
    .map((el) => [el, el.getBoundingClientRect()]);
  for (let i = 0; i < ctrls.length; i++)
    for (let j = i + 1; j < ctrls.length; j++) {
      const [a, ra] = ctrls[i],
        [b, rb] = ctrls[j];
      if (a.contains(b) || b.contains(a)) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left),
        h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 0.5 && h > 0.5) out.push(`overlap: ${name(a)} and ${name(b)}`);
    }
  return out;
}

function fontsCheck() {
  const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
  const files = performance
    .getEntriesByType("resource")
    .filter((r) => /\.woff2$/.test(r.name))
    .map((r) => ({ url: new URL(r.name).pathname, sameOrigin: new URL(r.name).origin === location.origin }));
  const ok =
    loaded.includes("Jost") &&
    loaded.includes("Share Tech Mono") &&
    document.fonts.check('800 20px "Jost"') &&
    document.fonts.check('13px "Share Tech Mono"') &&
    files.length > 0 &&
    files.every((f) => f.sameOrigin);
  return { ok, loaded: [...new Set(loaded)], files };
}

function radiusCheck() {
  const rounded = [];
  for (const el of document.querySelectorAll("*")) {
    if (el instanceof SVGElement) continue;
    for (const pseudo of [null, "::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo && cs.content === "none") continue;
      const r = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
      if (r.some((x) => parseFloat(x) !== 0)) rounded.push(`${el.tagName.toLowerCase()}.${el.className} ${pseudo ?? ""} ${r.join(" ")}`);
    }
  }
  return rounded;
}

function colourCheck() {
  const out = [];
  const chroma = (c) => {
    const m = c && c.match(/[\d.]+/g);
    if (!m || m.length < 3 || (m.length > 3 && +m[3] === 0)) return 0;
    return Math.max(+m[0], +m[1], +m[2]) - Math.min(+m[0], +m[1], +m[2]);
  };
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[data-lamp], radialGradient") || !el.checkVisibility?.()) continue;
    const cs = getComputedStyle(el);
    for (const p of ["color", "backgroundColor", "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor", "outlineColor", "fill", "stroke"])
      if (chroma(cs[p]) > 0 && !(p === "fill" && /url\(/.test(cs[p]))) out.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(" ")[0]} ${p} ${cs[p]}`);
  }
  return out;
}

function targetCheck() {
  const small = [];
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), [role=button], [role=switch], [role=tab]")) {
    if (el.classList.contains("sr") && !el.closest("label")) continue;
    const t = el.closest("label") ?? el;
    if (!t.checkVisibility({ checkVisibilityCSS: true })) continue;
    const b = t.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    if (b.width < 23.99 || b.height < 23.99) small.push(`${el.tagName.toLowerCase()}[${el.dataset.act ?? ""}] ${b.width.toFixed(1)}x${b.height.toFixed(1)}`);
  }
  return small;
}

async function geometry(page) {
  const want = core.keys.map((k) => ({ id: k.id, ...core.project(k), w: k.width, d: k.depth }));
  const dial = core.projectCorner(core.dial);
  const got = await page.evaluate(() => {
    const keys = [...document.querySelectorAll(".board [data-key]")].map((g) => {
      const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/.exec(g.getAttribute("transform"));
      const rim = g.querySelector(".rim");
      const face = g.querySelector(".face");
      const outer = rim.getBoundingClientRect(), inner = face.getBoundingClientRect();
      return {
        id: +g.dataset.key,
        x: +m[1],
        y: +m[2],
        angle: +m[3],
        w: +rim.getAttribute("width"),
        d: +rim.getAttribute("height"),
        homing: !!g.querySelector("[data-homing]"),
        lamp: !!g.querySelector(".lamp"),
        side: g.closest("[data-side]").dataset.side,
        px: outer.width,
        bottomRim: outer.bottom - inner.bottom > inner.top - outer.top,
        vertices: [rim, face].map((el) => getComputedStyle(el).clipPath.split(",").length),
      };
    });
    const tr = (el) => /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute("transform")).slice(1).map(Number);
    const d = document.querySelector(".board [data-dial]"),
      b = document.querySelector(".board [data-ball]");
    // F and J show the homing bar unless a hold legend takes its place (as on the Web Studio)
    const homingOk = [13, 16].every((id) => {
      const g = document.querySelector(`.board [data-key="${id}"]`);
      return !!g.querySelector("[data-homing]") !== !!g.querySelector(".h");
    });
    const hold = [...document.querySelectorAll(".board .key .h")].map((t) => parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a);
    return {
      homingOk,
      keys,
      dial: { at: tr(d), width: +d.querySelector(".dial-body").getAttribute("width"),
        height: +d.querySelector(".dial-body").getAttribute("height") },
      ball: { at: tr(b), r: +b.querySelector("circle:nth-of-type(2)").getAttribute("r") },
      holdPx: hold.length ? Math.min(...hold) : null,
    };
  });
  const off = want.filter((k) => {
    const g = got.keys.find((x) => x.id === k.id);
    if (g && core.keys[k.id].plane === "corner" && (!g.bottomRim || g.vertices.some((n) => n !== (k.id === 30 || k.id === 31 ? 8 : 6)))) return true;
    return !g || [g.x - k.x, g.y - k.y, g.angle - k.angle, g.w - k.w, g.d - k.d].some((v) => Math.abs(v) > 1e-6);
  });
  const homing = got.keys
    .filter((k) => k.homing)
    .map((k) => k.id)
    .join();
  const lamps = got.keys
    .filter((k) => k.lamp)
    .map((k) => k.id)
    .join();
  const ok =
    got.keys.length === 40 &&
    off.length === 0 &&
    got.homingOk &&
    lamps === "34,38" &&
    got.keys.filter((k) => k.side === "L").length === 22 &&
    got.dial.at[0] === dial.x &&
    got.dial.at[1] === dial.y &&
    got.dial.width === 8.4 &&
    // The flat frame is 1.6 mm above the module face.
    Math.abs(got.dial.height - 2 * Math.sqrt(15.2 ** 2 - (6.8 + 1.6) ** 2)) < 1e-6 &&
    got.ball.r === core.ball.diameter / 2 &&
    got.ball.at[0] === core.ballOnDrawing.x &&
    got.ball.at[1] === core.ballOnDrawing.y &&
    (got.holdPx === null || got.holdPx >= 9.5);
  return {
    ok,
    summary: {
      keys: got.keys.length,
      mismatched: off.map((k) => k.id),
      homing,
      lamps,
      dial: got.dial,
      ball: got.ball,
      smallestKeyPx: Math.min(...got.keys.map((k) => k.px)).toFixed(1),
      smallestHoldLegendPx: got.holdPx?.toFixed(1),
    },
  };
}

// Text is made invisible, the window is captured, and each line of text is
// compared with the pixels behind it (the method of apps/web/verify). The
// wallpaper is under the transparent window, so the ratio is the one a
// person sees over it.
async function contrast(page, decoder, wall) {
  const { targets, lamps } = await page.evaluate(() => {
    const out = [],
      w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT),
      r = document.createRange();
    for (let n; (n = w.nextNode());) {
      const text = n.nodeValue.trim(),
        el = n.parentElement;
      if (!text || !el || el.closest("script,style,.sr,[disabled]")) continue;
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const cs = getComputedStyle(el),
        svg = el instanceof SVGElement;
      let opacity = 1;
      for (let a = el; a; a = a.parentElement) opacity *= +getComputedStyle(a).opacity;
      r.selectNodeContents(n);
      for (const b of r.getClientRects()) {
        if (b.width < 2 || b.height < 2 || b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue;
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
          where: String(el.closest("[class]")?.className?.baseVal ?? el.closest("[class]")?.className ?? ""),
        });
      }
    }
    // An empty input shows its placeholder (the shortcut in use)
    for (const el of document.querySelectorAll("input[placeholder]")) {
      if (el.value || !el.checkVisibility()) continue;
      const b = el.getBoundingClientRect(),
        cs = getComputedStyle(el),
        pl = parseFloat(cs.paddingLeft),
        fs = parseFloat(cs.fontSize);
      const w = Math.min(b.width - pl * 2, el.placeholder.length * fs * 0.55);
      out.push({
        text: el.placeholder,
        color: getComputedStyle(el, "::placeholder").color,
        opacity: 1,
        x: b.left + pl,
        y: b.top + (b.height - fs * 1.2) / 2,
        w,
        h: fs * 1.2,
        px: fs,
        where: "placeholder",
      });
    }
    const lamps = [...document.querySelectorAll("[data-lamp]")].map((e) => e.getBoundingClientRect()).map((b) => ({ x: b.left - 10, y: b.top - 10, w: b.width + 20, h: b.height + 20 }));
    return { targets: out, lamps };
  });
  const plain = await page.screenshot({ animations: "disabled" });
  await page.evaluate(() => {
    const s = new CSSStyleSheet();
    s.replaceSync("*{-webkit-text-fill-color:transparent!important;caret-color:transparent!important}svg text{fill:transparent!important}input::placeholder{color:transparent!important}");
    window.__hide = s;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
  });
  const png = await page.screenshot({ animations: "disabled" });
  await page.evaluate(() => (document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__hide)));
  return decoder.evaluate(
    async ({ b64, plain, targets, lamps, CHROMA, DPR }) => {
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
          const x0 = Math.max(0, Math.floor((t.x + ix) * DPR)),
            y0 = Math.max(0, Math.floor((t.y + iy) * DPR));
          const x1 = Math.min(img.width, Math.ceil((t.x + t.w - ix) * DPR)),
            y1 = Math.min(img.height, Math.ceil((t.y + t.h - iy) * DPR));
          if (x1 - x0 < 1 || y1 - y0 < 1) return null;
          const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data,
            ratios = [];
          for (let i = 0; i < d.length; i += 4) {
            const l1 = lum(m[0] * a + d[i] * (1 - a), m[1] * a + d[i + 1] * (1 - a), m[2] * a + d[i + 2] * (1 - a)),
              l2 = lum(d[i], d[i + 1], d[i + 2]);
            ratios.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05));
          }
          ratios.sort((p, q) => p - q);
          return { text: t.text, where: t.where.slice(0, 40), px: t.px, ratio: +ratios[Math.floor(ratios.length * 0.1)].toFixed(2) };
        })
        .filter(Boolean);
      const p = await load(plain);
      const all = p.g.getImageData(0, 0, p.img.width, p.img.height).data;
      let pixels = 0,
        max = 0;
      const inLamp = (x, y) => lamps.some((l) => x >= l.x && x < l.x + l.w && y >= l.y && y < l.y + l.h);
      for (let i = 0, n = 0; i < all.length; i += 4, n++) {
        const c = Math.max(all[i], all[i + 1], all[i + 2]) - Math.min(all[i], all[i + 1], all[i + 2]);
        if (c === 0) continue;
        if (inLamp((n % p.img.width) / DPR, Math.floor(n / p.img.width) / DPR)) continue;
        if (c > max) max = c;
        if (c > CHROMA) pixels++;
      }
      return { rows, chroma: { pixels, max } };
    },
    { b64: png.toString("base64"), plain: plain.toString("base64"), targets, lamps, CHROMA, DPR },
  );
}
