// What is left of a write that was cut off is for the keyboard it was begun on
// (PR #32 review, round 1, Major 2): reading that one again does not change it.
// Only writing all of it does, or giving it up. Edits that were never sent
// anywhere go to whichever keyboard is connected first.
import { describe, expect, it, vi } from "vitest";
import {
  cut, defaults, diff, initialSync, kept as keptBy, OtherKeyboard, owed, pending, restoreDraft, runWrite, sameDraft, saveDraft, sync, WebBluetoothTransport, WebOmnisTransport,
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

describe("how long the rest of a write is for one keyboard only", () => {
  const attach = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id });
  const begun = run([attach(defaults()), { type: "edit", draft: XY }, { type: "commit" }]);
  const failed = sync(begun, { type: "failed", id: begun.writing!.id, reason: "timeout" });
  const back = run([{ type: "detach" }, attach(defaults())], failed);
  const written = (s: SyncState) => sync(s, { type: "written", id: s.writing!.id, at: 1 });

  it("begins with the first write, however that ends", () => {
    expect(cut(run([attach(defaults()), { type: "edit", draft: XY }]))).toEqual({});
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
  it("does not begin when what is wrong with it is known before anything is sent", () => {
    // F becomes J: two keys of a combo with the same code
    const s = run([attach(defaults()), { type: "edit", draft: change((d) => (d.layers[0][13].tap = "J")) }, { type: "commit" }]);
    expect([s.failure !== null, cut(s)]).toEqual([true, {}]);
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

describe("edits that were never sent anywhere", () => {
  it("go to whichever keyboard is connected first, also after a reload", async () => {
    // Without a keyboard, or with one that was not written to
    const offline = sync(initialSync(defaults()), { type: "edit", draft: X });
    const looked = run([{ type: "attach", device: defaults(), id: A }, { type: "edit", draft: X }, { type: "detach" }]);
    for (const made of [offline, looked]) {
      let s = made;
      expect(JSON.parse(kept(s)!)).not.toHaveProperty("bound");
      expect(JSON.parse(kept(s)!)).not.toHaveProperty("id");
      s = reload(kept(s));
      expect(owed(s)).toBeNull();
      const b = board(B);
      const t = visit(b, () => s);
      expect(await t.connect(false)).toBe(true);
      s = sync(s, { type: "attach", device: await t.read(), id: B });
      s = await settle(sync(s, { type: "commit" }), t);
      expect([diff(s.device, X), first(b)]).toEqual([[], 0x1b]);
    }
  });
});

// PR #32 review, round 3, Major 1 and 2: a pair that was put together by a guess can
// be of two keyboards. What was read from it says nothing about what is left.
describe("what was unwritten before a guess", () => {
  const Y = change((s) => (s.layers[0][1].tap = "Y"));
  const guess = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id, guess: true });
  const judged = (two: boolean, sent = false): SyncEvent => ({ type: "judged", two, sent });
  // What the page saves (see useStudio.ts)
  const saves = (s: SyncState) => kept(keptBy(s));
  const plain = { type: "restore", origin: defaults(), draft: X } as const;
  const whose = [["one keyboard", { ...plain, bound: true, id: A }, { bound: true, id: A }], ["any keyboard", plain, {}]] as const;

  describe.each(whose)("for %s", (_, left, belongs) => {
    // That pair holds all of it already
    const on = run([left, guess(X)]);
    const isLeft = (s: SyncState, draft = X) => expect([s.attached, s.device, s.draft, cut(s)]).toEqual([false, defaults(), draft, belongs]);
    it("is saved for as long as that is in use, and is there after a reload", () => {
      expect([on.attached, pending(on), on.bound]).toEqual([true, [], false]);
      isLeft(reload(saves(on)));
      isLeft(reload(saves(sync(on, { type: "detach" }))));
      isLeft(reload(saves(sync(on, { type: "edit", draft: XY, bulk: true }))), XY);
    });
    it("is back when that may have been two, with what was changed since", () => {
      isLeft(run([{ type: "detach" }, judged(true)], on));
      isLeft(run([{ type: "edit", draft: XY, bulk: true }, { type: "detach" }, judged(true)], on), XY);
      // Turned down before anything was sent
      isLeft(run([{ type: "edit", draft: XY, bulk: true }, { type: "commit" }, { type: "detach" }, judged(true)], on), XY);
    });
    it("is back when another one is there before anybody has said what that was", () => {
      const s = run([{ type: "detach" }, guess(defaults())], on);
      expect([s.attached, pending(s).length, s.draft, cut(s)]).toEqual([true, 1, X, belongs]);
    });
    it("is over when that was one keyboard", () => {
      const s = run([{ type: "detach" }, judged(false)], on);
      expect([pending(s), s.draft, saves(s), cut(s)]).toEqual([[], X, null, {}]);
    });
    it("is over once a write ended well, with a discard, and when it is given up", () => {
      const edited = run([{ type: "edit", draft: XY, bulk: true }], on);
      const writes = sync(edited, { type: "commit" });
      for (const s of [
        run([{ type: "written", id: writes.writing!.id, at: 1 }, { type: "detach" }, judged(true)], writes),
        run([{ type: "discard" }, { type: "detach" }, judged(true)], edited),
        run([{ type: "reset", settings: X }, guess(X), { type: "detach" }, judged(true)], sync(on, { type: "detach" })),
      ]) expect([pending(s), saves(s)]).toEqual([[], null]);
    });
    it("keeps what a write may have left behind", () => {
      const writes = run([{ type: "edit", draft: XY, bulk: true }, { type: "commit" }], on);
      const s = run([{ type: "detach" }, judged(true, true)], writes);
      expect([s.device, s.draft, cut(s)]).toEqual([defaults(), XY, { tried: Y, bound: true, id: A }]);
      // It is saved before the first report goes out
      expect(reload(saves(writes))).toMatchObject({ device: defaults(), draft: XY, tried: Y, bound: true, id: A });
    });
  });
  it("is not about one that the browser said belongs together", () => {
    const s = run([plain, { type: "attach", device: X, id: A }]);
    expect([s.before, saves(s)]).toEqual([null, null]);
  });
  it("leaves a change of that connection to any keyboard when none of it was sent", () => {
    const on = run([guess(defaults(), B), { type: "edit", draft: X, bulk: true }, { type: "commit" }, { type: "detach" }]);
    expect(cut(on)).toMatchObject({ bound: true, id: B });
    const s = sync(on, judged(true));
    expect([pending(s).length, s.draft, cut(s)]).toEqual([1, X, {}]);
    expect(cut(sync(on, judged(true, true)))).toMatchObject({ bound: true, id: B });
  });
});
