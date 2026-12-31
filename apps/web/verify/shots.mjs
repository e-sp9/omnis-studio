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
import { runnerImport } from "vite";
import { serve, webDir } from "./serve.mjs";
import { across, button, crowd, four, guide, importSettings, joined, key, layer, list, more, palette, preset, row, saved, shows, withCombos, withSpace } from "./scenarios.mjs";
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
    await page.locator(".whole").click();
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
  // Combos on the drawing with nothing chosen, in both views
  "10_combos_3d": (page) => combos(page, four),
  "10_combos_2d": async (page) => {
    await combos(page, four);
    await flat(page);
  },
  "10_combos_offwhite": (page) => combos(page, four),
  "10_combos_dark": (page) => combos(page, four),
  "10_combos_eight_3d": (page) => combos(page, crowd),
  "10_combos_eight_2d": async (page) => {
    await combos(page, crowd);
    await flat(page);
  },
  "10_combos_phone": (page) => combos(page, four),
  // Eight across the hands, and keys of one hand that are far apart
  "10_combos_across_3d": (page) => combos(page, across),
  "10_combos_across_2d": async (page) => {
    await combos(page, across);
    await flat(page);
  },
  "10_combos_across_phone": (page) => combos(page, across),
  "10_combos_q_space_3d": (page) => combos(page, withSpace["q-space"]),
  "10_combos_q_space_2d": async (page) => {
    await combos(page, withSpace["q-space"]);
    await flat(page);
  },
  "10_combos_spaces_3d": (page) => combos(page, withSpace.spaces),
  "10_combos_spaces_2d": async (page) => {
    await combos(page, withSpace.spaces);
    await flat(page);
  },
  // The list, one of them pointed at
  "10_combos_list": async (page) => {
    await combos(page, four);
    await page.locator(".combos-open").click();
    await row(page, 3).hover();
    await page.locator(".cap.marked").first().waitFor();
  },
  // What one does, changed in its row
  "10_combos_change": async (page) => {
    await combos(page, four);
    await page.locator(".combos-open").click();
    await row(page, 1).locator(".out").click();
    await row(page, 1).locator(".presets summary").click();
  },
  // Two keys that type the same
  "10_combos_same_letter": async (page) => {
    await combos(page, four);
    await key(page, 16).click();
    await press(page, "f");
    await page.locator(".combos-open").click();
    await joined(page, 13, 16).hover();
  },
  // A new one in two steps
  "10_combos_add_1": async (page) => {
    await combos(page, four);
    await page.locator(".combos-open").click();
    await button(page, "＋ 同時押しを追加").click();
    await key(page, 17).click();
    await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
  },
  "10_combos_add_2": async (page) => {
    await combos(page, four);
    await page.locator(".combos-open").click();
    await button(page, "＋ 同時押しを追加").click();
    await key(page, 17).click();
    await key(page, 18).click();
    await guide(page, "出すキーを押してください");
  },
  "10_combos_from_key": async (page) => {
    await combos(page, four);
    await key(page, 3).click();
    await button(page, "＋ 同時押し").click();
    await guide(page, "一緒に押すもう 1 つのキーを図から選んでください");
  },
  // Space held on the keyboard in use: Numbers for as long
  "11_layer_held_3d": async (page) => {
    await combos(page, four);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.down("Space");
    await shows(page, "02 Numbers");
  },
  "11_layer_held_2d": async (page) => {
    await flat(page);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.down("Enter");
    await shows(page, "03 Symbols");
  },
  // One key for English and one for Japanese
  "12_languages_key": async (page) => {
    await languages(page);
    await key(page, 35).click();
    await press(page, "Escape");
    await page.locator(".presets summary").click();
  },
  "12_languages_combo": async (page) => {
    await languages(page);
    await joined(page, 12, 13).click();
    await page.locator(".presets summary").click();
  },
  // Over the air: the demo, a real keyboard with no cable, and an edit on it
  "13_wireless_demo": async (page) => {
    await page.locator(".device").click();
    await button(page, "無線").click();
    await page.locator(".device .wire", { hasText: "無線" }).waitFor();
  },
  "13_wireless_real_panel": (page) => air(page),
  "13_wireless_real_update": async (page) => {
    await air(page);
    await page.locator(".firmware").evaluate(toTop);
  },
  "13_wireless_real_keymap": async (page) => {
    await air(page);
    await key(page, 12).click();
    await key(page, 13).click({ modifiers: ["Shift"] });
    await press(page, "Escape");
    await preset(page, "かな入力にする");
    await key(page, 14).click();
    await press(page, "Meta+Shift+Digit4");
    await saved(page);
  },
};
async function combos(page, list) {
  await importSettings(page, core, withCombos(core, list));
  await page.locator(".commit .primary").click();
  await saved(page);
  await page.mouse.move(0, 0);
}
const flat = (page) => page.locator(".camera").getByText("2D").click();
// Eisu and Kana under the thumbs, and as combos of either hand
async function languages(page) {
  const s = withCombos(core, [["Eisu", 12, 13], ["Kana", 16, 17]]);
  s.layers[0][35].tap = "Eisu";
  s.layers[0][36].tap = "Kana";
  await importSettings(page, core, s);
  await page.locator(".commit .primary").click();
  await saved(page);
}
async function air(page) {
  await page.evaluate(() => Object.assign(window.board, { plugged: false, paired: true }));
  await page.locator(".device").click();
  await button(page, "無線（Bluetooth）で探してつなぐ").click();
  await page.locator(".joining").getByText("無線でつながっています").waitFor();
}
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
  await button(page, "お手元の Omnis をつなぐ").click();
  await page.locator(".joining").getByText("USB でつながっています").waitFor();
}

const core = (await runnerImport(path.join(webDir, "../../packages/core/src/index.ts"), { root: webDir, configFile: false, logLevel: "silent" })).module;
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
        delete Navigator.prototype.bluetooth;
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
