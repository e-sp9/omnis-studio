// The ways to a keyboard, and which one is in use (PR #26 review, round 1):
// two keyboards that look alike (Blocker 1), letting go and being looked for
// (Major 2 and 3), the cable while on the air (Minor 3), what is pressed before
// it is in use (Minor 5) and answers that fail late (Minor 6). Round 2 adds
// settings that changed since they were read (Blocker 1), another keyboard while
// a write is cut off (Major 1) and answers of the browser that come after it was
// let go of (Major 2). Round 4: with several there, the one that was chosen is
// the one that is used. Firmware that says which keyboard it is makes all of
// that certain (at the end); what comes before holds for firmware that does not.
import { describe, expect, it, vi } from "vitest";
import { WebBluetoothTransport, type BluetoothApi, type GattCharacteristic } from "./bluetooth";
import { REPORT, services } from "./custom";
import { OtherKeyboard, WebOmnisTransport } from "./device";
import { desk, FakeKeyboard } from "./fake-keyboard";
import { Talk, VIAL, vialMarker, type HidApi, type HidPort } from "./hid";
import { defaults, type Settings } from "./settings";
import { initialSync, owed, pending, runWrite, sync, type SyncState } from "./sync";
import type { OmnisTransport } from "./transport";
import { matrix } from "./vial";
import { unitKey } from "./changes";

const [Q, W, E] = [0, 1, 2];
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const options = { timeoutMs: 150, retryMs: 10, reachMs: 60 };
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const link = (t: OmnisTransport) => t.snapshot().device.link;
const code = (board: FakeKeyboard, id: number) => board.keymap[0][matrix[id][0]][matrix[id][1]];
const until = (t: OmnisTransport, what: string) => vi.waitFor(() => expect(link(t)).toBe(what), { timeout: 3000 });

// The one on the air, and another one with a cable, both chosen on an earlier
// visit. The other one is not there yet.
const theirs = change((s) => {
  s.layers[0][W].tap = "Kana";
  s.layers[0][E].tap = "Eisu";
});
function two(settings = theirs, ids: [string | null, string | null] = [null, null]) {
  const mine = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, permitted: true });
  const other = Object.assign(new FakeKeyboard(settings), { plugged: false, permitted: true });
  [mine, other].forEach((b, i) => (b.info.id = ids[i]));
  return { mine, other, hid: desk(mine, other) };
}
// One page with both ways it has
function page(board: FakeKeyboard, hid = board.hid) {
  const cable = new WebOmnisTransport({ hid }, options);
  const air = new WebBluetoothTransport(board.bluetooth, options);
  cable.pairWith(air);
  return { cable, air };
}
// Until `other` was asked for all it holds, and let go of again. Both of its
// interfaces tell the page that they are there, so it goes to see twice, and the
// second time it asks the others only: nobody is asked anything any more then.
const looked = async (other: FakeKeyboard, mine: FakeKeyboard) => {
  await vi.waitFor(async () => expect([other.log.length > 40, (await other.hid.getDevices()).some((p) => p.opened)]).toEqual([true, false]), { timeout: 3000 });
  const asked = () => other.log.length + mine.log.length;
  for (let before = -1; asked() !== before; ) {
    before = asked();
    await pause();
  }
};
// Not the one that is waited for: which one it is, for whoever says it will do
const refused = async (joined: Promise<boolean>) => {
  const e = await joined.catch((e: unknown) => e);
  expect(e).toBeInstanceOf(OtherKeyboard);
  return e as OtherKeyboard;
};
const attach = async (t: OmnisTransport, s = initialSync(defaults())) => sync(s, { type: "attach", device: await t.read(), id: t.snapshot().device.id });

describe.each(["WebHID", "Web Bluetooth"])("another keyboard that is plugged in while one is on the air (%s, Blocker 1)", (way) => {
  const open = async (settings?: Settings) => {
    const all = two(settings);
    const { cable, air } = page(all.mine, all.hid);
    const t = way === "WebHID" ? cable : air;
    expect(await t.connect()).toBe(true);
    expect(link(t)).toBe("BLE");
    return { ...all, cable, t };
  };
  it("is left alone: what is changed goes to the one on screen", async () => {
    const { mine, other, cable, t } = await open();
    const { session } = t.snapshot();
    other.plug();
    await looked(other, mine);
    expect([link(t), t.snapshot().session]).toEqual(["BLE", session]);
    if (way !== "WebHID") expect(link(cable)).toBe("未接続");
    await t.write(change((s) => (s.layers[0][Q].tap = "X")));
    expect([Q, W, E].map((id) => code(mine, id))).toEqual([0x1b, 0x1a, 0x08]);
    expect([Q, W, E].map((id) => code(other, id))).toEqual([0x14, 0x90, 0x91]);
  });
  it("does not take its place either when that one goes out of reach, which comes back", async () => {
    const { mine, other, cable, t } = await open();
    other.plug();
    await looked(other, mine);
    mine.walkOff();
    await pause(150);
    expect([link(t), link(cable)]).toEqual(["未接続", "未接続"]);
    mine.comeBack();
    await vi.waitFor(() => expect([link(t), link(cable)]).toContain("BLE"));
    expect((await (link(t) === "BLE" ? t : cable).read()).layers[0][W].tap).toBe("W");
  });
  it("is told apart by what it says of itself, with the same settings", async () => {
    const { mine, other, cable, t } = await open(defaults());
    other.info = { ...other.info, profile: 1, profiles: [1, 2, 0] };
    other.plug();
    await looked(other, mine);
    expect([link(t), way === "WebHID" ? "" : link(cable)]).toEqual(["BLE", way === "WebHID" ? "" : "未接続"]);
  });
  it("is read and shown first when it is asked for, and nothing made for the first one reaches it", async () => {
    const { mine, other, cable, t } = await open();
    other.plug();
    await looked(other, mine);
    let state = await attach(t);
    const { session } = t.snapshot();
    // Something is on its way, and more is waiting behind it
    mine.delayMs = 5;
    state = sync(state, { type: "edit", draft: change((s) => (s.layers[0][Q].tap = "X")) });
    const first = runWrite(state.writing!, (s, reread) => t.write(s, reread, session));
    const joined = cable.connect(true, true);
    await pause(5);
    const second = t.write(change((s) => (s.layers[0][3].tap = "Y")), false, session);
    expect((await first).type).toBe("written");
    await expect(second).rejects.toThrow(way === "WebHID" ? "つなぎ方が替わった" : "つながっていない");
    expect(await joined).toBe(true);
    expect(link(cable)).toBe("USB + BLE");
    expect(cable.snapshot().session).not.toBe(session);
    if (way !== "WebHID") expect(link(t)).toBe("未接続");
    // Still the screen of the first one: refused as well
    await expect(cable.write(change((s) => (s.layers[0][Q].tap = "X")), false, session)).rejects.toThrow("つなぎ方が替わった");
    expect([Q, W, E, 3].map((id) => code(other, id))).toEqual([0x14, 0x90, 0x91, 0x15]);
    expect((await cable.read()).layers[0][W].tap).toBe("Kana");
    expect(code(mine, Q)).toBe(0x1b);
  });
});

describe.each(["WebHID", "Web Bluetooth"])("what the keyboard on the air holds was changed since it was read (%s, round 2, Blocker 1)", (way) => {
  const three = (board: FakeKeyboard) => [Q, W, E].map((id) => code(board, id));
  // `mine` is on screen as it was. Another connection has made it like `theirs`,
  // and is closed again.
  const changed = async () => {
    const all = two(defaults());
    const { mine } = all;
    const { cable, air } = page(mine, all.hid);
    const t = way === "WebHID" ? cable : air;
    await t.connect();
    await pause(80);
    const second = way === "WebHID" ? new WebBluetoothTransport(mine.bluetooth, options) : new WebOmnisTransport({ hid: mine.hid }, options);
    await second.connect();
    await second.write(theirs);
    await second.disconnect();
    expect([link(t), (await t.read()).layers[0][W].tap, three(mine)]).toEqual(["BLE", "W", [0x14, 0x90, 0x91]]);
    mine.log = [];
    return { ...all, cable, t };
  };
  it("another one that holds what it held before does not take its place", async () => {
    const { mine, other, cable, t } = await changed();
    const { session } = t.snapshot();
    other.plug();
    await looked(other, mine);
    // All of it was asked for again: the keys, and not only what it is
    expect(mine.log.filter((r) => r[0] === 0x12).length).toBeGreaterThan(0);
    expect([link(t), t.snapshot().session, way === "WebHID" ? "" : link(cable)]).toEqual(["BLE", session, way === "WebHID" ? "" : "未接続"]);
    await t.write(change((s) => (s.layers[0][Q].tap = "X")));
    // Only what was changed on screen
    expect([three(mine), three(other)]).toEqual([[0x1b, 0x90, 0x91], [0x14, 0x1a, 0x08]]);
  });
  it("its own cable does, with what it holds now", async () => {
    const { mine, cable, t } = await changed();
    const { session } = t.snapshot();
    mine.plug();
    await until(cable, "USB + BLE");
    expect(cable.snapshot().session).not.toBe(session);
    expect((await cable.read()).layers[0][W].tap).toBe("Kana");
  });
  it.each(["does not answer", "goes away"])("nothing takes its place when it %s while it is asked", async (what) => {
    const { mine, other, cable, t } = await changed();
    // The same as the other one again
    mine.load(defaults());
    mine.fault = (r) => {
      if (r[0] !== 0x12) return undefined;
      if (what === "goes away") queueMicrotask(() => mine.walkOff());
      return "lost";
    };
    const links: string[] = [];
    cable.subscribe(() => links.push(link(cable)));
    if (what === "goes away") cable.owed = () => ({ device: theirs, tried: null, id: null });
    other.plug();
    await looked(other, mine);
    expect(links).not.toContain("USB + BLE");
    expect(link(t)).toBe(what === "goes away" ? "未接続" : "BLE");
  });
  it("a write waits until both have been read", async () => {
    const { mine, other, t } = await changed();
    mine.delayMs = 2;
    other.plug();
    await vi.waitFor(() => expect(mine.log.some((r) => r[0] === 0x12)).toBe(true));
    await t.write(change((s) => (s.layers[0][Q].tap = "X")));
    // Reading was over by the time the first key went out
    const ops = mine.log.map((r) => r[0]);
    expect(ops.lastIndexOf(0x12)).toBeLessThan(ops.indexOf(0x05));
    expect([three(mine), three(other)]).toEqual([[0x1b, 0x90, 0x91], [0x14, 0x1a, 0x08]]);
  });
});

describe.each(["WebHID", "Web Bluetooth"])("another keyboard while a write is cut off (%s, round 2, Major 1)", (way) => {
  const F = 13;
  const wanted = change((s) => (s.layers[0][F].tap = "X"));
  // F is to be X. F + J is off the keyboard for that, and it goes out of reach.
  // What the page knows of it goes to both ways, as in useStudio.ts.
  async function cutOff(others = theirs) {
    const all = two(others);
    const { mine } = all;
    const look = { s: initialSync(defaults()) };
    const visit = (bluetooth = mine.bluetooth) => {
      const cable = new WebOmnisTransport({ hid: all.hid }, options);
      const air = new WebBluetoothTransport(bluetooth, options);
      cable.pairWith(air);
      cable.owed = air.owed = () => owed(look.s);
      return { cable, air, t: way === "WebHID" ? cable : air };
    };
    const first = visit();
    const { t } = first;
    await t.connect();
    look.s = await attach(t);
    mine.fault = (r) => {
      if (r[0] !== 0x05) return undefined;
      setTimeout(() => mine.walkOff());
      return "lost";
    };
    look.s = sync(look.s, { type: "edit", draft: wanted });
    look.s = sync(look.s, await runWrite(look.s.writing!, (s, reread) => t.write(s, reread)));
    look.s = sync(look.s, { type: "detach" });
    mine.fault = null;
    expect([look.s.failure?.reason, mine.combos[0]]).toEqual([expect.stringContaining("切れました"), [0, 0, 0, 0, 0]]);
    const recover = async (at: WebOmnisTransport) => {
      look.s = await attach(at, look.s);
      expect(pending(look.s).map(unitKey)).toEqual([`key:0:${F}`, "combo:0"]);
      look.s = sync(look.s, { type: "commit" });
      while (look.s.writing) look.s = sync(look.s, await runWrite(look.s.writing, (s, reread) => at.write(s, reread)));
      expect([pending(look.s), owed(look.s), code(mine, F)]).toEqual([[], null, 0x1b]);
      expect(mine.combos[0].slice(0, 2)).toEqual([0x1b, 0x0d]);
      expect(mine.combos[0][4]).not.toBe(0);
    };
    return { ...all, ...first, look, visit, recover };
  }
  const none = ({ cable, air }: { cable: WebOmnisTransport; air: WebOmnisTransport }) => expect([link(cable), link(air)]).toEqual(["未接続", "未接続"]);
  const back = async ({ cable, air }: { cable: WebOmnisTransport; air: WebOmnisTransport }, what: string) => {
    await vi.waitFor(() => expect([link(cable), link(air)]).toContain(what), { timeout: 3000 });
    return link(cable) === what ? cable : air;
  };
  it("is looked at and let go of when it is plugged in, and the first one gets the rest once it is back", async () => {
    const all = await cutOff();
    const { mine, other, look, recover } = all;
    const before = look.s;
    other.plug();
    await looked(other, mine);
    none(all);
    expect([look.s, owed(look.s)]).toEqual([before, { device: defaults(), tried: wanted, id: null }]);
    other.unplug();
    mine.comeBack();
    await recover(await back(all, "BLE"));
    expect([Q, W, E].map((id) => code(other, id))).toEqual([0x14, 0x90, 0x91]);
  });
  it("stays plugged in, and the first one is found on its cable once it is the only one there", async () => {
    const all = await cutOff();
    all.other.plug();
    await looked(all.other, all.mine);
    all.other.log = [];
    all.mine.plug();
    await pause(200);
    // Which interfaces belong together, nobody can tell
    none(all);
    expect([all.cable.snapshot().crowded, all.other.log]).toEqual([true, []]);
    all.other.unplug();
    await all.recover(await back(all, "USB + BLE"));
    expect(all.cable.snapshot().crowded).toBe(false);
    expect(all.other.log.some((r) => r[0] === 0x05)).toBe(false);
  });
  it("is not used by a page that was loaded again either", async () => {
    const all = await cutOff();
    all.other.plugged = true;
    await Promise.all([all.cable.disconnect(), all.air.disconnect()]);
    const next = all.visit();
    // The way it had last, then the search
    await next.t.connect(false).catch((e: unknown) => expect(e).toBeInstanceOf(OtherKeyboard));
    next.t.expect();
    await looked(all.other, all.mine);
    await pause();
    none(next);
    all.mine.comeBack();
    await all.recover(await back(next, "BLE"));
  });
  it("is not told from the first one while both are on a cable", async () => {
    const all = await cutOff();
    await Promise.all([all.cable.disconnect(), all.air.disconnect()]);
    all.other.plugged = all.mine.plugged = true;
    const next = new WebOmnisTransport({ hid: desk(all.other, all.mine) }, options);
    next.owed = () => owed(all.look.s);
    await expect(next.connect(false)).rejects.toThrow("自動では見分けられません");
    all.other.unplug();
    expect(await next.connect(false)).toBe(true);
    await all.recover(next);
  });
  it("is not used when it is chosen, until someone says that it will do", async () => {
    const all = await cutOff();
    const { cable, other, mine, look } = all;
    other.plugged = true;
    // Away, the first one is not in the list
    mine.chooser = "cancel";
    const chosen = await refused(cable.connect());
    none(all);
    expect(owed(look.s)?.tried).toEqual(wanted);
    expect((await other.hid.getDevices()).some((p) => p.opened)).toBe(false);
    expect(await cable.connect(true, false, chosen)).toBe(true);
    expect((await cable.read()).layers[0][W].tap).toBe("Kana");
  });
  // Both are there, the other one first in every list, and the first one was
  // changed elsewhere meanwhile, so neither is known. That one is chosen.
  const changed = change((s) => (s.layers[0][3].tap = "Y"));
  async function both(where: string, first = where === "both on a cable") {
    const all = await cutOff();
    const { mine, other, look } = all;
    // (One page at a time)
    await Promise.all([all.cable.disconnect(), all.air.disconnect()]);
    const combo = mine.combos[0];
    mine.load(changed);
    mine.combos[0] = combo;
    if (first) mine.plugged = true;
    else mine.paired = true;
    other.plugged = true;
    other.chooser = "cancel";
    const hid = desk(other, mine);
    const next = new WebOmnisTransport({ hid }, options);
    next.owed = () => owed(look.s);
    return { ...all, hid, next };
  }
  const closed = async (hid: HidApi) => expect((await hid.getDevices()).some((p) => p.opened)).toBe(false);
  describe.each(["the chosen one on the air", "both on a cable"])("with both there, %s (round 4)", (where) => {
    it("uses the one that was chosen, and says nothing to the other one", async () => {
      const { mine, other, hid, next, look, recover } = await both(where);
      const chosen = await refused(next.connect());
      await closed(hid);
      other.log = [];
      const ask = vi.spyOn(hid, "requestDevice");
      expect(await next.connect(true, false, chosen)).toBe(true);
      expect(link(next)).toBe(where === "both on a cable" ? "USB + BLE" : "BLE");
      expect((await next.read()).layers[0][3].tap).toBe("Y");
      expect(ask).not.toHaveBeenCalled();
      // What is left goes there, and F + J is back
      expect(owed(look.s)?.tried).toEqual(wanted);
      await recover(next);
      expect(code(mine, 3)).toBe(0x1c);
      expect([other.log, [Q, W, E, F].map((id) => code(other, id))]).toEqual([[], [0x14, 0x90, 0x91, 0x09]]);
    });
    it("uses none when the chosen one is gone by then, and keeps what is left", async () => {
      const { mine, other, hid, next, look } = await both(where);
      const chosen = await refused(next.connect());
      const before = look.s;
      if (where === "both on a cable") mine.unplug();
      else mine.walkOff();
      other.log = [];
      await expect(next.connect(true, false, chosen)).rejects.toThrow("選んだ Omnis につなげませんでした");
      await closed(hid);
      expect([link(next), other.log, look.s, owed(look.s)]).toEqual(["未接続", [], before, { device: defaults(), tried: wanted, id: null }]);
    });
    it("uses none when the chosen one goes away while it is read", async () => {
      const { mine, other, hid, next, look } = await both(where);
      const chosen = await refused(next.connect());
      other.log = [];
      mine.fault = (r) => {
        if (r[0] !== 0x12) return undefined;
        queueMicrotask(() => (where === "both on a cable" ? mine.unplug() : mine.walkOff()));
        return "lost";
      };
      await expect(next.connect(true, false, chosen)).rejects.toThrow("選んだ Omnis につなげませんでした");
      await closed(hid);
      expect([link(next), other.log, owed(look.s)?.tried]).toEqual(["未接続", [], wanted]);
    });
  });
  it("asks about the one that was chosen, also when it does not open and the other one does (round 4)", async () => {
    const { mine, other, hid, next } = await both("both on a cable");
    mine.fault = () => "lost";
    await expect(next.connect()).rejects.not.toBeInstanceOf(OtherKeyboard);
    await closed(hid);
    expect(code(other, F)).toBe(0x09);
  });
  it("completes a chosen one that came with one interface only when there is no doubt (round 4)", async () => {
    const { mine, other, hid, next } = await both("both on a cable");
    const { requestDevice } = hid;
    hid.requestDevice = async (o) => (await requestDevice(o)).slice(0, 1);
    await expect(next.connect()).rejects.toThrow("2 台以上");
    other.unplug();
    const chosen = await refused(next.connect());
    expect(await next.connect(true, false, chosen)).toBe(true);
    expect((await next.read()).layers[0][3].tap).toBe("Y");
    expect(code(mine, 3)).toBe(0x1c);
  });
  it("does not guess which one is meant when the browser shows no list any more (round 4)", async () => {
    const { other, hid, next } = await both("the chosen one on the air");
    hid.requestDevice = async () => {
      throw new DOMException("Must be handling a user gesture to show a permission request.", "SecurityError");
    };
    await expect(next.connect()).rejects.toThrow("2 台以上");
    await closed(hid);
    // With only one there, it is that one
    other.unplug();
    expect(await next.connect(true, false, await refused(next.connect()))).toBe(true);
    expect((await next.read()).layers[0][3].tap).toBe("Y");
  });
  it("counts as one when all it holds is as before, but for what the write was at", async () => {
    // (F or X, with F + J or without: whoever comes back may hold either)
    const all = await cutOff(change((s) => (s.combos[0] = null), wanted));
    all.other.plug();
    await back(all, "USB + BLE");
  });
  it("is told apart after the first one was read, too: nothing is on its way there then", async () => {
    // The same, but for F + J, which the first one is known to be without
    const all = await cutOff(defaults());
    all.mine.comeBack();
    all.look.s = await attach(await back(all, "BLE"), all.look.s);
    all.mine.walkOff();
    all.look.s = sync(all.look.s, { type: "detach" });
    all.other.plug();
    await looked(all.other, all.mine);
    none(all);
    all.mine.comeBack();
    await all.recover(await back(all, "BLE"));
  });
});
it("one more keyboard over Web Bluetooth is let go of while a write is cut off, and not asked again (round 2, Major 1)", async () => {
  const mine = Object.assign(new FakeKeyboard(), { plugged: false, permitted: true });
  const other = Object.assign(new FakeKeyboard(theirs), { plugged: false, paired: true, permitted: true });
  mine.info.id = other.info.id = null;
  const bluetooth: BluetoothApi = { ...mine.bluetooth, getDevices: async () => [...(await other.bluetooth.getDevices!()), ...(await mine.bluetooth.getDevices!())] };
  const t = new WebBluetoothTransport(bluetooth, options);
  t.owed = () => ({ device: defaults(), tried: null, id: null });
  const connected = async () => (await Promise.all([mine, other].map((b) => b.bluetooth.getDevices!()))).map(([d]) => d.gatt!.connected);
  await expect(t.connect(false)).rejects.toBeInstanceOf(OtherKeyboard);
  t.expect();
  await pause(150);
  expect(mine.tries).toBeGreaterThan(2);
  expect([link(t), await connected(), other.tries]).toEqual(["未接続", [false, false], 1]);
  mine.comeBack();
  await until(t, "BLE");
  expect(await connected()).toEqual([true, false]);
});

describe("two keyboards over Web Bluetooth while a write is cut off (round 4)", () => {
  // Neither is the one that is waited for. `mine` is chosen, the other one is
  // the first that the browser knows.
  const open = async () => {
    const mine = Object.assign(new FakeKeyboard(change((s) => (s.layers[0][3].tap = "Y"))), { plugged: false, paired: true, permitted: true });
    const other = Object.assign(new FakeKeyboard(theirs), { plugged: false, paired: true, permitted: true });
    mine.info.id = other.info.id = null;
    const bluetooth: BluetoothApi = {
      getDevices: async () => (await Promise.all([other, mine].map((b) => b.bluetooth.getDevices!()))).flat(),
      requestDevice: (o) => mine.bluetooth.requestDevice(o),
    };
    const t = new WebBluetoothTransport(bluetooth, options);
    const left = { device: defaults(), tried: null, id: null };
    t.owed = () => left;
    const connected = async () => (await bluetooth.getDevices!()).map((d) => d.gatt!.connected);
    return { mine, other, bluetooth, t, connected };
  };
  it("uses the one that was chosen, and does not even connect the other one", async () => {
    const { other, t, connected } = await open();
    const chosen = await refused(t.connect());
    expect(await connected()).toEqual([false, false]);
    const { tries } = other;
    other.log = [];
    expect(await t.connect(true, false, chosen)).toBe(true);
    expect([(await t.read()).layers[0][3].tap, await connected(), other.tries, other.log]).toEqual(["Y", [false, true], tries, []]);
  });
  it("uses none when the chosen one is out of reach by then", async () => {
    const { mine, other, t, connected } = await open();
    const chosen = await refused(t.connect());
    mine.walkOff();
    const { tries } = other;
    await expect(t.connect(true, false, chosen)).rejects.toThrow("選んだ Omnis につなげませんでした");
    expect([link(t), await connected(), other.tries]).toEqual(["未接続", [false, false], tries]);
  });
  it("does not ask about the other one when the chosen one is out of reach from the start", async () => {
    const { mine, t, connected } = await open();
    mine.walkOff();
    await expect(t.connect()).rejects.toThrow("選んだ Omnis につなげませんでした");
    expect([link(t), await connected()]).toEqual(["未接続", [false, false]]);
  });
});

describe("the same keyboard on another way (Blocker 1, Minor 3)", () => {
  // Writes as the screen does it: for the connection it was read on
  const send = async (s: SyncState, t: WebOmnisTransport, session: number) => {
    while (s.writing) s = sync(s, await runWrite(s.writing, (x, reread) => t.write(x, reread, session)));
    return s;
  };
  it("takes what is left of the changes along, onto what it holds by then", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true });
    const t = new WebOmnisTransport({ hid: board.hid }, options);
    await t.connect();
    let state = await attach(t);
    const { session } = t.snapshot();
    board.delayMs = 3;
    for (const [id, tap] of [[Q, "X"], [W, "Y"], [E, "Z"]] as const) state = sync(state, { type: "edit", draft: change((s) => (s.layers[0][id].tap = tap), state.draft) });
    const going = send(state, t, session);
    board.plug();
    state = await going;
    await until(t, "USB + BLE");
    // The first one was written on the way it was made for, the next one is held
    expect([code(board, Q), code(board, W), code(board, E)]).toEqual([0x1b, 0x1a, 0x08]);
    state = await attach(t, sync(state, { type: "detach" }));
    expect(pending(state).map(unitKey)).toEqual(["key:0:1", "key:0:2"]);
    state = await send(sync(state, { type: "commit" }), t, t.snapshot().session);
    expect([pending(state), code(board, Q), code(board, W), code(board, E)]).toEqual([[], 0x1b, 0x1c, 0x1d]);
  });
  it("is known after a write that was cut off, too: both ways tell the same", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true });
    const t = new WebOmnisTransport({ hid: board.hid }, options);
    await t.connect();
    board.fault = (r) => (r[0] === 0x05 ? "lost" : undefined);
    // F is one of the keys of a combo, which is out for the moment
    await expect(t.write(change((s) => (s.layers[0][13].tap = "X")))).rejects.toThrow("時間切れ");
    board.fault = null;
    board.plug();
    await until(t, "USB + BLE");
    expect((await t.read()).combos[0]).toBeNull();
  });
  it("moves from Web Bluetooth to the cable, and back when it comes out", async () => {
    // Without WebHID over the air, there is only this way back
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, hidden: true });
    const { cable, air } = page(board);
    await air.connect();
    await air.write(change((s) => (s.layers[0][Q].tap = "X")));
    board.plug();
    await until(cable, "USB + BLE");
    expect(link(air)).toBe("未接続");
    expect((await cable.read()).layers[0][Q].tap).toBe("X");
    await pause(80);
    expect(link(air)).toBe("未接続");
    board.unplug();
    await until(air, "BLE");
    expect(link(cable)).toBe("未接続");
    board.plug();
    await until(cable, "USB + BLE");
    // Let go of on both ways, nothing comes back
    await Promise.all([cable.disconnect(), air.disconnect()]);
    board.unplug();
    board.plug();
    await pause();
    expect([link(cable), link(air)]).toEqual(["未接続", "未接続"]);
  });
  it("is found on the cable that was in already when Web Bluetooth was chosen", async () => {
    const board = Object.assign(new FakeKeyboard(), { paired: true, hidden: true, permitted: true });
    const { cable, air } = page(board);
    expect(await air.connect()).toBe(true);
    await until(cable, "USB + BLE");
    expect(link(air)).toBe("未接続");
  });
  it("is not on a cable because WebHID has it: over the air it does not count as one", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, permitted: true });
    const { cable, air } = page(board);
    await air.connect();
    const ask = vi.spyOn(board.hid, "requestDevice");
    await expect(cable.connect(true, true)).rejects.toThrow("無線でつながっている Omnis が選ばれました");
    // The list was shown, since none of those known was on a cable
    expect(ask).toHaveBeenCalledTimes(1);
    expect([link(cable), link(air)]).toEqual(["未接続", "BLE"]);
    await air.write(change((s) => (s.layers[0][Q].tap = "X")));
    board.chooser = "cancel";
    expect(await cable.connect(true, true)).toBe(false);
    expect([link(cable), link(air)]).toEqual(["未接続", "BLE"]);
    // Nothing of it stays open besides the one in use
    expect((await board.hid.getDevices()).some((p) => p.opened)).toBe(false);
  });
});

describe("letting go of a keyboard on Web Bluetooth (Major 2)", () => {
  const gatt = async (board: FakeKeyboard) => (await board.bluetooth.getDevices!())[0].gatt!;
  const open = async (more: Partial<FakeKeyboard> = {}) => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, ...more });
    const t = new WebBluetoothTransport(board.bluetooth, options);
    expect(await t.connect()).toBe(true);
    return { board, t };
  };
  it("does not connect it again while it is in reach", async () => {
    const { board, t } = await open();
    const { tries } = board;
    await t.disconnect();
    expect((await gatt(board)).connected).toBe(false);
    await pause();
    expect([(await gatt(board)).connected, board.tries, link(t)]).toEqual([false, tries, "未接続"]);
    // Until someone asks for it
    expect(await t.connect()).toBe(true);
  });
  it.each(["none", "waits", "deaf"] as const)("ends a search that is on its way (%s)", async (patience) => {
    const { board, t } = await open({ patience });
    board.walkOff();
    await pause(30);
    expect(board.tries).toBeGreaterThan(1);
    await t.disconnect();
    const { tries } = board;
    board.comeBack();
    await pause(150);
    // One that ended well after all is closed at once
    expect([(await gatt(board)).connected, board.tries, link(t)]).toEqual([false, tries, "未接続"]);
  });
  it("ends a connection that is being made", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, delayMs: 5 });
    const t = new WebBluetoothTransport(board.bluetooth, options);
    const joined = t.connect().catch(() => false);
    await pause(30);
    await t.disconnect();
    expect(await joined).toBe(false);
    await pause();
    expect([(await gatt(board)).connected, link(t)]).toEqual([false, "未接続"]);
  });
  // An answer of the browser that is there, and does not get through until `open`
  function gate() {
    let open = () => {};
    const promise = new Promise<void>((done) => (open = done));
    const held = { count: 0 };
    const through = async <T,>(answer: T) => (held.count++, await promise, answer);
    return { held, through, open };
  }
  it("ends a search whose list of keyboards comes late (round 2, Major 2)", async () => {
    // Out of reach when the page was loaded, and back while it is looked for
    const board = Object.assign(new FakeKeyboard(), { plugged: false, permitted: true });
    const { held, through, open } = gate();
    const server = await gatt(board);
    const getDevices = board.bluetooth.getDevices!;
    // Only the question that follows the connection
    const t = new WebBluetoothTransport({ ...board.bluetooth, getDevices: async () => (server.connected ? through(await getDevices()) : getDevices()) }, options);
    t.expect();
    await pause(30);
    board.comeBack();
    await vi.waitFor(() => expect(held.count).toBeGreaterThan(0));
    expect(server.connected).toBe(true);
    const { tries } = board;
    await t.disconnect();
    expect(server.connected).toBe(false);
    open();
    await pause(150);
    expect([server.connected, board.tries, link(t)]).toEqual([false, tries, "未接続"]);
    // Until someone asks for it
    expect(await t.connect()).toBe(true);
  });
  it.each(["getDevices", "requestDevice", "connect", "getPrimaryService", "getCharacteristic", "startNotifications"] as const)("connects and hears nothing when %s comes late (round 2, Major 2)", async (step) => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, permitted: true });
    const server = await gatt(board);
    board.permitted = step !== "requestDevice";
    const { held, through, open } = gate();
    const own = { ...board.bluetooth, connect: server.connect, getPrimaryService: server.getPrimaryService };
    let listening = 0;
    const bluetooth: BluetoothApi = {
      getDevices: async () => (step === "getDevices" ? through(await own.getDevices!()) : own.getDevices!()),
      requestDevice: async (options) => (step === "requestDevice" ? through(await own.requestDevice(options)) : own.requestDevice(options)),
    };
    server.connect = async () => (step === "connect" ? through(await own.connect()) : own.connect());
    server.getPrimaryService = async (uuid) => {
      const service = await own.getPrimaryService(uuid);
      const wrapped = {
        async getCharacteristic(id: string) {
          const c = await service.getCharacteristic(id);
          const spied: GattCharacteristic = {
            get value() {
              return c.value;
            },
            writeValueWithResponse: (d) => c.writeValueWithResponse(d),
            startNotifications: async () => (step === "startNotifications" ? through(await c.startNotifications()) : c.startNotifications()),
            addEventListener: (type, cb) => (listening++, c.addEventListener(type, cb)),
            removeEventListener: (type, cb) => (listening--, c.removeEventListener(type, cb)),
          };
          return step === "getCharacteristic" ? through(spied) : spied;
        },
      };
      return step === "getPrimaryService" ? through(wrapped) : wrapped;
    };
    const t = new WebBluetoothTransport(bluetooth, options);
    const joined = t.connect().catch(() => false);
    await vi.waitFor(() => expect(held.count).toBeGreaterThan(0));
    await t.disconnect();
    const { tries } = board;
    expect(server.connected).toBe(false);
    open();
    expect(await joined).toBe(false);
    await pause(120);
    expect([server.connected, board.tries, link(t)]).toEqual([false, tries, "未接続"]);
    expect(listening).toBe(0);
  });
  it("leaves the next connection alone when something of the last one comes late (round 2, Major 2)", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, permitted: true });
    const server = await gatt(board);
    const { getPrimaryService } = server;
    const { held, through, open } = gate();
    server.getPrimaryService = async (uuid) => (held.count ? getPrimaryService(uuid) : through(await getPrimaryService(uuid)));
    const t = new WebBluetoothTransport(board.bluetooth, options);
    const first = t.connect().catch(() => false);
    await vi.waitFor(() => expect(held.count).toBe(1));
    await t.disconnect();
    const second = t.connect();
    await pause(20);
    open();
    expect([await first, await second]).toEqual([false, true]);
    await pause();
    expect([server.connected, link(t)]).toEqual([true, "BLE"]);
    await t.write(change((s) => (s.layers[0][Q].tap = "X")));
    expect(code(board, Q)).toBe(0x1b);
  });
  it("can be connected again at once, also when an old attempt ends late", async () => {
    const { board, t } = await open({ patience: "deaf" });
    board.walkOff();
    await pause(20);
    await t.disconnect();
    const joined = t.connect();
    await pause(5);
    board.comeBack();
    expect(await joined).toBe(true);
    await pause();
    expect([(await gatt(board)).connected, link(t)]).toEqual([true, "BLE"]);
  });
});

describe("a page that was loaded again out of reach (Major 3)", () => {
  // Chosen on an earlier visit, and away
  const away = (patience: FakeKeyboard["patience"]) => Object.assign(new FakeKeyboard(), { plugged: false, permitted: true, patience });
  it.each(["none", "waits"] as const)("looks for the keyboard until it is back (%s)", async (patience) => {
    const board = away(patience);
    const t = new WebBluetoothTransport(board.bluetooth, options);
    expect(await t.connect(false)).toBe(false);
    expect(t.returns).toBe(true);
    t.expect();
    await pause(200);
    expect(board.tries).toBeGreaterThan(2);
    expect(link(t)).toBe("未接続");
    board.comeBack();
    await until(t, "BLE");
    // Found: nobody looks any more
    const { tries } = board;
    await pause(120);
    expect(board.tries).toBe(tries);
    // And again when it goes away, as on the first visit
    board.walkOff();
    await pause(30);
    board.comeBack();
    await until(t, "BLE");
  });
  it("goes on looking when what it found did not answer", async () => {
    const board = away("none");
    const t = new WebBluetoothTransport(board.bluetooth, { ...options, timeoutMs: 20 });
    await t.connect(false);
    t.expect();
    board.fault = () => "drop";
    board.comeBack();
    await pause(100);
    expect(link(t)).toBe("未接続");
    board.fault = null;
    await until(t, "BLE");
  });
  it("stops when it is let go of", async () => {
    const board = away("none");
    const t = new WebBluetoothTransport(board.bluetooth, options);
    t.expect();
    await pause(40);
    expect(board.tries).toBeGreaterThan(1);
    await t.disconnect();
    const { tries } = board;
    board.comeBack();
    await pause(150);
    expect([board.tries, link(t)]).toEqual([tries, "未接続"]);
  });
  it("knows when a browser cannot find it without the list", async () => {
    const board = away("none");
    const { requestDevice } = board.bluetooth;
    const t = new WebBluetoothTransport({ requestDevice }, options);
    expect(await t.connect(false)).toBe(false);
    expect(t.returns).toBe(false);
    t.expect();
    board.comeBack();
    await pause();
    expect(link(t)).toBe("未接続");
    // Chosen once in this visit, it is
    expect(await t.connect()).toBe(true);
    board.walkOff();
    expect(t.returns).toBe(true);
    board.comeBack();
    await until(t, "BLE");
  });
});

describe("what is pressed while it is being connected (Minor 5)", () => {
  it("is on screen from the start", async () => {
    const board = new FakeKeyboard();
    board.delayMs = 10;
    // Pressed as soon as it is told to report, with its answer still to come
    board.fault = (r) => {
      if (r[0] === services.watch) queueMicrotask(() => board.press(34));
      return undefined;
    };
    const t = new WebOmnisTransport({ hid: board.hid }, options);
    expect(await t.connect()).toBe(true);
    expect(t.live()).toEqual({ layer: 1, down: [34] });
    board.release(34);
    await vi.waitFor(() => expect(t.live()).toEqual({ layer: 0, down: [] }));
  });
  it("is that of the keyboard in use, and not of one that was only looked at", async () => {
    const { mine, other, hid } = two();
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect();
    mine.press(38);
    await vi.waitFor(() => expect(t.live().layer).toBe(2));
    other.fault = (r) => {
      if (r[0] === 0xfe) other.press(34);
      return undefined;
    };
    other.plug();
    await looked(other, mine);
    expect(t.live()).toEqual({ layer: 2, down: [38] });
  });
});

describe("a report that fails after it was given up on (Minor 6)", () => {
  // An interface whose reports end when the test says so
  function slow() {
    const sent: { data: Uint8Array; fail(): void; done(): void }[] = [];
    const listeners = new Set<Parameters<HidPort["addEventListener"]>[1]>();
    const port: HidPort = {
      productName: "Omnis", vendorId: 0, productId: 0, opened: true, collections: [VIAL],
      open: async () => {},
      close: async () => {},
      sendReport: (_, data) => new Promise<void>((done, fail) => sent.push({ data: data.slice(), done, fail: () => fail(Error("GATT operation failed.")) })),
      addEventListener: (_, cb) => void listeners.add(cb),
      removeEventListener: (_, cb) => void listeners.delete(cb),
    };
    const answer = (...bytes: number[]) => {
      const data = new Uint8Array(REPORT);
      data.set(bytes);
      listeners.forEach((cb) => cb({ data: new DataView(data.buffer) }));
    };
    return { port, sent, answer };
  }
  it.each(["fail", "done"] as const)("does not take the answer from the next one (%s)", async (end) => {
    const { port, sent, answer } = slow();
    const talk = new Talk(port, VIAL, vialMarker, 200);
    await talk.open();
    await expect(talk.ask([0x05, 1])).rejects.toThrow("時間切れ");
    const next = talk.ask([0x12, 7]);
    // The question between them is out when the first report ends at last
    expect(sent).toHaveLength(2);
    sent[0][end]();
    await pause(5);
    answer(...sent[1].data);
    await pause(5);
    expect(sent).toHaveLength(3);
    answer(0x12, 7, 42);
    expect([...(await next).subarray(0, 3)]).toEqual([0x12, 7, 42]);
  });
  it("leaves the next write over Web Bluetooth alone, which puts everything right", async () => {
    const board = Object.assign(new FakeKeyboard(), { plugged: false, paired: true });
    const t = new WebBluetoothTransport(board.bluetooth, options);
    await t.connect();
    const want = change((s) => (s.layers[0][Q].tap = "X"));
    // Given up on after 150 ms, and it fails while the next one is waiting
    board.stallMs = 220;
    await expect(t.write(want)).rejects.toThrow("時間切れ");
    await t.write(want, true);
    expect([link(t), code(board, Q)]).toEqual(["BLE", 0x1b]);
  });
  it("still ends the one it belongs to", async () => {
    const { port, sent } = slow();
    const talk = new Talk(port, VIAL, vialMarker, 1000);
    await talk.open();
    const only = talk.ask([0x05, 1]);
    sent[0].fail();
    await expect(only).rejects.toThrow("接続が切れました");
  });
});

// Two keyboards that hold the same, to the last byte, with the same firmware and
// the same Bluetooth destinations. Only their numbers differ.
const [A, B] = ["00000000000000a1", "00000000000000b2"];
describe.each(["WebHID", "Web Bluetooth"])("two keyboards that are alike in all but their number (%s)", (way) => {
  const F = 13;
  const wanted = change((s) => (s.layers[0][F].tap = "X"));
  const closed = async (...boards: FakeKeyboard[]) => {
    for (const b of boards) expect((await b.hid.getDevices()).some((p) => p.opened)).toBe(false);
  };
  // Opened, asked who it is, and let go of
  const met = async (board: FakeKeyboard) => {
    await vi.waitFor(async () => {
      expect(board.opens).toBeGreaterThan(0);
      await closed(board);
    });
    await pause(80);
  };
  const open = async (ids: [string | null, string | null] = [A, B]) => {
    const all = two(defaults(), ids);
    const look = { s: initialSync(defaults()) };
    const both = page(all.mine, all.hid);
    both.cable.owed = both.air.owed = () => owed(look.s);
    const t = way === "WebHID" ? both.cable : both.air;
    expect(await t.connect()).toBe(true);
    look.s = await attach(t);
    await pause(80);
    return { ...all, ...both, t, look };
  };
  const cutOff = async (ids?: [string | null, string | null]) => {
    const all = await open(ids);
    const { mine, look, t } = all;
    mine.fault = (r) => {
      if (r[0] !== 0x05) return undefined;
      setTimeout(() => mine.walkOff());
      return "lost";
    };
    look.s = sync(look.s, { type: "edit", draft: wanted });
    look.s = sync(look.s, await runWrite(look.s.writing!, (s, reread) => t.write(s, reread)));
    look.s = sync(look.s, { type: "detach" });
    mine.fault = null;
    expect(owed(look.s)).toEqual({ device: defaults(), tried: wanted, id: (ids ?? [A])[0] });
    return all;
  };
  const connected = ({ cable, air }: { cable: WebOmnisTransport; air: WebOmnisTransport }) => vi.waitFor(() => {
    const t = [cable, air].find((x) => link(x) !== "未接続");
    expect(t).toBeDefined();
    return t!;
  }, { timeout: 3000 });
  const written = (board: FakeKeyboard) => board.log.some((r) => [0x05, 0x0f].includes(r[0]) || (r[0] === 0xfe && [0x0b, 0x0d].includes(r[1]) && ![1, 3].includes(r[2])));

  it("stays with the one on screen when the other one is plugged in, and writes to that one", async () => {
    const { mine, other, cable, t } = await open();
    const { session } = t.snapshot();
    expect(t.snapshot().device.id).toBe(A);
    other.plug();
    await met(other);
    expect([link(t), t.snapshot().session, way === "WebHID" ? "" : link(cable)]).toEqual(["BLE", session, way === "WebHID" ? "" : "未接続"]);
    await t.write(wanted);
    expect([code(mine, F), code(other, F), written(other)]).toEqual([0x1b, 0x09, false]);
    // It does not take the place of the first one when that goes away, either
    mine.walkOff();
    await pause(150);
    expect([link(t), link(cable)]).toEqual(["未接続", "未接続"]);
    // Nor when it is plugged in only then
    other.unplug();
    other.opens = 0;
    other.plug();
    await met(other);
    expect([link(t), link(cable)]).toEqual(["未接続", "未接続"]);
    // Asked for, it does
    expect(await cable.connect()).toBe(true);
    expect([link(cable), cable.snapshot().device.id]).toEqual(["USB + BLE", B]);
  });
  it("moves to its own cable, also when what it holds was changed elsewhere meanwhile", async () => {
    const { mine, other, cable, t } = await open();
    mine.load(theirs);
    // The other one holds what is on screen, and is there first
    other.plug();
    await met(other);
    expect(link(t)).toBe("BLE");
    other.unplug();
    mine.plug();
    await until(cable, "USB + BLE");
    expect([cable.snapshot().device.id, (await cable.read()).layers[0][W].tap]).toEqual([A, "Kana"]);
    expect(written(other)).toBe(false);
  });
  it("is used among two on a cable when it is chosen from the list, whichever comes first", async () => {
    const { mine, other, t } = await open();
    mine.plugged = other.plugged = true;
    other.chooser = "cancel";
    const cable = new WebOmnisTransport({ hid: desk(other, mine) }, options);
    const next = way === "WebHID" ? cable : t;
    if (way === "WebHID") {
      // On the air first, with no cable in yet
      mine.plugged = other.plugged = false;
      await next.connect();
      mine.plugged = other.plugged = true;
    } else cable.pairWith(next as WebBluetoothTransport);
    expect(await cable.connect(true, true)).toBe(true);
    expect([link(cable), cable.snapshot().device.id]).toEqual(["USB + BLE", A]);
  });
  it("is known on its cable while what it says of itself changes", async () => {
    const { mine, cable } = await open();
    // Another destination every time it is asked
    mine.fault = (r) => {
      if (r[0] === (services.info | 0x80)) mine.info = { ...mine.info, profile: (mine.info.profile + 1) % 3 };
      return undefined;
    };
    mine.plug();
    await until(cable, "USB + BLE");
    expect(cable.snapshot().device.id).toBe(A);
  });
  it("gives nothing of a write that was cut off to the other one, plugged in or chosen", async () => {
    const all = await cutOff();
    const { mine, other, cable, look, air } = all;
    const before = look.s;
    other.plug();
    await met(other);
    expect([link(cable), link(air)]).toEqual(["未接続", "未接続"]);
    mine.chooser = "cancel";
    const chosen = await refused(cable.connect());
    expect([chosen.certain, chosen.message]).toEqual([true, expect.stringContaining("別の Omnis")]);
    await closed(other);
    expect([link(cable), link(air), look.s, written(other)]).toEqual(["未接続", "未接続", before, false]);
    // Back again, changed elsewhere meanwhile: it is the one all the same
    const combo = mine.combos[0];
    mine.load(change((s) => (s.layers[0][3].tap = "Y")));
    mine.combos[0] = combo;
    mine.comeBack();
    const t = await connected(all);
    expect(t.snapshot().device.id).toBe(A);
    look.s = await attach(t, look.s);
    // Nothing is written before the person says so
    expect([look.s.held, look.s.writing, pending(look.s).map(unitKey)]).toEqual([true, null, [`key:0:${F}`, "combo:0"]]);
    look.s = sync(look.s, { type: "commit" });
    while (look.s.writing) look.s = sync(look.s, await runWrite(look.s.writing, (s, reread) => t.write(s, reread)));
    expect([pending(look.s), owed(look.s), code(mine, F), code(mine, 3), mine.combos[0].slice(0, 2)]).toEqual([[], null, 0x1b, 0x1c, [0x1b, 0x0d]]);
    expect([written(other), code(other, F)]).toEqual([false, 0x09]);
  });
  it.each([["neither has a number", [null, null]], ["only the first one has", [A, null]], ["only the other one has", [null, B]]] as const)("goes by what they hold when %s, as before", async (_, ids) => {
    // Held apart by nothing: this is what the number is for
    const all = await cutOff([...ids]);
    all.other.plug();
    expect((await connected(all)).snapshot().device.id).toBe(ids[1]);
    // And one that holds something else is another one
    const next = await cutOff([...ids]);
    next.other.load(theirs);
    next.other.plug();
    await looked(next.other, next.mine);
    expect([link(next.cable), link(next.air)]).toEqual(["未接続", "未接続"]);
  });
});

describe("the one that was chosen, and no other one (PR #26 review, last round, Minor)", () => {
  // The chosen one is on the air over Web Bluetooth. The other one is on a cable,
  // and this page may use it.
  it.each([["older firmware", [null, null]], ["numbers", [A, B]]] as const)("opens nothing else once the person has answered (%s)", async (_, ids) => {
    const { mine, other, hid } = two(theirs, [...ids]);
    const { cable, air } = page(mine, hid);
    mine.load(change((s) => (s.layers[0][3].tap = "Y")));
    cable.owed = air.owed = () => ({ device: defaults(), tried: null, id: ids[0] && "00000000000000c3" });
    const chosen = await refused(air.connect());
    expect(chosen.certain).toBe(ids[0] !== null);
    other.plug();
    await pause(150);
    other.opens = 0;
    other.log = [];
    expect(await air.connect(true, false, chosen)).toBe(true);
    await pause(150);
    expect([link(air), link(cable), other.opens, other.log]).toEqual(["BLE", "未接続", 0, []]);
    expect((await air.read()).layers[0][3].tap).toBe("Y");
  });
  it("asks nobody whether it is the one in use, which another one is", async () => {
    // (Without numbers both of them would be read for that)
    const { mine, other, hid } = two(theirs);
    mine.chooser = "cancel";
    mine.permitted = true;
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect(false);
    t.owed = () => ({ device: defaults(), tried: null, id: null });
    other.plugged = true;
    const chosen = await refused(t.connect(true, true));
    Object.assign(mine, { opens: 0, log: [] });
    expect(await t.connect(true, true, chosen)).toBe(true);
    expect([link(t), (await t.read()).layers[0][W].tap, mine.opens, mine.log]).toEqual(["USB + BLE", "Kana", 0, []]);
  });
});

it("starts the new firmware on the keyboard it was for, and puts no settings on another one", async () => {
  const mine = new FakeKeyboard(theirs);
  const other = Object.assign(new FakeKeyboard(), { plugged: false, permitted: true });
  mine.info.id = A;
  other.info.id = B;
  const files = { version: "0.9.1", left: new Uint8Array(3000).fill(1), right: new Uint8Array(500).fill(2) };
  const t = new WebOmnisTransport({ hid: desk(other, mine), usb: mine.usb }, { ...options, files, restartMs: 3000 });
  // The other one is plugged in the moment the first one restarts, and taken out
  // again when both are there: until then neither is opened
  const { plug, unplug } = mine;
  mine.unplug = () => {
    unplug.call(mine);
    other.plug();
  };
  mine.plug = () => {
    plug.call(mine);
    setTimeout(() => {
      expect(t.snapshot()).toMatchObject({ crowded: true, device: { link: "未接続" } });
      other.unplug();
    }, 150);
  };
  await t.connect();
  expect(await t.prepare()).toBe(true);
  for (let i = 0; i < 100 && !["done", "rollback"].includes(t.snapshot().update.stage); i++) await t.advance();
  expect(t.snapshot()).toMatchObject({ update: { stage: "done", restored: true }, device: { id: A } });
  expect([code(mine, W), code(other, W), other.log.some((r) => r[0] === 0x05)]).toEqual([0x90, 0x1a, false]);
});
