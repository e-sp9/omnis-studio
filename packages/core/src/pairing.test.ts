// Two keyboards on a cable are four devices to WebHID, and it does not say which
// two of them are one keyboard (PR #32 review, round 1, Blocker). The number of
// one comes from its Omnis interface, and keys are written to its Vial interface:
// a wrong pair says that it is A and writes to B. So whatever order the browser
// lists them in, and whatever is missing from its list, B gets nothing.
import { describe, expect, it, vi } from "vitest";
import { tunnel, WebBluetoothTransport, type BluetoothApi } from "./bluetooth";
import { OtherKeyboard, WebOmnisTransport } from "./device";
import { desk, FakeKeyboard, listed, orders } from "./fake-keyboard";
import { Keyboard, OMNIS, sideMarker, Talk, VIAL, vialMarker, type HidApi, type HidFilter, type HidPort } from "./hid";
import { defaults, type Settings } from "./settings";
import type { OmnisTransport } from "./transport";
import { matrix } from "./vial";

const [A, B] = ["00000000000000a1", "00000000000000b2"];
const options = { timeoutMs: 150, retryMs: 10, reachMs: 60 };
const X: Settings = (() => {
  const s = defaults();
  s.layers[0][0].tap = "X";
  return s;
})();
const pause = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const link = (t: OmnisTransport) => t.snapshot().device.link;
const first = (b: FakeKeyboard) => b.keymap[0][matrix[0][0]][matrix[0][1]];
const wrote = (b: FakeKeyboard) => b.log.filter((r) => r[0] === 0x05).length;
// What is chosen in the list of the browser is A
const two = (more: Partial<FakeKeyboard> = {}) => {
  const [a, b] = [A, B].map((id) => {
    const board = Object.assign(new FakeKeyboard(), { permitted: true, ...more });
    board.info.id = id;
    return board;
  });
  b.chooser = "cancel";
  return { a, b };
};
// Places in the plain list: the Vial and the Omnis interface of A, then of B
const names = ["A.Vial", "A.Omnis", "B.Vial", "B.Omnis"];
const all = orders([0, 1, 2, 3]);
const cases = all.map((order) => [order.map((i) => names[i]).join(", "), order] as const);
// `order` for those on a cable. Anything over the air stays in front.
const inOrder = (hid: HidApi, order: readonly number[]) =>
  listed(hid, (list) => {
    const wired = list.filter((p) => p.collections.length === 1);
    return [...list.filter((p) => !wired.includes(p)), ...(wired.length === 4 ? order.map((i) => wired[i]) : wired)];
  });
// Wherever it got to, a change that is written on screen goes to A or nowhere
async function press(t: OmnisTransport) {
  if (link(t) !== "未接続") await t.write(X);
}
const untouched = (b: FakeKeyboard) => expect([wrote(b), first(b)]).toEqual([0, 0x14]);

it("covers every order there is", () => {
  expect(new Set(all.map(String)).size).toBe(24);
});

describe.each(cases)("two keyboards on a cable, listed as %s", (_, order) => {
  it("does not open either by itself when the page is loaded, and says why", async () => {
    const { a, b } = two();
    const t = new WebOmnisTransport({ hid: inOrder(desk(a, b), order) }, options);
    const e = await t.connect(false).catch((e: unknown) => e);
    await press(t);
    untouched(b);
    expect(String(e)).toContain("2 台以上");
    expect([link(t), a.opens, b.opens]).toEqual(["未接続", 0, 0]);
    // With only one of them left, there is no doubt
    b.unplug();
    expect(await t.connect(false)).toBe(true);
    await t.write(X);
    expect([t.snapshot().device.id, first(a)]).toEqual([A, 0x1b]);
  });
  it.each(["WebHID", "Web Bluetooth"])("stays on the air (%s) when both are plugged in, and writes to the one on screen", async (way) => {
    const { a, b } = two({ plugged: false });
    a.paired = true;
    a.hidden = way !== "WebHID";
    const cable = new WebOmnisTransport({ hid: inOrder(desk(a, b), order) }, options);
    const air = new WebBluetoothTransport(a.bluetooth, options);
    cable.pairWith(air);
    const t = way === "WebHID" ? cable : air;
    await t.connect();
    // Both cables come from one hub
    a.plugged = b.plugged = true;
    a.plug();
    b.plug();
    await vi.waitFor(() => expect(cable.snapshot().crowded).toBe(true)).catch(() => {});
    await pause();
    const used = [cable, air].find((x) => link(x) !== "未接続")!;
    await press(used);
    untouched(b);
    expect([used === t, link(t), first(a), cable.snapshot().crowded]).toEqual([true, "BLE", 0x1b, true]);
    // Its own cable takes over once it is the only one
    b.unplug();
    await vi.waitFor(() => expect(link(cable)).toBe("USB + BLE"));
    expect([cable.snapshot().device.id, cable.snapshot().crowded]).toEqual([A, false]);
  });
  it("does not take one for the other when both come back after the cable came out", async () => {
    const { a, b } = two({ plugged: false });
    a.plugged = true;
    const t = new WebOmnisTransport({ hid: inOrder(desk(a, b), order) }, options);
    await t.connect();
    a.unplug();
    a.plugged = b.plugged = true;
    a.plug();
    b.plug();
    await pause();
    await press(t);
    untouched(b);
    expect([link(t), t.snapshot().crowded]).toEqual(["未接続", true]);
    b.unplug();
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    expect(t.snapshot().device.id).toBe(A);
  });
  it("uses the one that is chosen from the list", async () => {
    const { a, b } = two();
    const hid = inOrder(desk(a, b), order);
    // The browser hands over the two of the one that was chosen
    const ask = vi.fn(async (o: Parameters<HidApi["requestDevice"]>[0]) => a.hid.requestDevice(o));
    const t = new WebOmnisTransport({ hid: { ...hid, requestDevice: ask } }, options);
    expect(await t.connect()).toBe(true);
    await press(t);
    untouched(b);
    expect([ask.mock.calls.length, t.snapshot().device.id, first(a), b.opens]).toEqual([1, A, 0x1b, 0]);
  });
  it.each([0, 1])("does not guess the other interface when only one of the chosen one comes (%i)", async (which) => {
    const { a, b } = two();
    const hid = inOrder(desk(a, b), order);
    const t = new WebOmnisTransport({ hid: { ...hid, requestDevice: async (o) => [(await a.hid.requestDevice(o))[which]] } }, options);
    const e = await t.connect().catch((e: unknown) => e);
    await press(t);
    untouched(b);
    expect([String(e), link(t), a.opens, b.opens]).toEqual([expect.stringContaining("2 台以上"), "未接続", 0, 0]);
  });
});

// Every part of the list: 1 to 3 of the four interfaces
const parts = Array.from({ length: 14 }, (_, n) => [0, 1, 2, 3].filter((i) => (n + 1) & (1 << i)));
describe.each(parts.map((part) => [part.map((i) => names[i]).join(", "), part] as const))("only %s is listed", (_, part) => {
  const own = String(part) === "0,1";
  const theirs = String(part) === "2,3";
  // One of each, of two keyboards: nothing about the two says so
  const crossed = String(part) === "0,3" || String(part) === "1,2";
  const wait = (t: OmnisTransport) => (t as WebOmnisTransport).owed = () => ({ device: defaults(), tried: null, id: A });
  it.runIf(!crossed)("uses only a keyboard that is there as a whole", async () => {
    for (const order of orders(part)) {
      const { a, b } = two();
      const t = new WebOmnisTransport({ hid: listed(desk(a, b), (list) => order.map((i) => list[i])) }, options);
      wait(t);
      const e = await t.connect(false).catch((e: unknown) => e);
      await press(t);
      untouched(b);
      expect([link(t), first(a)]).toEqual(own ? ["USB + BLE", 0x1b] : ["未接続", 0x14]);
      if (theirs) expect(e).toBeInstanceOf(OtherKeyboard);
    }
  });
  it("counts what is listed a moment later", async () => {
    for (const order of orders(part)) {
      const { a, b } = two();
      // Chosen, or known from an earlier visit, or plugged in while it is waited for
      for (const how of ["visit", "waits", "asks"] as const) {
        let asked = 0;
        const partly = listed(desk(a, b), (list) => (asked++ < 1 ? order.map((i) => list[i]) : list));
        const t = new WebOmnisTransport({ hid: how === "asks" ? { ...partly, requestDevice: async () => [] } : partly }, options);
        if (how === "waits") t.expect();
        else await t.connect(how === "asks").catch(() => false);
        await pause(20);
        await press(t);
        untouched(b);
        expect(link(t)).toBe("未接続");
        await t.disconnect();
      }
    }
  });
});

// PR #32 review, round 2, Blocker: the list can be complete only after a pair is in
// use. `hear`: the browser says that one of the four places was plugged in. `shown`:
// what is listed by then, which is `part` for the first `times`.
function late(part: readonly number[], times = 3, chosen = false) {
  const { a, b } = two();
  const heard = new Set<(e: { device: HidPort }) => void>();
  const four = desk(a, b);
  const shown = { times };
  const hid: HidApi = {
    ...listed(four, (list) => (list.length === 4 && shown.times-- > 0 ? part.map((i) => list[i]) : list)),
    requestDevice: async (o) => (chosen ? a.hid.requestDevice(o) : []),
    addEventListener: (type, cb) => {
      four.addEventListener(type, cb);
      if (type === "connect") heard.add(cb);
    },
  };
  const hear = async (...places: number[]) => {
    const list = await four.getDevices();
    for (const i of places) for (const cb of heard) cb({ device: list[i] });
  };
  return { a, b, hid, shown, hear };
}
const isLeft = (id = A) => () => ({ device: defaults(), tried: null, id });
const letGo = { device: { link: "未接続" }, crowded: true, mistaken: true };

describe("a list that is complete only after a pair is in use (round 2, Blocker)", () => {
  // (A.Omnis and B.Vial: it says that it is A, and its keys are those of B)
  it.each(["something is left for A", "nothing is"])("lets go of it when the others are plugged in: %s", async (what) => {
    const { a, b, hid, hear } = late([1, 2]);
    const t = new WebOmnisTransport({ hid }, options);
    if (what !== "nothing is") t.owed = isLeft();
    expect(await t.connect(false)).toBe(true);
    expect(t.snapshot()).toMatchObject({ device: { id: A }, mistaken: false });
    const { session } = t.snapshot();
    await hear(0, 3);
    expect(t.snapshot()).toMatchObject(letGo);
    await pause();
    await expect(t.write(X, false, session)).rejects.toThrow();
    expect([wrote(a), wrote(b), first(b)]).toEqual([0, 0, 0x14]);
    // There is no doubt with only one of them
    b.unplug();
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    expect(t.snapshot()).toMatchObject({ device: { id: A }, crowded: false, mistaken: false });
    await t.write(X);
    untouched(b);
    expect(first(a)).toBe(0x1b);
  });
  it.each([[1, 2], [0, 3], [2, 1], [3, 0]])("looks again before it writes, when nobody has said a word (%i, %i)", async (...part) => {
    const { a, b, hid } = late(part);
    const t = new WebOmnisTransport({ hid }, options);
    expect(await t.connect(false)).toBe(true);
    await expect(t.write(X)).rejects.toThrow("2 台以上");
    expect(t.snapshot()).toMatchObject(letGo);
    expect([wrote(a), wrote(b), first(a), first(b)]).toEqual([0, 0, 0x14, 0x14]);
  });
  it("looks again after it has read all of it for that write", async () => {
    const { a, b, hid, shown } = late([1, 2], Infinity);
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect(false);
    b.fault = (r): undefined => {
      if (r[0] === 0x12) shown.times = 0;
    };
    await expect(t.write(X, true)).rejects.toThrow("2 台以上");
    expect([wrote(a), wrote(b)]).toEqual([0, 0]);
  });
  it.each(["is listed", "is plugged in"])("stops in the middle of several changes when another one %s", async (how) => {
    const { a, b, hid, shown, hear } = late([0, 1], Infinity);
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect(false);
    a.fault = (r): undefined => {
      if (r[0] !== 0x05) return;
      if (how === "is listed") shown.times = 0;
      else void hear(2);
    };
    const s = defaults();
    for (const i of [0, 1, 2, 3]) s.layers[0][i].tap = "X";
    await expect(t.write(s)).rejects.toThrow();
    expect([wrote(a), wrote(b), link(t)]).toEqual([1, 0, "未接続"]);
  });
  it("sends no order either", async () => {
    const { a, b, hid } = late([1, 2]);
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect(false);
    await expect(t.selectProfile(1)).rejects.toThrow("2 台以上");
    expect([...a.sideLog, ...b.sideLog].filter((r) => r[0] === 0x11)).toEqual([]);
  });
  it("still knows that it was a guess when the person says that it will do", async () => {
    // A.Vial and B.Omnis: it says that it is B
    const { a, b, hid, shown } = late([0, 3], Infinity);
    const t = new WebOmnisTransport({ hid }, options);
    t.owed = isLeft();
    const e = await t.connect(false).catch((e: unknown) => e);
    expect(e).toMatchObject({ certain: true, guess: true });
    shown.times = 0;
    await expect(t.connect(true, false, e as OtherKeyboard)).rejects.toThrow("2 台以上");
    expect([link(t), wrote(a), wrote(b)]).toEqual(["未接続", 0, 0]);
  });
  it("keeps the one the browser has handed over as a whole", async () => {
    const { a, b, hid, hear } = late([0, 1, 2, 3], 0, true);
    const t = new WebOmnisTransport({ hid }, options);
    expect(await t.connect()).toBe(true);
    const { session } = t.snapshot();
    await hear(2, 3);
    await pause();
    await t.write(X);
    untouched(b);
    expect([first(a), t.snapshot().session, !!t.snapshot().mistaken]).toEqual([0x1b, session, false]);
  });
  it.each(["WebHID", "Web Bluetooth"])("goes back to the way over the air (%s) when its cable was a pair of two", async (way) => {
    const { a, b } = two({ plugged: false });
    Object.assign(a, { paired: true, hidden: way !== "WebHID" });
    const shown = { part: [1, 2] };
    const hid = listed(desk(a, b), (list) => {
      const wired = list.filter((p) => p.collections.length === 1);
      return [...list.filter((p) => !wired.includes(p)), ...(wired.length === 4 ? shown.part.map((i) => wired[i]) : [])];
    });
    const cable = new WebOmnisTransport({ hid }, options);
    const air = new WebBluetoothTransport(a.bluetooth, options);
    cable.pairWith(air);
    const t = way === "WebHID" ? cable : air;
    await t.connect();
    a.plug();
    b.plug();
    await vi.waitFor(() => expect(link(cable)).toBe("USB + BLE"));
    shown.part = [0, 1, 2, 3];
    await expect(cable.write(X)).rejects.toThrow("2 台以上");
    await vi.waitFor(() => expect(link(t)).toBe("BLE"));
    await t.write(X);
    untouched(b);
    expect([t.snapshot().device.id, first(a), cable.snapshot().crowded]).toEqual([A, 0x1b, true]);
  });
  it.each(["one device", "two devices"])("does not count the way over the air it came from, which is %s", async (air) => {
    const { a, b } = two({ plugged: false });
    a.paired = true;
    if (air === "two devices") {
      a.hidden = true;
      const part = a as unknown as { port(way: "air", channels: HidFilter[]): HidPort };
      const ports = [part.port("air", [VIAL]), part.port("air", [OMNIS])];
      const { getDevices } = a.hid;
      a.hid.getDevices = async () => [...ports, ...(await getDevices())];
      a.hid.requestDevice = a.hid.getDevices;
    }
    const t = new WebOmnisTransport({ hid: desk(a, b) }, options);
    expect(await t.connect()).toBe(true);
    expect(link(t)).toBe("BLE");
    a.plug();
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    await pause();
    await t.write(X);
    expect([link(t), first(a)]).toEqual(["USB + BLE", 0x1b]);
    // One more is one too many all the same
    b.plug();
    expect(t.snapshot()).toMatchObject({ mistaken: true });
    untouched(b);
  });
});

// PR #32 review, round 3, Blocker. After a silence a question of its own comes first,
// and the list can be complete while that is answered. So it is looked at after that
// answer, and the change is the very next report.
describe("a list that is complete while an answer is waited for (round 3, Blocker)", () => {
  const sleeps = defaults();
  sleeps.power.sleepMin = 60;
  // A.Vial and B.Omnis: it says that it is B
  const silent = async () => {
    const pair = late([0, 3], Infinity);
    const { b, hid, shown } = pair;
    const t = new WebOmnisTransport({ hid }, { ...options, timeoutMs: 400, pollMs: 30 });
    await t.connect(false);
    // It does not answer when it is asked for its state
    let asked = 0;
    b.fault = (r) => (r[0] === 0x90 && r[2] === 26 ? (asked++, "drop") : undefined);
    await vi.waitFor(() => expect(asked).toBe(1));
    b.fault = (r) => {
      if (r[0] !== 0x90 || r[2] !== 1) return;
      shown.times = 0;
      return "late";
    };
    return { ...pair, t };
  };
  const changes = (b: FakeKeyboard) => b.log.filter(([id]) => [0x05, 0x06, 0x0f, 0x11].includes(id)).length;
  it.each([
    ["a setting", (t: WebOmnisTransport) => t.write(sleeps)],
    ["a destination", (t: WebOmnisTransport) => t.selectProfile(1)],
    ["a destination to forget", (t: WebOmnisTransport) => t.clearProfile(1)],
  ])("sends nothing: %s", async (_, change) => {
    const { a, b, t } = await silent();
    await expect(change(t)).rejects.toThrow("2 台以上");
    // The last one it got is that question
    expect([b.sideLog.at(-1)![0], b.sideLog.at(-1)![2]]).toEqual([0x90, 1]);
    expect([changes(a), changes(b)]).toEqual([0, 0]);
    expect(t.snapshot()).toMatchObject({ ...letGo, guess: "two", sent: false });
  });
  const kinds: [string, (s: Settings) => void, HidFilter][] = [
    ["a key", (s: Settings) => void (s.layers[0][0].tap = "X"), VIAL],
    ["a macro", (s: Settings) => void (s.macros[5] = { steps: [{ press: "A" }] }), VIAL],
    ["a combo", (s: Settings) => void (s.combos[0] = null), VIAL],
    ["a long press", (s: Settings) => void (s.layers[0][0].hold = "Shift"), VIAL],
    ["the guard", (s: Settings) => void (s.feel.guard = "強め"), VIAL],
    ["the time to sleep", (s: Settings) => void (s.power.sleepMin = 60), OMNIS],
  ];
  it.each(kinds)("asks right before the report goes out, for every kind of change: %s", async (_, f, channel) => {
    const b = new FakeKeyboard();
    const [vial, side] = (b as unknown as { ports: HidPort[] }).ports;
    const talks = [new Talk(vial, VIAL, vialMarker, 60), new Talk(side, OMNIS, sideMarker, 60)];
    for (const t of talks) await t.open();
    let two = false;
    const k = new Keyboard(talks[0], talks[1], async () => {
      if (two) throw Error("two");
    });
    const held = await k.load();
    b.fault = () => "drop";
    await expect(channel === VIAL ? k.greets() : k.info()).rejects.toThrow("時間切れ");
    b.log = [];
    b.fault = (): undefined => void (two = true);
    const next = structuredClone(held.settings);
    f(next);
    await expect(k.save(held, next)).rejects.toThrow("two");
    expect([b.log.length, k.sent]).toEqual([1, false]);
  });
});

// PR #32 review, round 3, Major 2: a guess ends without a word about the others
describe("what a guess was, once it is not in use any more (round 3, Major 2)", () => {
  const silentlyFour = async (part: readonly number[] = [1, 2]) => {
    const pair = late(part, Infinity);
    const t = new WebOmnisTransport({ hid: pair.hid }, options);
    expect(await t.connect(false)).toBe(true);
    expect(t.snapshot().guess).toBe("open");
    return { ...pair, t };
  };
  it("may have been two when another one is there after one is taken out", async () => {
    const { b, t, shown } = await silentlyFour();
    shown.times = 0;
    const seen: unknown[] = [];
    t.subscribe(() => seen.push(t.snapshot().guess));
    b.unplug();
    expect(link(t)).toBe("未接続");
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    expect(seen).toContain("two");
    expect(t.snapshot()).toMatchObject({ device: { id: A }, guess: "open", mistaken: false });
  });
  it("may have been two when only the other one of the two stays", async () => {
    const { a, b, hid } = late([1, 2], Infinity);
    // (The Vial interface of A is never listed)
    const t = new WebOmnisTransport({ hid: { ...hid, getDevices: async () => (b.plugged ? hid.getDevices() : [(await a.hid.getDevices())[1]]) } }, options);
    await t.connect(false);
    b.unplug();
    await vi.waitFor(() => expect(t.snapshot().guess).toBe("two"));
  });
  // PR #32 review, round 8, Major 3. Only A.Omnis is left at first, and the other interface
  // of A comes at any moment of the half second in which that is looked at.
  it.each([0, 70, 400, 800])("is known before the next connection is made, %i ms later", async (ms) => {
    const { a, b, hid } = late([1, 2], Infinity);
    const mine = (a as unknown as { ports: HidPort[] }).ports;
    let back = false;
    const t = new WebOmnisTransport({ hid: { ...hid, getDevices: async () => (b.plugged ? hid.getDevices() : back ? mine : [mine[1]]) } }, options);
    await t.connect(false);
    const { session } = t.snapshot();
    const seen: unknown[] = [];
    t.subscribe(() => seen.push([t.snapshot().session === session, t.snapshot().guess, link(t)]));
    b.unplug();
    const from = performance.now();
    await pause(ms);
    back = true;
    a.plug();
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    // (Nothing waits for the rest of the half second)
    if (ms < 100) expect(performance.now() - from).toBeLessThan(450);
    const next = seen.findIndex((x) => (x as unknown[])[0] === false);
    expect(seen[next - 1]).toEqual([true, "two", "未接続"]);
    expect(t.snapshot()).toMatchObject({ device: { id: A }, guess: "open", past: { session, guess: "two", sent: false } });
  });
  it("is known before the way over the air takes over", async () => {
    const { a, b } = two({ plugged: false });
    Object.assign(a, { paired: true, hidden: true });
    // A.Omnis and B.Vial, as far as they are plugged in
    const ports = () => [a, b].flatMap((x, i) => (x.plugged ? (x as unknown as { ports: HidPort[] }).ports[1 - i] : []));
    const cable = new WebOmnisTransport({ hid: { ...desk(a, b), getDevices: async () => ports() } }, options);
    const air = new WebBluetoothTransport(a.bluetooth, options);
    cable.pairWith(air);
    await air.connect();
    a.plug();
    b.plug();
    await vi.waitFor(() => expect(link(cable)).toBe("USB + BLE"));
    const seen: unknown[] = [];
    air.subscribe(() => seen.push(cable.snapshot().guess));
    b.unplug();
    await vi.waitFor(() => expect(link(air)).toBe("BLE"), { timeout: 3000 });
    expect([seen[0], cable.snapshot().guess]).toEqual(["two", "two"]);
  });
  it("may have been two when four are there as it is let go of", async () => {
    const { t, shown } = await silentlyFour();
    shown.times = 0;
    await t.disconnect();
    expect(t.snapshot()).toMatchObject({ device: { link: "未接続" }, guess: "two", mistaken: false });
  });
  it.each(["taken out", "let go of"])("was one keyboard when nothing else is there: %s", async (how) => {
    const a = Object.assign(new FakeKeyboard(), { permitted: true });
    // Its two interfaces go one after the other
    const ports = (a as unknown as { ports: HidPort[] }).ports;
    let listed = ports;
    const t = new WebOmnisTransport({ hid: { ...a.hid, getDevices: async () => listed } }, options);
    await t.connect(false);
    if (how === "let go of") await t.disconnect();
    else {
      listed = [ports[1]];
      setTimeout(() => (listed = []), 50);
      a.unplug();
    }
    await vi.waitFor(() => expect(t.snapshot().guess).toBe("one"));
  });
  it("does not count the way over the air it came from", async () => {
    const { a, b } = two({ plugged: false });
    Object.assign(a, { paired: true });
    const t = new WebOmnisTransport({ hid: desk(a, b) }, options);
    await t.connect();
    a.plug();
    await vi.waitFor(() => expect(t.snapshot()).toMatchObject({ device: { link: "USB + BLE" }, guess: "open" }));
    await t.disconnect();
    expect(t.snapshot().guess).toBe("one");
  });
  it("is no question for the one the browser has handed over as a whole", async () => {
    const { hid } = late([0, 1, 2, 3], 0, true);
    const t = new WebOmnisTransport({ hid }, options);
    await t.connect();
    expect(t.snapshot().guess).toBeUndefined();
    await t.disconnect();
    expect(t.snapshot().guess).toBeUndefined();
  });
  it("says whether a write may have got somewhere", async () => {
    const { a, t, shown } = await silentlyFour([0, 1]);
    a.fault = (r) => (r[0] === 0x05 ? ((shown.times = 0), undefined) : undefined);
    const s = defaults();
    for (const i of [0, 1]) s.layers[0][i].tap = "X";
    await expect(t.write(s)).rejects.toThrow("2 台以上");
    expect(t.snapshot()).toMatchObject({ guess: "two", sent: true });
  });
});

it("tells the two of each keyboard over Web Bluetooth, which says what they belong to", async () => {
  const { a, b } = two({ plugged: false, paired: true });
  const bluetooth: BluetoothApi = { ...a.bluetooth, getDevices: async () => [...(await b.bluetooth.getDevices!()), ...(await a.bluetooth.getDevices!())] };
  const ports: HidPort[] = await tunnel(bluetooth).getDevices();
  expect(ports.map((p) => p.of === ports[0].of)).toEqual([true, true, false, false]);
  const t = new WebBluetoothTransport(bluetooth, options);
  t.owed = () => ({ device: defaults(), tried: null, id: A });
  expect(await t.connect(false)).toBe(true);
  await t.write(X);
  untouched(b);
  expect([t.snapshot().device.id, first(a)]).toEqual([A, 0x1b]);
});
