// The ways to a keyboard, and what was cut off on one of them (the review of
// PR #26, rounds 1, 2 and 4). `window.board` is the keyboard of keyboard.mjs, and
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
// keyboard goes out of reach right then, or its cable comes out (`unplug`).
async function cutOff(page, core, goes = "walkOff") {
  await upload(page, core.settingsFile(forX(core)));
  await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
  await board(page, (goes) => {
    window.board.fault = (r) => {
      if (r[0] !== 0x05) return;
      setTimeout(() => window.board[goes]());
      return "lost";
    };
  }, goes);
  await write(page);
  await away(page);
  assert.deepEqual(await board(page, () => ((window.board.fault = null), window.board.combos[0])), [0, 0, 0, 0, 0]);
}
// The other one was asked for all it holds, and let go of again.
// (`waitForFunction` takes a promise for a yes, whatever comes of it.)
async function lookedAt(page) {
  const done = () => board(page, async () => window.other.log.length > 40 && !(await window.other.hid.getDevices()).some((p) => p.opened));
  for (let left = 200; !(await done()); left--) {
    assert.ok(left, "the other keyboard is still being looked at");
    await page.waitForTimeout(50);
  }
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
  await lookedAt(page);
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

// W and E are other ones on the second keyboard, or on the first one by now
const changed = (core) => like(core.defaults(), (s) => ([s.layers[0][1].tap, s.layers[0][2].tap] = ["Kana", "Eisu"]));
const kept = (page) => board(page, () => localStorage.getItem("omnis-studio:draft"));

// Round 2, Blocker 1: what the keyboard on the air holds was changed over
// another connection. The one that is plugged in holds what the first one held
// before that, so only asking both of them again tells them apart.
export async function changedMeanwhile(page, core, way) {
  await joinOver(page, way);
  await saved(page);
  // (With WebHID, the way over the air is looked at for a cable first)
  await page.waitForTimeout(300);
  await board(page, (s) => {
    window.board.load(s);
    window.board.log = [];
    window.other.permitted = true;
    window.other.plug();
  }, changed(core));
  await lookedAt(page);
  await page.waitForTimeout(300);
  await badge(page, "無線");
  assert.ok(await board(page, () => window.board.log.some((r) => r[0] === 0x12)));
  await key(page, 0).click();
  await press(page, "x");
  await saved(page);
  const mine = like(changed(core), (s) => (s.layers[0][0].tap = "X"));
  await holds(page, core, mine);
  await holds(page, core, core.defaults(), "other");
  // Its own cable takes over, and the screen shows what it holds by now
  await board(page, () => window.board.plug());
  await badge(page, "USB");
  await legendIs(page, 1, "かな");
  await saved(page);
  await holds(page, core, mine);
}

// Round 2, Major 1: a write is cut off, and another keyboard is there before the
// first one is back. It is let go of, and what is left stays for the first one:
// on the air again or on its cable, also after the page was loaded again.
export async function anotherMeanwhile(page, core, way) {
  const starts = { paired: false, plugged: false, hidden: way === "bluetooth" };
  const second = { holds: changed(core), permitted: true, plugged: true };
  const waits = async (left) => {
    await lookedAt(page);
    await page.waitForTimeout(300);
    await away(page);
    await legendIs(page, 1, "W");
    await legendIs(page, 13, "X");
    assert.equal(await kept(page), left);
  };
  await joinOver(page, way);
  await cutOff(page, core);
  const left = await kept(page);
  assert.deepEqual(Object.keys(JSON.parse(left)).sort(), ["draft", "format", "origin", "savedAt", "tried"]);
  await board(page, (s) => {
    window.other.load(s);
    window.other.permitted = true;
    window.other.plug();
  }, changed(core));
  await waits(left);
  await board(page, () => {
    window.other.unplug();
    window.board.comeBack();
  });
  await real(page);
  await badge(page, "無線");
  await complete(page, core);
  await holds(page, core, changed(core), "other");

  // The page is loaded again, and the other one is there from the start
  await upload(page, core.settingsFile(core.defaults()));
  await write(page);
  await saved(page);
  await cutOff(page, core);
  await board(page, (x) => sessionStorage.setItem("other", JSON.stringify(x)), second);
  await visit(page, starts);
  await waits(await kept(page));
  assert.ok("tried" in JSON.parse(await kept(page)));
  // On its cable this time, with the other one still in
  await board(page, () => window.board.plug());
  await real(page);
  await badge(page, "USB");
  await complete(page, core);
  await holds(page, core, changed(core), "other");
}

// Round 2, Major 1: the other one is chosen from the list. Nothing is given up
// before that was agreed to.
export async function anotherChosen(page, core, look) {
  const asks = async () => {
    await join(page, "hid");
    await page.locator(".joining").getByText("別の Omnis のようです").waitFor();
    await page.locator(".joining").getByText("書き込みの残り 1 件は、この画面に残しています").waitFor();
    assert.equal(await board(page, async () => (await window.other.hid.getDevices()).some((p) => p.opened)), false);
    assert.ok("tried" in JSON.parse(await kept(page)));
  };
  await joinOver(page, "hid");
  await cutOff(page, core);
  await board(page, (s) => {
    window.board.chooser = "cancel";
    window.other.load(s);
    window.other.plugged = true;
    window.other.chooser = "omnis";
  }, changed(core));
  await asks();
  await look("another");
  await button(page, "つながずに戻る").click();
  await page.locator(".joining").getByText("接続が切れています").waitFor();
  await away(page);
  // The first one, changed on another screen meanwhile: only the person can say
  // that it is the same
  const mine = like(core.defaults(), (s) => (s.layers[0][3].tap = "Y"));
  await board(page, (s) => {
    window.other.unplug();
    window.other.permitted = false;
    window.other.chooser = "cancel";
    window.board.chooser = "omnis";
    const combo = window.board.combos[0];
    window.board.load(s);
    window.board.combos[0] = combo;
    window.board.comeBack();
  }, mine);
  await page.waitForTimeout(600);
  await away(page);
  await join(page, "hid");
  await button(page, "同じ Omnis として続ける").click();
  await real(page);
  await legendIs(page, 3, "Y");
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, like(mine, (s) => (s.layers[0][13].tap = "X")));

  // And the other one after all
  await board(page, () => {
    window.board.chooser = "cancel";
    window.other.plugged = true;
    window.other.chooser = "omnis";
  });
  await upload(page, core.settingsFile(core.defaults()));
  await write(page);
  await saved(page);
  await cutOff(page, core);
  await asks();
  await button(page, "残りを消してつなぐ").click();
  await real(page);
  await badge(page, "USB");
  await legendIs(page, 1, "かな");
  await legendIs(page, 13, "F");
  await saved(page);
  assert.equal(await kept(page), null);
  await holds(page, core, changed(core), "other");
  assert.deepEqual(await board(page, () => window.board.combos[0]), [0, 0, 0, 0, 0]);
}

// Round 4: both are there, and neither is known, since the first one was changed
// on another screen. It is chosen from the list. Whatever is answered then is
// about that one, on the air (`way`: "air") or on a cable and listed last.
async function twoThere(page, core, way) {
  const [goes, comes, wire] = way === "air" ? ["walkOff", "comeBack", "無線"] : ["unplug", "plug", "USB"];
  const theirs = changed(core);
  const go = (what) => board(page, (what) => window.board[what](), what);
  const elsewhere = async (tap) => {
    const mine = like(core.defaults(), (s) => (s.layers[0][3].tap = tap));
    await board(page, (s) => {
      const combo = window.board.combos[0];
      window.board.load(s);
      window.board.combos[0] = combo;
    }, mine);
    await go(comes);
    await page.waitForTimeout(600);
    await away(page);
    return mine;
  };
  const none = async () => {
    await away(page);
    assert.equal(await board(page, async () => (await navigator.hid.getDevices()).some((p) => p.opened)), false);
  };
  const asks = async () => {
    await join(page, "hid");
    await page.locator(".joining").getByText("別の Omnis のようです").waitFor();
    await none();
    await board(page, () => void (window.other.log = []));
  };
  const untouched = async () => {
    assert.equal(await board(page, () => window.other.log.length), 0);
    await holds(page, core, theirs, "other");
  };
  await joinOver(page, "hid");
  await cutOff(page, core);
  await board(page, (s) => {
    // The other one comes first in what the browser knows
    const lists = [window.other, window.board].map((b) => b.hid);
    navigator.hid.getDevices = async () => (await Promise.all(lists.map((hid) => hid.getDevices()))).flat();
    window.other.load(s);
    window.other.permitted = true;
    window.other.chooser = "cancel";
    window.other.plug();
  }, theirs);
  await lookedAt(page);
  const mine = await elsewhere("Y");
  const left = await kept(page);
  assert.ok("tried" in JSON.parse(left));
  return { mine, left, wire, goes, comes, go, elsewhere, none, asks, untouched };
}
export async function chosenAndNotUsed(page, core, way, look) {
  const { left, goes, comes, go, none, asks, untouched } = await twoThere(page, core, way);
  // Not at all: both are closed, and nothing is given up
  await asks();
  await button(page, "つながずに戻る").click();
  await page.locator(".joining").getByText("接続が切れています").waitFor();
  await page.waitForTimeout(300);
  await none();
  await untouched();
  assert.equal(await kept(page), left);

  // It is gone by the time of the answer: the other one does not stand in
  for (const answer of ["同じ Omnis として続ける", "残りを消してつなぐ"]) {
    await asks();
    await go(goes);
    await button(page, answer).click();
    await status(page, "選んだ Omnis につなげませんでした");
    await page.waitForTimeout(300);
    await none();
    await untouched();
    assert.equal(await kept(page), left);
    await legendIs(page, 13, "X");
    if (answer.startsWith("同じ")) await look("gone");
    await go(comes);
    await page.waitForTimeout(600);
    await none();
  }
}
export async function chosenAmongTwo(page, core, way) {
  const { mine, wire, goes, elsewhere, asks, untouched } = await twoThere(page, core, way);
  // The same one after all: it gets what is left
  await asks();
  await button(page, "同じ Omnis として続ける").click();
  await real(page);
  await badge(page, wire);
  await legendIs(page, 3, "Y");
  await legendIs(page, 1, "W");
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, like(mine, (s) => (s.layers[0][13].tap = "X")));
  await untouched();

  // Another one: what is left is given up, and it is used as it is
  await upload(page, core.settingsFile(core.defaults()));
  await write(page);
  await saved(page);
  await cutOff(page, core, goes);
  await elsewhere("Z");
  await asks();
  await button(page, "残りを消してつなぐ").click();
  await real(page);
  await badge(page, wire);
  await legendIs(page, 3, "Z");
  await legendIs(page, 13, "F");
  await legendIs(page, 1, "W");
  await saved(page);
  assert.equal(await kept(page), null);
  assert.deepEqual(await board(page, () => window.board.combos[0]), [0, 0, 0, 0, 0]);
  await untouched();
}

// Round 2, Major 2: let go of while the browser has not yet said which keyboards
// there are. When it says so in the end, nothing is connected any more.
export async function listComesLate(page, core) {
  const gatt = () => board(page, async () => [(await window.list())[0].gatt.connected, window.board.tries]);
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  for (const wait of [500, null]) {
    // Looked for, as after opening the page
    await board(page, () => localStorage.setItem("omnis-studio:real", "bluetooth"));
    await visit(page, { paired: false, plugged: false, hidden: true });
    await status(page, "左手をそばに戻すと、続きから使えます");
    await opened(page);
    await page.locator(".inspector .more", { hasText: "この画面の設定" }).locator("summary").click();
    // It is back, and the question that follows the connection gets its answer
    // half a second later, or (`null`) only when it was let go of
    await board(page, (wait) => {
      const { bluetooth } = window.board;
      window.list = bluetooth.getDevices;
      const said = new Promise((done) => (window.answer = done));
      bluetooth.getDevices = async () => {
        const list = await window.list();
        if (!list[0].gatt.connected) return list;
        window.asked = true;
        await (wait ? new Promise((done) => setTimeout(done, wait)) : said);
        window.answered = true;
        return list;
      };
      window.board.comeBack();
    }, wait);
    await page.waitForFunction(() => window.asked);
    await button(page, "Omnis との接続を解除").click();
    await page.locator(".joining").getByText("書き込みの続きがあります").waitFor();
    const [connected, tries] = await gatt();
    assert.equal(connected, false);
    await board(page, () => window.answer());
    await page.waitForFunction(() => window.answered);
    await page.waitForTimeout(2500);
    assert.deepEqual(await gatt(), [false, tries]);
    await away(page);
  }
  // Asked for, it is there again with all that is left
  await board(page, () => (window.board.bluetooth.getDevices = window.list));
  await join(page, "bluetooth");
  await real(page);
  await complete(page, core);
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
