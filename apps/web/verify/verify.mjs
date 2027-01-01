// Headless check of the production build, served by `wrangler dev` with the
// production headers. Chromium headless only; nothing opens on screen.
//
//   pnpm --filter @omnis/web build
//   node apps/web/verify/verify.mjs [--quick] [--software] [--out DIR]
//
// --quick      header, CSP, console and a short walk through the main screens
// --software   draw the model without the GPU, as a machine without one does
// --out        where screenshots and report.json go
//              (default: $OMNIS_SCRATCH/verify, else a temp folder)
// --url        check a deployed site instead of serving dist locally
//              (use with --quick after a deploy)
// --dist       check another build than apps/web/dist (served the same way)
// --only       run only the checks whose name has this text (never a full pass)
//
// Exit code 0 only when every gate passes.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runnerImport } from "vite";
import { serve, webDir } from "./serve.mjs";
import assert from "node:assert/strict";
import { contrast, layout, still } from "./visual.mjs";
import { checkIndicators, keyboard, targetSizes, traverseBoard } from "./accessibility.mjs";
import { across, closeUp, comboKeys, comboRenumbered, combos, connections, cornerPicking, crowd, discardAfterTimeout, edit, fileErrors, fingers, firmware, fixedView, four, heldLayers, importSettings, languages, like, liveRules, longest, macroSteps, namesAnswer, oldFiles, onceOpener, openByName, pads, plots, realKeyboard, reloadedMidWrite, saved, sharedPlaces, shortcuts, states, tabConflict, tester, wireless, withCombos, withSpace } from "./scenarios.mjs";
import { alikeOnACable, alikeTakesOver, alikeWhileCutOff, anotherChosen, anotherKeyboard, anotherMeanwhile, backInReach, beforeTheNumber, begunOnTheOther, cableAsked, cableInTheMiddle, changedMeanwhile, chosenAlone, chosenAmongTwo, chosenAndNotUsed, completeLate, completeWhileAsked, everyOrder, everyOrderOnLoad, failsLate, givesUp, guessEnds, heldOnTheKeyboard, letsGo, listComesLate, notTaken, noNumberBetween, oneHoldsIt, ownMacros, recovers, restComes, setBack, setBackAndLoaded, sharedWithHold, sleepIsKept, sleepsAfterHalfAnHour, stillForTheFirst } from "./ways.mjs";
import { fakeKeyboard } from "./keyboard.mjs";
import { checkBlocked, checkDeployedInsights, checkInsights, isInsightsRequest } from "./insights.mjs";
import { auditDist } from "./audit-dist.mjs";
import { security, immutable } from "../deploy/headers.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const quick = flag("--quick");
const only = opt("--only");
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

  // Use Metal on macOS so the full STL meshes don't compete with other CPU jobs in SwiftShader.
  // --software goes without it, down to the renderer a machine without a GPU has.
  const software = flag("--software");
  browser = await chromium.launch({
    headless: true,
    args: software ? ["--disable-gpu", "--enable-unsafe-swiftshader"] : process.platform === "darwin" ? ["--enable-gpu"] : [],
  });
  const blank = await browser.newPage();
  report.renderer = await blank.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    return gl?.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ?? "none";
  });
  await blank.close();
  gate(software ? "the model is drawn without the GPU" : "the model can be drawn", software ? report.renderer.includes("SwiftShader") : report.renderer !== "none", {
    renderer: report.renderer,
  });
  if (opt("--url")) {
    await check("Cloudflare Insights: the tag from the edge loads and reports to this site", {}, async (page) => {
      log(JSON.stringify(await checkDeployedInsights(page, URL0)));
    });
  } else {
    await check("Cloudflare Insights: both kinds of tag report to this site", {}, (page) => checkInsights(page, URL0));
    const violations = await checkBlocked(browser, URL0);
    gate("CSP blocks untrusted scripts and connections", true, { violations });
  }
  for (const [width, height] of quick
    ? [[1440, 900]]
    : [
        [1440, 900],
        [1024, 768],
        [390, 844],
      ]) {
    await check(`${width}x${height}`, { viewport: { width, height } }, async (page) => {
      await open(page, "3d");
      await page.locator(".device").filter({ hasText: "デモ接続中" }).waitFor();
      // What is new is known without asking
      await page.locator(".device").filter({ hasText: "更新あり" }).waitFor();
      assert.equal(await page.locator(".cap").count(), 40);
      assert.ok(
        await page.evaluate(
          () => document.fonts.check('14px "Geist Variable"') && document.fonts.check('12px "IBM Plex Mono"'),
        ),
      );
      await inspect(page, "start", 40);
      if (!quick) {
        await layers(page, "3d");
        // What is pressed together, on the drawing with nothing chosen: the
        // four of the owner, as many as there can be, all of them from one
        // hand to the other, and those with Space
        for (const [name, list] of [["four", four], ["crowd", crowd], ["across", across], ...Object.entries(withSpace)]) {
          await importSettings(page, core, withCombos(core, list));
          for (const [mode, text] of [["2d", "2D"], ["3d", "立体"]]) {
            await page.locator(".camera").getByText(text).click();
            await inspect(page, `${name}-${mode}`, 40);
            const wrong = await namesAnswer(page);
            gate(`${width}x${height}-${name}-${mode} each name answers for its own combo`, !wrong.length, { wrong });
            const labels = await openByName(page, list);
            // With room to spare each is a button of its own
            gate(`${width}x${height}-${name}-${mode} names of combos open them`, width < 1440 || !labels.length, { labels });
          }
        }
        await page.locator(".theme").click();
        await page.getByRole("button", { name: "OFF-WHITE" }).click();
        await inspect(page, "offwhite-dark", 40);
        await page.locator(".camera").getByText("2D").click();
        await inspect(page, "flat-dark", 40);
        await page.getByRole("button", { name: "CHARCOAL" }).click();
        await page.locator(".theme").click();
        await inspect(page, "flat", 40);
        await layers(page, "2d");
      }
    });
    for (const [state, go] of Object.entries(states)) {
      if (quick && !["key", "guard", "dial", "device", "tester"].includes(state)) continue;
      for (const theme of quick || width !== 1440 ? ["light"] : ["light", "dark"]) {
        await check(`${width}x${height} ${state} ${theme}`, { viewport: { width, height } }, async (page) => {
          await open(page, "3d", `?fast=1&theme=${theme}`);
          await go(page, core);
          await inspect(page, `${state}-${theme}`);
        });
      }
    }
  }
  // The widths in between: every view with the longest names on the keys, and
  // both corners brought close
  for (const [width, height] of quick
    ? []
    : [
        [1280, 800],
        [1023, 700],
        [844, 390],
        [768, 1024],
        [684, 900],
        [651, 900],
        [360, 740],
        [320, 640],
      ]) {
    await check(`${width}x${height} long names and close-ups`, { viewport: { width, height } }, async (page) => {
      await open(page, "3d");
      const views = [["solid", "立体"], ["flat", "2D"]];
      for (const mode of ["Windows", "Mac"]) {
        await importSettings(page, core, longest(core, mode));
        for (const [name, view] of views) {
          await page.locator(".camera").getByText(view).click();
          await measure(page, `${mode}-${name}`, 40);
        }
      }
      await importSettings(page, core, withCombos(core, crowd));
      for (const [name, view] of views) {
        await page.locator(".camera").getByText(view).click();
        await measure(page, `crowd-${name}`, 40);
      }
      // From hand to hand, and past the wide name on Space: to be read, and
      // each to be pressed on its own
      for (const [list, combos] of [["across", across], ...Object.entries(withSpace)]) {
        await importSettings(page, core, withCombos(core, combos));
        for (const [name, view] of views) {
          await page.locator(".camera").getByText(view).click();
          const { id } = await measure(page, `${list}-${name}`, 40);
          const wrong = await namesAnswer(page);
          gate(id + " each name answers for its own combo", !wrong.length, { wrong });
          await readable(page, id);
        }
      }
      await page.locator(".camera").getByText("立体").click();
      for (const part of ["dial", "ball"]) {
        await page.locator(`.accessories button`)[part === "dial" ? "first" : "last"]().click();
        await page.locator(`.board-area[data-detail="${part}"]`).waitFor();
        await measure(page, `close-${part}`);
      }
    });
  }
  await check("all seven areas, undo, redo, export and import", {}, async (page) => {
    await open(page, "3d");
    await edit(page, core, desktop);
  });
  // The six points raised on the published studio
  await check("combos on the drawing, in the list and new in two steps", {}, async (page) => {
    await open(page, "3d");
    await combos(page, core);
  });
  await check("the keys of a combo given up, and the same ones on another layer", {}, async (page) => {
    await open(page, "3d");
    await comboKeys(page, core);
  });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }])
    await check(`${viewport.width} fingers on the drawing, and a window that goes away`, { viewport, hasTouch: true }, async (page) => {
      await open(page, "3d");
      await fingers(page, core);
    });
  await check("the layer on screen follows the keys that are held", {}, async (page) => {
    await open(page, "3d");
    await heldLayers(page, core);
  });
  await check("one key for English and one for Japanese", {}, async (page) => {
    await page.addInitScript({ content: await fakeKeyboard() });
    await open(page, "3d");
    await languages(page, core);
  });
  await check("two fixed views, whatever is pulled over them", {}, async (page) => {
    await open(page, "3d");
    await fixedView(page);
  });
  for (const way of ["hid", "bluetooth"])
    await check(`a real keyboard without a cable: ${way === "hid" ? "WebHID" : "Web Bluetooth"}`, {}, async (page) => {
      await page.addInitScript({ content: await fakeKeyboard() });
      await open(page, "3d");
      await wireless(page, core, way);
    });
  for (const [name, run] of Object.entries({
    "another one on a cable, over WebHID": (page) => anotherKeyboard(page, core, "hid"),
    "another one on a cable, over Web Bluetooth": (page) => anotherKeyboard(page, core, "bluetooth"),
    "its cable in the middle of several changes": (page) => cableInTheMiddle(page, core),
    "a write cut off, let go of, and found on either way": (page) => recovers(page, core, (state) => inspect(page, state, 40)),
    "a write cut off, and the demo after all": (page) => givesUp(page, core),
    "let go of on the air, for good": (page) => letsGo(page),
    "back in reach after the page was loaded again": (page) => backInReach(page, core, (state) => inspect(page, state, 40)),
    "the cable is asked for, over WebHID": (page) => cableAsked(page, core, "hid"),
    "the cable is asked for, over Web Bluetooth": (page) => cableAsked(page, core, "bluetooth"),
    "keys held while it is connected and a layer is chosen": (page) => heldOnTheKeyboard(page),
    "a write that fails after it was given up on": (page) => failsLate(page, core),
    "another one on a cable that holds what it held before, over WebHID": (page) => changedMeanwhile(page, core, "hid"),
    "another one on a cable that holds what it held before, over Web Bluetooth": (page) => changedMeanwhile(page, core, "bluetooth"),
    "another one is there while a write is cut off, over WebHID": (page) => anotherMeanwhile(page, core, "hid"),
    "another one is there while a write is cut off, over Web Bluetooth": (page) => anotherMeanwhile(page, core, "bluetooth"),
    "another one is chosen while a write is cut off": (page) => anotherChosen(page, core, (state) => inspect(page, state, 40)),
    "chosen on the air while another one is on a cable, and a write is cut off": (page) => chosenAmongTwo(page, core, "air"),
    "chosen on a cable while another one is listed first, and a write is cut off": (page) => chosenAmongTwo(page, core, "cable"),
    "chosen on the air and gone again, while another one is on a cable": (page) => chosenAndNotUsed(page, core, "air", (state) => inspect(page, state, 40)),
    "chosen on a cable and gone again, while another one is listed first": (page) => chosenAndNotUsed(page, core, "cable", (state) => inspect(page, state, 40)),
    "let go of while the list of keyboards comes late": (page) => listComesLate(page, core),
    "one that is alike on a cable, over WebHID": (page) => alikeOnACable(page, core, "hid"),
    "one that is alike on a cable, over Web Bluetooth": (page) => alikeOnACable(page, core, "bluetooth"),
    "one that is alike while a write is cut off, over WebHID": (page) => alikeWhileCutOff(page, core, "hid", (state) => inspect(page, state, 40)),
    "one that is alike while a write is cut off, over Web Bluetooth": (page) => alikeWhileCutOff(page, core, "bluetooth", (state) => inspect(page, state, 40)),
    "one that is alike takes over, and a write to it is cut off": (page) => alikeTakesOver(page, core),
    "chosen over Web Bluetooth, and no other one is opened": (page) => chosenAlone(page, core),
    "sleeps after 30 minutes, as it was made": (page) => sleepsAfterHalfAnHour(page, core),
    "two on a cable in every order, over WebHID": (page) => everyOrder(page, core, "hid"),
    "two on a cable in every order, over Web Bluetooth": (page) => everyOrder(page, core, "bluetooth"),
    "two on a cable in every order when the page is loaded": (page) => everyOrderOnLoad(page, core),
    "what is left is for the first one, also after it was read again, over WebHID": (page) => stillForTheFirst(page, core, "hid", true),
    "what is left is for the first one, also after it was read again, over Web Bluetooth": (page) => stillForTheFirst(page, core, "bluetooth", true),
    "what is left is for the first one, by its settings": (page) => stillForTheFirst(page, core, "hid", false),
    "a list that is complete late, something left, and told of it": (page) => completeLate(page, core, { left: true, told: true }, (state) => inspect(page, state, 40)),
    "a list that is complete late, something left, and not told of it": (page) => completeLate(page, core, { left: true, told: false }),
    "a list that is complete late, something left that the other one holds": (page) => completeLate(page, core, { left: true, told: true, theirs: like(core.defaults(), (s) => (s.layers[0][0].tap = "X")) }),
    "a list that is complete late, a new change, and told of it": (page) => completeLate(page, core, { left: false, told: true }),
    "a list that is complete late, a new change, and not told of it": (page) => completeLate(page, core, { left: false, told: false }),
    "a list that is complete while an answer is waited for, and a setting": (page) => completeWhileAsked(page, core, "setting"),
    "a list that is complete while an answer is waited for, and a destination": (page) => completeWhileAsked(page, core, "select"),
    "a list that is complete while an answer is waited for, and a destination to forget": (page) => completeWhileAsked(page, core, "clear"),
    ...Object.fromEntries([true, false].flatMap((bound) => ["told", "edited", "pulled", "let go", "reload"].map((ends) => [
      `a guess that was wrong, with a change ${bound ? "for the first one" : "for any keyboard"}: ${ends}`,
      (page) => guessEnds(page, core, bound, ends, (state) => inspect(page, state, 40)),
    ]))),
    "a guess that was right, with a change that is there already": (page) => oneHoldsIt(page, core),
    "a change made without one, and begun on the second one, that does not get it": (page) => begunOnTheOther(page, core, "lost"),
    "a change made without one, and begun on the second one, that does not say it got it": (page) => begunOnTheOther(page, core, "drop"),
    ...Object.fromEntries([true, false].flatMap((bound) => ["key", "sleep", "file"].map((what) => [
      `set back to what it was before (${what}), with a change ${bound ? "for the first one" : "for any keyboard"}`,
      (page) => setBack(page, core, bound, what),
    ]))),
    "a change that is not written, and another one is plugged in": (page) => notTaken(page, core, (state) => inspect(page, state, 40)),
    ...Object.fromEntries([true, false].flatMap((played) => [true, false].map((there) => [
      `the same steps in three places, ${played ? "one of them played" : "one of them not played"}${there ? ", and only long presses are new" : ""}`,
      (page) => ownMacros(page, core, played, there),
    ]))),
    "a change that is set back on it, and another one that is not": (page) => setBackAndLoaded(page, core),
    "the same steps when a key is pressed and when it is held": (page) => sharedWithHold(page, core),
    "a guess that was wrong, and the rest of the first one comes soon or late": (page) => restComes(page, core, (state) => inspect(page, state, 40)),
    "one without a number before another one on a cable, over WebHID": (page) => noNumberBetween(page, core, "hid"),
    "one without a number before another one on a cable, over Web Bluetooth": (page) => noNumberBetween(page, core, "bluetooth"),
    "firmware from before the number, over WebHID": (page) => beforeTheNumber(page, core, "hid"),
    "firmware from before the number, over Web Bluetooth": (page) => beforeTheNumber(page, core, "bluetooth"),
    "the time to sleep in older drafts, in new ones and in files": (page) => sleepIsKept(page, core),
  }))
    await check(`a real keyboard: ${name}`, {}, async (page) => {
      await page.addInitScript({ content: await fakeKeyboard() });
      await open(page, "3d");
      await run(page);
    });
  if (!quick) {
    for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
      await check(`${viewport.width} keyboard navigation`, { viewport }, async (page) => {
        await open(page, "3d");
        await keyboard(page, gate);
      });
    }
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await check(`${viewport.width} picks both clicks, voice bar, macro bar and drum`, { viewport }, async (page) => {
        await open(page, "3d");
        await cornerPicking(page);
      });
      await check(`${viewport.width} drum and ball come close and step back`, { viewport }, async (page) => {
        await open(page, "3d");
        await closeUp(page);
      });
      await check(`${viewport.width} arrows reach all 42 targets and return`, { viewport }, async (page) => {
        await open(page, "3d");
        for (const mode of ["立体", "2D"]) {
          await page.locator(".camera").getByText(mode).click();
          await traverseBoard(page);
        }
      });
    }
    await check("non-text contrast", {}, async (page) => {
      await open(page, "3d");
      await checkIndicators(page, gate);
    });
    await check("edit in 2D while the 3D model loads", {}, async (page) => {
      const { promise, resolve } = Promise.withResolvers();
      await page.route("**/rev0-*.bin", async (route) => {
        await promise;
        await route.continue();
      });
      try {
        await page.goto(URL0);
        await page.locator('.flat[data-loading="true"]').waitFor();
        assert.equal(await page.locator(".legend:visible").count(), 40);
        await page.locator('[data-key="12"]').press("Enter");
        await page.keyboard.press("1");
        await saved(page);
      } finally {
        resolve();
      }
      await page.locator('[data-ready="3d"]').waitFor();
      assert.equal(await page.locator('[data-key="12"]:focus').textContent(), "1");
    });
    await check("model timeout keeps the editor in 2D", {}, async (page) => {
      // Simulate a stalled body after a successful HTTP response. Let the
      // production AbortSignal expire, so an unrelated failure cannot pass.
      await page.addInitScript(() => {
        const fetch = window.fetch;
        window.fetch = async (input, init) => {
          const response = await fetch(input, init);
          if (!response.url.endsWith(".bin")) return response;
          await response.arrayBuffer();
          return new Promise((_, reject) => {
            init.signal.addEventListener("abort", () => {
              window.modelError = init.signal.reason.name;
              reject(init.signal.reason);
            });
          });
        };
      });
      await page.goto(URL0);
      await page.locator('.flat[data-loading="false"]').waitFor({ timeout: 15_000 });
      assert.equal(await page.evaluate(() => window.modelError), "TimeoutError");
      assert.equal(await page.locator(".legend:visible").count(), 40);
      await page.locator('[data-key="13"]').click();
      await page.keyboard.press("1");
      await saved(page);
      assert.equal(await page.locator('[data-key="13"]').textContent(), "1");
    });
    await check("shortcuts while a key is being recorded", {}, async (page) => {
      await open(page, "3d");
      await shortcuts(page);
    });
    await check("persistent JSON and saved draft errors", {}, async (page) => {
      await open(page, "3d");
      await fileErrors(page, core);
    });
    await check("files and drafts of version 1 with 39 keys", {}, async (page) => {
      await open(page, "3d");
      await oldFiles(page, core);
    });
    await check("tester and desktop preview", {}, async (page) => {
      await open(page, "3d");
      await tester(page, core);
    });
    await check("drum and ball pads follow the settings", {}, async (page) => {
      await open(page, "3d");
      await pads(page);
    });
    await check("response plots agree with the settings", {}, async (page) => {
      await open(page, "3d");
      await plots(page);
    });
    const board = await fakeKeyboard();
    await check("a real keyboard over WebHID", {}, async (page) => {
      await page.addInitScript({ content: board });
      await open(page, "3d");
      await realKeyboard(page, core);
    });
    await check("a real keyboard: places shared by macros and combos, and lost answers", {}, async (page) => {
      await page.addInitScript({ content: board });
      await open(page, "3d");
      await sharedPlaces(page, core);
    });
    for (const [name, scenario] of Object.entries({
      "an open combo whose number changed when it was connected again": comboRenumbered,
      "the page loaded again in the middle of a write": reloadedMidWrite,
      "all taken back after a write that timed out": discardAfterTimeout,
    }))
      await check(`a real keyboard: ${name}`, {}, async (page) => {
        await page.addInitScript({ content: board });
        await open(page, "3d");
        await scenario(page, core);
      });
    await check("macro steps after an undo and up to the limit", {}, async (page) => {
      await open(page, "3d", "?fast=1&demo=trial");
      await macroSteps(page);
    });
    await check("a layer opened for the next key only moves to another key", {}, async (page) => {
      await open(page, "3d");
      await onceOpener(page, core);
    });
    await check("Bluetooth destinations and battery type", {}, async (page) => {
      await open(page, "3d");
      await connections(page);
    });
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
      await inspect(page, "fallback", 40);
      await edit(page, core, desktop);
      await firmware(page);
    });
    await check("reduced motion", { reducedMotion: "reduce" }, async (page) => {
      await open(page, "2d");
      await page.locator(".theme").click();
      await page.locator(".accessories button").last().click();
      await page.locator(".switches button").first().click();
      await noMotion(page);
      await page.locator(".test").click();
      await noMotion(page);
      await page.locator(".device").click();
      await page.locator(".firmware .primary").click();
      await page.locator("progress").waitFor();
      await noMotion(page);
    });
    await check("firmware progress, interruption, recovery", {}, async (page) => {
      await open(page, "3d", "?view=firmware&fast=1");
      await firmware(page);
    });
    await check("unsupported browser", {}, async (page) => {
      await page.addInitScript(() => {
        for (const api of ["hid", "usb", "bluetooth"]) delete Navigator.prototype[api];
      });
      await open(page, "3d");
      await page.locator("footer [role=status]").filter({ hasText: "このブラウザでは Omnis をつなげません" }).waitFor();
      // The demo goes on; there is only no way to a real keyboard
      await page.locator(".device").filter({ hasText: "デモ接続中" }).waitFor();
      await inspect(page, "unsupported", 40);
      await page.locator(".device").click();
      await page.locator(".joining").getByText("パソコンの Chrome か Edge で開いてください").waitFor();
      assert.equal(await page.getByRole("button", { name: /つなぐ$/ }).filter({ hasNotText: "デモ" }).count(), 0);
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
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
    ...options,
  });
  // Drawing without a GPU keeps the page busy for seconds at a time
  context.setDefaultTimeout(flag("--software") ? 60000 : 10000);
  const events = { consoleErrors: [], cspWarnings: [], pageErrors: [], violations: [], external: [], failed: [], models: [] };
  report.runtime[name] = events;
  context.on("console", (m) => {
    if (m.type() === "error") events.consoleErrors.push(m.text());
    if (m.type() === "warning" && /content[- ]security[- ]policy|\bCSP\b/i.test(m.text())) {
      events.cspWarnings.push(m.text());
    }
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
    if (opt("--url") && isInsightsRequest(route.request())) return route.continue();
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
    await page.screenshot({ path: path.join(OUT, name + "-failure.png") }).catch(() => {});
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
  await page.locator(`[data-ready="${mode}"][data-loading="false"]`).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

async function layers(page, mode) {
  const buttons = page.locator(".tabs button");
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

// Nothing cut off, on top of something else or too small to press or to read
async function measure(page, state, legends = null) {
  const { width, height } = page.viewportSize();
  const id = `${width}x${height}-${state}`;
  await page.mouse.move(0, 0);
  await page.locator('.board-area.flat, .board-area[data-settled="true"]').waitFor();
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    document.querySelector(".inspector").scrollTop = 0;
    await document.fonts.ready;
  });
  await page.evaluate(still);
  const geometry = await page.evaluate(layout);
  const screen = (report.screens[id] = { geometry });
  gate(id + " layout", geometry.controls > 0 && !geometry.issues.length, geometry);
  const sizes = await page.evaluate(targetSizes);
  gate(
    id + " targets >= 24 x 24 CSS px, legends >= 11 px",
    sizes.count > 0 &&
      !sizes.small.length &&
      (legends === null || (sizes.keys === legends && sizes.parts === legends + 2)) &&
      (sizes.legendMinimum === null || sizes.legendMinimum >= 11),
    sizes,
  );
  await page.screenshot({ path: path.join(OUT, id + ".png") });
  return { id, screen };
}

// What is printed on the keys, with the lines that run between them: all of a
// drawing that may be wider than the window, and below its edge
async function readable(page, id) {
  const board = page.locator(".board-scroll");
  const rows = [];
  // A piece at a time, each with a part of the one before. The bar at the
  // bottom of the window covers some of it. False when there is no more.
  const down = (n) =>
    board.evaluate((el, n) => {
      const { top, height } = el.getBoundingClientRect();
      const before = scrollY;
      scrollTo(0, top + scrollY - innerHeight * 0.2 + Math.min(n * innerHeight * 0.4, Math.max(0, height - innerHeight * 0.4)));
      return !n || scrollY > before + 1;
    }, n);
  const across = (n) =>
    board.evaluate((el, n) => {
      const before = el.scrollLeft;
      el.scrollLeft = n * el.clientWidth * 0.6;
      return (!n || el.scrollLeft > before + 1) && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
    }, n);
  for (let y = 0; await down(y); y++)
    for (let x = 0; await across(x); x++) rows.push(...(await contrast(page)).filter((r) => r.key !== undefined));
  await board.evaluate((el) => (scrollTo(0, 0), (el.scrollLeft = 0)));
  const issues = rows.filter((r) => r.ratio < r.threshold);
  // No key is left out that has something printed on it
  const all = await page.locator(".cap").evaluateAll((els) => els.filter((el) => el.querySelector(".legend")?.textContent.trim()).map((el) => el.dataset.key));
  const missing = all.filter((key) => !rows.some((r) => r.key === key));
  gate(id + " WCAG AA on the keys", !issues.length && all.length > 30 && !missing.length, { keys: all.length, missing, lines: rows.length, minimum: +Math.min(...rows.map((r) => r.ratio)).toFixed(2), issues });
}

async function inspect(page, state, legends = null) {
  const { width } = page.viewportSize();
  const { id, screen } = await measure(page, state, legends);
  if (quick) return;
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  screen.axe = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target) }));
  });
  gate(id + " axe", !screen.axe.some((v) => ["critical", "serious"].includes(v.impact)), { issues: screen.axe });
  const rows = await contrast(page);
  if (legends === 40 && width === 390) {
    await page.locator(".hands button:last-child").click();
    assert.ok(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft > 0));
    await page.screenshot({ path: path.join(OUT, id + "-right.png") });
    rows.push(...(await contrast(page)));
    await page.locator(".hands button:first-child").click();
    assert.equal(await page.locator(".board-scroll").evaluate((el) => el.scrollLeft), 0);
    await page.mouse.move(0, 0);
  }
  // The rest of a long panel, a screenful at a time
  const panel = page.locator(".inspector");
  while (await panel.evaluate((el) => {
    const before = el.scrollTop;
    el.scrollTop += el.clientHeight * 0.85;
    return el.scrollTop > before + 1;
  })) rows.push(...(await contrast(page)));
  await panel.evaluate((el) => (el.scrollTop = 0));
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
  gate(id + " WCAG AA", !issues.length && rows.length > 10 && (legends === null || count === legends), {
    lines: rows.length,
    keys: count,
    minimum: min(rows),
    keyMinimum: min(caps),
    issues,
  });
}
