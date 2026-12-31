// The ways to a keyboard, and what was cut off on one of them (the review of
// PR #26, round 1). `window.board` is the keyboard of keyboard.mjs, and
// `window.other` a second one that looks the same.
import assert from "node:assert/strict";
import { button, forX, holds, key, layer, legendIs, like, more, pending, press, real, saved, shows, status, upload, write } from "./scenarios.mjs";

const board = (page, f, arg) => page.evaluate(f, arg);
const badge = (page, text) => page.locator(".device .wire", { hasText: text }).waitFor();
const away = (page) => page.locator(".device").filter({ hasText: "未接続" }).waitFor();
const inDemo = (page) => page.locator(".device").filter({ hasText: "デモ接続中" }).waitFor();
const chooses = { hid: "お手元の Omnis をつなぐ", bluetooth: "無線（Bluetooth）で探してつなぐ" };
const opened = async (page) => {
  if (!(await page.locator('.inspector[data-of="device"]').count())) await page.locator(".device").click();
};
const join = async (page, way) => {
  await opened(page);
  await page.locator(".joining").getByRole("button", { name: chooses[way] }).click();
};
// On the air, with no cable in it. Without WebHID the system keeps it to itself.
async function joinOver(page, way, more = {}) {
  await board(page, (x) => Object.assign(window.board, x), { plugged: false, paired: true, hidden: way === "bluetooth", ...more });
  await join(page, way);
  await real(page);
  await badge(page, "無線");
}
const letGo = async (page) => {
  await opened(page);
  if (!(await button(page, "Omnis との接続を解除").isVisible())) await page.locator(".inspector .more", { hasText: "この画面の設定" }).locator("summary").click();
  await button(page, "Omnis との接続を解除").click();
};
// F is to be X. That takes F + J off the keyboard for a moment, and the
// keyboard goes out of reach right then.
async function cutOff(page, core) {
  await upload(page, core.settingsFile(forX(core)));
  await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
  await board(page, () => {
    window.board.fault = (r) => {
      if (r[0] !== 0x05) return;
      setTimeout(() => window.board.walkOff());
      return "lost";
    };
  });
  await write(page);
  await away(page);
  assert.deepEqual(await board(page, () => ((window.board.fault = null), window.board.combos[0])), [0, 0, 0, 0, 0]);
}
// The page is loaded again, and finds the keyboard as `starts` says
async function visit(page, starts, without = "") {
  await board(page, ({ starts, without }) => {
    sessionStorage.setItem("permitted", "yes");
    sessionStorage.setItem("starts", JSON.stringify(starts));
    sessionStorage.setItem("without", without);
  }, { starts, without });
  await page.reload();
  await page.locator('[data-ready="3d"][data-loading="false"]').waitFor();
}
// All of it is there in the end, the combo too
async function complete(page, core) {
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, forX(core));
}

// Blocker 1: the keyboard on screen is on the air, and another one that this
// page may use is plugged in. What is changed goes to the one on screen, until
// the other one is asked for: then that one is read first.
export async function anotherKeyboard(page, core, way) {
  const theirs = like(core.defaults(), (s) => {
    s.layers[0][1].tap = "Kana";
    s.layers[0][2].tap = "Eisu";
  });
  await board(page, (s) => {
    window.other.load(s);
    window.other.permitted = true;
  }, theirs);
  await joinOver(page, way);
  await board(page, () => window.other.plug());
  // It is looked at, and let go of again
  await page.waitForFunction(async () => window.other.log.length > 40 && !(await window.other.hid.getDevices()).some((p) => p.opened));
  await page.waitForTimeout(300);
  await badge(page, "無線");
  const mine = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  await key(page, 0).click();
  await press(page, "x");
  await saved(page);
  await legendIs(page, 1, "W");
  await holds(page, core, mine);
  await holds(page, core, theirs, "other");
  // Asked for
  await opened(page);
  await button(page, "USB でつなぐ").click();
  await badge(page, "USB");
  await legendIs(page, 1, "かな");
  await legendIs(page, 0, "Q");
  await saved(page);
  await key(page, 3).click();
  await press(page, "y");
  await saved(page);
  await holds(page, core, like(theirs, (s) => (s.layers[0][3].tap = "Y")), "other");
  await holds(page, core, mine);
}

// The same keyboard gets its cable in the middle of several changes: those
// that are left wait, on top of what it holds by then
export async function cableInTheMiddle(page, core) {
  const want = like(core.defaults(), (s) => ["X", "Y", "Z", "1", "2"].forEach((tap, id) => (s.layers[0][id].tap = tap)));
  await joinOver(page, "hid");
  await upload(page, core.settingsFile(want));
  await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
  await board(page, () => {
    let seen = 0;
    window.board.delayMs = 4;
    window.board.fault = (r) => {
      if (r[0] === 0x05 && ++seen === 2) window.board.plug();
      return undefined;
    };
  });
  await write(page);
  await badge(page, "USB");
  await pending(page, 3);
  await status(page, "未反映の変更 3 件");
  await holds(page, core, like(core.defaults(), (s) => ["X", "Y"].forEach((tap, id) => (s.layers[0][id].tap = tap))));
  await write(page);
  await saved(page);
  await holds(page, core, want);
}

// Major 1: F + J is missing on the keyboard, and only this page knows. It was
// let go of, or this browser cannot reach it the same way any more: the demo
// does not take its place, whichever way it is connected next.
export async function recovers(page, core, look) {
  const waits = async () => {
    await status(page, "お手元の Omnis をつなぐと、書き込みの続きから使えます");
    await away(page);
    await legendIs(page, 13, "X");
    await page.locator(".commit .primary", { hasText: "Omnis をつなぐ" }).click();
    await page.locator(".joining").getByText("書き込みの続きがあります").waitFor();
    assert.equal(await page.getByRole("button", { name: "デモ機を接続" }).count(), 0);
  };
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await letGo(page);
  await page.locator(".joining").getByText("書き込みの続きがあります").waitFor();
  await visit(page, { paired: false, plugged: false, hidden: true });
  await waits();
  for (const name of Object.values(chooses)) await button(page, name).waitFor();
  await look("recovery");
  // With the cable
  await board(page, () => window.board.plug());
  await join(page, "hid");
  await real(page);
  await badge(page, "USB");
  await complete(page, core);

  // Again, and this time on the air as before
  await board(page, (s) => (window.board.load(s), window.board.unplug()), core.defaults());
  await away(page);
  await letGo(page);
  await inDemoAgain(page, core);
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await letGo(page);
  await visit(page, { paired: true, plugged: false, hidden: true });
  await waits();
  await join(page, "bluetooth");
  await real(page);
  await badge(page, "無線");
  await complete(page, core);

  // A browser without Web Bluetooth, and nobody let go of it
  await board(page, (s) => window.board.load(s), core.defaults());
  await board(page, () => window.board.walkOff());
  await board(page, () => window.board.comeBack());
  await real(page);
  await upload(page, core.settingsFile(core.defaults()));
  await saved(page);
  await cutOff(page, core);
  await visit(page, { paired: false, plugged: false }, "api");
  await waits();
  assert.equal(await button(page, chooses.bluetooth).count(), 0);
  await board(page, () => window.board.plug());
  await join(page, "hid");
  await real(page);
  await complete(page, core);
}
// (Nothing was left to write, so letting go leads back to the demo)
async function inDemoAgain(page, core) {
  await page.locator(".joining").getByText("いまはデモです").waitFor();
  await upload(page, core.settingsFile(core.defaults()));
}

// The demo all the same: that is asked for twice, and what was left is gone
export async function givesUp(page, core) {
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await letGo(page);
  await page.locator(".joining summary").click();
  await page.locator(".joining").getByText("書き込みの残り 1 件を、この画面から消します").waitFor();
  await button(page, "残りを消してデモを使う").click();
  await inDemo(page);
  await saved(page);
  await legendIs(page, 13, "F");
  await page.reload();
  await inDemo(page);
  await saved(page);
}

// Major 2: let go of, it stays that way, in reach or while it is looked for
export async function letsGo(page) {
  const gatt = () => board(page, async () => [(await window.board.bluetooth.getDevices())[0].gatt.connected, window.board.tries]);
  await joinOver(page, "bluetooth");
  const [, tries] = await gatt();
  await letGo(page);
  await page.locator(".joining").getByText("いまはデモです").waitFor();
  await page.waitForTimeout(2500);
  assert.deepEqual(await gatt(), [false, tries]);
  for (const patience of ["none", "deaf"]) {
    await joinOver(page, "bluetooth", { patience });
    await board(page, () => window.board.walkOff());
    await away(page);
    await page.waitForFunction((n) => window.board.tries > n, (await gatt())[1]);
    await letGo(page);
    await page.locator(".joining").getByText("いまはデモです").waitFor();
    const [, before] = await gatt();
    await board(page, () => window.board.comeBack());
    await page.waitForTimeout(2500);
    assert.deepEqual(await gatt(), [false, before]);
    assert.equal(await page.locator(".device").filter({ hasText: "デモ接続中" }).count() + await page.locator(".device").filter({ hasText: "未接続" }).count(), 1);
  }
}

// Major 3: the page was loaded again while the keyboard was out of reach. It is
// found when it is back, however long that takes. A browser that shows no list
// of what it may use needs a click, and is told so.
export async function backInReach(page, core, look) {
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await visit(page, { paired: false, plugged: false, hidden: true });
  await status(page, "左手をそばに戻すと、続きから使えます");
  await opened(page);
  await page.locator(".joining").getByText("左手を Bluetooth の届く場所に戻すと、自動でつながります").waitFor();
  // Either way can be chosen meanwhile
  for (const name of Object.values(chooses)) await button(page, name).waitFor();
  await look("waiting");
  await page.waitForFunction(() => window.board.tries > 3);
  await board(page, () => window.board.comeBack());
  await real(page);
  await badge(page, "無線");
  await complete(page, core);

  await board(page, (s) => window.board.load(s), core.defaults());
  await board(page, () => window.board.walkOff());
  await board(page, () => window.board.comeBack());
  await real(page);
  await upload(page, core.settingsFile(core.defaults()));
  await saved(page);
  await cutOff(page, core);
  await visit(page, { paired: false, plugged: false, hidden: true }, "list");
  await status(page, "左手をそばに戻して「Omnis をつなぐ」を押すと、続きから使えます");
  await opened(page);
  await page.locator(".joining").getByText("下のボタンでつないでください").waitFor();
  await board(page, () => window.board.comeBack());
  await page.locator(".commit .primary", { hasText: "Omnis をつなぐ" }).click();
  await real(page);
  await complete(page, core);
}

// Minor 3: WebHID lists it on the air as well. That is not the cable that was
// asked for, and the connection there is stays.
export async function cableAsked(page, core, way) {
  await joinOver(page, way, { hidden: false });
  await opened(page);
  await button(page, "USB でつなぐ").click();
  await status(page, "無線でつながっている Omnis が選ばれました。左手を USB ケーブルでつなぎ");
  await badge(page, "無線");
  await key(page, 0).click();
  await press(page, "x");
  await saved(page);
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  await holds(page, core, want);
  // With the cable in, it is the same keyboard: nothing to choose
  await board(page, () => window.board.plug());
  await badge(page, "USB");
  await legendIs(page, 0, "X");
  await saved(page);
  await key(page, 1).click();
  await press(page, "y");
  await saved(page);
  await holds(page, core, like(want, (s) => (s.layers[0][1].tap = "Y")));
}

// Minor 4 and 5: a finger that was on the keyboard already when it was
// connected, and a layer that is chosen while a key is held
export async function heldOnTheKeyboard(page) {
  await board(page, () => {
    window.board.delayMs = 10;
    window.board.fault = (r) => {
      if (r[0] === 0x16) queueMicrotask(() => window.board.press(34));
      return undefined;
    };
  });
  await join(page, "hid");
  await real(page);
  await shows(page, "02 Numbers");
  await board(page, () => (window.board.fault = null));
  for (const n of [0, 2]) {
    await layer(page, n).click();
    const name = ["01 Base", "", "03 Symbols"][n];
    await shows(page, name);
    // Still held, and another report of it changes nothing
    await board(page, () => window.board.press(34));
    await page.waitForTimeout(150);
    await shows(page, name);
    await board(page, () => window.board.release(34));
    await page.waitForTimeout(100);
    await shows(page, name);
    // The next press counts again
    await board(page, () => window.board.press(34));
    await shows(page, "02 Numbers");
  }
  // One more key while it is held
  await layer(page, 0).click();
  await shows(page, "01 Base");
  await board(page, () => window.board.press(38));
  await page.waitForFunction(() => !/Base/.test(document.querySelector('.tabs [aria-pressed="true"]').textContent));
  await board(page, () => window.board.release());
  await shows(page, "01 Base");
}

// Minor 6: a write over Web Bluetooth hangs, is given up on, and fails while the
// next one is on its way. That one is not stopped by it.
export async function failsLate(page, core) {
  await joinOver(page, "bluetooth");
  await key(page, 0).click();
  await board(page, () => (window.board.stallMs = 1500));
  await press(page, "x");
  await status(page, "時間切れ");
  await pending(page, 1);
  await write(page);
  await saved(page);
  await holds(page, core, like(core.defaults(), (s) => (s.layers[0][0].tap = "X")));
}
