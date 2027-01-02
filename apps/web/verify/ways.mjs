// The ways to a keyboard, and what was cut off on one of them (the review of
// PR #26, rounds 1, 2 and 4). `window.board` is the keyboard of keyboard.mjs, and
// `window.other` a second one that looks the same. Where only their settings are
// to tell them apart, they have older firmware, which gives no number.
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
// Which keyboard each of the two says it is, also after a reload
const numbers = (page, ...ids) => board(page, (ids) => {
  sessionStorage.setItem("ids", JSON.stringify(ids));
  [window.board, window.other].forEach((b, i) => (b.info.id = ids[i]));
}, ids);
// F is to be X. That takes F + J off the keyboard for a moment, and the
// keyboard goes out of reach right then, or its cable comes out (`unplug`).
async function cutOff(page, core, goes = "walkOff", which = "board") {
  await upload(page, core.settingsFile(forX(core)));
  await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
  await board(page, ([goes, which]) => {
    window[which].fault = (r) => {
      if (r[0] !== 0x05) return;
      setTimeout(() => window[which][goes]());
      return "lost";
    };
  }, [goes, which]);
  await write(page);
  await away(page);
  assert.deepEqual(await board(page, (which) => ((window[which].fault = null), window[which].combos[0]), which), [0, 0, 0, 0, 0]);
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
// The page is loaded again, and finds the keyboard as `starts` says. What it `says`
// then is gone after 4 seconds, and the model can take longer than that.
async function visit(page, starts, without = "", says = "") {
  await board(page, ({ starts, without }) => {
    sessionStorage.setItem("permitted", "yes");
    sessionStorage.setItem("starts", JSON.stringify(starts));
    sessionStorage.setItem("without", without);
  }, { starts, without });
  await page.reload();
  if (says) await status(page, says);
  await page.locator('[data-ready="3d"][data-loading="false"]').waitFor();
}
// All of it is there in the end, the combo too
async function complete(page, core, which) {
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, forX(core), which);
}

// Blocker 1: the keyboard on screen is on the air, and another one that this
// page may use is plugged in. What is changed goes to the one on screen, until
// the other one is asked for: then that one is read first.
export async function anotherKeyboard(page, core, way) {
  await numbers(page, null, null);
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
  await numbers(page, null, null);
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
  await bothIn(page);
  await board(page, () => window.other.unplug());
  await badge(page, "USB");
  await legendIs(page, 1, "かな");
  await saved(page);
  await holds(page, core, mine);
}

// The first one gets its cable too. Nothing says which interfaces are of one
// keyboard then, so none is opened, and the page says so.
async function bothIn(page) {
  await board(page, () => window.board.plug());
  await opened(page);
  await page.locator(".joining").getByText("Omnis が 2 台以上 USB でつながっていて").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await board(page, async () => (await navigator.hid.getDevices()).some((p) => p.opened && p.collections.length === 1)), false);
}

// Round 2, Major 1: a write is cut off, and another keyboard is there before the
// first one is back. It is let go of, and what is left stays for the first one:
// on the air again or on its cable, also after the page was loaded again.
export async function anotherMeanwhile(page, core, way) {
  await numbers(page, null, null);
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
  assert.deepEqual(Object.keys(JSON.parse(left)).sort(), ["bound", "draft", "format", "origin", "savedAt", "tried"]);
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
  // On its cable this time, once the other one is out
  await bothIn(page);
  await away(page);
  await board(page, () => window.other.unplug());
  await real(page);
  await badge(page, "USB");
  await complete(page, core);
  await holds(page, core, changed(core), "other");
}

// Round 2, Major 1: the other one is chosen from the list. Nothing is given up
// before that was agreed to.
export async function anotherChosen(page, core, look) {
  await numbers(page, null, null);
  const asks = async () => {
    await join(page, "hid");
    await page.locator(".joining").getByText("別の Omnis のようです").waitFor();
    await page.locator(".joining").getByText("未反映の変更 1 件は、この画面に残しています").waitFor();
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
  await numbers(page, null, null);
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
    await visit(page, { paired: false, plugged: false, hidden: true }, "", "左手をそばに戻すと、続きから使えます");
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
    await page.locator(".joining").getByText("未反映の変更があります").waitFor();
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
  const waits = async (starts, without = "") => {
    await visit(page, starts, without, "お手元の Omnis をつなぐと、続きから使えます");
    await away(page);
    await legendIs(page, 13, "X");
    await page.locator(".commit .primary", { hasText: "Omnis をつなぐ" }).click();
    await page.locator(".joining").getByText("未反映の変更があります").waitFor();
    assert.equal(await page.getByRole("button", { name: "デモ機を接続" }).count(), 0);
  };
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await letGo(page);
  await page.locator(".joining").getByText("未反映の変更があります").waitFor();
  await waits({ paired: false, plugged: false, hidden: true });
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
  await waits({ paired: true, plugged: false, hidden: true });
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
  await waits({ paired: false, plugged: false }, "api");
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
  await page.locator(".joining").getByText("未反映の変更 1 件を、この画面から消します").waitFor();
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
  await visit(page, { paired: false, plugged: false, hidden: true }, "", "左手をそばに戻すと、続きから使えます");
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
  await visit(page, { paired: false, plugged: false, hidden: true }, "list", "左手をそばに戻して「Omnis をつなぐ」を押すと、続きから使えます");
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

// Two keyboards that hold the same, with the same firmware and the same
// Bluetooth destinations. Only the number each of them has tells them apart.
const plugOther = (page) => board(page, () => Object.assign(window.other, { permitted: true, opens: 0, log: [] }).plug());
async function met(page) {
  const done = () => board(page, async () => window.other.opens > 0 && !(await window.other.hid.getDevices()).some((p) => p.opened));
  for (let left = 200; !(await done()); left--) {
    assert.ok(left, "the other keyboard is still being looked at");
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(300);
}
// `s`, but for the combo a write that was cut off has taken out
const changeElsewhere = (page, s) => board(page, (s) => {
  const combo = window.board.combos[0];
  window.board.load(s);
  window.board.combos[0] = combo;
}, s);
const Y = (core) => like(core.defaults(), (s) => (s.layers[0][3].tap = "Y"));

export async function alikeOnACable(page, core, way) {
  await joinOver(page, way);
  await plugOther(page);
  await met(page);
  await badge(page, "無線");
  await key(page, 0).click();
  await press(page, "x");
  await saved(page);
  await holds(page, core, like(core.defaults(), (s) => (s.layers[0][0].tap = "X")));
  await holds(page, core, core.defaults(), "other");
  // Its own cable takes over, with what it holds by now
  const mine = changed(core);
  await board(page, (s) => window.board.load(s), mine);
  await bothIn(page);
  await badge(page, "無線");
  await board(page, () => window.other.unplug());
  await badge(page, "USB");
  await legendIs(page, 1, "かな");
  await legendIs(page, 0, "Q");
  await saved(page);
  await key(page, 3).click();
  await press(page, "y");
  await saved(page);
  await holds(page, core, like(mine, (s) => (s.layers[0][3].tap = "Y")));
  await holds(page, core, core.defaults(), "other");
}

export async function alikeWhileCutOff(page, core, way, look) {
  const starts = { paired: false, plugged: false, hidden: way === "bluetooth" };
  const chosen = async () => {
    await board(page, () => {
      window.board.chooser = "cancel";
      window.other.chooser = "omnis";
    });
    await join(page, "hid");
    await page.locator(".joining").getByRole("heading", { name: "別の Omnis です" }).waitFor();
    await page.locator(".joining").getByText("未反映の変更 1 件は、この画面に残しています").waitFor();
    // It cannot be the same one, so that is not an answer
    assert.equal(await button(page, "同じ Omnis として続ける").count(), 0);
    assert.equal(await board(page, async () => (await window.other.hid.getDevices()).some((p) => p.opened)), false);
  };
  await joinOver(page, way);
  await cutOff(page, core);
  const left = await kept(page);
  assert.equal(JSON.parse(left).id, await board(page, () => window.board.info.id));
  const untouched = async () => {
    await away(page);
    await legendIs(page, 13, "X");
    assert.equal(await kept(page), left);
    await holds(page, core, core.defaults(), "other");
  };
  await plugOther(page);
  await met(page);
  await untouched();
  // Also after a reload, and when it is chosen from the list
  await board(page, () => sessionStorage.setItem("other", JSON.stringify({ permitted: true, plugged: true })));
  await visit(page, starts);
  await met(page);
  await untouched();
  await opened(page);
  await chosen();
  await look("alike");
  await button(page, "つながずに戻る").click();
  await untouched();
  // The first one is back, and was changed on another screen: it is known all
  // the same, and nothing is written before the person says so
  await changeElsewhere(page, Y(core));
  await board(page, () => {
    window.board.chooser = "omnis";
    window.board.comeBack();
  });
  await real(page);
  await badge(page, "無線");
  await legendIs(page, 3, "Y");
  await pending(page, 2);
  assert.deepEqual(await board(page, () => window.board.combos[0]), [0, 0, 0, 0, 0]);
  await write(page);
  await saved(page);
  await holds(page, core, like(Y(core), (s) => (s.layers[0][13].tap = "X")));
  await holds(page, core, core.defaults(), "other");

  // The other one after all: it gets nothing of what is given up
  await upload(page, core.settingsFile(core.defaults()));
  await write(page);
  await saved(page);
  await cutOff(page, core);
  await chosen();
  await button(page, "残りを消してつなぐ").click();
  await real(page);
  await badge(page, "USB");
  await legendIs(page, 13, "F");
  await saved(page);
  assert.equal(await kept(page), null);
  await holds(page, core, core.defaults(), "other");
}

// The other one is asked for and takes over, with the same on screen. A write to
// it is cut off: from then on that is the one that is waited for.
export async function alikeTakesOver(page, core) {
  await joinOver(page, "hid");
  await plugOther(page);
  await met(page);
  await opened(page);
  await button(page, "USB でつなぐ").click();
  await badge(page, "USB");
  await saved(page);
  await cutOff(page, core, "unplug", "other");
  assert.equal(JSON.parse(await kept(page)).id, await board(page, () => window.other.info.id));
  await board(page, () => Object.assign(window.board, { opens: 0 }).plug());
  await page.waitForFunction(() => window.board.opens > 0);
  await page.waitForTimeout(500);
  await away(page);
  await board(page, () => window.other.plug());
  await page.waitForTimeout(500);
  await away(page);
  await opened(page);
  await page.locator(".joining").getByText("Omnis が 2 台以上 USB でつながっていて").waitFor();
  await board(page, () => window.board.unplug());
  await real(page);
  await complete(page, core, "other");
  await holds(page, core, core.defaults());
}

// The one that is chosen over Web Bluetooth is the only one that is opened, also
// when this page may use another one on a cable
export async function chosenAlone(page, core) {
  await numbers(page, null, null);
  await joinOver(page, "bluetooth");
  await cutOff(page, core);
  await changeElsewhere(page, Y(core));
  await board(page, (s) => window.other.load(s), changed(core));
  await plugOther(page);
  await lookedAt(page);
  await board(page, () => window.board.comeBack());
  await page.waitForTimeout(600);
  await away(page);
  await join(page, "bluetooth");
  await page.locator(".joining").getByText("別の Omnis のようです").waitFor();
  await board(page, () => void Object.assign(window.other, { opens: 0, log: [] }));
  await button(page, "同じ Omnis として続ける").click();
  await real(page);
  await badge(page, "無線");
  await legendIs(page, 3, "Y");
  await page.waitForTimeout(500);
  assert.deepEqual(await board(page, () => [window.other.opens, window.other.log.length]), [0, 0]);
  await pending(page, 2);
  await write(page);
  await saved(page);
  await holds(page, core, like(Y(core), (s) => (s.layers[0][13].tap = "X")));
  await holds(page, core, changed(core), "other");
}

// PR #32 review, round 1, Blocker. Two keyboards on a cable are four devices to
// the page, and the number of one comes from only one of its two. In whatever
// order they are listed, and with any part of them listed first, keys that are
// changed never go to the other one.
const orders = (list) => (list.length < 2 ? [list] : list.flatMap((v, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [v, ...rest])));
// (The Vial interface of A, its Omnis interface, then those of B. It begins with
// one where the two that come first are of different keyboards.)
const all = orders([2, 1, 0, 3]);
const parts = Array.from({ length: 14 }, (_, n) => [0, 1, 2, 3].filter((i) => (n + 1) & (1 << i)));
assert.equal(new Set(all.map(String)).size, 24);
const keysWritten = (page) => board(page, () => window.other.log.filter((r) => r[0] === 0x05).length);
export async function everyOrder(page, core, way) {
  await joinOver(page, way);
  await board(page, () => (window.other.permitted = true));
  let tap = "";
  for (const lists of [...all.map((order) => [order]), ...parts.map((part) => [part, [0, 1, 2, 3]])]) {
    await board(page, (lists) => {
      window.lists.splice(0, Infinity, ...lists);
      // Both cables come from one hub
      window.board.plugged = window.other.plugged = true;
      window.board.plug();
      window.other.plug();
    }, lists);
    await page.waitForTimeout(400);
    tap = tap === "X" ? "Y" : "X";
    await key(page, 0).click();
    await press(page, tap.toLowerCase());
    await page.waitForTimeout(200);
    assert.equal(await keysWritten(page), 0, `written to the other one, listed as ${JSON.stringify(lists)}`);
    await saved(page);
    await holds(page, core, core.defaults(), "other");
    await holds(page, core, like(core.defaults(), (s) => (s.layers[0][0].tap = tap)));
    await badge(page, "無線");
    await opened(page);
    await page.locator(".joining").getByText("USB には切り替えていません").waitFor();
    await board(page, () => {
      window.other.unplug();
      window.board.unplug();
    });
    // (Its own cable may have been the last one for a moment)
    await badge(page, "無線");
  }
}
// The same when the page is loaded, for one that was used over the cable
export async function everyOrderOnLoad(page, core) {
  await join(page, "hid");
  await real(page);
  await saved(page);
  for (const order of all) {
    await board(page, (order) => {
      localStorage.setItem("omnis-studio:real", "hid");
      sessionStorage.setItem("lists", JSON.stringify([order]));
      sessionStorage.setItem("other", JSON.stringify({ permitted: true, plugged: true }));
    }, order);
    await visit(page, { plugged: true });
    await page.waitForTimeout(300);
    await key(page, 0).click();
    await press(page, "x");
    await saved(page);
    assert.equal(await keysWritten(page), 0, `written to the other one, listed as ${order}`);
    await status(page, "自動では見分けられません");
    assert.deepEqual(await board(page, () => [window.board.opens, window.other.opens]), [0, 0]);
    await holds(page, core, core.defaults());
  }
  // Chosen from the list, it is the one that gets the change
  await join(page, "hid");
  await real(page);
  await pending(page, 1);
  await write(page);
  await saved(page);
  await holds(page, core, like(core.defaults(), (s) => (s.layers[0][0].tap = "X")));
  assert.deepEqual(await board(page, () => [window.other.opens, window.other.log.length]), [0, 0]);
}

// PR #32 review, round 1, Major 2: a write was cut off, the same keyboard was
// back and had not changed, and nothing was written yet. What is left is still
// for that one, and another one that is there after a reload gets none of it.
// (Nothing had got there. `cutOff` leaves a combo missing on it, and that alone
// was enough to know that there is something left.)
export async function stillForTheFirst(page, core, way, numbered) {
  const theirs = numbered ? core.defaults() : changed(core);
  if (!numbered) await numbers(page, null, null);
  const starts = { paired: false, plugged: false, hidden: way === "bluetooth" };
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  const lost = async () => {
    await upload(page, core.settingsFile(want));
    await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
    await board(page, () => (window.board.fault = (r) => (r[0] === 0x05 ? (setTimeout(() => window.board.walkOff()), "lost") : undefined)));
    await write(page);
    await away(page);
    await board(page, () => (window.board.fault = null));
    await holds(page, core, core.defaults());
  };
  const back = async () => {
    await board(page, () => window.board.comeBack());
    await real(page);
    await badge(page, "無線");
    await pending(page, 1);
  };
  const otherOnly = async (starting) => {
    await board(page, (x) => sessionStorage.setItem("other", JSON.stringify(x)), { permitted: true, plugged: true, holds: theirs });
    await visit(page, starting);
  };
  const refused = async (left) => {
    await met(page);
    await away(page);
    await legendIs(page, 0, "X");
    assert.equal(await kept(page), left);
    assert.equal(await keysWritten(page), 0);
    await holds(page, core, theirs, "other");
  };
  await joinOver(page, way);
  await lost();
  await back();
  // Read again, so nothing of the write is in doubt any more
  assert.ok(!("tried" in JSON.parse(await kept(page))));
  await board(page, () => window.board.walkOff());
  await away(page);
  await otherOnly(starts);
  await refused(await kept(page));
  await board(page, () => {
    window.other.unplug();
    window.board.comeBack();
  });
  await real(page);
  await pending(page, 1);
  await write(page);
  await saved(page);
  await holds(page, core, want);

  // All of it is written: from then on it is not about that keyboard any more.
  // The same with a discard.
  for (const ends of ["written", "discarded"]) {
    if (ends === "discarded") {
      await board(page, () => localStorage.clear());
      await board(page, (s) => (window.board.load(s), sessionStorage.removeItem("other")), core.defaults());
      await visit(page, starts);
      await joinOver(page, way);
      await lost();
      await back();
      await page.locator(".commit summary").click();
      await page.getByRole("button", { name: "すべて元に戻す" }).click();
      await saved(page);
      await holds(page, core, core.defaults());
    }
    assert.equal(await kept(page), null);
    await board(page, () => window.board.walkOff());
    await away(page);
    // Changed while no keyboard is there: for whichever is next
    await key(page, 3).click();
    await press(page, "y");
    await pending(page, 1);
    assert.ok(!("bound" in JSON.parse(await kept(page))));
    await board(page, () => localStorage.setItem("omnis-studio:real", "hid"));
    await otherOnly(starts);
    await real(page);
    await badge(page, "USB");
    await pending(page, 1);
    await holds(page, core, theirs, "other");
    await write(page);
    await saved(page);
    await holds(page, core, like(theirs, (s) => (s.layers[0][3].tap = "Y")), "other");
  }
}

// The same, on a cable: Q is to be X on the first one, nothing of it got there, and
// that one is back and out again
async function leftOnTheCable(page, core, want) {
  await join(page, "hid");
  await real(page);
  await saved(page);
  await upload(page, core.settingsFile(want));
  await page.locator(".commit .primary", { hasText: "変更を反映" }).waitFor();
  await board(page, () => (window.board.fault = (r) => (r[0] === 0x05 ? (setTimeout(() => window.board.unplug()), "lost") : undefined)));
  await write(page);
  await away(page);
  await board(page, () => ((window.board.fault = null), window.board.plug()));
  await real(page);
  await pending(page, 1);
  await board(page, () => window.board.unplug());
  await away(page);
  await holds(page, core, core.defaults());
}

// PR #32 review, round 2, Blocker. The browser lists the Omnis interface of the
// first keyboard and the Vial interface of the second one, and the other two only
// after that pair is in use: nothing is written to the second one. `left`: there is
// something left for the first one, and the second one may hold the same already.
// `told`: the browser says that they are there. If not, the next write finds out.
export async function completeLate(page, core, { left, told, theirs = core.defaults() }, look) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  const same = core.diff(theirs, want).length === 0;
  if (left) await leftOnTheCable(page, core, want);
  else {
    await join(page, "hid");
    await real(page);
    await saved(page);
  }
  const before = await kept(page);
  await board(page, (holds) => {
    sessionStorage.setItem("lists", JSON.stringify([[1, 2], [1, 2], [1, 2], [0, 1, 2, 3]]));
    sessionStorage.setItem("other", JSON.stringify({ permitted: true, plugged: true, holds }));
  }, theirs);
  await visit(page, { plugged: true });
  await real(page);
  await badge(page, "USB");
  if (left && !same) await pending(page, 1);
  const change = async () => {
    await key(page, 0).click();
    await press(page, "x");
  };
  if (told) {
    await board(page, () => {
      for (const device of [window.board.ports[0], window.other.ports[1]]) for (const cb of window.board.events.connect) cb({ device });
    });
    await away(page);
    await page.waitForTimeout(450);
    if (!left) await change();
  } else {
    if (left) await write(page);
    else await change();
    await page.waitForTimeout(300);
  }
  assert.equal(await keysWritten(page), 0, "written to the other one");
  await away(page);
  await legendIs(page, 0, "X");
  await status(page, "Omnis が 2 台以上 USB でつながっていて見分けられないため");
  await holds(page, core, core.defaults());
  await holds(page, core, theirs, "other");
  const now = JSON.parse(await kept(page));
  if (left) {
    const { savedAt: _, ...was } = JSON.parse(before);
    const { savedAt: __, ...is } = now;
    assert.deepEqual(is, was);
  }
  // For the one that said its number, also when nothing was sent of it. (`told`: the
  // new change was made when none was connected any more)
  const whose = left || !told ? [true, await board(page, () => window.board.info.id)] : [undefined, undefined];
  assert.deepEqual([now.bound, now.id, "tried" in now, "before" in now], [...whose, false, false]);
  await opened(page);
  await page.locator(".joining").getByText("自動では見分けられません").waitFor();
  await look?.("complete-late");
  // Chosen from the list, or the only one that is left: it gets the change
  if (told) await join(page, "hid");
  else await board(page, () => window.other.unplug());
  await real(page);
  await pending(page, 1);
  assert.equal(await page.getByText("接続を切りました").count(), 0);
  await write(page);
  await saved(page);
  await holds(page, core, want);
  await holds(page, core, theirs, "other");
  assert.equal(await keysWritten(page), 0);
}

// PR #32 review, round 3, Blocker. The one that is chosen comes with its Vial
// interface only, and of the other one the Omnis interface is known: a guess. One
// answer about its state was lost, so before the next report there is a question of
// its own, and all four are listed while that is answered. Nobody says a word.
export async function completeWhileAsked(page, core, what) {
  const want = like(core.defaults(), (s) => (s.power.sleepMin = 60));
  await board(page, () => {
    Object.assign(window.other, { permitted: true, plugged: true });
    window.board.permitted = true;
    window.lists.splice(0, Infinity, [3]);
    window.board.hid.requestDevice = async () => (window.lists.splice(0, Infinity, [0, 3]), [window.board.ports[0]]);
  });
  await join(page, "hid");
  await real(page);
  await upload(page, core.settingsFile(want));
  await pending(page, 1);
  // (It is asked every 15 seconds)
  await board(page, () => {
    window.lost = 0;
    window.other.fault = (r) => (r[0] === 0x90 && r[2] === 26 ? (window.lost++, "drop") : undefined);
  });
  await page.waitForFunction(() => window.lost > 0, null, { timeout: 20000 });
  // (It gives up on that after a second)
  await page.waitForTimeout(1200);
  await board(page, () => {
    window.other.fault = (r) => (r[0] === 0x90 && r[2] === 1 ? (window.lists.splice(0, Infinity, [0, 1, 2, 3]), "late") : undefined);
    window.board.log = [];
    window.other.log = [];
  });
  if (what === "setting") await write(page);
  else {
    await opened(page);
    await page.locator(".profiles li").nth(1).getByRole("button").nth(what === "select" ? 0 : 1).click();
  }
  await page.waitForTimeout(800);
  const sent = await board(page, () => [window.board, window.other].map((b) => b.log.map((r) => [...r.slice(0, 3)])));
  assert.deepEqual(sent.flat().filter(([id]) => id !== 0x90), [], "something was sent");
  assert.ok(sent[1].some(([id, , n]) => id === 0x90 && n === 1));
  await away(page);
  await status(page, "Omnis が 2 台以上 USB でつながっていて見分けられないため");
  await pending(page, 1);
  // (The number that was read was that of the other one)
  const now = JSON.parse(await kept(page));
  assert.deepEqual([now.draft.power.sleepMin, now.bound, now.id, "tried" in now], [60, true, await board(page, () => window.other.info.id), false]);
  // So the one that was chosen is asked about, and is as it was
  await board(page, () => ((window.other.fault = null), window.other.unplug()));
  await join(page, "hid");
  await page.locator(".joining").getByRole("heading", { name: "別の Omnis です" }).waitFor();
  await button(page, "残りを消してつなぐ").click();
  await real(page);
  await saved(page);
  assert.equal(await kept(page), null);
  await holds(page, core, core.defaults());
  await upload(page, core.settingsFile(want));
  await pending(page, 1);
  await write(page);
  await saved(page);
  await holds(page, core, want);
  await holds(page, core, core.defaults(), "other");
}

// PR #32 review, round 3, Major 1 and 2. Q is to be X, and nothing of it was written.
// A pair of two keyboards is read, and the second one holds X already, so nothing
// seems to be left. However that ends, X is there for the first one. `bound`: a write
// to that one was begun. If not, the change was made with no keyboard at all.
export async function guessEnds(page, core, bound, ends, look) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  if (bound) await leftOnTheCable(page, core, want);
  else {
    await upload(page, core.settingsFile(want));
    await pending(page, 1);
    await board(page, () => localStorage.setItem("omnis-studio:real", "hid"));
  }
  const plain = (text) => {
    const { savedAt: _, ...rest } = JSON.parse(text);
    return rest;
  };
  const was = plain(await kept(page));
  assert.deepEqual([was.bound, was.id], bound ? [true, await board(page, () => window.board.info.id)] : [undefined, undefined]);
  await board(page, (holds) => {
    sessionStorage.setItem("lists", JSON.stringify([[1, 2]]));
    sessionStorage.setItem("other", JSON.stringify({ permitted: true, plugged: true, holds }));
  }, want);
  await visit(page, { plugged: true });
  await real(page);
  await saved(page);
  await legendIs(page, 0, "X");
  const left = async () => {
    await legendIs(page, 0, "X");
    await pending(page, 1);
    assert.deepEqual(plain(await kept(page)), was);
  };
  // All four are listed from now on
  const four = () => board(page, () => {
    sessionStorage.setItem("lists", "[[0,1,2,3]]");
    window.lists.splice(0, Infinity, [0, 1, 2, 3]);
  });
  await four();
  if (ends === "told") {
    await board(page, () => {
      for (const device of [window.board.ports[0], window.other.ports[1]]) for (const cb of window.board.events.connect) cb({ device });
    });
    await away(page);
    await left();
    await board(page, () => window.other.unplug());
  } else if (ends === "edited") {
    // It would be written at once. Nothing is, and that change goes with the guess.
    await key(page, 3).click();
    await press(page, "y");
    await away(page);
    await status(page, "未反映の変更は、つなぐ前の状態に戻しました");
    await legendIs(page, 3, "R");
    await left();
    await look("put-back");
    await board(page, () => window.other.unplug());
  } else if (ends === "pulled") await board(page, () => window.other.unplug());
  else if (ends === "let go") {
    await letGo(page);
    await status(page, "未反映の変更 1 件は画面に残っています");
    await left();
    await join(page, "hid");
  } else {
    await visit(page, { plugged: true });
    await left();
    await join(page, "hid");
  }
  await real(page);
  // From now on it is for the first one
  await legendIs(page, 0, "X");
  await pending(page, 1);
  const now = plain(await kept(page));
  assert.deepEqual([now.bound, now.id, now.draft], [true, await board(page, () => window.board.info.id), was.draft]);
  await write(page);
  await saved(page);
  assert.equal(await kept(page), null);
  await holds(page, core, want);
  await holds(page, core, want, "other");
  assert.equal(await keysWritten(page), 0);
}
// With only one keyboard, nothing old comes back once it was seen to hold all of it
export async function oneHoldsIt(page, core) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  for (const bound of [true, false])
    for (const ends of ["pulled", "let go"]) {
      await board(page, ({ draft, want }) => {
        localStorage.clear();
        localStorage.setItem("omnis-studio:real", "hid");
        localStorage.setItem("omnis-studio:draft", draft);
        window.board.load(want);
      }, { want, draft: core.saveDraft(core.defaults(), want, new Date(), bound ? { bound: true, id: await board(page, () => window.board.info.id) } : {}) });
      // (Loaded twice: it may be a guess, so what was unwritten is kept until then)
      for (let n = 0; n < 2; n++) {
        await visit(page, { plugged: true });
        await real(page);
        await saved(page);
        await legendIs(page, 0, "X");
        assert.equal(await page.getByText("復元しました").count(), 0);
      }
      if (ends === "pulled") await board(page, () => window.board.unplug());
      else await letGo(page);
      await away(page);
      await page.waitForTimeout(300);
      assert.deepEqual([await kept(page), await page.locator(".commit summary").count()], [null, 0]);
      await legendIs(page, 0, "X");
      if (ends === "pulled") {
        await board(page, () => window.board.plug());
        await real(page);
        await saved(page);
        assert.equal(await keysOf(page), 0);
      }
    }
}
const keysOf = (page) => board(page, () => window.board.log.filter((r) => r[0] === 0x05).length);

// PR #32 review, round 4, Blocker. Q is to be X, and that was made without a keyboard.
// Only the second one is there, the change is written to it, and it does not answer:
// what is left is for that one. `how`: its report did not arrive ("lost"), or only the
// answer to it did not ("drop").
export async function begunOnTheOther(page, core, how) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  const [mine, theirs] = await board(page, () => [window.board, window.other].map((b) => b.info.id));
  await board(page, () => window.board.unplug());
  await upload(page, core.settingsFile(want));
  await pending(page, 1);
  const before = JSON.parse(await kept(page));
  assert.ok(!("bound" in before) && !("id" in before));
  await board(page, (how) => {
    window.other.permitted = true;
    window.other.plug();
    window.other.fault = (r) => (r[0] === 0x05 ? how : undefined);
  }, how);
  await join(page, "hid");
  await real(page);
  await pending(page, 1);
  await write(page);
  await status(page, "応答がありませんでした");
  assert.deepEqual([await keysOf(page), (await keysWritten(page)) > 0], [0, true]);
  const now = await kept(page);
  assert.deepEqual([JSON.parse(now).bound, JSON.parse(now).id], [true, theirs]);
  assert.notEqual(theirs, mine);
  // Only the first one is there: it is not taken, and asked about when it is chosen
  const holdsNow = how === "drop" ? want : core.defaults();
  const comes = (plugged) => board(page, (other) => sessionStorage.setItem("other", JSON.stringify(other)), { permitted: true, plugged, holds: holdsNow });
  const same = async () => {
    const [{ savedAt: _, ...is }, { savedAt: __, ...was }] = [JSON.parse(await kept(page)), JSON.parse(now)];
    assert.deepEqual(is, was);
  };
  await comes(false);
  await visit(page, { plugged: true });
  await away(page);
  await pending(page, 1);
  await legendIs(page, 0, "X");
  await page.waitForTimeout(500);
  await away(page);
  await join(page, "hid");
  await page.locator(".joining").getByRole("heading", { name: "別の Omnis です" }).waitFor();
  assert.equal(await button(page, "同じ Omnis として続ける").count(), 0);
  await button(page, "つながずに戻る").click();
  await pending(page, 1);
  await same();
  assert.equal(await keysOf(page), 0);
  await holds(page, core, core.defaults());
  // The second one is there again, and goes on with it
  await comes(true);
  await visit(page, { plugged: false });
  await real(page);
  await legendIs(page, 0, "X");
  if (how === "lost") {
    await pending(page, 1);
    await write(page);
  }
  await saved(page);
  await holds(page, core, want, "other");
  await board(page, () => window.other.unplug());
  await away(page);
  await page.waitForTimeout(300);
  assert.deepEqual([await kept(page), await keysOf(page)], [null, 0]);
}

// PR #32 review, round 4, Major. Q is to be X, and W is Y on the keyboard by now.
// There Y is set back to W, which is what it was before that one was read: two changes
// that are not written, also after a reload. `what`: the same with the time to sleep,
// and with a file that sets back one setting of every kind.
export async function setBack(page, core, bound, what) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  const theirs = like(core.defaults(), (s) => {
    if (what !== "sleep") s.layers[0][1].tap = "Y";
    if (what !== "key") s.power.sleepMin = 60;
    if (what !== "file") return;
    s.layers[0][2].tap = "Macro:1";
    s.macros[0] = { steps: [{ press: "A" }, { press: "B" }] };
    s.combos[0].out = "Esc";
    s.combos[2] = { layer: 0, keys: [5, 6], out: "Tab" };
    s.swaps[0] = { mod: "Alt", key: "Bksp", out: "Del" };
    s.drum.glideMs = 800;
    s.pointer.gain = 2000;
    s.scroll.step = 100;
    s.dial.normal = "音量";
  });
  const n = core.diff(theirs, want).length;
  if (bound) await leftOnTheCable(page, core, want);
  else {
    await upload(page, core.settingsFile(want));
    await pending(page, 1);
    await board(page, () => localStorage.setItem("omnis-studio:real", "hid"));
  }
  const id = await board(page, () => window.board.info.id);
  await board(page, (s) => {
    window.board.load(s);
    sessionStorage.setItem("other", JSON.stringify({ permitted: false, plugged: false }));
  }, theirs);
  await visit(page, { plugged: true });
  await real(page);
  await pending(page, 1);
  await legendIs(page, 1, what === "sleep" ? "W" : "Y");
  const sleep = page.getByLabel("操作しないとスリープ");
  if (what === "key") {
    await key(page, 1).click();
    await press(page, "w");
  } else if (what === "sleep") {
    await opened(page);
    await sleep.selectOption("30");
  } else await upload(page, core.settingsFile(want));
  const both = async () => {
    await pending(page, n);
    await legendIs(page, 0, "X");
    await legendIs(page, 1, "W");
    if (what !== "key") {
      await opened(page);
      assert.equal(await sleep.inputValue(), "30");
    }
    const now = JSON.parse(await kept(page));
    assert.deepEqual([now.bound, now.id], [true, id]);
    assert.deepEqual(core.diff(now.draft, want), []);
    assert.equal(await keysOf(page), 0);
  };
  await both();
  // With the keyboard, without it, and with it again
  for (const plugged of [true, false, true]) {
    await visit(page, { plugged });
    await (plugged ? real(page) : away(page));
    await both();
  }
  await board(page, () => window.board.unplug());
  await away(page);
  await both();
  await board(page, () => window.board.plug());
  await real(page);
  await both();
  await write(page);
  await saved(page);
  await holds(page, core, want);
  assert.equal(await kept(page), null);
}

// Every key does what it should, and so do the macros. (Each long press has an entry of
// its own on the keyboard, in any order)
async function does(page, core, want) {
  const plain = (keymap, morse) => keymap.map((row) => row.map((code) => (code >> 8 === 0x57 ? String(morse[code & 255]) : String(code))));
  const c = core.compile(want);
  const is = await board(page, () => ({ keymap: window.board.keymap, morse: window.board.morse, macros: [...window.board.macros] }));
  const keys = is.keymap.map((rows) => core.matrix.map(([r, c]) => rows[r][c]));
  assert.deepEqual(plain(keys, is.morse), plain(c.keymap, c.morse));
  assert.deepEqual(is.macros.slice(0, c.macros.length), [...c.macros]);
}

// PR #32 review, round 7. W and E play the same steps from two places, and each gets a
// long press, all of it without a keyboard. The third place of the keyboard has the same
// steps too: Q plays them (`played`), or nothing does. Written there, they are three
// macros, and when the steps of W are changed later, E and Q stay as they are.
// `there`: W and E had them before, and only the long press is new.
export async function ownMacros(page, core, played, there) {
  const plays = (s, id, slot) => {
    s.macros[slot] = { steps: [{ press: "A" }] };
    s.layers[0][id].tap = `Macro:${slot + 1}`;
  };
  const both = like(core.defaults(), (s) => (plays(s, 1, 0), plays(s, 2, 1)));
  const draft = like(both, (s) => ((s.layers[0][1].hold = "Shift"), (s.layers[0][2].hold = "Ctrl")));
  const theirs = like(core.defaults(), (s) => {
    plays(s, 0, 2);
    if (!played) s.layers[0][0].tap = "Q";
  });
  await board(page, (s) => window.board.load(s), theirs);
  if (there) {
    await board(page, ([text, s]) => {
      localStorage.setItem("omnis-studio:draft", text);
      localStorage.setItem("omnis-studio:real", "hid");
    }, [core.saveDraft(both, draft)]);
    await visit(page, { plugged: true, holds: theirs });
  } else {
    await upload(page, core.settingsFile(draft));
    await join(page, "hid");
  }
  await real(page);
  await pending(page, 4 - (played ? 0 : 1));
  await write(page);
  await saved(page);
  const first = like(theirs, (s) => {
    for (const [id, slot, hold] of [[1, played ? 0 : 2, "Shift"], [2, 1, "Ctrl"]]) {
      plays(s, id, slot);
      s.layers[0][id].hold = hold;
    }
  });
  await does(page, core, first);
  await key(page, 1).click();
  await page.locator(".use-head > button", { hasText: "押したとき（順番に実行）" }).click();
  await button(page, "手順 1: A を変更").click();
  await press(page, "x");
  await saved(page);
  await does(page, core, like(first, (s) => (s.macros[played ? 0 : 2] = { steps: [{ press: "X" }] })));
}

// PR #32 review, round 8, Major 1. Q is to be X, made without a keyboard. On the first one
// that is set back by hand and W becomes Y. Then E is changed on it elsewhere, and the page
// is loaded again: only Y is left to write.
export async function setBackAndLoaded(page, core) {
  const taps = (...to) => like(core.defaults(), (s) => to.forEach((x, i) => (s.layers[0][i].tap = x)));
  await upload(page, core.settingsFile(taps("X")));
  await pending(page, 1);
  await board(page, () => localStorage.setItem("omnis-studio:real", "hid"));
  await visit(page, { plugged: true });
  await real(page);
  await pending(page, 1);
  await key(page, 1).click();
  await press(page, "y");
  await pending(page, 2);
  await key(page, 0).click();
  await press(page, "q");
  await pending(page, 1);
  await board(page, (s) => window.board.load(s), taps("Q", "W", "Z"));
  await visit(page, { plugged: true });
  await real(page);
  await pending(page, 1);
  for (const [i, x] of ["Q", "Y", "Z"].entries()) await legendIs(page, i, x);
  const now = JSON.parse(await kept(page));
  assert.deepEqual([core.diff(now.draft, taps("Q", "Y", "Z")), core.diff(now.origin, taps("Q", "W", "Z"))], [[], []]);
  assert.equal(await keysOf(page), 0);
  await write(page);
  await saved(page);
  assert.equal(await keysOf(page), 1);
  await holds(page, core, taps("Q", "Y", "Z"));
}

// PR #32 review, round 8, Major 2. Q plays the same steps from two places, when it is
// pressed and when it is held, and W shares the second one. W gets a long press, E is
// changed elsewhere, and the page is loaded again. When the steps of W are changed later,
// the long press of Q goes along, and its short press does not.
export async function sharedWithHold(page, core) {
  const theirs = like(core.defaults(), (s) => {
    for (const i of [0, 1]) s.macros[i] = { steps: [{ press: "A" }] };
    Object.assign(s.layers[0][0], { tap: "Macro:1", hold: "Macro:2" });
    s.layers[0][1].tap = "Macro:2";
  });
  const held = (s) => like(s, (s) => (s.layers[0][1].hold = "Ctrl"));
  await board(page, (s) => (window.board.load(s), localStorage.setItem("omnis-studio:real", "hid")), theirs);
  await visit(page, { plugged: true });
  await real(page);
  await saved(page);
  await upload(page, core.settingsFile(held(theirs)));
  await pending(page, 1);
  const now = like(theirs, (s) => (s.layers[0][2].tap = "Z"));
  await board(page, (s) => window.board.load(s), now);
  await visit(page, { plugged: true });
  await real(page);
  await pending(page, 1);
  assert.deepEqual(core.diff(JSON.parse(await kept(page)).draft, held(now)), []);
  await write(page);
  await saved(page);
  await does(page, core, held(now));
  await key(page, 1).click();
  await page.locator(".use-head > button", { hasText: "押したとき（順番に実行）" }).click();
  await button(page, "手順 1: A を変更").click();
  await press(page, "x");
  await saved(page);
  await does(page, core, like(held(now), (s) => (s.macros[1] = { steps: [{ press: "X" }] })));
}

// PR #32 review, round 8, Major 3. Q is to be X, made without a keyboard. A.Omnis and
// B.Vial are taken for one, and W becomes Y there. B is pulled out, and A.Vial is listed
// before or after the half second in which it is looked at what is left. Either way only X
// is left to write, and the very same reports arrive at A.
export async function restComes(page, core, look) {
  const taps = (...to) => like(core.defaults(), (s) => to.forEach((x, i) => (s.layers[0][i].tap = x)));
  const [mine, theirs] = [taps("Q", "W", "Z"), taps("Q", "W", "N")];
  const arrived = [];
  for (const ms of [70, 800]) {
    await board(page, ([mine, theirs, draft]) => {
      localStorage.clear();
      localStorage.setItem("omnis-studio:real", "hid");
      localStorage.setItem("omnis-studio:draft", draft);
      window.board.load(mine);
      sessionStorage.setItem("lists", "[[1,2]]");
      sessionStorage.setItem("other", JSON.stringify({ permitted: true, plugged: true, holds: theirs }));
    }, [mine, theirs, core.saveDraft(core.defaults(), taps("X"))]);
    await visit(page, { plugged: true });
    await real(page);
    await pending(page, 1);
    await key(page, 1).click();
    await press(page, "y");
    await pending(page, 2);
    await board(page, (ms) => {
      const [vial, side] = window.board.ports;
      let back = false;
      navigator.hid.getDevices = async () => (back ? [vial, side] : [side]);
      window.board.log = [];
      window.other.unplug();
      setTimeout(() => {
        back = true;
        for (const cb of window.board.events.connect) cb({ device: vial });
      }, ms);
    }, ms);
    await away(page);
    await real(page);
    await pending(page, 1);
    // (Longer than anything that is still to be found out)
    await page.waitForTimeout(700);
    await real(page);
    await pending(page, 1);
    for (const [i, x] of ["X", "W", "Z"].entries()) await legendIs(page, i, x);
    await look(`rest-${ms}`);
    assert.deepEqual([await keysOf(page), await keysWritten(page)], [0, 0]);
    await write(page);
    await saved(page);
    arrived.push(await board(page, () => window.board.log.filter((r) => r[0] === 0x05).map((r) => [...r])));
    await holds(page, core, taps("X", "W", "Z"));
    await holds(page, core, theirs, "other");
    assert.equal(await keysWritten(page), 0);
  }
  assert.equal(arrived[0].length, 1);
  assert.deepEqual(arrived[0], arrived[1]);
}

// PR #32 review, round 7. A combo is taken away on the first keyboard, and that is not
// written yet. Another one is plugged in, beside it and then alone: it is not used by
// itself, and nothing of the change is lost. Chosen by hand, it is asked about.
export async function notTaken(page, core, look) {
  const without = like(core.defaults(), (s) => (s.combos[0] = null));
  const theirs = changed(core);
  const other = (plugged) => board(page, (x) => sessionStorage.setItem("other", JSON.stringify(x)), { permitted: true, plugged, holds: theirs });
  await other(false);
  await board(page, () => {
    localStorage.setItem("omnis-studio:real", "hid");
    localStorage.setItem("omnis-studio:mode", "batch");
  });
  await visit(page, { plugged: true });
  await real(page);
  await saved(page);
  await page.locator(".combos-open").click();
  await button(page, "F ＋ J の同時押しを消す").click();
  await pending(page, 1);
  const { savedAt: _, ...was } = JSON.parse(await kept(page));
  assert.deepEqual([was.bound, was.id, "before" in was], [true, await board(page, () => window.board.info.id), false]);
  const still = async () => {
    await pending(page, 1);
    const { savedAt: _, ...now } = JSON.parse(await kept(page));
    assert.deepEqual(now, was);
    assert.equal(await keysWritten(page), 0);
    await holds(page, core, theirs, "other");
  };
  await still();
  await board(page, () => window.other.plug());
  await away(page);
  await status(page, "Omnis が 2 台以上 USB でつながっていて見分けられないため");
  await still();
  await board(page, () => ((window.other.opens = 0), window.board.unplug()));
  await met(page);
  await away(page);
  await still();
  await other(true);
  await visit(page, { plugged: false });
  await met(page);
  await away(page);
  await still();
  const asked = async () => {
    await board(page, () => ((window.board.chooser = "cancel"), (window.other.chooser = "omnis")));
    await join(page, "hid");
    await page.locator(".joining").getByRole("heading", { name: "別の Omnis です" }).waitFor();
    await page.locator(".joining").getByText("未反映の変更がある Omnis とは別のキーボードのため").waitFor();
    assert.equal(await page.locator(".joining").getByText("途中で切れ").count(), 0);
  };
  await asked();
  await look("another");
  await button(page, "つながずに戻る").click();
  await away(page);
  await still();
  // The first one is back
  await board(page, () => (window.other.unplug(), window.board.plug()));
  await real(page);
  await still();
  await holds(page, core, core.defaults());
  await write(page);
  await saved(page);
  await holds(page, core, without);
  await holds(page, core, theirs, "other");
  assert.equal(await kept(page), null);

  // Given up for the other one: that is shown as it is, and gets nothing
  await key(page, 0).click();
  await press(page, "x");
  await pending(page, 1);
  await board(page, () => ((window.other.opens = 0), window.board.unplug(), window.other.plug()));
  await met(page);
  await asked();
  await button(page, "残りを消してつなぐ").click();
  await real(page);
  await saved(page);
  await legendIs(page, 0, "Q");
  await legendIs(page, 1, "かな");
  assert.equal(await kept(page), null);
  assert.equal(await keysWritten(page), 0);
  await holds(page, core, theirs, "other");
  await holds(page, core, without);
}

// PR #32 review, round 2, Major. What is left is for a keyboard with a number. After
// a reload the one on the air holds the same and says none, and then another one
// with a number of its own is plugged in, which holds the same as well.
export async function noNumberBetween(page, core, way) {
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  await leftOnTheCable(page, core, want);
  const before = await kept(page);
  const { id } = JSON.parse(before);
  assert.equal(id, await board(page, () => window.board.info.id));
  await numbers(page, null, "0f1e2d3c4b5a6978");
  await board(page, (way) => localStorage.setItem("omnis-studio:real", way), way);
  await visit(page, { paired: true, plugged: false, hidden: way === "bluetooth", infoSize: 18 });
  await real(page);
  await badge(page, "無線");
  await pending(page, 1);
  const still = async () => {
    await badge(page, "無線");
    await legendIs(page, 0, "X");
    await pending(page, 1);
    const now = JSON.parse(await kept(page));
    assert.deepEqual([now.bound, now.id], [true, id]);
    assert.equal(await keysWritten(page), 0);
    await holds(page, core, core.defaults(), "other");
  };
  await still();
  await plugOther(page);
  await met(page);
  await still();
  // Chosen from the list, it is asked about like any other one
  await board(page, () => {
    window.board.chooser = "cancel";
    window.other.chooser = "omnis";
  });
  const choose = async () => {
    await opened(page);
    await button(page, "USB でつなぐ").click();
    await page.locator(".joining").getByRole("heading", { name: "別の Omnis です" }).waitFor();
    assert.equal(await button(page, "同じ Omnis として続ける").count(), 0);
  };
  await choose();
  await still();
  await button(page, "つながずに戻る").click();
  await still();
  await choose();
  await button(page, "残りを消してつなぐ").click();
  await badge(page, "USB");
  await saved(page);
  await legendIs(page, 0, "Q");
  assert.equal(await kept(page), null);
  assert.equal(await keysWritten(page), 0);
}

// PR #32 review, round 1, Minor 5: firmware that turns down the question for all
// 26 bytes of its state, and answers the one for the first 18
export async function beforeTheNumber(page, core, way) {
  await joinOver(page, way, { infoSize: 18 });
  await saved(page);
  await key(page, 0).click();
  await press(page, "x");
  await saved(page);
  const want = like(core.defaults(), (s) => (s.layers[0][0].tap = "X"));
  await holds(page, core, want);
  // Its cable takes over: it holds the same, and says no number
  await board(page, () => window.board.plug());
  await badge(page, "USB");
  await legendIs(page, 0, "X");
  await key(page, 3).click();
  await press(page, "y");
  await saved(page);
  await holds(page, core, like(want, (s) => (s.layers[0][3].tap = "Y")));
  const asked = await board(page, () => window.board.sideLog.filter((r) => r[0] === 0x90).map((r) => r[2]));
  assert.ok(asked.includes(18) && asked.at(-1) === 18, String(asked));
}

// PR #32 review, round 1, Major 3: changes of the time to sleep that the Studio
// before this one kept. It left out "never", which was what it began with.
const short = (core, s) => {
  const file = JSON.parse(core.settingsFile({ ...s, power: { battery: "NiMH", sleepMin: 30 } }));
  return s.power.sleepMin ? { ...JSON.parse(core.settingsFile({ ...s, tri: !s.tri })), tri: s.tri } : file;
};
const sleeps = (core, sleepMin, tap) => like(core.defaults(), (s) => {
  s.power.sleepMin = sleepMin;
  if (tap) s.layers[0][0].tap = tap;
});
export async function sleepIsKept(page, core) {
  const sleep = page.getByLabel("操作しないとスリープ");
  const shown = async (min) => {
    for (let left = 40; left && (await sleep.inputValue()) !== String(min); left--) await page.waitForTimeout(50);
    assert.equal(await sleep.inputValue(), String(min));
  };
  const minutes = () => board(page, (power) => window.board.records.get(power)[1], core.blocks.power);
  const start = async (draft) => {
    await board(page, (draft) => {
      localStorage.clear();
      if (draft) localStorage.setItem("omnis-studio:draft", draft);
    }, draft && JSON.stringify(draft));
    await page.reload();
    await page.locator('[data-ready="3d"][data-loading="false"]').waitFor();
    await opened(page);
  };
  const onBoard = async (has, changes, ends) => {
    await board(page, (s) => window.board.load(s), sleeps(core, has));
    await join(page, "hid");
    await real(page);
    if (changes) {
      await pending(page, changes);
      await write(page);
    }
    await saved(page);
    await shown(ends);
    assert.equal(await minutes(), ends);
  };
  const savedAt = "2026-12-26T10:00:00.000Z";
  for (const [from, to] of [[30, 0], [0, 30], [5, 0]])
    for (const cut of [false, true]) {
      const [origin, draft] = [from, to].map((min) => short(core, sleeps(core, min)));
      await start({ format: 1, savedAt, origin, draft, ...(cut && { tried: draft }) });
      await shown(to);
      await pending(page, 1);
      // The demo has 30 minutes: a change to that is not lost in it
      if (to === 30) await away(page);
      await onBoard(from, 1, to);
    }
  // Only a key was changed: whatever the keyboard has stays
  for (const has of [0, 5, 30]) {
    const [origin, draft] = ["Q", "X"].map((tap) => short(core, sleeps(core, 0, tap)));
    await start({ format: 1, savedAt, origin, draft });
    await pending(page, 1);
    await shown(30);
    await onBoard(has, 1, has);
    await holds(page, core, sleeps(core, has, "X"));
  }
  // Changed here, and there again after a reload
  await start(null);
  await letGoOfDemo(page);
  for (const min of [0, 5, 30, 0]) {
    await sleep.selectOption(String(min));
    if (min !== 30) {
      await pending(page, 1);
      assert.deepEqual([JSON.parse(await kept(page))].map((d) => [d.format, d.origin.power.sleepMin, d.draft.power.sleepMin]), [[2, 30, min]]);
    }
  }
  await board(page, () => localStorage.setItem("omnis-studio:mode", "batch"));
  await page.reload();
  await opened(page);
  await shown(0);
  await pending(page, 1);
  await onBoard(30, 1, 0);

  // Files: what is left out is 30 minutes, whatever is on screen
  const v1 = short(core, sleeps(core, 0));
  assert.ok(v1.version === 1 && !("power" in v1));
  const fewer = { ...v1, layers: v1.layers.map((l) => l.slice(0, 39)) };
  const says = (file, sleepMin) => ({ ...file, power: { battery: "NiMH", sleepMin } });
  const v2 = JSON.parse(core.settingsFile(sleeps(core, 5)));
  for (const [file, min] of [[v1, 30], [says(v1, 0), 0], [fewer, 30], [says(fewer, 5), 5], [v2, 5], [says(v2, 0), 0], [fewer, 30]]) {
    await upload(page, JSON.stringify(file));
    await status(page, "設定を読み込みました");
    await shown(min);
    if (await page.locator(".commit .primary").count()) await write(page);
    await saved(page);
    assert.equal(await minutes(), min);
  }
}
const letGoOfDemo = async (page) => {
  await page.locator(".inspector .more", { hasText: "この画面の設定" }).locator("summary").click();
  await button(page, "デモ機の接続を解除").click();
  await away(page);
};

// Sleep after 30 minutes, as the firmware does until it is told otherwise: in the
// demo, and with nothing to write on a keyboard as it was made
export async function sleepsAfterHalfAnHour(page, core) {
  const sleep = page.getByLabel("操作しないとスリープ");
  const shown = async () => assert.equal(await sleep.evaluate((el) => el.selectedOptions[0].textContent), "30 分");
  await opened(page);
  await shown();
  await saved(page);
  await board(page, (power) => window.board.records.set(power, Uint8Array.of(0, 30)), core.blocks.power);
  await join(page, "hid");
  await real(page);
  await shown();
  await saved(page);
  assert.equal(await page.locator(".commit summary").count(), 0);
}
