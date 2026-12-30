// Pictures of the production build for reviewing the design. Chromium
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
import { fakeKeyboard } from "./keyboard.mjs";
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
  // The drum brought close, with its response, in the middle of the coast
  "04_drum_light": drum,
  "04_drum_dark": drum,
  "04_drum_offwhite": drum,
  // One click later: the whole keyboard, with the same panel
  "04_drum_whole": async (page) => {
    await page.locator(".accessories button").first().click();
    await page.locator(".camera").getByText("俯瞰").click();
  },
  // A key of the same corner
  "04_corner_key": async (page) => {
    await key(page, 32).click();
    await press(page, "Escape");
  },
  // The trackball at 0°, while the mouse moves in the pad
  "05_ball_light": ball,
  "05_ball_dark": ball,
  "05_ball_offwhite": ball,
  // F and J held: a combo on the drawing, in the list and in the preview
  "06_tester_hud": async (page) => {
    await page.locator(".test").click();
    for (const code of ["KeyO", "KeyM"]) await press(page, code);
    await page.keyboard.down("KeyF");
    await page.keyboard.down("KeyJ");
    await page.locator(".log li[data-kind=combo]").waitFor();
    await page.mouse.move(700, 120);
  },
  // The left hand is being written
  "07_device_update": async (page) => {
    await page.locator(".device").click();
    await page.locator(".firmware .primary").click();
    await page.waitForFunction(() => +document.querySelector(".firmware progress")?.value >= 60);
    await page.locator(".firmware").evaluate(toTop);
  },
  // The rest of the same panel, before an update
  "07_connection": async (page) => {
    await page.locator(".device").click();
    await page.locator(".firmware + fieldset").evaluate(toTop);
  },
  // The way from the demo to a real keyboard, and what follows
  "08_real_offer": async (page) => page.locator(".device").click(),
  "08_real_connected": join,
  "08_real_unplugged": async (page) => {
    await join(page);
    await page.evaluate(() => window.board.unplug());
    await page.locator(".joining").getByText("接続が切れています").waitFor();
  },
  "08_unsupported": async (page) => page.locator(".device").click(),
  // One hand at a time on a phone
  "09_phone": async (page) => {
    await key(page, 12).click();
    await press(page, "Escape");
  },
  "09_phone_drum": async (page) => page.locator(".accessories button").first().click(),
};
async function drum(page) {
  await page.locator(".accessories button").first().click();
  await button(page, "弾いてみる").click();
  await page.getByText("慣性で回っています").waitFor();
}
async function ball(page) {
  await page.locator(".accessories button").last().click();
  const box = await page.locator(".ball-pad").boundingBox();
  for (let i = 0; i <= 40; i++) {
    const a = i / 6.5;
    await page.mouse.move(box.x + 50 + i * 5.4, box.y + box.height / 2 - Math.sin(a) * 42);
  }
}
async function join(page) {
  await page.locator(".device").click();
  await page.locator(".joining button").click();
  await page.locator(".joining").waitFor({ state: "detached" });
}

const server = await serve();
const browser = await chromium.launch({ headless: true, args: process.platform === "darwin" ? ["--enable-gpu"] : [] });
try {
  for (const [name, go] of Object.entries(shots)) {
    if (opt("--only") && !name.includes(opt("--only"))) continue;
    const page = await browser.newPage({ viewport: name.includes("phone") ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    if (name.includes("real")) await page.addInitScript({ content: await fakeKeyboard() });
    if (name.includes("unsupported"))
      await page.addInitScript(() => {
        delete Navigator.prototype.hid;
        delete Navigator.prototype.usb;
      });
    await page.goto(`${server.url}/?theme=${name.includes("dark") ? "dark" : "light"}&case=${name.includes("offwhite") ? "offwhite" : "charcoal"}`);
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
