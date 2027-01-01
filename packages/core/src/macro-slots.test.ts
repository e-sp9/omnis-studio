// Where the macros of edits go on the keyboard they are laid on. Each of them gets a
// slot of its own there, whatever steps are in the others: two keys that play the same
// steps from two slots on screen go on doing so, and so the steps of one can be edited
// later without changing the other (PR #32 review, round 7).
import { describe, expect, it } from "vitest";
import {
  defaults, diff, initialSync, limits, macroAction, macroSlot, pending, playedSlots, rebase, sync,
  type Macro, type Settings, type SyncEvent, type SyncState,
} from "./index";

const [A, B] = ["a1b2c3d4e5f60718", "0f1e2d3c4b5a6978"];
type Change = (s: Settings) => void;
const change = (from: Settings, ...all: Change[]) => {
  const s = structuredClone(from);
  for (const f of all) f(s);
  return s;
};
const steps = (text: string): Macro => ({ steps: [...text].map((press) => ({ press })) });
const has = (slot: number, text: string | null): Change => (s) => void (s.macros[slot] = text === null ? null : steps(text));
const tap = (id: number, to: string): Change => (s) => void (s.layers[0][id].tap = to);
const hold = (id: number, to: string): Change => (s) => void (s.layers[0][id].hold = to);
const plays = (id: number, slot: number, text: string): Change => (s) => (has(slot, text)(s), tap(id, macroAction(slot))(s));
const sleep = (min: Settings["power"]["sleepMin"]): Change => (s) => void (s.power.sleepMin = min);
const busy = (count: number): Change => (s) => {
  for (let slot = 0; slot < count; slot++) plays(slot + 5, slot, "Z")(s);
};
const slot = (s: Settings, id: number) => macroSlot(s.layers[0][id].tap);

const edit = (draft: Settings): SyncEvent => ({ type: "edit", draft, bulk: true });
const on = (device: Settings, id = A): SyncEvent => ({ type: "attach", device, id });
// Written to the end: what the keyboard holds then
const written = (s: SyncState) => {
  let to = sync(s, { type: "commit" });
  while (to.writing) to = sync(to, { type: "written", id: to.writing.id, at: 0 });
  expect([pending(to), to.failure]).toEqual([[], null]);
  return to;
};

const [Q, W, E] = [0, 1, 2];
const own = change(defaults(), sleep(60));

describe("two keys with the same steps in two slots", () => {
  const both: Change = (s) => (plays(W, 0, "A")(s), plays(E, 1, "A")(s));
  const held: Change = (s) => (hold(W, "Shift")(s), hold(E, "Ctrl")(s));
  const made: [string, Settings, Settings][] = [
    ["made without a keyboard", defaults(), change(defaults(), both, held)],
    ["that were there, and get a long press", change(defaults(), both), change(defaults(), both, held)],
  ];
  const theirs: [string, Change][] = [
    ["Q plays the same steps from the third one", plays(Q, 2, "A")],
    ["the third one has the same steps, and nothing plays them", has(2, "A")],
    ["W, E and Q all play the third one", (s) => (plays(Q, 2, "A")(s), tap(W, macroAction(2))(s), tap(E, macroAction(2))(s))],
    ["the first two are others, and Q plays the third one", (s) => (busy(2)(s), plays(Q, 2, "A")(s))],
    ["the first three all have the same steps, and Q plays the first one", (s) => (plays(Q, 0, "A")(s), has(1, "A")(s), has(2, "A")(s))],
  ];
  describe.each(made)("%s", (_, origin, draft) => {
    it.each(theirs)("stay two, and apart from Q, where %s", (_, has) => {
      const device = change(defaults(), has);
      const there = sync(sync(initialSync(defaults(), "batch"), { type: "restore", origin, draft }), on(device));
      const at = [slot(there.draft, W), slot(there.draft, E)];
      expect(new Set([...at, slot(device, Q)]).size).toBe(3);
      for (const i of at) expect(there.draft.macros[i!]).toEqual(steps("A"));
      const s = written(there);
      expect(s.device).toEqual(there.draft);
      // Written, and then only the steps of W are changed
      const more = written(sync(s, edit(change(s.draft, (d) => (d.macros[at[0]!] = steps("X"))))));
      const does = (id: number) => more.device.macros[slot(more.device, id) ?? -1] ?? more.device.layers[0][id].tap;
      expect([does(W), does(E), does(Q)]).toEqual([steps("X"), steps("A"), slot(device, Q) === null ? "Q" : steps("A")]);
      expect([more.device.layers[0][W].hold, more.device.layers[0][E].hold]).toEqual(["Shift", "Ctrl"]);
    });
  });
  it("go on sharing one, also with a key that was not changed", () => {
    const one: Change = (s) => (plays(W, 0, "A")(s), tap(E, macroAction(0))(s), tap(Q, macroAction(0))(s));
    const origin = change(defaults(), one);
    const device = change(origin, plays(Q, 4, "A"), has(0, "D"), tap(W, "W"), tap(E, "E"));
    const r = rebase(origin, change(origin, held), device);
    expect([Q, W, E].map((id) => slot(r, id))).toEqual([4, 4, 4]);
    expect(r.macros[0]).toEqual(steps("D"));
  });
  it("do not both go to the slot of a key that plays each of them", () => {
    const origin = change(defaults(), both, tap(Q, macroAction(0)), hold(Q, macroAction(1)));
    const device = change(defaults(), plays(Q, 3, "A"), hold(Q, macroAction(3)));
    const r = rebase(origin, change(origin, held), device);
    expect([slot(r, Q), slot(r, W)]).toEqual([3, 3]);
    expect(slot(r, E)).not.toBe(3);
    expect(r.macros[slot(r, E)!]).toEqual(steps("A"));
  });
  it("are turned down where there is room for one only, and nothing is merged to make it fit", () => {
    const s = sync(initialSync(defaults(), "batch"), edit(made[0][2]));
    const there = sync(s, on(change(defaults(), busy(15))));
    expect([there.attached, there.refused?.reason]).toEqual([false, expect.stringContaining(`連続手順が ${limits.macros} 個すべて使われている`)]);
    expect(there.draft).toEqual(s.draft);
  });
});

// PR #32 review, round 8, Major 2
describe("one key, combo or replacement with the same steps in two places", () => {
  const two: Change = (s) => (has(0, "A")(s), has(1, "A")(s));
  const at = [macroAction(0), macroAction(1)];
  type Place = [string, (one: string, other: string) => Change];
  const key = (one: "tap" | "hold" | "double" | "again", other: typeof one): Place => [
    `${one} and ${other}`, (a, b) => (s) => void Object.assign(s.layers[0][Q], { tap: "Q", hold: "None", double: "None" }, { [one]: a, [other]: b }),
  ];
  const places = (["tap", "hold", "double", "again"] as const).flatMap((one, i, all) => all.slice(i + 1).map((other) => key(one, other)));
  const swap: Place = ["key and out of a replacement", (key, out) => (s) => void (s.swaps[0] = { mod: "Alt", key, out })];
  describe.each([...places, swap])("%s", (_, put) => {
    it.each([0, 1])("W goes on sharing the one it shared (%i), and no other", (i) => {
      const origin = change(defaults(), two, put(at[0], at[1]), tap(W, at[i]));
      const device = change(origin, tap(E, "Z"));
      const s = written(sync(sync(initialSync(defaults(), "batch"), { type: "restore", origin, draft: change(origin, hold(W, "Ctrl")) }), on(device)));
      expect(s.device).toEqual(change(device, hold(W, "Ctrl")));
      // The steps of W are changed later
      const more = change(s.draft, has(slot(s.draft, W)!, "X"));
      expect(more.macros.slice(0, 2)).toEqual([steps(i ? "A" : "X"), steps(i ? "X" : "A")]);
      // The same where the keyboard has them the other way round
      const turned = change(device, put(at[1], at[0]), tap(W, at[1 - i]));
      expect(rebase(origin, change(origin, hold(W, "Ctrl")), turned)).toEqual(change(turned, hold(W, "Ctrl")));
    });
  });
});

describe("the slot of a macro", () => {
  const one = (device: Settings, origin = own, draft = change(own, sleep(30), plays(W, 0, "A"))) => rebase(origin, draft, device);
  it.each([
    ["an empty one, when the first has another that nothing plays", has(0, "D"), 1],
    ["an empty one, when both have others that nothing plays", (s) => (has(0, "D")(s), has(1, "F")(s)), 2],
    ["the one that has the same steps, when nothing plays them", has(4, "A"), 4],
    ["the one this key plays already", plays(W, 5, "A"), 5],
    ["the last empty one", busy(15), 15],
    ["the last empty one, when most of them are not played", (s) => (busy(3)(s), s.macros.forEach((m, i) => !m && i < 15 && has(i, "D")(s))), 15],
    ["one that nothing plays, when none is empty", (s) => (busy(15)(s), has(15, "D")(s)), 15],
  ] as [string, Change, number][])("is %s", (_, theirs, at) => {
    const device = change(own, theirs);
    expect(one(device)).toEqual(change(device, sleep(30), plays(W, at, "A")));
  });
  it("is the one it was made from, unless something that was not changed plays that", () => {
    const origin = change(own, plays(W, 0, "A"));
    const draft = change(origin, has(0, "AB"));
    for (const device of [origin, change(own, plays(W, 7, "A"))]) expect(one(device, origin, draft)).toEqual(change(device, has(slot(device, W)!, "AB")));
    const shared = change(own, plays(W, 7, "A"), tap(E, macroAction(7)));
    expect(one(shared, origin, draft)).toEqual(change(shared, plays(W, 0, "AB")));
  });
});

describe("a macro that was taken away", () => {
  const was = change(own, plays(W, 0, "A"));
  const gone = change(was, has(0, null), tap(W, "W"));
  it("goes from the other keyboard as well", () => {
    for (const theirs of [plays(W, 0, "A"), plays(W, 5, "A"), has(0, "A")]) expect(rebase(was, gone, change(own, theirs, has(9, "D")))).toEqual(change(own, has(9, "D")));
  });
  it("stays where another key plays it, and where it has other steps", () => {
    for (const theirs of [plays(E, 0, "A"), has(0, "AB")]) expect(rebase(was, gone, change(own, theirs))).toEqual(change(own, theirs));
  });
});

it("one that nothing plays, as from a file, goes along, and is changed or taken away once", () => {
  const device = change(own, has(0, "D"), has(3, "C"));
  expect(rebase(own, change(own, has(0, "A")), device)).toEqual(change(device, has(1, "A")));
  for (const text of [null, "AB"]) expect(rebase(change(own, has(0, "A")), change(own, has(0, text)), change(own, has(0, "A"), has(4, "A")))).toEqual(change(own, has(0, text), has(4, "A")));
});

it("a combo or a replacement that is only in another slot on screen is no change", () => {
  const J = (out: string) => ({ layer: 0, keys: [1, 2], out });
  const at = (slot: number, out: string): Change => (s) => ((s.combos[slot] = J(out)), (s.swaps[slot] = { mod: "Alt", key: "Bksp", out }));
  const r = rebase(change(own, at(3, "Esc")), change(own, at(5, "Esc"), sleep(30)), change(own, at(2, "Tab")));
  expect(r).toEqual(change(own, at(2, "Tab"), sleep(30)));
});

describe("a write of macros that was cut off, and then set back", () => {
  const was = change(own, plays(W, 0, "AB"));
  const cutAt = (device: Settings, to: Change, off: (s: Settings) => Settings) => {
    const s = [on(device), edit(change(device, to)), { type: "commit" } as const].reduce(sync, initialSync(defaults(), "batch"));
    expect(s.writing!.unit.kind).toBe("macro");
    const lost = [{ type: "failed", id: s.writing!.id, reason: "timeout" }, { type: "detach" }] as SyncEvent[];
    const t = lost.reduce(sync, s);
    return sync(t, edit(off(t.draft)));
  };
  const device = change(own, has(0, "AB"));
  it("puts back the one that nothing plays", () => {
    for (const to of [(s: Settings) => (has(0, null)(s), plays(W, 1, "C")(s)), plays(W, 0, "ABC")])
      for (const now of [null, "A", "AB", "ABC"]) {
        const s = cutAt(device, to, () => device);
        expect(sync(s, on(change(device, has(0, now)), B)).refused).not.toBeNull();
        expect(sync(s, on(change(device, has(0, now)))).draft).toEqual(device);
      }
  });
  it("leaves no beginning of a macro behind", () => {
    const s = cutAt(was, has(0, "CC"), (s) => change(s, has(0, null), plays(W, 3, "AB")));
    for (const now of ["A", "AB", "C", "CC"]) expect(sync(s, on(change(was, has(0, now)))).draft).toEqual(change(own, plays(W, 3, "AB")));
  });
});

// Many times over: edits of any kind in any place, on a keyboard that holds anything.
// What is expected is worked out here, one thing at a time.
describe("edits at random", () => {
  const random = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const text = (m: Macro | null) => m && JSON.stringify(m.steps);
  // What everything does, by what it is for, and the macros it plays
  type Does = Map<string, { does: string; plays: number[]; places: (number | null)[] }>;
  const all = (s: Settings): Does => {
    const to: Does = new Map();
    const add = (name: string, ...actions: (string | undefined)[]) => {
      const slots = actions.map((a) => macroSlot(a ?? ""));
      to.set(name, { does: JSON.stringify(slots.map((slot, i) => (slot === null ? actions[i] : text(s.macros[slot])))), plays: slots.filter((x) => x !== null), places: slots });
    };
    s.layers[0].forEach((b, id) => add(`key ${id}`, b.tap, b.hold, b.double));
    for (const c of s.combos) if (c) add(`combo ${c.keys}`, c.out);
    for (const w of s.swaps) if (w) add(`swap ${w.mod} ${w.key}`, w.out);
    add("sleep", `${s.power.sleepMin}`);
    add("pointer", `${s.pointer.gain}`);
    add("drum", `${s.drum.glideMs}`);
    return to;
  };
  // A macro that is not played any more goes, as on the page
  const tidy = (before: Settings, s: Settings) => {
    const [was, now] = [playedSlots(before), playedSlots(s)];
    s.macros = s.macros.map((m, i) => (was.has(i) && !now.has(i) ? null : m));
    return s;
  };
  const stir = (r: () => number, from: Settings, times: number, board = false) => {
    const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
    let to = from;
    for (let n = 0; n < times; n++) {
      const s = structuredClone(to);
      const key = s.layers[0][Math.floor(r() * 5)];
      const played = playedSlots(s);
      const empty = s.macros.findIndex((m, i) => !m && !played.has(i));
      const fresh = () => (empty < 0 ? "X" : (has(empty, pick(["A", "A", "B", "AB"]))(s), macroAction(empty)));
      const list = <T extends object>(slots: (T | null)[], is: (v: T) => boolean, v: T) => {
        const at = slots.findIndex((x) => x && is(x));
        slots[at >= 0 ? at : pick([slots.indexOf(null), slots.lastIndexOf(null)])] = r() < 0.3 ? null : v;
      };
      const record = () => void (key.tap = fresh());
      pick<() => void>([
        record, record, record,
        () => void (key.hold = fresh()),
        () => void (key.tap = pick(["Q", "W", "X"])),
        () => { const at = macroSlot(key.tap); if (at !== null) has(at, pick(["B", "AB", "C"]))(s); },
        () => void (key.tap = s.layers[0][Math.floor(r() * 5)].tap),
        () => { const keys = pick([[5, 6], [6, 7]]); list(s.combos, (c) => c.keys.join() === keys.join(), { layer: 0, keys, out: pick(["Esc", fresh()]) }); },
        () => { const mod = pick(["Shift", "Alt"] as const); list(s.swaps, (w) => w.mod === mod, { mod, key: "Bksp", out: pick(["Esc", fresh()]) }); },
        () => void (s.power.sleepMin = pick([0, 30, 60])),
        () => void (s.pointer.gain = pick([1000, 2000])),
        () => void (s.drum.glideMs = pick([384, 800])),
      ])();
      // One that was made above and is not used
      if (empty >= 0 && !playedSlots(s).has(empty)) s.macros[empty] = null;
      if (board && r() < 0.3) { const at = Math.floor(r() * 5); if (!playedSlots(s).has(at)) has(at, pick(["A", "B", "D"]))(s); }
      to = tidy(to, s);
    }
    return to;
  };
  it("change just what was changed, and share a slot only where they did on screen", () => {
    const seen = { runs: 0, alike: 0, refused: 0 };
    for (let seed = 1; seed <= 500; seed++) {
      const r = random(seed * 7919);
      const origin = stir(r, defaults(), 5, true);
      const draft = stir(r, origin, 1 + Math.floor(r() * 4));
      if (!diff(origin, draft).length) continue;
      const [was, want] = [all(origin), all(draft)];
      const changed = new Set([...new Set([...was.keys(), ...want.keys()])].filter((n) => was.get(n)?.does !== want.get(n)?.does || `${was.get(n)?.plays}` !== `${want.get(n)?.plays}`));
      for (const room of ["some", "one place", "none"]) {
        const device = structuredClone(stir(r, r() < 0.5 ? origin : defaults(), 4, true));
        if (room !== "some") for (let i = 0, id = 10; i < (room === "none" ? 16 : 15); i++) if (!device.macros[i]) plays(id++, i, "Z")(device);
        const why = `seed ${seed}, ${room}`;
        const has = all(device);
        const stays = new Set([...has].flatMap(([n, v]) => (changed.has(n) ? [] : v.plays)));
        const goes = new Set([...changed].flatMap((n) => want.get(n)?.plays ?? []));
        let to: Settings;
        try {
          to = rebase(origin, draft, device);
        } catch {
          seen.refused++;
          expect(stays.size + goes.size, why).toBeGreaterThan(limits.macros);
          continue;
        }
        seen.runs++;
        const is = all(to);
        for (const n of new Set([...has.keys(), ...want.keys(), ...is.keys()])) {
          const ought = (changed.has(n) ? want : has).get(n);
          expect(is.get(n)?.does, `${why}: ${n}`).toBe(ought?.does);
          // (Under its own numbers)
          if (!changed.has(n)) expect(is.get(n), `${why}: ${n}`).toEqual(ought);
        }
        // Each macro that a change plays, by its number on screen and there
        const where = new Map<number, number>();
        for (const n of changed) want.get(n)?.plays.forEach((i, k) => {
          const at = is.get(n)!.plays[k];
          expect(where.get(i) ?? at, `${why}: ${n}`).toBe(at);
          where.set(i, at);
        });
        expect(new Set(where.values()).size, why).toBe(where.size);
        for (const [i, at] of where) {
          if (!stays.has(at)) continue;
          // Something that was not changed plays it: that did so on screen, too, and there
          // in the same place
          expect([...want].some(([n, v]) => !changed.has(n) && v.places.some((slot, k) => slot === i && has.get(n)?.places[k] === at)), `${why}: macro ${i}`).toBe(true);
        }
        if (new Set([...where.keys()].map((i) => text(draft.macros[i]))).size < where.size) seen.alike++;
        // What nothing plays there stays, unless it was taken away or changed here
        const played = playedSlots(device);
        if (!to.macros.includes(null)) continue;
        device.macros.forEach((m, i) => {
          if (!m || played.has(i) || text(to.macros[i]) === text(m)) return;
          expect([text(origin.macros[i]), text(origin.macros[i]) === text(draft.macros[i])], `${why}: macro ${i}`).toEqual([text(m), false]);
        });
      }
    }
    expect(seen.runs, JSON.stringify(seen)).toBeGreaterThan(600);
    expect(seen.alike, JSON.stringify(seen)).toBeGreaterThan(60);
    expect(seen.refused, JSON.stringify(seen)).toBeGreaterThan(15);
  }, 120_000);
});
