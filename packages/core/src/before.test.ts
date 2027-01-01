// Edits of two times (PR #32 review, round 4): what was unwritten before a guessed
// keyboard was attached, and what was changed while it was. Each were made against
// something else, and both have to outlast a reload.
import { describe, expect, it } from "vitest";
import {
  cut, defaults, diff, differs, initialSync, kept as keptBy, lasts, limits, macroAction, macroSteps, OtherKeyboard, owed, pending, restoreDraft, runWrite, sameDraft, saveDraft, sync, unitKey, WebOmnisTransport,
  type Settings, type SyncEvent, type SyncState,
} from "./index";
import { FakeKeyboard } from "./fake-keyboard";

const [A, B] = ["a1b2c3d4e5f60718", "0f1e2d3c4b5a6978"];
type Change = (s: Settings) => void;
const change = (f: Change, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const tap = (id: number, to: string): Change => (s) => void (s.layers[0][id].tap = to);
const guess = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id, guess: true });
const edit = (draft: Settings): SyncEvent => ({ type: "edit", draft, bulk: true });
const run = (events: SyncEvent[], s: SyncState = initialSync(defaults(), "batch")) => events.reduce(sync, s);
// What the page saves (see useStudio.ts), and what it starts from
const saves = (s: SyncState) => {
  const k = keptBy(s);
  return saveDraft(k.device, k.draft, new Date(0), lasts(k));
};
const open = (text: string | null) => {
  const r = restoreDraft(text!);
  if (!r.ok) throw Error(r.reason);
  return { s: sync(initialSync(defaults(), "batch"), { type: "restore", ...r.saved }), count: r.count };
};
const two: SyncEvent[] = [{ type: "detach" }, { type: "judged", two: true, sent: false }];
const whose = [["one keyboard", { bound: true, id: A }], ["any keyboard", {}]] as const;

// A key, and every other kind of setting: [before, unwritten, the keyboard, set there]
const J = (out: string) => ({ layer: 0, keys: [1, 2], out });
const alt = (out: string) => ({ mod: "Alt" as const, key: "Bksp", out });
const macro = (...press: string[]): Change => (s) => {
  s.macros[0] = press.length ? { steps: press.map((k) => ({ press: k })) } : null;
  s.layers[0][1].tap = press.length ? macroAction(0) : "W";
};
const kinds: [string, Change, Change][] = [
  ["a key", tap(1, "Y"), tap(1, "W")],
  ["the time to sleep", (s) => (s.power.sleepMin = 60), (s) => (s.power.sleepMin = 30)],
  ["the battery", (s) => (s.power.battery = "アルカリ"), (s) => (s.power.battery = "NiMH")],
  ["the drum", (s) => (s.drum.glideMs = 800), (s) => (s.drum.glideMs = 384)],
  ["the trackball", (s) => (s.pointer.gain = 2000), (s) => (s.pointer.gain = 1000)],
  ["scrolling", (s) => (s.scroll.step = 100), (s) => (s.scroll.step = 64)],
  ["the dial", (s) => (s.dial.normal = "音量"), (s) => (s.dial.normal = "縦スクロール")],
  ["the long press", (s) => (s.feel.holdMs = 200), (s) => (s.feel.holdMs = 300)],
  ["the mode", (s) => (s.mode = "Windows"), (s) => (s.mode = "Mac")],
  ["Nav with two keys", (s) => (s.tri = true), (s) => (s.tri = false)],
  ["what a combo does", (s) => (s.combos[0]!.out = "Esc"), (s) => (s.combos[0]!.out = "Lang")],
  ["a combo that is taken away", (s) => (s.combos[3] = J("Esc")), (s) => (s.combos[3] = null)],
  ["a combo that is put back", (s) => (s.combos[0] = null), (s) => (s.combos[0] = { layer: 0, keys: [13, 16], out: "Lang" })],
  ["a replacement that is taken away", (s) => (s.swaps[0] = alt("Esc")), (s) => (s.swaps[0] = null)],
  ["a macro that is taken away", macro("A", "B"), macro()],
];

describe.each(whose)("a change back to what it was before, on a guess (for %s)", (_, belongs) => {
  const left = (origin = defaults()): SyncEvent => ({ type: "restore", origin, draft: change(tap(0, "X"), origin), ...belongs });
  it.each(kinds)("is there after a reload: %s", (_, theirs, back) => {
    const device = change(theirs);
    const on = run([left(), guess(device)]);
    expect(pending(on)).toHaveLength(1);
    const s = sync(on, edit(change(back, on.draft)));
    const n = pending(s).length;
    expect([s.draft, n]).toEqual([change(tap(0, "X")), 1 + diff(device, defaults()).length]);
    for (const then of [s, sync(s, { type: "detach" }), run(two, s)]) {
      const { s: again, count } = open(saves(then));
      expect([count, pending(again).length, again.draft, cut(again)]).toEqual([n, n, s.draft, belongs]);
      expect(again.before!.was).toMatchObject({ device, draft: s.draft });
      for (const e of [guess(device), { type: "attach", device, id: A } as const]) {
        const there = sync(again, e);
        expect([there.attached, there.draft, pending(there).map(unitKey), cut(there)]).toEqual([true, s.draft, pending(s).map(unitKey), belongs]);
      }
      // The one it was made for first has all but that already
      expect(pending(sync(again, { type: "attach", device: defaults(), id: A })).map(unitKey)).toEqual(["key:0:0"]);
    }
  });
  it("is there too where the other macro has the same number", () => {
    // Key 1 plays C before, and A B on the guess. There it is made to play C.
    const [was, device] = [change(macro("C")), change(macro("A", "B"))];
    const on = run([left(was), guess(device)]);
    const s = sync(on, edit(change(macro("C"), on.draft)));
    expect(pending(s).map(unitKey)).toEqual(["macro:0", "key:0:0"]);
    const { s: again, count } = open(saves(s));
    expect([count, sync(again, guess(device)).draft]).toEqual([2, s.draft]);
  });
  it("is there with no room to show it", () => {
    // All eight are in use before, and the guess has one more that is taken away
    const was = change((s) => (s.combos = s.combos.map((_, i) => ({ layer: 1, keys: [i, i + 10], out: "Esc" }))));
    const device = change((s) => (s.combos = [J("Esc"), ...Array(limits.combos - 1).fill(null)]));
    const on = run([left(was), guess(device)]);
    const s = sync(on, edit(change((d) => (d.combos[0] = null), on.draft)));
    expect(pending(s)).toHaveLength(2);
    for (const then of [s, run(two, s)]) {
      const there = sync(open(saves(then)).s, guess(device));
      expect([there.draft, pending(there).length]).toEqual([s.draft, 2]);
    }
  });
  it("counts what the guess had already, too", () => {
    const s = run([left(), guess(change(tap(0, "X"), change(tap(1, "Y")))), edit(change(tap(0, "X")))]);
    expect(pending(s).map(unitKey)).toEqual(["key:0:1"]);
    for (const then of [open(saves(s)).s, run(two, s)]) {
      expect(pending(then).map(unitKey)).toEqual(["key:0:0", "key:0:1"]);
      expect(cut(then)).toEqual(belongs);
    }
  });
  it("is no change any more once it is set back where it is not connected, or given up", () => {
    const device = change(tap(1, "Y"));
    const again = open(saves(run([left(), guess(device), edit(change(tap(0, "X")))]))).s;
    // Only Y → W is left: what another one has in place of Q stays
    const less = sync(again, edit(defaults()));
    expect(pending(less).map(unitKey)).toEqual(["key:0:1"]);
    const other = change((s) => (tap(0, "Z")(s), tap(1, "Y")(s)));
    for (const s of [less, open(saves(less)).s]) {
      const there = sync(s, { type: "attach", device: other, id: A });
      expect([there.draft.layers[0][0].tap, pending(there).map(unitKey)]).toEqual(["Z", ["key:0:1"]]);
    }
    const none = sync(again, { type: "discard" });
    expect([pending(none), saves(none), none.before, owed(none)]).toEqual([[], null, null, null]);
    expect(sync(none, guess(device))).toMatchObject({ attached: true, draft: device });
  });
  it("does not make what is saved grow with every reload, and goes on with new changes", () => {
    const device = change(tap(1, "Y"));
    let s = run([left(), guess(device), edit(change(tap(0, "X")))]);
    const size = saves(s)!.length;
    for (const id of [3, 4, 5, 6]) {
      const draft = change(tap(id, "Z"), s.draft);
      s = run([guess(device), edit(draft)], open(saves(s)).s);
      expect([s.draft, pending(s).length, cut(s)]).toEqual([draft, id, belongs]);
      // Not connected yet when it is changed
      s = open(saves(s)).s;
      expect(Math.abs(saves(s)!.length - size)).toBeLessThan(200);
    }
    // A change made without it is another time
    const late = change(tap(1, "Y"), s.draft);
    expect(pending(sync(s, edit(late)))).toHaveLength(5);
    expect(sync(open(saves(sync(s, edit(late)))).s, guess(device)).draft).toEqual(late);
  });
  it("is over once that was one keyboard, or all of it was written", () => {
    const s = run([left(), guess(change(tap(1, "Y"))), edit(change(tap(0, "X")))]);
    expect(run([{ type: "detach" }, { type: "judged", two: false }], s).before).toBeNull();
    const writes = sync(s, { type: "commit" });
    expect(sync(writes, { type: "written", id: writes.writing!.id, at: 1 }).before).toBeNull();
    // Nothing is asked about it any more once it is known
    const wrong = run(two, s);
    expect(sync(wrong, { type: "judged", two: false })).toBe(wrong);
  });
});

// The same for edits of any kind, in any place
describe("edits of two times, at random", () => {
  const random = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const stir = (r: () => number, from: Settings, times: number) =>
    change((s) => {
      const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
      for (let n = 0; n < times; n++) {
        const id = Math.floor(r() * 4);
        const slot = Math.floor(r() * 3);
        pick<() => void>([
          () => (s.layers[0][id].tap = pick(["Q", "W", "X", "Y"])),
          () => (s.combos[slot] = pick([null, { layer: 0, keys: pick([[5, 6], [6, 7]]), out: pick(["Esc", "Tab", macroAction(slot)]) }])),
          () => (s.swaps[slot] = pick([null, { mod: pick(["Shift", "Alt"]), key: "Bksp", out: pick(["Esc", "Tab"]) }])),
          () => ((s.macros[slot] = { steps: [{ press: pick(["A", "B"]) }] }), (s.layers[0][id].tap = macroAction(slot))),
          () => (s.power.sleepMin = pick([0, 30, 60])),
          () => (s.drum.reverse = pick([true, false])),
          () => (s.pointer.gain = pick([1000, 2000])),
        ])();
      }
      // The same keys, or the same key with the same modifier, only once
      s.combos = s.combos.map((c, i) => (c && s.combos.findIndex((o) => o && o.keys.join() === c.keys.join()) === i ? c : null));
      s.swaps = s.swaps.map((w, i) => (w && s.swaps.findIndex((o) => o?.mod === w.mod) === i ? w : null));
    }, from);
  // The same whatever the numbers of macros, combos and replacements are
  const meant = (s: Settings) => {
    const says = (v: object | null) => v && JSON.stringify(v, (_, x) => (typeof x === "string" && macroSteps(s, x).length ? macroSteps(s, x) : x));
    return { ...s, macros: [], layers: s.layers.map((l) => l.map(says)), combos: s.combos.map(says).sort(), swaps: s.swaps.map(says).sort() };
  };
  const plain = ["key:0:0", "key:0:1", "key:0:2", "key:0:3", "power:sleepMin", "drum:reverse", "pointer:gain"];
  it("come back exactly as they were on the same keyboard, and none is lost on another one", () => {
    let seen = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed * 7919);
      const [was, device] = [stir(r, defaults(), 4), stir(r, defaults(), 4)];
      const left = stir(r, was, 3);
      const belongs = r() < 0.5 ? whose[0][1] : {};
      const on = run([{ type: "restore", origin: was, draft: left, ...belongs }, guess(device)]);
      const since = stir(r, on.draft, 3);
      const s = sync(on, edit(since));
      const text = saves(s);
      if (!diff(was, left).length || !text) continue;
      seen++;
      const { s: again } = open(text);
      const k = keptBy(again);
      expect([sameDraft(text, k.device, k.draft, lasts(k)), meant(sync(again, guess(device)).draft)], `seed ${seed}`).toEqual([true, meant(s.draft)]);
      expect(meant(sync(run(two, s), guess(device)).draft), `seed ${seed}`).toEqual(meant(s.draft));
      // On the one from before: each change is there, the later one if there are two
      const there = sync(again, { type: "attach", device: was, id: A });
      for (const u of diff(on.draft, since).filter((u) => plain.includes(unitKey(u)))) {
        if (u.kind !== "key") expect(differs(there.draft, since, u), `seed ${seed} ${unitKey(u)}`).toBe(false);
        else {
          const [is, want] = [there.draft, since].map((d) => macroSteps(d, d.layers[0][u.id].tap));
          const names = [there.draft, since].map((d) => d.layers[0][u.id].tap);
          if (want.length) expect(is, `seed ${seed} ${unitKey(u)}`).toEqual(want);
          else expect(names[0], `seed ${seed} ${unitKey(u)}`).toBe(names[1]);
        }
      }
    }
    expect(seen).toBeGreaterThan(150);
  }, 30000);
});

describe("the keyboard a write was begun on", () => {
  const X = change(tap(0, "X"));
  const unsent = run([{ type: "attach", device: defaults(), id: A }, edit(X), { type: "detach" }]);
  const lost = (s: SyncState) => sync(s, { type: "failed", id: s.writing!.id, reason: "timeout" });
  it("is none for a change that was never sent, whichever one was connected", () => {
    expect([unsent.id, unsent.bound, cut(unsent)]).toEqual([null, false, {}]);
    // Also from a draft that says a number and nothing else
    expect(run([{ type: "restore", origin: defaults(), draft: X, id: A }])).toMatchObject({ id: null, bound: false });
  });
  it.each([true, false])("is the one in use when that was written to first (a guess: %s)", (guess) => {
    const writes = run([{ type: "attach", device: defaults(), id: B, guess }, { type: "commit" }], unsent);
    for (const s of [writes, lost(writes), sync(lost(writes), { type: "detach" }), run([{ type: "detach" }, { type: "judged", two: true, sent: true }], writes)]) {
      expect(JSON.parse(saves(s)!)).toMatchObject({ bound: true, id: B });
      const again = open(saves(s)).s;
      expect(owed(again)).toMatchObject({ id: B });
      // The first one does not get it, and the other one goes on with it
      expect(sync(again, { type: "attach", device: defaults(), id: A })).toMatchObject({ attached: false, before: again.before });
      expect(sync(again, { type: "attach", device: defaults(), id: A }).refused).not.toBeNull();
      expect(sync(again, { type: "attach", device: defaults(), id: B, guess })).toMatchObject({ attached: true, draft: X, bound: true, id: B });
    }
  });
  it("stays the first one when that is known, whatever the one in use says", () => {
    const s = run([{ type: "restore", origin: defaults(), draft: X, bound: true, id: A }, guess(defaults(), null), { type: "commit" }]);
    for (const then of [s, lost(s)]) expect(JSON.parse(saves(then)!)).toMatchObject({ bound: true, id: A });
  });
  it("is known by what that one held when it says no number", () => {
    const device = change(tap(1, "Y"));
    const s = lost(run([guess(device, null), { type: "commit" }], unsent));
    expect(owed(open(saves(s)).s)).toEqual({ device, tried: change(tap(0, "X"), device), id: null });
  });
  it("is put right by a discard without it, and by nothing else", () => {
    const device = change((s) => (tap(1, "Y")(s), (s.combos[3] = J("Tab"))));
    const s = lost(run([guess(device, B), edit(X), { type: "commit" }], unsent));
    const given = sync(open(saves(s)).s, { type: "discard" });
    expect([given.draft, given.before, owed(given)?.id]).toEqual([device, null, B]);
    // Half of it got there
    const half = s.tried!;
    const there = sync(open(saves(given)).s, { type: "attach", device: half, id: B });
    expect([there.draft, pending(there).length]).toEqual([device, diff(half, device).length]);
  });
  it("gets what its write may have taken along", () => {
    const device = change((s) => (s.combos[3] = { layer: 0, keys: [0, 2], out: "Tab" }));
    const s = lost(run([guess(device, B), { type: "commit" }], unsent));
    const without = change((d) => (d.combos[3] = null), device);
    const there = sync(open(saves(s)).s, guess(without, B));
    expect([there.draft, there.base]).toEqual([change(tap(0, "X"), device), device]);
  });
  // "lost": the report did not arrive. "drop": it did, and the answer to it did not.
  it.each(["lost", "drop"] as const)("is the only one that gets the rest (A, then B, which does not answer, then both again: %s)", async (how) => {
    const [a, b] = [A, B].map((id) => {
      const k = Object.assign(new FakeKeyboard(), { permitted: true });
      k.info.id = id;
      return k;
    });
    let s = unsent;
    const visit = (k: FakeKeyboard) => {
      const t = new WebOmnisTransport({ hid: k.hid }, { timeoutMs: 150 });
      t.owed = () => owed(keptBy(s));
      return t;
    };
    const attach = async (t: WebOmnisTransport) => {
      const { guess, device: { id } } = t.snapshot();
      return sync(s, { type: "attach", device: await t.read(), id, guess: guess === "open" });
    };
    const settle = async (t: WebOmnisTransport) => {
      while (s.writing) s = sync(s, await runWrite(s.writing, (x, reread) => t.write(x, reread)));
    };
    const wrote = (k: FakeKeyboard) => k.log.filter((r) => r[0] === 0x05).length;
    let t = visit(b);
    await t.connect(false);
    s = await attach(t);
    expect(s.before?.guess).toBe(true);
    b.fault = (r) => (r[0] === 0x05 ? how : undefined);
    s = sync(s, { type: "commit" });
    await settle(t);
    expect([wrote(a), wrote(b) > 0, JSON.parse(saves(s)!).id]).toEqual([0, true, B]);
    b.fault = null;
    await t.disconnect();
    s = open(saves(s)).s;
    await expect(visit(a).connect(false)).rejects.toBeInstanceOf(OtherKeyboard);
    expect(wrote(a)).toBe(0);
    t = visit(b);
    expect(await t.connect(false)).toBe(true);
    s = await attach(t);
    expect(pending(s)).toHaveLength(how === "lost" ? 1 : 0);
    s = sync(s, { type: "commit" });
    await settle(t);
    expect([pending(s), wrote(a), diff(await t.read(), X)]).toEqual([[], 0, []]);
    await t.disconnect();
    s = run([{ type: "detach" }, { type: "judged", two: t.snapshot().guess === "two" }], s);
    expect([saves(s), owed(keptBy(s))]).toEqual([null, null]);
  });
});

// PR #32 review, round 5: what was added and taken away again before it was ever
// written is no change, so the one that another keyboard has there stays.
describe("what was added and taken away again", () => {
  const empty = change((s) => ((s.power.sleepMin = 60), s.combos.fill(null)));
  const sleep: Change = (s) => (s.power.sleepMin = 30);
  const fill: Change = (s) => {
    s.combos = s.combos.map((_, i) => ({ layer: 1, keys: [i, i + 10], out: "Del" }));
    s.swaps = s.swaps.map((_, i) => ({ mod: "Ctrl", key: "QWERTYUI"[i], out: "Del" }));
  };
  const plays = (id: number, slot: number, press: string): Change => (s) => {
    s.macros[slot] = { steps: [{ press }] };
    s.layers[0][id].tap = macroAction(slot);
  };
  const W = (more: object): Change => (s) => void Object.assign(s.layers[0][1], more);
  // [what, added, what the other one has]
  const added: [string, Change, Change][] = [
    ...([["in the same place", 0, () => {}], ["in another place", 5, () => {}], ["with all places taken", 5, fill]] as const).flatMap(([where, at, rest]): [string, Change, Change][] => [
      [`a combo, ${where}`, (s) => (s.combos[0] = J("Esc")), (s) => (rest(s), (s.combos[at] = { ...J("Tab"), keys: [2, 1] }))],
      [`a replacement, ${where}`, (s) => (s.swaps[0] = alt("Esc")), (s) => (rest(s), (s.swaps[at] = alt("Tab")))],
    ]),
    ["a combo, with all places taken by others", (s) => (s.combos[0] = J("Esc")), fill],
    ["a replacement, with all places taken by others", (s) => (s.swaps[0] = alt("Esc")), fill],
    ["a combo that plays a macro", (s) => (plays(1, 0, "A")(s), (s.combos[0] = J(macroAction(0)))), (s) => (plays(9, 0, "B")(s), (s.combos[4] = J(macroAction(0))))],
    ["a macro on the same key", plays(1, 0, "A"), plays(1, 0, "B")],
    ["a macro on another key", plays(1, 0, "A"), plays(9, 0, "B")],
    ["a macro that nothing plays", plays(1, 0, "A"), (s) => (s.macros[0] = { steps: [{ press: "B" }] })],
    ["a macro, with all places taken", plays(1, 0, "A"), (s) => s.macros.forEach((_, i) => plays(i + 1, i, "B")(s))],
    ["a key", W({ tap: "X" }), W({ tap: "Y" })],
    ["a long press", W({ hold: "Shift" }), W({ hold: "Ctrl" })],
    ["pressing twice", W({ double: "X" }), W({ double: "Y" })],
    ["the drum", (s) => (s.drum.glideMs = 800), (s) => (s.drum.glideMs = 500)],
    ["the trackball", (s) => (s.pointer.gain = 2000), (s) => (s.pointer.gain = 1500)],
    ["the mode", (s) => (s.mode = "Windows"), (s) => (s.mode = "Windows")],
  ];
  const on = (device: Settings, id: string): SyncEvent => ({ type: "attach", device, id });
  const again = (s: SyncState) => open(saves(s)).s;
  // Taken away with no keyboard there, or on the one it was looked at on
  const left = (add: Change, when: string, device = empty) => {
    const [less, more] = [change(sleep, device), change((s) => (sleep(s), add(s)), device)];
    const [first, then] = when === "without a keyboard" ? [less, more] : [more, less];
    const s = again(run([guess(device), edit(then)], again(run([guess(device), edit(first)]))));
    return when === "without a keyboard" ? again(sync(s, edit(less))) : s;
  };
  describe.each(["without a keyboard", "on a guess"])("%s", (when) => {
    it.each(added)("leaves the other keyboard as it is: %s", (_, add, has) => {
      const s = left(add, when);
      expect(pending(s).map(unitKey)).toEqual(["power:sleepMin"]);
      const other = change(has, empty);
      for (const e of [on(other, B), guess(other, B)]) {
        const there = sync(s, e);
        expect([there.attached, pending(there).map(unitKey), there.draft]).toEqual([true, ["power:sleepMin"], change(sleep, other)]);
      }
      // And the first one, too
      expect(sync(s, on(empty, A)).draft).toEqual(change(sleep, empty));
    });
  });
  it("is over when it is added once more, or is another one in the end", () => {
    const s = left((s) => (s.combos[0] = J("Esc")), "without a keyboard");
    const other = change((s) => (s.combos[5] = J("Tab")), empty);
    const once = sync(again(sync(s, edit(change((s) => (s.combos[0] = J("Lang")), s.draft)))), on(other, B));
    expect([pending(once).map(unitKey), once.draft.combos[5]]).toEqual([["combo:5", "power:sleepMin"], J("Lang")]);
    // W and E became W and R: that is what was added, and W and E stay
    const WR = { layer: 0, keys: [1, 3], out: "Esc" };
    const more = again(run([guess(empty), edit(change((s) => (s.combos[0] = J("Esc")), change(sleep, empty)))], again(run([guess(empty), edit(change(sleep, empty))]))));
    const there = sync(again(sync(more, edit(change((s) => (s.combos[0] = WR), more.draft)))), on(other, B));
    expect([pending(there).map(unitKey), there.draft.combos[0], there.draft.combos[5]]).toEqual([["combo:0", "power:sleepMin"], WR, J("Tab")]);
  });
  it.each([0, 5])("is not what was there and is taken away: that goes from the other one as well (place %i)", (at) => {
    const device = change((s) => ((s.combos[0] = J("Esc")), (s.swaps[0] = alt("Esc"))), empty);
    const other = change((s) => ((s.combos[at] = J("Tab")), (s.swaps[at] = alt("Tab"))), empty);
    const gone: Change = (s) => ((s.combos[0] = null), (s.swaps[0] = null));
    const first = again(run([guess(device), edit(change(sleep, device))]));
    // On the keyboard, and without one
    const a = again(run([guess(device), edit(change(gone, first.draft))], first));
    const b = again(sync(again(run([guess(device), edit(change(W({ tap: "X" }), first.draft))], first)), edit(change((s) => (gone(s), W({ tap: "W" })(s)), first.draft))));
    for (const s of [a, b]) {
      const there = sync(s, on(other, B));
      expect([pending(there).map(unitKey), there.draft]).toEqual([[`combo:${at}`, `swap:${at}`, "power:sleepMin"], change(sleep, empty)]);
    }
  });
  it("leaves what a write that was cut off took along to be put back", () => {
    // W is to be X there, which takes W and E off the keyboard for a moment
    const device = change((s) => (s.combos[2] = J("Tab")), empty);
    const first = run([{ type: "restore", origin: empty, draft: change(sleep, empty) }, guess(device), edit(change((s) => (sleep(s), W({ tap: "X" })(s)), device)), { type: "commit" }]);
    const s = again(sync(first, { type: "failed", id: first.writing!.id, reason: "timeout" }));
    const half = change((s) => ((s.combos[2] = null), W({ tap: "X" })(s)), device);
    const since = [s, again(sync(again(sync(s, edit(change((s) => (s.swaps[0] = alt("Esc")), s.draft)))), edit(s.draft)))];
    for (const s of since) {
      expect(sync(s, on(half, B)).refused).not.toBeNull();
      const there = sync(s, on(half, A));
      expect([there.draft, there.bound, there.base.combos]).toEqual([change((s) => (sleep(s), W({ tap: "X" })(s)), device), true, device.combos]);
    }
  });
});
