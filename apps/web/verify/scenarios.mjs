import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const key = (page, n) => page.locator(`[data-key="${n}"]`);
const palette = (page, text) => page.locator(".palette").getByText(text, { exact: true });
const selected = (page, n) => page.locator(`[data-key="${n}"][aria-pressed=true]`).waitFor();
const status = (page, text) => page.locator(".notice").filter({ hasText: text }).waitFor();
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

// Click through the depth-tested surfaces, including the keys around the enlarged drum.
export async function cornerPicking(page) {
  const settled = () => page.locator('.board-area.flat, .board-area[data-settled="true"]').waitFor();
  const dial = page.locator('[data-part="dial"]');
  for (const mode of ["俯瞰", "立体", "2D"]) {
    await page.locator(".camera").getByText(mode).click();
    for (const [id, label] of [[30, "左クリック"], [31, "右クリック"], [32, "音声入力バー"], [39, "マクロバー"]]) {
      await settled();
      if (id === 39) assert.equal(await key(page, id).textContent(), "Macro");
      await key(page, id).click();
      await selected(page, id);
      assert.ok((await page.locator(".identity h2").textContent()).includes(label));
      if (mode === "2D") continue;
      await settled();
      await dial.click();
      await page.locator('.inspect[data-detail="dial"][data-settled="true"]').waitFor();
      // Check all four corners in the face-on view, including both 45° cuts.
      const cap = key(page, id);
      const hits = await cap.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = (x, y) => el.contains(document.elementFromPoint(r.x + x * r.width, r.y + y * r.height));
        return [hit(0.1, 0.9), hit(0.9, 0.9), hit(0.1, 0.1), hit(0.9, 0.1)];
      });
      assert.deepEqual(hits, [true, id !== 39, id !== 32, id !== 32 && id !== 39], `detail hit mask for key ${id}`);
      await cap.click();
      await selected(page, id);
      await page.locator(".identity").waitFor();
    }
  }
  await palette(page, "Esc").click();
  await pending(page, 1);
  assert.equal(await key(page, 39).textContent(), "Esc");
  assert.deepEqual(JSON.parse(await download(page)).layers[0][39], { tap: "Esc", hold: "None" });
  await page.getByRole("button", { name: "取り消す" }).click();
  assert.equal(await key(page, 39).textContent(), "Macro");
}

// Run the same sequence on the rendered board and without WebGL. Build the
// expected file independently from the clicks and check the actual download.
export async function edit(page, core, desktop) {
  const expected = core.defaults();
  await key(page, 1).click();
  await page.keyboard.press("ArrowLeft");
  await selected(page, 0);
  await page.keyboard.press("f");
  await selected(page, 13);
  await page.locator(".advance button").click();
  await page.locator(".inspector .capture").click();
  await page.keyboard.press("x");
  await selected(page, 14);
  await page.keyboard.press("y");
  await selected(page, 15);
  await page.keyboard.press("Escape");
  await page.locator(".advance button").click();
  expected.layers[0][13].tap = "X";
  expected.layers[0][14].tap = "Y";
  await page.keyboard.press("/");
  await page.locator("#search:focus").waitFor();
  await page.keyboard.type("Backspace");
  await page.keyboard.press("Enter");
  expected.layers[0][15].tap = "Bksp";
  await page.locator(".slots button").last().click();
  await page.locator(".inspector .capture").click();
  await page.keyboard.press("Shift");
  await page.locator(".slots button").last().filter({ hasText: "Shift" }).waitFor();
  expected.layers[0][15].hold = "Shift";
  await page.locator(".slots button").first().click();
  const layer = page.locator(".layers > div:first-child button");
  for (const [i, category, value] of [
    [1, "英数", "A"],
    [2, "記号", "!"],
    [3, "F1–12", "F8"],
  ]) {
    await layer.nth(i).click();
    await page.locator(".categories").getByText(category).click();
    await palette(page, value).click();
    expected.layers[i][15].tap = value;
    assert.equal(await key(page, 15).textContent(), value);
  }
  await page.getByRole("button", { name: "取り消す" }).click();
  assert.equal(await key(page, 15).textContent(), "F12");
  await page.getByRole("button", { name: "やり直す" }).click();
  assert.equal(await key(page, 15).textContent(), "F8");
  await layer.first().click();
  await page.locator(".os").getByText("Windows").click();
  expected.mode = "Windows";
  await page.locator('[data-part="dial"]').click();
  const wheels = page.locator(".wheel-setting");
  assert.deepEqual(await wheels.locator("p").allTextContents(), [
    "手前に引くと下へ、奥に押すと上へ",
    "手前に引くと右へ、奥に押すと左へ",
    "手前に引くと音量が下がる、奥に押すと音量が上がる",
  ]);
  await wheels.first().getByText("横").click();
  await page.getByRole("button", { name: "変更前に戻す" }).click();
  assert.equal(await wheels.first().locator('[aria-pressed="true"]').textContent(), "縦");
  for (const [i, label] of ["音量", "縦", "横"].entries()) await wheels.nth(i).getByText(label).click();
  expected.dial = { normal: "音量", shift: "縦スクロール", nav: "横スクロール" };
  await page.locator(".accessories button").last().click();
  const angle = page.getByRole("slider", { name: "軸の回転角度" });
  await angle.press("Home");
  await page.getByRole("button", { name: "変更前に戻す" }).click();
  assert.equal(await angle.inputValue(), "35");
  await angle.press("End");
  expected.pointer.cos = -10000;
  expected.pointer.sin = 0;
  await page.getByRole("slider", { name: "感度" }).press("ArrowRight");
  expected.pointer.gain += 50;
  await page.getByRole("slider", { name: "クリックが有効な時間" }).press("ArrowLeft");
  expected.pointer.autoClickMs -= 50;
  for (const name of ["縦横を入れ替える", "左右を反転", "上下を反転"]) await page.getByRole("switch", { name }).click();
  expected.pointer.swap = expected.pointer.invert_x = expected.pointer.invert_y = true;
  await page.locator(".back").click();
  await selected(page, 15);
  const text = await download(page);
  assert.equal(text, core.settingsFile(expected));
  const imported = desktop.readSettingsFile(text);
  assert.deepEqual(imported, { ok: true, settings: expected });
  const hud = desktop.applied({ name: "omnis.json", importedAt: 1, settings: imported.settings });
  assert.deepEqual(hud.settings, expected);
  assert.equal(hud.changes, core.diff(core.defaults(), expected).length);
  await page.locator(".commit summary").click();
  await page.getByText("すべて元に戻す").click();
  assert.equal(await download(page), core.settingsFile(core.defaults()));
  await upload(page, text);
  await status(page, "設定を読み込みました");
  await pending(page, hud.changes);
  await upload(page, '{"version":99}');
  await status(page, "設定を読み込めません");
  assert.equal(await download(page), text);
}

export async function tabConflict(page) {
  await palette(page, "Esc").click();
  await pending(page, 1);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await pending(second, 1);
  assert.doesNotMatch(await page.locator(".notice").textContent(), /別のタブ/);
  await palette(second, "Tab").click();
  await status(page, "別のタブで設定が変わりました");
  await status(page, "このタブの未反映の変更は消えます");
  await upload(page, '{"version":99}');
  await status(page, "「version」が不正です");
  await page.getByRole("button", { name: "エラーを閉じる" }).click();
  await status(page, "このタブの未反映の変更は消えます");
  assert.equal(await key(page, 13).textContent(), "Esc");
  await page.reload();
  await page.locator(".cap").first().waitFor();
  assert.equal(await key(page, 13).textContent(), "Tab");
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

export async function shortcuts(page) {
  const press = (key) => page.keyboard.press(key);
  await page.locator(".advance button").click();
  await page.locator(".inspector .capture").click();
  await press("Insert");
  await status(page, "「Insert」は割り当てられません");
  await selected(page, 13);
  await press("x");
  await press("y");
  await selected(page, 15);
  for (const [undo, redo] of [["Meta+z", "Meta+Shift+z"], ["Control+z", "Control+Shift+z"], ["Control+z", "Control+y"]]) {
    await press(undo);
    await selected(page, 14);
    assert.equal(await key(page, 14).textContent(), "G");
    await pending(page, 1);
    await press(redo);
    await selected(page, 15);
    assert.equal(await key(page, 14).textContent(), "Y");
    await pending(page, 2);
  }
  for (const save of ["Control+s", "Meta+s"]) {
    await press(save);
    await page.locator(".commit > span").filter({ hasText: "反映済み" }).waitFor();
    assert.equal(await page.locator(".inspector .capture").getAttribute("aria-pressed"), "true");
    await press("v");
    await pending(page, 1);
  }
  assert.equal(await key(page, 15).textContent(), "V");
  assert.equal(await key(page, 16).textContent(), "V");
}

export async function liveRules(page, core) {
  await page.locator(".device > button").click();
  const toggle = page.getByRole("switch", { name: "変更をすぐに反映" });
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await toggle.click();
  await page.keyboard.press("Escape");
  const settings = core.defaults();
  settings.layers[0][1].tap = "Tab";
  settings.dial.normal = "音量";
  await upload(page, core.settingsFile(settings));
  await pending(page, 2);
  await palette(page, "Esc").click();
  await pending(page, 3);
  const apply = page.locator(".commit .primary");
  assert.equal(await apply.isEnabled(), true);
  await apply.click();
  await page.locator(".commit > span").filter({ hasText: "反映済み" }).waitFor();
  await palette(page, "Shift").click();
  await apply.filter({ hasText: "反映中" }).waitFor();
  await page.locator(".commit > span").filter({ hasText: "反映済み" }).waitFor();
  assert.equal(await key(page, 13).textContent(), "⇧");
  assert.equal(await apply.isDisabled(), true);
}

export async function firmware(page) {
  const fw = page.locator(".firmware");
  const step = (n) =>
    page.waitForFunction((n) => document.querySelector(`.firmware li:nth-child(${n})[aria-current=step]`) !== null, n);
  const choose = (label) => fw.locator("select").selectOption({ label });
  const start = () => fw.locator(".primary").click();
  if (!(await fw.count())) {
    await page.locator(".device > button").click();
    await page.getByText("デモ機の接続を解除").click();
    await page.locator("nav").getByText("ファームウェア").click();
  }
  assert.equal(await fw.locator("li").count(), 5);
  await step(1);
  await start();
  await step(2);
  await fw.locator("summary").click();
  for (const [fault, message] of [
    ["充電専用のケーブル", "充電専用"],
    ["電池残量が不足", "電池"],
    ["センサーの停止待ち", "センサー"],
  ]) {
    await choose(fault);
    await fw.getByRole("alert").filter({ hasText: message }).waitFor();
    assert.equal(await fw.locator(".primary").count(), 0);
  }
  await choose("右手との通信が途切れる");
  const before = await fw.locator(".versions").textContent();
  await start();
  await step(3);
  await page.locator("nav button:disabled").waitFor();
  await step(4);
  await fw.getByRole("alert").filter({ hasText: "右手への転送" }).waitFor();
  assert.equal(await fw.locator(".versions").textContent(), before);
  await choose("書き込みの検証に失敗");
  await start();
  await fw.getByRole("alert").filter({ hasText: "検証" }).waitFor();
  await choose("手動で復旧");
  await start();
  await fw.getByText("復旧して更新を続ける").click();
  await step(3);
  await fw.getByText("更新を中止する").click();
  await fw.getByRole("alert").filter({ hasText: "更新をやめました" }).waitFor();
  await choose("正常");
  // In fast mode the intermediate steps can pass between locator retries.
  const history = await fw.locator("ol").evaluateHandle((list) => {
    const seen = [];
    const observer = new MutationObserver(() => {
      const current = list.querySelector("[aria-current=step]");
      const index = [...list.children].indexOf(current) + 1;
      if (index !== seen.at(-1)) seen.push(index);
      if (index === 5) observer.disconnect();
    });
    observer.observe(list, { attributes: true, subtree: true, attributeFilter: ["aria-current"] });
    return seen;
  });
  await start();
  await step(5);
  assert.deepEqual(await history.jsonValue(), [2, 3, 4, 5]);
  assert.equal(await fw.locator("h2").textContent(), "左右とも最新です");
  assert.equal(await fw.locator(".versions").innerText(), before.trim().split(/\s+/).at(-1));
  await page.locator(".device > button").click();
  await page.getByText("デモ機の接続を解除").click();
  await fw.getByText("デモ機を接続").waitFor();
  assert.equal(await fw.locator("h2").textContent(), "接続を確認してください");
  await step(1);
  await fw.getByText("更新前の状態に戻す").click();
  assert.equal(await fw.locator(".versions").textContent(), before);
  await start();
  await step(2);
  await start();
  await step(5);
  await fw.getByText("キーマップに戻る").click();
  await page.locator(".slots").waitFor();
}
