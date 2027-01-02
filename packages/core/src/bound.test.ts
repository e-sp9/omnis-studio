// Which keyboard the unwritten edits are for. Made without one, they go to whichever
// is connected first. From then on, and when they were made with one connected, they
// are for that one only, whether a write was begun or not (PR #32 review, round 7).
// Only writing all of it changes that, or giving it up.
import { describe, expect, it, vi } from "vitest";
import {
  cut, defaults, diff, initialSync, macroAction, OtherKeyboard, owed, pending, restoreDraft, runWrite, sameDraft, saveDraft, sync, WebBluetoothTransport, WebOmnisTransport,
  type Settings, type SyncEvent, type SyncState,
} from "./index";
import { desk, FakeKeyboard } from "./fake-keyboard";
import { matrix } from "./vial";

const [A, B] = ["00000000000000a1", "00000000000000b2"];
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const X = change((s) => (s.layers[0][0].tap = "X"));
const XY = change((s) => (s.layers[0][1].tap = "Y"), X);
const first = (b: FakeKeyboard) => b.keymap[0][matrix[0][0]][matrix[0][1]];
const board = (id: string | null, settings?: Settings) => {
  const b = Object.assign(new FakeKeyboard(settings), { permitted: true });
  b.info.id = id;
  return b;
};
const run = (events: SyncEvent[], s: SyncState = initialSync(defaults(), "batch")) => events.reduce(sync, s);
const kept = (s: SyncState) => saveDraft(s.device, s.draft, new Date(0), cut(s));
const reload = (text: string | null) => {
  const r = restoreDraft(text!);
  if (!r.ok) throw Error(r.reason);
  return sync(initialSync(defaults()), { type: "restore", ...r.saved });
};
const visit = (b: FakeKeyboard, s: () => SyncState) => {
  const t = new WebOmnisTransport({ hid: b.hid }, { timeoutMs: 150 });
  t.owed = () => owed(s());
  return t;
};
const settle = async (s: SyncState, t: WebOmnisTransport) => {
  while (s.writing) s = sync(s, await runWrite(s.writing, (x, reread) => t.write(x, reread)));
  return s;
};

// Q is to be X on A, the first report never arrives, and A goes away
async function cutOff(a: FakeKeyboard, draft = X) {
  let s = initialSync(defaults());
  const t = visit(a, () => s);
  await t.connect();
  s = sync(s, { type: "attach", device: await t.read(), id: t.snapshot().device.id });
  a.fault = (r) => (r[0] === 0x05 ? (queueMicrotask(() => a.unplug()), "lost") : undefined);
  s = await settle(sync(sync(s, { type: "edit", draft, bulk: true }), { type: "commit" }), t);
  a.fault = null;
  await t.disconnect();
  return sync(s, { type: "detach" });
}

describe("a write that was cut off, and its keyboard read again", () => {
  it.each(["the same page", "a page that was loaded again"])("stays with it: nothing of it reaches another one (%s)", async (page) => {
    const [a, b] = [board(A), board(B)];
    let s = await cutOff(a);
    expect([cut(s).bound, cut(s).id, first(a)]).toEqual([true, A, 0x14]);
    // A is back, as it was, and nobody presses "write"
    a.plug();
    let t = visit(a, () => s);
    expect(await t.connect(false)).toBe(true);
    s = sync(s, { type: "attach", device: await t.read(), id: t.snapshot().device.id });
    expect([s.tried, s.held, s.writing, pending(s).length]).toEqual([null, true, null, 1]);
    expect(JSON.parse(kept(s)!)).toMatchObject({ bound: true, id: A });
    expect(sameDraft(kept(s), s.device, s.draft, cut(s))).toBe(true);
    // A out, and only B there
    a.unplug();
    await t.disconnect();
    s = page.startsWith("a page") ? reload(kept(s)) : sync(s, { type: "detach" });
    expect(owed(s)).toEqual({ device: defaults(), tried: null, id: A });
    t = visit(b, () => s);
    const e = await t.connect(false).catch((e: unknown) => e);
    expect(e).toBeInstanceOf(OtherKeyboard);
    expect((e as OtherKeyboard).certain).toBe(true);
    expect([t.snapshot().device.link, b.log.some((r) => r[0] === 0x05), first(b)]).toEqual(["未接続", false, 0x14]);
    // A gets it after all, and is not waited for any more
    a.plug();
    t = visit(a, () => s);
    expect(await t.connect(false)).toBe(true);
    s = sync(s, { type: "attach", device: await t.read(), id: t.snapshot().device.id });
    s = await settle(sync(s, { type: "commit" }), t);
    expect([pending(s), s.bound, cut(s), owed(s), kept(s), first(a)]).toEqual([[], false, {}, null, null, 0x1b]);
  });
  it("goes by what the keyboard held when that one has no number", async () => {
    let s = await cutOff(board(null));
    s = sync(s, { type: "attach", device: defaults(), id: null });
    s = reload(kept(sync(s, { type: "detach" })));
    expect(owed(s)).toEqual({ device: defaults(), tried: null, id: null });
    const other = visit(board(null, change((d) => (d.layers[0][5].tap = "Z"))), () => s);
    await expect(other.connect(false)).rejects.toBeInstanceOf(OtherKeyboard);
  });
});

describe("how long what is unwritten is for one keyboard only", () => {
  const attach = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id });
  const begun = run([attach(defaults()), { type: "edit", draft: XY }, { type: "commit" }]);
  const failed = sync(begun, { type: "failed", id: begun.writing!.id, reason: "timeout" });
  const back = run([{ type: "detach" }, attach(defaults())], failed);
  const written = (s: SyncState) => sync(s, { type: "written", id: s.writing!.id, at: 1 });

  it("begins with the first change, before anything is written", () => {
    const s = run([attach(defaults()), { type: "edit", draft: XY }]);
    for (const t of [s, sync(s, { type: "detach" }), reload(kept(s))]) expect(cut(t)).toEqual({ bound: true, id: A });
    // Changed in between, and set back
    expect(cut(run([attach(defaults()), { type: "edit", draft: XY }, { type: "undo" }]))).toEqual({});
  });
  it("goes on with the first write, however that ends", () => {
    for (const s of [begun, failed, sync(begun, { type: "detach" }), back]) expect([cut(s).bound, cut(s).id]).toEqual([true, A]);
  });
  it("lasts while anything is left, also over several visits and after a part of it was written", () => {
    let s = back;
    for (let i = 0; i < 3; i++) s = sync(reload(kept(sync(s, { type: "detach" }))), attach(defaults()));
    expect([s.bound, s.id]).toEqual([true, A]);
    s = written(sync(s, { type: "commit" }));
    expect([s.bound, pending(s).length]).toEqual([true, 1]);
    s = run([{ type: "detach" }, attach(X)], s);
    expect([s.bound, pending(s).length, s.tried]).toEqual([true, 1, null]);
    s = written(sync(s, { type: "commit" }));
    expect([s.bound, pending(s), cut(s)]).toEqual([false, [], {}]);
  });
  it("is not over because a change was taken back for a moment", () => {
    const one = sync(run([attach(defaults()), { type: "edit", draft: X }, { type: "commit" }]), { type: "detach" });
    let s = sync(one, attach(defaults()));
    s = sync(s, { type: "edit", draft: defaults() });
    // Nothing is left to wait for then
    expect([pending(s), cut(s), owed(s)]).toEqual([[], {}, null]);
    s = sync(s, { type: "undo" });
    expect([pending(s).length, cut(s)]).toEqual([1, { bound: true, id: A }]);
  });
  it("ends with a discard, once there is nothing to put back on the keyboard", () => {
    expect(sync(back, { type: "discard" })).toMatchObject({ bound: false, writing: null });
    // It may hold a part of it here: that is put right first
    const s = sync(failed, { type: "discard" });
    expect([s.bound, s.writing !== null, cut(s).id]).toEqual([true, true, A]);
    expect(written(s)).toMatchObject({ bound: false, tried: null });
    expect(sync(back, { type: "reset", settings: defaults() }).bound).toBe(false);
  });
  it("has nothing of a write when what is wrong with it is known before anything is sent", () => {
    // F becomes J: two keys of a combo with the same code
    const s = run([attach(defaults()), { type: "edit", draft: change((d) => (d.layers[0][13].tap = "J")) }, { type: "commit" }]);
    expect([s.failure !== null, cut(s)]).toEqual([true, { bound: true, id: A }]);
  });
  it("goes on by the number that is known when the same one says none", () => {
    expect(sync(sync(back, { type: "detach" }), attach(defaults(), null))).toMatchObject({ bound: true, id: A });
  });
  it("does not go over to another number, also after one that said none (round 2, Major)", () => {
    for (const between of [[], [attach(defaults(), null), { type: "detach" }]] as SyncEvent[][]) {
      const left = run([{ type: "detach" }, ...between], back);
      const s = sync(left, attach(defaults(), B));
      expect([s.attached, s.refused !== null, cut(s), kept(s)]).toEqual([false, true, { bound: true, id: A }, kept(left)]);
      // It does once that is given up
      expect(run([{ type: "reset", settings: defaults() }, attach(defaults(), B)], s)).toMatchObject({ attached: true, id: B, bound: false });
    }
  });
});

// PR #32 review, round 2, Major: A is known by its number, and then the same one, or
// one that holds the same, is there over the air and says none
describe.each(["WebHID", "Web Bluetooth"])("another number while the one in use says none (%s)", (way) => {
  const between = async () => {
    const radio = Object.assign(board(null), { plugged: false, paired: true, infoSize: 18, hidden: way !== "WebHID" });
    const [a, b] = [A, B].map((id) => Object.assign(board(id), { plugged: false, chooser: "cancel" }));
    const left = (await cutOff(board(A))).device;
    const s = run([{ type: "restore", origin: left, draft: X, bound: true, id: A }]);
    const options = { timeoutMs: 150, retryMs: 10, reachMs: 60 };
    const cable = new WebOmnisTransport({ hid: desk(radio, a, b) }, options);
    const air = new WebBluetoothTransport(radio.bluetooth, options);
    cable.pairWith(air);
    for (const k of [cable, air]) k.owed = () => owed(s);
    const t = way === "WebHID" ? cable : air;
    expect(await t.connect(false)).toBe(true);
    expect(t.snapshot().device).toMatchObject({ link: "BLE", id: null });
    return { radio, a, b, cable, t, s: sync(s, { type: "attach", device: await t.read(), id: null }) };
  };
  const wrote = (k: FakeKeyboard) => k.log.filter((r) => r[0] === 0x05).length;
  it("does not take over by itself, and is asked about when it is chosen", async () => {
    const { radio, b, cable, t, s } = await between();
    expect(cut(s)).toEqual({ bound: true, id: A });
    const { session } = t.snapshot();
    b.plug();
    await vi.waitFor(() => expect(b.opens).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 300));
    expect([t.snapshot().device.link, t.snapshot().session]).toEqual(["BLE", session]);
    Object.assign(radio, { chooser: "cancel" });
    b.chooser = "omnis";
    const e = await cable.connect(true, true).catch((e: unknown) => e);
    expect(e).toMatchObject({ certain: true });
    expect([t.snapshot().device.link, wrote(b), first(b)]).toEqual(["BLE", 0, 0x14]);
  });
  it("is no reason to refuse the one that has the number", async () => {
    const { a, cable } = await between();
    a.plug();
    await vi.waitFor(() => expect(cable.snapshot().device).toMatchObject({ link: "USB + BLE", id: A }), { timeout: 3000 });
  });
});

const combo = change((s) => (s.combos[0] = null));
const attach = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id });

describe("edits that were made without a keyboard", () => {
  it("go to whichever is connected first, also after a reload", async () => {
    let s = sync(initialSync(defaults()), { type: "edit", draft: X });
    for (const key of ["bound", "id"]) expect(JSON.parse(kept(s)!)).not.toHaveProperty(key);
    s = reload(kept(s));
    expect(owed(s)).toBeNull();
    const b = board(B);
    const t = visit(b, () => s);
    expect(await t.connect(false)).toBe(true);
    s = sync(s, attach(await t.read(), B));
    s = await settle(sync(s, { type: "commit" }), t);
    expect([diff(s.device, X), first(b)]).toEqual([[], 0x1b]);
  });
  it("are made against the same settings however often they are changed, taken back and loaded", () => {
    let s = initialSync(defaults());
    for (const draft of [X, XY, X, combo]) {
      s = reload(kept(run([{ type: "edit", draft }, { type: "undo" }, { type: "redo" }], s)));
      expect([s.device, s.draft, cut(s)]).toEqual([defaults(), draft, {}]);
    }
  });
  it("are for that one from then on, and are laid on it once", () => {
    const device = change((s) => ((s.power.sleepMin = 60), (s.layers[0][1].tap = "E")));
    let s = sync(run([{ type: "edit", draft: X }]), attach(device));
    const want = change((s) => void (s.layers[0][0].tap = "X"), device);
    for (let n = 0; n < 2; n++) {
      expect([s.device, s.draft, cut(s)]).toEqual([device, want, { bound: true, id: A }]);
      s = reload(kept(s));
      expect(sync(s, attach(defaults(), B))).toMatchObject({ attached: false, draft: want });
      s = sync(s, attach(device));
    }
  });
  it("are for no keyboard in the demo, where they are not written at once", () => {
    const s = run([{ type: "attach", device: defaults(), virtual: true }, { type: "edit", draft: X }]);
    for (const t of [s, sync(s, { type: "detach" }), reload(kept(s))]) expect([pending(t).length, cut(t)]).toEqual([1, {}]);
    expect(sync(sync(s, { type: "detach" }), attach(defaults(), B))).toMatchObject({ attached: true, bound: true, id: B });
  });
});

// Nothing was sent anywhere, and yet they are for the one they were made on
describe("edits that were made on a keyboard and never written", () => {
  const made = (draft: Settings, id: string | null = A) => run([attach(defaults(), id), { type: "edit", draft }]);
  it("stay with it through reloads, whatever they are changed to", () => {
    let s = made(change((s) => void (s.layers[0][1].tap = "Y")));
    // Back to what it was, and something else: the first change is none any more
    for (const draft of [XY, X, combo]) {
      s = sync(sync(reload(kept(s)), attach(defaults())), { type: "edit", draft });
      expect([s.device, s.draft, cut(s)]).toEqual([defaults(), draft, { bound: true, id: A }]);
    }
  });
  it("are laid once on what it holds when it was changed elsewhere", () => {
    const device = change((s) => ((s.power.sleepMin = 60), (s.layers[0][0].tap = "P"), (s.layers[0][5].tap = "Z")));
    const s = sync(reload(kept(made(X))), attach(device));
    expect([s.device, s.draft, cut(s)]).toEqual([device, change((s) => void (s.layers[0][0].tap = "X"), device), { bound: true, id: A }]);
  });
  it("are for any keyboard again once they are written, given up, or there are none", () => {
    const s = made(X);
    const writes = sync(s, { type: "commit" });
    for (const t of [sync(writes, { type: "written", id: writes.writing!.id, at: 1 }), sync(s, { type: "discard" }), sync(sync(s, { type: "detach" }), { type: "discard" })]) {
      const off = sync(t, { type: "detach" });
      expect([pending(off), off.bound, off.id, kept(off)]).toEqual([[], false, null, null]);
      expect(sync(off, attach(defaults(), B)).attached).toBe(true);
    }
  });
  const macro = change((s) => ((s.macros[0] = { steps: [{ press: "A" }] }), (s.layers[0][1].tap = macroAction(0))));
  it.each([["a combo that is taken away", combo], ["a key", X], ["a macro", macro]])("are not taken to another one that is plugged in: %s", async (_, draft) => {
    for (const ids of [[A, B], [null, null]]) {
      // (Without numbers the settings have to tell)
      const theirs = change((s) => void (s.layers[0][5].tap = "Z"));
      const [a, b] = [board(ids[0]), board(ids[1], theirs)];
      b.plugged = false;
      let s = initialSync(defaults(), "batch");
      const t = new WebOmnisTransport({ hid: desk(a, b) }, { timeoutMs: 150 });
      t.owed = () => owed(s);
      const read = async () => (s = sync(s, { ...attach(await t.read(), t.snapshot().device.id), guess: t.snapshot().guess === "open" } as SyncEvent));
      const link = () => t.snapshot().device.link;
      const left = () => expect([s.draft, s.device, cut(s)]).toEqual([draft, defaults(), { bound: true, ...(ids[0] && { id: ids[0] }) }]);
      // By itself, as when the page is loaded
      expect(await t.connect(false)).toBe(true);
      await read();
      s = sync(s, { type: "edit", draft });
      // B comes in beside it: nobody can tell them apart now, so neither is used
      b.plug();
      await vi.waitFor(() => expect(t.snapshot()).toMatchObject({ guess: "two", crowded: true }));
      expect(link()).toBe("未接続");
      s = run([{ type: "detach" }, { type: "judged", two: true, sent: t.snapshot().sent }], s);
      left();
      // Only B is there
      a.unplug();
      await vi.waitFor(() => expect(b.opens).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 200));
      expect(link()).toBe("未接続");
      left();
      // Also after a reload, and chosen by hand it is asked about
      s = reload(kept(s));
      b.chooser = "omnis";
      for (const ask of [false, true]) {
        const e = await visit(b, () => s).connect(ask).catch((e: unknown) => e);
        expect(e).toBeInstanceOf(OtherKeyboard);
        expect((e as OtherKeyboard).certain).toBe(ids[0] !== null);
      }
      left();
      expect(b.log.some((r) => r[0] === 0x05 || r[0] === 0x0f || (r[0] === 0xfe && r[1] === 0x0d && r[2] === 4))).toBe(false);
      // A is back, and gets them
      b.unplug();
      a.plug();
      await vi.waitFor(() => expect(link()).not.toBe("未接続"), { timeout: 3000 });
      await read();
      left();
      s = await settle(sync(s, { type: "commit" }), t);
      expect([pending(s), diff(await t.read(), draft), cut(s)]).toEqual([[], [], {}]);
      await t.disconnect();
    }
  });
});
