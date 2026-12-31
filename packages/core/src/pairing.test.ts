// Two keyboards on a cable are four devices to WebHID, and it does not say which
// two of them are one keyboard (PR #32 review, round 1, Blocker). The number of
// one comes from its Omnis interface, and keys are written to its Vial interface:
// a wrong pair says that it is A and writes to B. So whatever order the browser
// lists them in, and whatever is missing from its list, B gets nothing.
import { describe, expect, it, vi } from "vitest";
import { tunnel, WebBluetoothTransport, type BluetoothApi } from "./bluetooth";
import { OtherKeyboard, WebOmnisTransport } from "./device";
import { desk, FakeKeyboard, listed, orders } from "./fake-keyboard";
import type { HidApi, HidPort } from "./hid";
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
