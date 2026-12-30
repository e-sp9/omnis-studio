import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export const key = (page, n) => page.locator(`.board-area [data-key="${n}"]`);
export const layer = (page, n) => page.locator(".tabs button").nth(n);
export const palette = (page, text) => page.locator(".palette").getByText(text, { exact: true });
const selected = (page, n) => page.locator(`[data-key="${n}"][aria-pressed=true]`).waitFor();
const status = (page, text) => page.locator(".notice").filter({ hasText: text }).waitFor();
const legendIs = (page, n, text) => key(page, n).filter({ hasText: text }).waitFor();
const press = (page, keys) => page.keyboard.press(keys);
export const button = (page, name) => page.locator(".inspector").getByRole("button", { name, exact: true });
const slider = (page, name) => page.getByRole("slider", { name });
// The list stays open from one key to the next
export async function list(page) {
  const b = button(page, "一覧から選ぶ");
  if ((await b.getAttribute("aria-expanded")) === "false") await b.click();
}
export const more = (page) => page.locator(".more > summary").click();
export const saved = (page) => page.locator(".commit > span").filter({ hasText: "反映済み" }).waitFor();
const pending = (page, n) =>
  page
    .locator(".commit summary")
    .filter({ hasText: `未反映 ${n} 件` })
    .waitFor();
const upload = (page, text) =>
  page
    .locator("input[type=file]")
    .setInputFiles({ name: "omnis.json", mimeType: "application/json", buffer: Buffer.from(text) });

async function download(page) {
  const ready = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON を書き出す" }).click();
  const file = await ready;
  assert.equal(file.suggestedFilename(), "omnis.json");
  return readFile(await file.path(), "utf8");
}
// Changes are written one by one as they are made, unless asked not to
async function batch(page) {
  await page.evaluate(() => localStorage.setItem("omnis-studio:mode", "batch"));
  await page.reload();
  await page.locator('.board-area[data-loading="false"]').waitFor();
  await saved(page);
}

// Every state of the screen worth measuring, each from a fresh page
export const states = {
  key: async (page) => {
    await key(page, 0).click();
    await press(page, "Meta+Shift+Digit4");
    await legendIs(page, 0, "⌘⇧4");
    await page.locator(".presets summary").click();
  },
  recording: async (page) => {
    await key(page, 34).click();
    await page.locator(".mods").getByTitle("Shift", { exact: true }).click();
    await page.locator(".record[aria-pressed=true] .blank").waitFor();
  },
  list: async (page) => {
    await key(page, 12).click();
    await list(page);
  },
  search: async (page) => {
    await press(page, "/");
    await page.keyboard.type("a");
  },
  hold: async (page) => {
    await key(page, 32).click();
    await page.locator(".use-head button", { hasText: "長押し" }).first().click();
    await press(page, "Escape");
  },
  steps: async (page) => {
    await key(page, 39).click();
    await press(page, "Meta+KeyC");
    await button(page, "＋ 連続手順").click();
    await press(page, "Enter");
    await button(page, "＋ 待ち時間").click();
    await saved(page);
  },
  combo: async (page) => {
    await key(page, 1).click();
    await key(page, 2).click({ modifiers: ["Shift"] });
    await list(page);
    await palette(page, "Esc").click();
    await page.locator(".links").getByText("W ＋ E").waitFor();
  },
  special: async (page) => {
    await layer(page, 3).click();
    await key(page, 22).click();
    await press(page, "Escape");
    await more(page);
    await button(page, "＋ ⇧ と一緒のとき").click();
    await press(page, "Delete");
    await page.locator(".rule").waitFor();
  },
  layer: async (page) => {
    await layer(page, 3).click();
    await page.locator(".start .toggle").click();
    await page.locator(".links").getByText("でも開く").waitFor();
  },
  locked: async (page) => {
    await layer(page, 1).click();
    await key(page, 34).click();
    await page.locator(".locked").waitFor();
  },
  guard: async (page) => {
    await key(page, 34).click();
    await page.locator(".use-head button", { hasText: "長押し" }).first().click();
    await press(page, "a");
    await page.locator(".guard").waitFor();
  },
  move: async (page) => {
    await layer(page, 1).click();
    await button(page, "開くキーを変える").click();
    await page.locator(".free").first().waitFor();
  },
  dial: async (page) => {
    await page.locator(".accessories button").first().click();
  },
  ball: async (page) => {
    await page.locator(".accessories button").last().click();
    await more(page);
  },
  device: async (page) => {
    await page.locator(".device").click();
    await more(page);
    await page.locator(".sim > summary").click();
  },
  update: async (page) => {
    await page.locator(".device").click();
    await page.locator(".sim > summary").click();
    await page.locator(".sim select").selectOption({ label: "右手との通信が途切れる" });
    await page.locator(".firmware .primary").click();
    await page.locator(".firmware [role=alert]").waitFor();
  },
  tester: async (page) => {
    await page.locator(".test").click();
    for (const code of ["KeyA", "KeyS"]) await press(page, code);
    await page.keyboard.down("KeyF");
    await page.keyboard.down("KeyJ");
    await page.locator(".log li[data-kind=combo]").waitFor();
    await page.keyboard.up("KeyF");
    await page.keyboard.up("KeyJ");
  },
};

// Click through the depth-tested surfaces, including the keys around the drum.
export async function cornerPicking(page) {
  for (const mode of ["俯瞰", "立体", "2D"]) {
    await page.locator(".camera").getByText(mode).click();
    for (const [id, label] of [[30, "ドラム手前の上"], [31, "ドラム手前の下"], [32, "音声入力バー"], [39, "マクロバー"]]) {
      if (id === 39) assert.equal(await key(page, id).textContent(), "Macro");
      await key(page, id).click();
      await selected(page, id);
      assert.ok((await page.locator(".identity h2").textContent()).includes(label));
      await press(page, "Escape");
    }
    for (const part of ["dial", "ball"]) {
      await page.locator(`[data-part="${part}"]`).click();
      await page.locator(`.inspector[data-of="${part}"]`).waitFor();
    }
  }
  await key(page, 39).click();
  await press(page, "x");
  await legendIs(page, 39, "X");
  await saved(page);
  assert.deepEqual(JSON.parse(await download(page)).layers[0][39], { tap: "X", hold: "None" });
  await page.getByRole("button", { name: "取り消す" }).click();
  await legendIs(page, 39, "Macro");
}

// One pass over all seven areas, starting from the keys on the drawing. The
// expected settings are built apart from the clicks; then the downloaded
// file, undo and redo to both ends, the desktop app and an import have to
// agree with them.
export async function edit(page, core, desktop) {
  const want = core.defaults();
  const base = want.layers[0];

  // A shortcut, pressed once
  await key(page, 1).click();
  await press(page, "Meta+Shift+Digit4");
  await legendIs(page, 1, "⌘⇧4");
  base[1].tap = "Primary+Shift+4";
  // A modifier from the screen, the rest from the list
  await key(page, 0).click();
  await page.locator(".mods button").nth(1).click();
  await list(page);
  await palette(page, "←").click();
  await legendIs(page, 0, "⌥←");
  base[0].tap = "Alt+←";
  // Typing chooses keys while nothing is being recorded
  await press(page, "Escape");
  await press(page, "a");
  await selected(page, 10);
  await button(page, "＋ 長押し").click();
  await press(page, "Shift");
  await page.locator('.record[aria-pressed="false"]').filter({ hasText: "Shift" }).waitFor();
  base[10].hold = "Shift";
  await button(page, "強め").click();
  await slider(page, "長押しとみなすまでの時間").press("ArrowRight");
  want.feel.guard = "強め";
  want.feel.holdMs = 310;
  // A preset is a short press and a long one
  await key(page, 2).click();
  await page.locator(".presets summary").click();
  await page.locator(".presets button", { hasText: "コピーと貼り付け" }).click();
  base[2] = { tap: "Primary+C", hold: "Primary+V" };

  // Several strokes from the macro bar
  await key(page, 39).click();
  await press(page, "Meta+KeyC");
  await button(page, "＋ 連続手順").click();
  await press(page, "Enter");
  await button(page, "＋ 待ち時間").click();
  await legendIs(page, 39, "手順1");
  base[39].tap = "Macro:1";
  want.macros[0] = { steps: [{ press: "Primary+C" }, { press: "Enter" }, { wait: 100 }] };

  // Two keys at the same time, chosen on the drawing
  await key(page, 11).click();
  await key(page, 12).click({ modifiers: ["Shift"] });
  await list(page);
  await palette(page, "Esc").click();
  await page.locator(".links").getByText("S ＋ D").waitFor();
  want.combos[1] = { layer: 0, keys: [11, 12], out: "Esc" };
  await slider(page, "同時とみなす時間の差").press("ArrowRight");
  want.feel.comboMs = 50;

  // For the next stroke only
  await key(page, 33).click();
  await more(page);
  await page.getByRole("group", { name: "次の 1 打だけに効かせる" }).getByText("⇧").click();
  await legendIs(page, 33, "次⇧");
  base[33].tap = "Once:Shift";
  // One word in capitals
  await key(page, 29).click();
  await more(page);
  await button(page, "次の 1 語だけ大文字").click();
  await legendIs(page, 29, "Aa");
  base[29].tap = "CapsWord";
  // Twice on the voice bar
  await key(page, 32).click();
  await more(page);
  await page.locator(".way .use-head button", { hasText: "2 回押し" }).click();
  await press(page, "m");
  await page.locator(".way .record").filter({ hasText: "M" }).waitFor();
  base[32].double = "M";
  // Another key while Shift is held
  await layer(page, 3).click();
  await key(page, 22).click();
  await more(page);
  await button(page, "＋ ⇧ と一緒のとき").click();
  await press(page, "Delete");
  await page.locator(".rule").waitFor();
  want.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };

  // Both layer keys together, and the last way into a layer
  await press(page, "Escape");
  await page.locator(".start .toggle").click();
  want.tri = true;
  await layer(page, 0).click();
  await key(page, 34).click();
  await page.locator(".use-head button", { hasText: "長押し" }).first().click();
  await press(page, "m");
  await page.locator(".guard").waitFor();
  await button(page, "変更しない").click();
  assert.equal(await page.locator(".guard").count(), 0);
  assert.equal(await key(page, 34).textContent(), "Num");
  await page.locator(".record").click();
  await press(page, "m");
  await button(page, "別のキーに移してから変更する").click();
  // Marked as taken, but it says why when pressed
  assert.equal(await key(page, 32).getAttribute("aria-disabled"), "true");
  await key(page, 32).click({ force: true });
  await status(page, "長押しの割り当てがあります");
  await key(page, 35).click();
  await status(page, "Numbers を開くキーを");
  want.layers = core.moveOpener(want, 1, 34, 35).layers;
  want.layers[0][34].hold = "M";
  await layer(page, 1).click();
  await page.locator(".when").filter({ hasText: "Cmd を押している間" }).waitFor();

  // Drum and ball
  await page.locator(".accessories button").first().click();
  await slider(page, "滑る長さ").press("End");
  await page.getByRole("switch", { name: "回す向きを反対にする" }).click();
  want.drum.glideMs = 1600;
  want.drum.reverse = true;
  const wheel = page.locator(".wheel .segments");
  for (const [i, label] of ["音量", "縦", "横"].entries()) await wheel.nth(i).getByText(label).click();
  want.dial = { normal: "音量", shift: "縦スクロール", nav: "横スクロール" };
  await page.getByRole("group", { name: "調整するもの" }).getByText("右ボール").click();
  await slider(page, "ポインタの速さ").press("ArrowRight");
  await slider(page, "軸の角度").press("End");
  await slider(page, "スクロールの速さ").press("End");
  await page.getByRole("switch", { name: "上下を反対にする" }).click();
  want.pointer = { ...want.pointer, gain: 1050, cos: -10000, sin: 0 };
  want.scroll = { step: 16, invert_x: false, invert_y: true };
  await more(page);
  await page.getByRole("switch", { name: "縦と横を入れ替える" }).click();
  await slider(page, "自動クリックが有効な時間").press("ArrowLeft");
  want.pointer.swap = true;
  want.pointer.autoClickMs = 450;

  // The keyboard as a whole
  await page.locator(".device").click();
  await button(page, "Windows").click();
  await button(page, "アルカリ").click();
  await page.getByLabel("操作しないとスリープ").selectOption({ label: "15 分" });
  want.mode = "Windows";
  want.power = { battery: "アルカリ", sleepMin: 15 };
  await page.locator(".device .mode").filter({ hasText: "Windows" }).waitFor();
  await saved(page);

  const text = await download(page);
  assert.equal(text, core.settingsFile(want));
  const read = desktop.readSettingsFile(text);
  assert.deepEqual(read, { ok: true, settings: want });
  const hud = desktop.applied({ name: "omnis.json", importedAt: 1, settings: read.settings });
  assert.deepEqual(hud.settings, want);
  assert.equal(hud.changes, core.diff(core.defaults(), want).length);

  // Back to the start one step at a time, and forward again
  const steps = async (name) => {
    const b = page.getByRole("button", { name });
    let n = 0;
    for (; await b.isEnabled(); n++) await b.click();
    await saved(page);
    return n;
  };
  const back = await steps("取り消す");
  assert.ok(back > 25, `${back} steps to undo`);
  assert.equal(await download(page), core.settingsFile(core.defaults()));
  assert.equal(await steps("やり直す"), back);
  assert.equal(await download(page), text);

  // A file changes many things at once: it waits to be applied
  await upload(page, core.settingsFile(core.defaults()));
  await status(page, "設定を読み込みました");
  await pending(page, hud.changes);
  await page.locator(".commit summary").click();
  assert.equal(await page.locator(".commit .popover button").count(), hud.changes + 1);
  await page.getByText("すべて元に戻す").click();
  assert.equal(await download(page), text);
  await upload(page, core.settingsFile(core.defaults()));
  await page.locator(".commit .primary").click();
  await saved(page);
  await upload(page, '{"version":99}');
  await status(page, "設定を読み込めません");
  assert.equal(await download(page), core.settingsFile(core.defaults()));
}

export async function tabConflict(page) {
  await batch(page);
  await key(page, 13).click();
  await press(page, "x");
  await pending(page, 1);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await pending(second, 1);
  assert.doesNotMatch(await page.locator(".notice").textContent(), /別のタブ/);
  await key(second, 13).click();
  await press(second, "y");
  await status(page, "別のタブで設定が変わりました");
  await status(page, "このタブの未反映の変更は消えます");
  await upload(page, '{"version":99}');
  await status(page, "「version」が不正です");
  await page.getByRole("button", { name: "エラーを閉じる" }).click();
  await status(page, "このタブの未反映の変更は消えます");
  assert.equal(await key(page, 13).textContent(), "X");
  await page.reload();
  await page.locator(".cap").first().waitFor();
  assert.equal(await key(page, 13).textContent(), "Y");
  await second.close();
}

export async function fileErrors(page, core) {
  await page.clock.install();
  await page.evaluate(() => localStorage.setItem("omnis-studio:draft", "{"));
  await page.reload();
  await status(page, "保存した変更を破棄しました");
  await page.clock.fastForward(5000);
  await status(page, "JSON として読み取れません");
  const settings = core.defaults();
  settings.pointer.gain = 0;
  await upload(page, JSON.stringify(settings));
  await status(page, "pointer.gain");
  await page.clock.fastForward(5000);
  await status(page, "pointer.gain");
  await upload(page, core.settingsFile(core.defaults()));
  await status(page, "設定を読み込みました");
}

// A file saved before the macro bar existed, and a draft kept by an older visit
export async function oldFiles(page, core) {
  const { version: _, mode, layers, dial, pointer } = core.defaults();
  const old = { version: 1, mode, layers: layers.map((l) => l.slice(0, 39)), dial, pointer };
  old.layers[0][12] = { tap: "Esc", hold: "Shift" };
  await upload(page, JSON.stringify(old));
  await pending(page, 1);
  await legendIs(page, 12, "Esc");
  const expected = core.defaults();
  expected.layers[0][12] = { tap: "Esc", hold: "Shift" };
  assert.equal(await download(page), core.settingsFile(expected));
  const origin = structuredClone(old);
  origin.layers[0][12] = { tap: "D", hold: "None" };
  await page.evaluate((draft) => {
    localStorage.clear();
    localStorage.setItem("omnis-studio:draft", draft);
  }, JSON.stringify({ format: 1, savedAt: "2026-12-26T10:00:00.000Z", origin, draft: old }));
  await page.reload();
  await pending(page, 1);
  await legendIs(page, 12, "Esc");
  await page.locator(".commit .primary").click();
  await saved(page);
}

export async function shortcuts(page) {
  await batch(page);
  await key(page, 13).click();
  await list(page);
  await page.getByRole("switch", { name: "割り当てたら次のキーへ" }).click();
  await page.locator(".record").click();
  await press(page, "x");
  await press(page, "y");
  await selected(page, 15);
  for (const [undo, redo] of [["Meta+z", "Meta+Shift+z"], ["Control+z", "Control+Shift+z"], ["Control+z", "Control+y"]]) {
    await press(page, undo);
    await selected(page, 14);
    assert.equal(await key(page, 14).textContent(), "G");
    await pending(page, 1);
    await press(page, redo);
    await selected(page, 15);
    assert.equal(await key(page, 14).textContent(), "Y");
    await pending(page, 2);
  }
  await press(page, "Meta+s");
  await saved(page);
  await page.locator(".record").click();
  await press(page, "v");
  await pending(page, 1);
  await press(page, "Escape");
  await press(page, "Control+s");
  await saved(page);
  assert.equal(await key(page, 15).textContent(), "V");
  // Saving can be assigned like any other shortcut. Undo stays an undo.
  await page.locator(".record").click();
  await press(page, "Meta+s");
  await legendIs(page, 16, "⌘S");
  await page.locator('.record[aria-pressed="true"]').waitFor();
  await press(page, "Meta+z");
  await legendIs(page, 16, "J");
}

export async function liveRules(page, core) {
  const settings = core.defaults();
  settings.layers[0][1].tap = "Tab";
  settings.dial.normal = "音量";
  await upload(page, core.settingsFile(settings));
  await pending(page, 2);
  // While a file waits, so do the changes made after it
  await key(page, 13).click();
  await press(page, "x");
  await pending(page, 3);
  await page.locator(".commit .primary").click();
  await saved(page);
  await page.locator(".record").click();
  await press(page, "Shift");
  await legendIs(page, 13, "⇧");
  await saved(page);
  assert.equal(await page.locator(".commit .primary").count(), 0);
  // Asked to wait, they wait, and each one leads back to its place
  await page.locator(".device").click();
  await more(page);
  await page.getByRole("switch", { name: "変更をすぐに反映する" }).click();
  await button(page, "アルカリ").click();
  await key(page, 22).click();
  await press(page, "q");
  await pending(page, 2);
  await page.locator(".accessories button").first().click();
  await page.locator(".commit summary").click();
  await page.locator(".commit .popover button", { hasText: "Q" }).click();
  await selected(page, 22);
  await page.locator(".commit .primary").click();
  await saved(page);
}

// The tester plays the settings on screen and writes nothing
export async function tester(page, core) {
  const log = (n) => page.locator(".log li").nth(n);
  const kind = (k) => page.locator(`.log li:first-child[data-kind=${k}]`).waitFor();
  await page.locator(".test").click();
  await press(page, "KeyQ");
  await kind("tap");
  assert.match(await log(0).textContent(), /Q.*押した/);
  await page.keyboard.down("KeyF");
  await page.keyboard.down("KeyJ");
  await kind("combo");
  assert.equal(await page.locator(".hud .key.is-down").count(), 2);
  assert.equal(await page.locator('.cap[aria-pressed="true"]').count(), 2);
  await page.keyboard.up("KeyF");
  await page.keyboard.up("KeyJ");
  // Held long enough, Space opens Numbers on the drawing and in the preview
  await page.keyboard.down("Space");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Numbers" }).waitFor();
  assert.match(await page.locator('.hud-tabs [data-now="true"]').textContent(), /02 Numbers/);
  await press(page, "KeyQ");
  await page.locator(".log li:first-child .sent").filter({ hasText: "1" }).waitFor();
  await page.keyboard.up("Space");
  await page.locator('.tabs [aria-pressed="true"]').filter({ hasText: "Base" }).waitFor();
  // From the screen, without a keyboard
  await page.getByRole("button", { name: "Mic を長押し" }).click();
  await kind("hold");
  await key(page, 5).click();
  await page.locator(".log li:first-child").filter({ hasText: "Y" }).waitFor();
  await page.getByRole("switch", { name: "デスクトップの早見表を重ねて表示" }).click();
  assert.equal(await page.locator(".hud").count(), 0);
  await press(page, "Escape");
  await page.locator(".start").waitFor();
  assert.equal(await download(page), core.settingsFile(core.defaults()));
}

// The pads answer the mouse the way the settings say
export async function pads(page) {
  const at = async () => Number((await page.locator('.drum-pad [data-now="true"]').textContent()).trim());
  await page.locator(".accessories button").first().click();
  await page.locator(".drum-pad").hover();
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('.drum-pad [data-now="true"]').textContent.trim() === "001");
  await page.waitForTimeout(400);
  await button(page, "弾いてみる").click();
  await page.getByText("慣性で回っています").waitFor();
  await page.getByText("ここでホイールを回すと試せます").waitFor();
  const coasted = await at();
  assert.ok(coasted > 20, `coasted to ${coasted}`);
  await page.getByRole("switch", { name: "弾くと慣性で回り続ける" }).click();
  await page.waitForTimeout(100);
  await button(page, "弾いてみる").click();
  await page.waitForTimeout(500);
  assert.equal(await at(), coasted + 6, "without inertia only what was turned");
  await page.locator(".accessories button").last().click();
  const pad = page.locator(".ball-pad");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  const dot = () => pad.locator("i").evaluate((el) => parseFloat(el.style.left) / 100);
  const sweep = async () => {
    await page.mouse.move(box.x + 60, box.y - 20);
    await page.mouse.move(box.x + 60, box.y + 60);
    const from = await dot();
    for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 60 + i * 5, box.y + 60);
    return ((await dot()) - from) * box.width;
  };
  const once = await sweep();
  assert.ok(Math.abs(once - 50) < 4, `the pointer keeps up with the mouse: ${once}`);
  await slider(page, "ポインタの速さ").press("End");
  await page.locator(".inspector").evaluate((el) => (el.scrollTop = 0));
  const fast = await sweep();
  assert.ok(Math.abs(fast - 150) < 8, `three times as far: ${fast}`);
}

// Where the keyboard is connected, and its battery
export async function connections(page) {
  await page.locator(".device").click();
  const row = (n) => page.locator(".profiles li").nth(n);
  await row(1).locator("button").first().click();
  await row(1).filter({ hasText: "接続中" }).waitFor();
  await row(0).filter({ hasText: "登録済み" }).waitFor();
  await row(2).locator("button").first().click();
  await row(2).filter({ hasText: "「Omnis」を選択" }).waitFor();
  await row(2).filter({ hasText: "iPad" }).filter({ hasText: "接続中" }).waitFor();
  await row(2).locator(".bare").click();
  await row(2).filter({ hasText: "未登録" }).waitFor();
  assert.equal(await page.locator(".links [data-on=true]").textContent(), "接続先の切り替え");
  const level = () => page.locator(".cells b").first().textContent();
  const before = await level();
  await button(page, "アルカリ").click();
  await saved(page);
  assert.notEqual(await level(), before, "the same voltage means another level for another cell");
}

export async function firmware(page) {
  const fw = page.locator(".firmware");
  const step = (n) => page.waitForFunction((n) => +document.querySelector(".firmware ol")?.dataset.step === n, n);
  const choose = (label) => fw.locator("select").selectOption({ label });
  const start = () => fw.locator(".primary").click();
  const alert = (text) => fw.getByRole("alert").filter({ hasText: text }).waitFor();
  if (!(await fw.count())) await page.locator(".device").click();
  assert.equal(await fw.locator("ol li").count(), 5);
  assert.ok((await fw.locator(".notes li").count()) > 0, "says what changes before it starts");
  await fw.locator(".sim > summary").click();
  for (const [fault, message] of [
    ["充電専用のケーブル", "充電専用"],
    ["電池残量が不足", "電池"],
    ["センサーの停止待ち", "センサー"],
  ]) {
    await choose(fault);
    await alert(message);
    assert.equal(await fw.locator(".primary").count(), 0);
  }
  await choose("右手との通信が途切れる");
  const before = await fw.locator(".versions").textContent();
  const place = () => fw.locator('.places [data-now="true"]').innerText();
  await start();
  await step(1);
  // Nothing else can be touched while it runs
  await page.locator(".cap:disabled").first().waitFor();
  assert.equal(await page.locator(".tabs button:enabled").count(), 0);
  await step(3);
  await alert("右手への転送");
  assert.equal(await fw.locator(".versions").textContent(), before);
  assert.match(await place(), /A 面[^]*v0\.9\.0[^]*使用中/);
  await choose("書き込みの検証に失敗");
  await start();
  await alert("検証");
  assert.match(await place(), /A 面[^]*v0\.9\.0/);
  await choose("手動で復旧");
  await start();
  await fw.getByText("つなぎ直して続ける").click();
  await step(1);
  await fw.getByText("更新を中止する").click();
  await alert("更新をやめました");
  await choose("正常");
  // In fast mode the intermediate steps can pass between locator retries.
  const history = await fw.locator("ol").evaluateHandle((list) => {
    const seen = [];
    const observer = new MutationObserver(() => {
      const at = +list.dataset.step;
      if (at !== seen.at(-1)) seen.push(at);
      if (at === 5) observer.disconnect();
    });
    observer.observe(list, { attributes: true, attributeFilter: ["data-step"] });
    return seen;
  });
  await start();
  await step(5);
  assert.deepEqual((await history.jsonValue()).filter((n) => n), [1, 2, 3, 5]);
  assert.equal(await fw.locator("h3").textContent(), "左右とも最新です");
  assert.match(await place(), /B 面[^]*v0\.9\.1[^]*使用中/);
  assert.equal(await page.locator(".device .version em").count(), 0);
  await fw.getByText("設定は、更新前に読み出して書き戻しました").waitFor();
  await fw.getByText("更新前の状態に戻す").click();
  await step(0);
  assert.equal(await fw.locator(".versions").textContent(), before);
  // Unplugged, the version is not taken for the latest
  await more(page);
  await button(page, "デモ機の接続を解除").click();
  await fw.locator("h3").filter({ hasText: "左手を USB でつないでください" }).waitFor();
  await fw.getByText("デモ機を接続").click();
  await start();
  await step(5);
  await page.locator(".identity .bare").click();
  await page.locator(".start").waitFor();
}
