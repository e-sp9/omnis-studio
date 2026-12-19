// When live writing holds and when it resumes, checked in the browser
// (review round 1, M1 and M2). Used by verify.mjs, and on its own:
//
//   node apps/web/verify/live-rules.mjs [--dist DIR]
//
// --dist serves another build (for example an older commit) with the same
// configuration, to show these checks fail there.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { serve, webDir } from "./serve.mjs";

const repo = path.resolve(webDir, "../..");

async function settingsFile() {
  const { module: core } = await runnerImport(path.join(repo, "packages/core/src/index.ts"), { root: webDir, configFile: false, logLevel: "silent" });
  const s = core.defaults();
  s.layers[0][0].tap = "Esc";
  s.layers[0][1].tap = "Tab";
  s.layers[0][2].tap = "Del";
  s.dial.normal = "音量";
  return Buffer.from(JSON.stringify(s));
}

// Each check opens a fresh page connected to the virtual keyboard with live
// writing on, and returns { name, ok, detail }
export async function checkLiveRules(browser, url) {
  const file = await settingsFile();
  const results = [];
  const run = async (name, fn) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    try {
      await page.goto(url + "/?demo=connected");
      await page.waitForSelector("[data-act=live]");
      if ((await page.getAttribute("[data-act=live]", "aria-checked")) !== "true") await page.click("[data-act=live]");
      const detail = await fn(page);
      results.push({ name, ...detail });
    } catch (e) {
      results.push({ name, ok: false, detail: String(e).slice(0, 300) });
    } finally {
      await ctx.close();
    }
  };
  const band = (page) => page.textContent(".band");
  const changed = (page) => page.locator(".board .is-changed").count();
  const demo = async (page, k, v) => {
    await page.evaluate(() => (document.querySelector("#demo").open = true));
    await page.click(`#demo [data-k="${k}"][data-v="${v}"]`);
    await page.evaluate(() => (document.querySelector("#demo").open = false));
  };
  const fail = async (page) => {
    await demo(page, "write", "timeout");
    await page.click('[data-key="1"]');
    await page.click('.pk[data-v="Tab"]');
    await page.waitForFunction(() => /時間切れ/.test(document.querySelector(".band").textContent), null, { timeout: 8000 });
    await demo(page, "write", "ok");
  };
  // After a failure is cleared, a new single change must be written by itself
  const nextIsWritten = async (page) => {
    await page.click('[data-key="2"]');
    await page.click('.pk[data-v="Del"]');
    await page.waitForTimeout(1500);
    return { written: (await page.getAttribute('[data-key="2"]', "class")).includes("is-changed") === false, band: (await band(page)).slice(0, 120) };
  };

  await run("M1 a settings file loaded with live writing on stays unwritten", async (page) => {
    await page.click(".chip");
    await page.setInputFiles(".drawer input[type=file]", { name: "omnis.json", mimeType: "application/json", buffer: file });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    const n = await changed(page),
      b = await band(page);
    return { ok: n === 3 && /未書き込み 4/.test(b) && !/書き込み中|反映済み/.test(b), detail: { unwrittenKeys: n, band: b.slice(0, 120) } };
  });
  await run("M1 the defaults with live writing on stay unwritten", async (page) => {
    await page.click('[data-key="0"]');
    await page.click('.pk[data-v="Esc"]');
    await page.waitForFunction(() => /反映済み/.test(document.querySelector(".band").textContent));
    await page.click(".chip");
    await page.click(".drawer [data-act=defaults]");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    const n = await changed(page),
      b = await band(page);
    return { ok: n === 1 && /未書き込み 1/.test(b) && !/書き込み中/.test(b), detail: { unwrittenKeys: n, band: b.slice(0, 120) } };
  });
  await run("M2 setting a failed key back clears the failure, and the next change is written", async (page) => {
    await fail(page);
    await page.click("[data-act=revert]");
    await page.waitForTimeout(300);
    const after = await band(page),
      dirty = await page.locator(".band.is-dirty").count();
    const next = await nextIsWritten(page);
    return { ok: !/書き込めませんでした/.test(after) && dirty === 0 && next.written && !/自動では/.test(next.band), detail: { afterRevert: after.slice(0, 120), next } };
  });
  await run("M2 discarding after a failure resumes live writing", async (page) => {
    await fail(page);
    await page.click(".band [data-act=discard]");
    await page.waitForTimeout(300);
    const next = await nextIsWritten(page);
    return { ok: next.written, detail: next };
  });
  await run("M2 undo after a failure clears it", async (page) => {
    await fail(page);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
    await page.waitForTimeout(300);
    const after = await band(page);
    const next = await nextIsWritten(page);
    return { ok: !/書き込めませんでした/.test(after) && next.written, detail: { afterUndo: after.slice(0, 120), next } };
  });
  await run("M2 the band never offers a write button with nothing to write", async (page) => {
    await fail(page);
    await page.click("[data-act=revert]");
    await page.waitForTimeout(300);
    const buttons = await page.$$eval(".band [data-act=retry], .band [data-act=write], .band [data-act=discard]", (b) => b.length);
    return { ok: buttons === 0, detail: { buttons } };
  });
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const dist = argv.includes("--dist") ? path.resolve(argv[argv.indexOf("--dist") + 1]) : undefined;
  const { chromium } = createRequire(path.join(repo, "package.json"))("playwright");
  const server = await serve({ dist });
  const browser = await chromium.launch({ headless: true });
  let results;
  try {
    results = await checkLiveRules(browser, server.url);
  } finally {
    await browser.close();
    await server.stop();
  }
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name} ${JSON.stringify(r.detail)}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
