// Six pictures of the production build for reviewing the design. Chromium
// headless only; nothing opens on screen.
//
//   pnpm --filter @omnis/web build
//   node apps/web/verify/shots.mjs [--out DIR] [--only TEXT]
//
// --out   default: $OMNIS_SCRATCH/shots, else a temp folder
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve, webDir } from "./serve.mjs";
import { button, key, layer, list, more, palette, saved } from "./scenarios.mjs";
import { still } from "./visual.mjs";

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const OUT = path.resolve(opt("--out") ?? path.join(process.env.OMNIS_SCRATCH ?? path.join(tmpdir(), "omnis"), "shots"));
const { chromium } = createRequire(path.join(webDir, "../../package.json"))("playwright");
mkdirSync(OUT, { recursive: true });
const press = (page, keys) => page.keyboard.press(keys);
// Scroll the panel until this is the first thing in it
const toTop = (el) => {
  const panel = el.closest(".inspector");
  panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 24;
};

const shots = {
  // One key, and a shortcut recorded by pressing it once
  "01_overview": async (page) => {
    await key(page, 0).click();
    await press(page, "Meta+Shift+Digit4");
    await key(page, 0).filter({ hasText: "⌘⇧4" }).waitFor();
    await page.locator(".presets summary").click();
    await saved(page);
  },
  // Two keys joined on the drawing, and everything a key can do
  "02_combo_special": async (page) => {
    await layer(page, 3).click();
    await key(page, 21).click();
    await key(page, 22).click({ modifiers: ["Shift"] });
    await page.locator(".mods button").nth(1).click();
    await list(page);
    await palette(page, "Backspace").click();
    await button(page, "一覧から選ぶ").click();
    await key(page, 22).click();
    await press(page, "Escape");
    await more(page);
    await button(page, "＋ ⇧ と一緒のとき").click();
    await press(page, "Delete");
    await page.locator(".rule").waitFor();
    await saved(page);
    // The rule is done: come back to the key the way one would
    await press(page, "Escape");
    await key(page, 22).click();
    await page.locator(".record").click();
    await more(page);
    await page.locator(".way").first().evaluate(toTop);
  },
  // The last way into a layer is about to go, with the two that share it
  "03_layer_guard": async (page) => {
    await layer(page, 3).click();
    await page.locator(".start .toggle").click();
    await layer(page, 0).click();
    await key(page, 34).click();
    await page.locator(".use-head button", { hasText: "長押し" }).first().click();
    await press(page, "a");
    await page.locator(".guard").waitFor();
    await saved(page);
  },
  // In the middle of the coast after a flick
  "04_pointer_drum": async (page) => {
    await page.locator(".accessories button").first().click();
    await button(page, "弾いてみる").click();
    await page.getByText("慣性で回っています").waitFor();
  },
  // The trackball half of the same panel, while the mouse moves in the pad
  "04b_trackball": async (page) => {
    await page.locator(".accessories button").last().click();
    const box = await page.locator(".ball-pad").boundingBox();
    for (let i = 0; i <= 40; i++) {
      const a = i / 6.5;
      await page.mouse.move(box.x + 50 + i * 5.4, box.y + box.height / 2 - Math.sin(a) * 42);
    }
  },
  // F and J held: a combo on the drawing, in the list and in the preview
  "05_tester_hud": async (page) => {
    await page.locator(".test").click();
    for (const code of ["KeyO", "KeyM"]) await press(page, code);
    await page.keyboard.down("KeyF");
    await page.keyboard.down("KeyJ");
    await page.locator(".log li[data-kind=combo]").waitFor();
    await page.mouse.move(700, 120);
  },
  // The left hand is being written
  "06_device_update": async (page) => {
    await page.locator(".device").click();
    await page.locator(".firmware .primary").click();
    await page.waitForFunction(() => +document.querySelector(".firmware progress")?.value >= 60);
    await page.locator(".firmware").evaluate(toTop);
  },
  // The rest of the same panel, before an update
  "06b_connection": async (page) => {
    await page.locator(".device").click();
    await page.locator(".firmware + fieldset").evaluate(toTop);
  },
};

const server = await serve();
const browser = await chromium.launch({ headless: true, args: process.platform === "darwin" ? ["--enable-gpu"] : [] });
try {
  for (const [name, go] of Object.entries(shots)) {
    if (opt("--only") && !name.includes(opt("--only"))) continue;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await page.goto(server.url + "/");
    await page.locator('[data-ready="3d"][data-loading="false"]').waitFor();
    await page.locator(".device").filter({ hasText: "デモ接続中" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await go(page);
    await page.evaluate(still);
    const file = path.join(OUT, name + ".png");
    await page.screenshot({ path: file });
    console.log(file);
    await page.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
