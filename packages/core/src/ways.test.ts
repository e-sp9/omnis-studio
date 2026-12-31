// The ways to a keyboard, and which one is in use (PR #26 review, round 1):
// two keyboards that look alike (Blocker 1), letting go and being looked for
// (Major 2 and 3), the cable while on the air (Minor 3), what is pressed before
// it is in use (Minor 5) and answers that fail late (Minor 6).
import { describe, expect, it, vi } from "vitest";
import { WebBluetoothTransport } from "./bluetooth";
import { REPORT, services } from "./custom";
import { WebOmnisTransport } from "./device";
import { desk, FakeKeyboard } from "./fake-keyboard";
import { Talk, VIAL, vialMarker, type HidPort } from "./hid";
import { defaults, type Settings } from "./settings";
import { initialSync, pending, runWrite, sync, type SyncState } from "./sync";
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
function two(settings = theirs) {
  const mine = Object.assign(new FakeKeyboard(), { plugged: false, paired: true, permitted: true });
  const other = Object.assign(new FakeKeyboard(settings), { plugged: false, permitted: true });
  return { mine, other, hid: desk(mine, other) };
}
// One page with both ways it has
function page(board: FakeKeyboard, hid = board.hid) {
  const cable = new WebOmnisTransport({ hid }, options);
  const air = new WebBluetoothTransport(board.bluetooth, options);
  cable.pairWith(air);
  return { cable, air };
}
const attach = async (t: OmnisTransport, s = initialSync(defaults())) => sync(s, { type: "attach", device: await t.read() });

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
    await pause(150);
    // It was looked at, and let go of again
    expect(other.log.length).toBeGreaterThan(0);
    expect((await other.hid.getDevices()).some((p) => p.opened)).toBe(false);
    expect([link(t), t.snapshot().session]).toEqual(["BLE", session]);
    if (way !== "WebHID") expect(link(cable)).toBe("未接続");
    await t.write(change((s) => (s.layers[0][Q].tap = "X")));
    expect([Q, W, E].map((id) => code(mine, id))).toEqual([0x1b, 0x1a, 0x08]);
    expect([Q, W, E].map((id) => code(other, id))).toEqual([0x14, 0x90, 0x91]);
  });
  it("does not take its place either when that one goes out of reach, which comes back", async () => {
    const { mine, other, cable, t } = await open();
    other.plug();
    await pause(150);
    mine.walkOff();
    await pause(150);
    expect([link(t), link(cable)]).toEqual(["未接続", "未接続"]);
    mine.comeBack();
    await vi.waitFor(() => expect([link(t), link(cable)]).toContain("BLE"));
    expect((await (link(t) === "BLE" ? t : cable).read()).layers[0][W].tap).toBe("W");
  });
  it("is told apart by what it says of itself, with the same settings", async () => {
    const { other, cable, t } = await open(defaults());
    other.info = { ...other.info, profile: 1, profiles: [1, 2, 0] };
    other.plug();
    await pause(150);
    expect([link(t), way === "WebHID" ? "" : link(cable)]).toEqual(["BLE", way === "WebHID" ? "" : "未接続"]);
  });
  it("is read and shown first when it is asked for, and nothing made for the first one reaches it", async () => {
    const { mine, other, cable, t } = await open();
    other.plug();
    await pause(150);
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
    await pause(150);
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
