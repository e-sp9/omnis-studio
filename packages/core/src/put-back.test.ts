// The settings an update takes off a keyboard go back to that keyboard (PR #32
// review, round 1, Major 4). While it restarts it can be taken out and another
// one plugged in. By itself Studio writes only when both numbers are known and
// the same, and the new version is there. Otherwise the person is asked first.
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebOmnisTransport } from "./device";
import { desk, FakeKeyboard } from "./fake-keyboard";
import { defaults, type Settings } from "./settings";
import { diff } from "./changes";
import type { OmnisTransport } from "./transport";
import { matrix } from "./vial";

const [A, B] = ["00000000000000a1", "00000000000000b2"];
const mine: Settings = (() => {
  const s = defaults();
  s.layers[0][0].tap = "X";
  s.power.sleepMin = 5;
  return s;
})();
const theirs: Settings = (() => {
  const s = defaults();
  s.layers[0][0].tap = "Z";
  return s;
})();
const files = { version: "0.9.1", left: new Uint8Array(3000).fill(1), right: new Uint8Array(500).fill(2) };
const first = (b: FakeKeyboard) => b.keymap[0][matrix[0][0]][matrix[0][1]];
const link = (t: OmnisTransport) => t.snapshot().device.link;
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
// Reports that change a setting, on either interface
const wrote = (b: FakeKeyboard) =>
  b.log.filter(([a, x, y]) => a === 0x05 || a === 0x0f || (a > 0x01 && a < 0x04) || (a >= 0x06 && a <= 0x09) || (a === 0xfe && (x === 0x0b || (x === 0x0d && y > 0 && y % 2 === 0)))).length;

const open: WebOmnisTransport[] = [];
afterEach(() => Promise.all(open.splice(0).map((t) => t.disconnect())));
// `before` is what the first one says of itself, `after` what it says in new
// firmware. When it restarts it is taken out, and the other one is plugged in.
async function swapped(before: string | null, after: string | null, other: string | null, version = "0.9.1", restartMs = 500) {
  const a = new FakeKeyboard(mine);
  a.info.id = before;
  const b = Object.assign(new FakeKeyboard(theirs), { plugged: false, permitted: true });
  b.info = { ...b.info, id: other, version };
  const { plug, unplug } = a;
  a.plug = () => {};
  a.unplug = () => {
    unplug.call(a);
    b.plug();
  };
  const comeBack = () => {
    a.info.id = after;
    plug.call(a);
  };
  const t = new WebOmnisTransport({ hid: desk(b, a), usb: a.usb }, { timeoutMs: 150, files, restartMs, memory: { get: () => mine, set: () => {} } });
  open.push(t);
  await t.connect();
  await t.prepare();
  const run = async () => {
    for (let i = 0; i < 100 && !["done", "rollback"].includes(t.snapshot().update.stage); i++) await t.advance();
    return t.snapshot().update;
  };
  return { a, b, t, run, comeBack };
}
const untouched = (b: FakeKeyboard) => expect([wrote(b), first(b)]).toEqual([0, 0x1d]);

describe("another keyboard is there when the updated one restarts", () => {
  it("is not used when both say a number: the first one is waited for, and gets its settings", async () => {
    const { a, b, t, run, comeBack } = await swapped(A, A, B, "0.9.1", 3000);
    const done = run();
    await vi.waitFor(() => expect(b.opens).toBeGreaterThan(0));
    await pause(100);
    expect([link(t), t.snapshot().update.stage]).toEqual(["未接続", "right"]);
    b.unplug();
    comeBack();
    expect(await done).toMatchObject({ stage: "done", restored: true, unsure: false });
    untouched(b);
    expect([first(a), diff(await t.read(), mine)]).toEqual([0x1b, []]);
  });
  it.each([
    ["the first one said no number", null, A, B],
    ["the other one says no number", A, A, null],
    ["neither says a number", null, null, null],
  ] as const)("gets nothing until the person has said that it is the same, when %s", async (_, before, after, other) => {
    const { a, b, t, run, comeBack } = await swapped(before, after, other);
    expect(await run()).toMatchObject({ stage: "done", version: "0.9.1", restored: false, unsure: true });
    // On screen is what it holds
    expect([link(t), (await t.read()).layers[0][0].tap]).toEqual(["USB + BLE", "Z"]);
    await pause();
    untouched(b);
    // It is another one: it is let go of, and the settings are kept
    const taken = vi.fn();
    const stop = t.subscribe(() => link(t) !== "未接続" && !t.snapshot().update.unsure && taken());
    await t.putBack(false);
    await pause();
    stop();
    expect(taken).not.toHaveBeenCalled();
    expect([link(t), t.snapshot().update.unsure, (await b.hid.getDevices()).some((p) => p.opened)]).toEqual(["未接続", false, false]);
    untouched(b);
    // The first one is back. Without a number on both sides it is asked for again.
    b.unplug();
    comeBack();
    await vi.waitFor(() => expect(link(t)).toBe("USB + BLE"));
    const asks = before === null || after === null;
    expect([t.snapshot().update.unsure, t.snapshot().update.restored, wrote(a)]).toEqual([asks, false, 0]);
    if (asks) {
      const { session } = t.snapshot();
      await t.putBack(true);
      expect(t.snapshot()).toMatchObject({ session, update: { restored: true, unsure: false } });
      expect([first(a), diff(await t.read(), mine)]).toEqual([0x1b, []]);
    }
    untouched(b);
  });
  it.each([
    ["with other firmware than that, and only the first one said a number", A, null],
    ["with other firmware than that, and only this one says a number", null, B],
  ] as const)("is not taken for it %s", async (_, before, other) => {
    const { b, t, run, comeBack } = await swapped(before, before, other, "0.9.0", 3000);
    const done = run();
    await vi.waitFor(() => expect(b.opens).toBeGreaterThan(0));
    await pause(100);
    expect(link(t)).toBe("未接続");
    b.unplug();
    comeBack();
    expect(await done).toMatchObject({ stage: "done", restored: before !== null, unsure: before === null });
    untouched(b);
  });
  it("gets nothing either when it has the old firmware and neither says a number", async () => {
    const { b, t, run } = await swapped(null, null, null, "0.9.0");
    expect(await run()).toMatchObject({ stage: "rollback", cause: "start", restored: false, unsure: true });
    expect(link(t)).toBe("USB + BLE");
    untouched(b);
  });
  it.each([[A, B], [null, B], [A, null], [null, null]])("gets nothing when it is plugged in only after the time is up (%s, %s)", async (before, other) => {
    const { b, t, run } = await swapped(before, before, other, "0.9.1", 150);
    const { plug } = b;
    b.plug = () => {};
    expect(await run()).toMatchObject({ stage: "rollback", cause: "start", restored: false });
    plug.call(b);
    await pause(200);
    untouched(b);
    const same = before !== null && other !== null;
    expect([link(t), t.snapshot().update.unsure]).toEqual(same ? ["未接続", false] : ["USB + BLE", true]);
  });
});

describe("the updated keyboard itself", () => {
  const update = async (before: string | null, after: string | null, more: (a: FakeKeyboard) => void = () => {}) => {
    const a = new FakeKeyboard(mine);
    a.info.id = before;
    const { plug } = a;
    a.plug = () => {
      a.info.id = after;
      a.log = [];
      plug.call(a);
    };
    more(a);
    const t = new WebOmnisTransport({ hid: a.hid, usb: a.usb }, { timeoutMs: 150, files, restartMs: 2000, memory: { get: () => mine, set: () => {} } });
    open.push(t);
    await t.connect();
    await t.prepare();
    for (let i = 0; i < 100 && !["done", "rollback"].includes(t.snapshot().update.stage); i++) await t.advance();
    return { a, t };
  };
  it("gets its settings back without a question when its number says so", async () => {
    const { a, t } = await update(A, A);
    expect(t.snapshot().update).toMatchObject({ stage: "done", restored: true, unsure: false });
    expect(first(a)).toBe(0x1b);
  });
  it("is asked for when it says a number only since the update, and gets them then", async () => {
    const { a, t } = await update(null, A);
    expect([t.snapshot().update.unsure, wrote(a)]).toEqual([true, 0]);
    await t.putBack(true);
    expect([first(a), t.snapshot().update.restored]).toEqual([0x1b, true]);
    // Answered once
    a.log = [];
    await t.putBack(true);
    await t.putBack(false);
    expect([a.log, link(t)]).toEqual([[], "USB + BLE"]);
  });
  it("keeps what it has when the new version did not start: nothing is written", async () => {
    const { a, t } = await update(A, A, (b) => (b.nextVersion = "0.9.0"));
    expect(t.snapshot().update).toMatchObject({ stage: "rollback", cause: "start", restored: true });
    expect([wrote(a), first(a)]).toEqual([0, 0x1b]);
  });
  it("is asked nothing when there is nothing to put back", async () => {
    const { a, t } = await update(null, null, (b) => {
      const { load } = b;
      b.load = () => load.call(b, mine);
    });
    expect(t.snapshot().update).toMatchObject({ stage: "done", restored: true, unsure: false });
    expect(wrote(a)).toBe(0);
  });
  it("says so when they could not be written after the answer", async () => {
    const { a, t } = await update(null, null);
    a.fault = (r) => (r[0] === 0x05 ? "drop" : undefined);
    await expect(t.putBack(true)).rejects.toThrow("時間切れ");
    expect(t.snapshot().update).toMatchObject({ restored: false, unsure: false });
  });
});
