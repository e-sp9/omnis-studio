// What is left of edits made at several times (PR #32 review, round 6): each thing
// counts once, by what it was before all of them and by what it is in the end. A macro
// goes by the keys that play it and not by its steps or its number: two can have the
// same steps, and another keyboard has its own ones under the same numbers.
import { describe, expect, it } from "vitest";
import {
  defaults, diff, initialSync, kept, lasts, limits, macroAction, macroSlot, pending, playedSlots, restoreDraft, saveDraft, sync, unitKey,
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
const plays = (id: number, slot: number, text: string): Change => (s) => (has(slot, text)(s), tap(id, macroAction(slot))(s));
const sleep = (min: Settings["power"]["sleepMin"]): Change => (s) => void (s.power.sleepMin = min);

const edit = (draft: Settings): SyncEvent => ({ type: "edit", draft, bulk: true });
const on = (device: Settings, id: string, guess = false): SyncEvent => ({ type: "attach", device, id, guess });
// Saved and read again, as when the page is loaded once more
const reload = (s: SyncState) => {
  const k = kept(s);
  const r = restoreDraft(saveDraft(k.device, k.draft, new Date(0), lasts(k))!);
  if (!r.ok) throw Error(r.reason);
  return sync(initialSync(defaults(), "batch"), { type: "restore", ...r.saved });
};
const left = (s: SyncState) => pending(s).map(unitKey);
// Written to the end: what the keyboard holds then
const written = (s: SyncState) => {
  let to = sync(s, { type: "commit" });
  while (to.writing) to = sync(to, { type: "written", id: to.writing.id, at: 0 });
  expect([left(to), to.failure]).toEqual([[], null]);
  return to.device;
};

const [W, E] = [1, 2];
const own = change(defaults(), sleep(60));
// The time to sleep is left unwritten, the page is loaded again and goes on with the
// keyboard by itself. There it is changed to `since`, and without one to `then`.
const twice = (device: Settings, since: Change, then: (draft: Settings) => Settings) => {
  const first = reload([on(device, A), edit(change(device, sleep(30)))].reduce(sync, initialSync(defaults(), "batch")));
  const there = sync(first, on(device, A, true));
  const more = reload(sync(there, edit(change(there.draft, since))));
  return reload(sync(more, edit(then(more.draft))));
};

describe("two keys that were given the same steps, one of them set back", () => {
  const both: Change = (s) => (plays(W, 0, "A")(s), plays(E, 1, "A")(s));
  const back: [string, number, (s: Settings) => Settings][] = [
    ["the first", E, (s) => change(s, has(0, null), tap(W, "W"))],
    ["the second", W, (s) => change(s, has(1, null), tap(E, "E"))],
  ];
  const busy = (count: number): Change => (s) => {
    for (let slot = 0; slot < count; slot++) plays(slot + 5, slot, "Z")(s);
  };
  // [what the other one has, where the macro goes]
  const others: [string, Change, number][] = [
    ["another macro in the first place, that nothing plays", has(0, "D"), 1],
    ["others in both places, that nothing plays", (s) => (has(0, "D")(s), has(1, "F")(s)), 2],
    ["one with the same steps, that nothing plays", has(4, "A"), 4],
    ["15 of 16 places taken", busy(15), 15],
    ["15 of 16 places taken, most of them by what nothing plays", (s) => (busy(3)(s), s.macros.forEach((m, i) => !m && i < 15 && has(i, "D")(s))), 15],
  ];
  describe.each(back)("%s", (_, other, off) => {
    it.each(others)("writes one macro only, to a keyboard with %s", (_, theirs, slot) => {
      const s = twice(own, both, off);
      const device = change(own, theirs);
      for (const guess of [false, true]) {
        const there = sync(s, on(device, B, guess));
        expect(there.refused).toBeNull();
        const at = there.draft.macros.findIndex((_, i) => there.draft.layers[0][other].tap === macroAction(i));
        expect(there.draft).toEqual(change(device, sleep(30), plays(other, at, "A")));
        // (One with the same steps is there already: either place will do)
        if (slot !== 4) expect(at).toBe(slot);
        expect(left(there)).toContain(`key:0:${other}`);
        expect(written(there)).toEqual(there.draft);
      }
      // And on the first one
      expect(sync(s, on(own, A)).draft).toEqual(s.draft);
    });
    it("is turned down only where all 16 are played", () => {
      const s = twice(own, both, off);
      const there = sync(s, on(change(own, busy(16)), B));
      expect([there.attached, there.refused?.reason]).toEqual([false, expect.stringContaining(`連続手順が ${limits.macros} 個すべて使われている`)]);
      expect(there.draft).toEqual(s.draft);
    });
  });
  it("goes for one place that both of them play, too", () => {
    const s = twice(own, (s) => (plays(W, 0, "A")(s), tap(E, macroAction(0))(s)), (s) => change(s, tap(W, "W")));
    const device = change(own, has(0, "D"));
    expect(sync(s, on(device, B)).draft).toEqual(change(device, sleep(30), plays(E, 1, "A")));
  });
});

describe("a macro that was there, changed and set back", () => {
  const was = change(own, plays(W, 0, "A"));
  const edits: [string, Change][] = [
    ["taken away", (s) => (has(0, null)(s), tap(W, "W")(s))],
    ["given other steps", has(0, "AB")],
    ["replaced by another one", (s) => (has(0, null)(s), plays(W, 3, "B")(s))],
    ["replaced by another one in its place", (s) => (plays(W, 0, "B")(s), plays(E, 1, "B")(s))],
  ];
  it.each(edits)("is no change: %s", (_, since) => {
    const s = twice(was, since, () => change(was, sleep(30)));
    expect(left(s)).toEqual(["power:sleepMin"]);
    const others: Change[] = [
      ...[0, 5].map((slot) => has(slot, "A")),
      ...[0, 5].map((slot) => plays(W, slot, "A")),
      (s) => (plays(E, 0, "A")(s), has(1, "AB")(s), has(3, "B")(s)),
      (s) => s.macros.forEach((_, i) => has(i, "A")(s)),
    ];
    for (const theirs of others)
      for (const guess of [false, true]) {
        const device = change(own, theirs);
        const there = sync(s, on(device, B, guess));
        expect([left(there), there.draft]).toEqual([["power:sleepMin"], change(device, sleep(30))]);
        expect(written(there)).toEqual(change(device, sleep(30)));
      }
    expect(sync(s, on(was, A)).draft).toEqual(change(was, sleep(30)));
  });
  it("is no change when it is recorded again in another place, where the one in between had none", () => {
    // That one has other macros in the first places, so W plays the third one there
    const s0 = reload([on(was, A), edit(change(was, sleep(30), has(0, "AB")))].reduce(sync, initialSync(defaults(), "batch")));
    const there = sync(s0, on(change(own, plays(5, 0, "C"), plays(6, 1, "D")), B, true));
    expect(there.draft.layers[0][W].tap).toBe(macroAction(2));
    const s = reload(sync(reload(sync(there, edit(change(there.draft, tap(7, "X"))))), edit(change(there.draft, tap(7, "X"), has(2, "A")))));
    for (const theirs of [has(0, "A"), has(2, "A"), plays(W, 4, "C")])
      expect(sync(s, on(change(own, theirs), B)).draft).toEqual(change(own, theirs, sleep(30), tap(7, "X")));
  });
  it("is one that only went along with the key on a keyboard without it, too", () => {
    // W got a long press as well, and that keyboard has nothing there
    const s0 = reload([on(was, A), edit(change(was, (s) => (s.layers[0][W].hold = "Shift")))].reduce(sync, initialSync(defaults(), "batch")));
    const there = sync(s0, on(own, B, true));
    expect(there.draft.macros[0]).toEqual(steps("A"));
    const more = reload(sync(there, edit(change(there.draft, sleep(30)))));
    const s = reload(sync(more, edit(change(more.draft, (s) => (s.layers[0][W].hold = "None")))));
    expect(left(s)).toEqual(["power:sleepMin"]);
    expect(sync(s, on(own, B)).draft).toEqual(change(own, sleep(30)));
  });
});

describe("a macro that was there and is really taken away", () => {
  const was = change(own, plays(W, 0, "A"));
  const gone: Change = (s) => (has(0, null)(s), tap(W, "W")(s));
  // On the keyboard, and without one
  const ways = [twice(was, gone, (s) => change(s, tap(5, "X"))), twice(was, tap(5, "X"), (s) => change(s, gone))];
  it("goes from the other keyboard as well", () => {
    for (const s of ways)
      for (const theirs of [plays(W, 0, "A"), plays(W, 5, "A"), has(0, "A")])
        expect(written(sync(s, on(change(own, theirs, has(9, "D")), B)))).toEqual(change(own, sleep(30), tap(5, "X"), has(9, "D")));
  });
  it("stays once a keyboard in between has it, for another key: then it is on screen", () => {
    const first = reload([on(was, A), edit(change(was, gone))].reduce(sync, initialSync(defaults(), "batch")));
    const there = sync(first, on(change(own, plays(E, 0, "A")), B, true));
    const s = reload(sync(there, edit(change(there.draft, tap(5, "X")))));
    expect(s.draft).toEqual(change(own, plays(E, 0, "A"), tap(5, "X")));
    const device = change(own, has(0, "A"));
    expect(sync(s, on(device, B)).draft).toEqual(change(device, tap(5, "X")));
  });
  it("stays where another key plays it, and where it has other steps", () => {
    for (const s of ways)
      for (const theirs of [plays(E, 0, "A"), has(0, "AB")]) {
        const device = change(own, theirs);
        expect(sync(s, on(device, B)).draft).toEqual(change(device, sleep(30), tap(5, "X")));
      }
  });
});

describe("one that nothing plays, as from a file", () => {
  it("goes along when it was added, and not when it was taken back", () => {
    const device = change(own, has(0, "D"), has(3, "A"));
    const added = twice(own, has(0, "A"), (s) => change(s, tap(5, "X")));
    expect(sync(added, on(device, B)).draft).toEqual(change(device, sleep(30), tap(5, "X"), has(1, "A")));
    const back = twice(own, has(0, "A"), (s) => change(s, has(0, null)));
    expect(sync(back, on(device, B)).draft).toEqual(change(device, sleep(30)));
  });
  it("is taken away or changed once, if it was there", () => {
    const was = change(own, has(0, "A"));
    const device = change(own, has(4, "D"), has(0, "A"));
    for (const [text, rest] of [[null, null], ["AB", "AB"], ["A", "A"]] as const) {
      const s = twice(was, has(0, "C"), (s) => change(s, has(0, text)));
      expect(sync(s, on(device, B)).draft).toEqual(change(device, sleep(30), has(0, rest)));
    }
  });
});

it("a change back to what it was, where the keyboard has another, is one for every keyboard", () => {
  const first = reload(sync(initialSync(defaults(), "batch"), { type: "restore", origin: own, draft: change(own, sleep(30)) }));
  const device = change(own, plays(W, 0, "C"), tap(E, "Y"));
  const there = sync(first, on(device, A, true));
  const s = reload(sync(there, edit(change(there.draft, has(0, null), tap(W, "W"), tap(E, "E")))));
  expect(left(s)).toEqual(["macro:0", "key:0:1", "key:0:2", "power:sleepMin"]);
  const other = change(own, has(0, "D"), plays(W, 2, "C"), tap(E, "X"));
  expect(sync(s, on(other, B)).draft).toEqual(change(own, sleep(30), has(0, "D")));
});

describe("a write of macros that was cut off, and then set back", () => {
  const was = change(own, plays(W, 0, "AB"));
  // `until`: how many writes end well. The next one may have got there, or not
  const cutAt = (device: Settings, to: Change, until: number, off: (s: Settings) => Settings) => {
    const first = reload([on(was, A), edit(change(was, sleep(30)))].reduce(sync, initialSync(defaults(), "batch")));
    const there = sync(first, on(device, A, true));
    let s = [edit(change(there.draft, to)), { type: "commit" } as const].reduce(sync, there);
    for (; until; until--) s = sync(s, { type: "written", id: s.writing!.id, at: 0 });
    expect(s.writing!.unit.kind).toBe("macro");
    s = reload(sync(s, { type: "failed", id: s.writing!.id, reason: "timeout" }));
    return reload(sync(s, edit(off(s.draft))));
  };
  const file = () => change(was, sleep(30));
  const device = change(own, has(0, "AB"));
  it("puts back the one that nothing plays there", () => {
    for (const to of [(s: Settings) => (has(0, null)(s), plays(W, 1, "C")(s)), plays(W, 0, "ABC")])
      for (const now of [null, "A", "AB", "ABC"]) {
        const s = cutAt(device, to, 0, file);
        expect(sync(s, on(change(device, has(0, now)), B)).refused).not.toBeNull();
        expect(sync(s, on(change(device, has(0, now)), A)).draft.macros[0]).toEqual(steps("AB"));
      }
  });
  it("leaves no beginning of a macro behind", () => {
    const s = cutAt(was, has(0, "CC"), 0, (s) => change(s, has(0, null), plays(W, 3, "AB")));
    for (const now of ["A", "AB", "C", "CC"])
      expect(sync(s, on(change(was, has(0, now)), A)).draft).toEqual(change(own, sleep(30), plays(W, 3, "AB")));
  });
});

// Many times over: edits of any kind in any place, at several times, some set back
// by hand or with a file. What is expected is worked out here, one thing at a time.
describe("edits of several times, at random", () => {
  const random = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const text = (m: Macro | null) => m && JSON.stringify(m.steps);
  // What everything does, by what it is for, and the macros it plays
  type Does = Map<string, { does: string; plays: number[] }>;
  const all = (s: Settings): Does => {
    const to: Does = new Map();
    const add = (name: string, ...actions: (string | undefined)[]) => {
      const slots = actions.map((a) => macroSlot(a ?? ""));
      to.set(name, { does: JSON.stringify(slots.map((slot, i) => (slot === null ? actions[i] : text(s.macros[slot])))), plays: slots.filter((x) => x !== null) });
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
  // One key as it was in `from`, recorded once more
  const setBack = (s: Settings, from: Settings, id: number) => {
    const to = structuredClone(s);
    const again = (a: string) => {
      const slot = macroSlot(a);
      if (slot === null) return a;
      const played = playedSlots(to);
      const at = to.macros.findIndex((m, i) => !m && !played.has(i));
      to.macros[at] = from.macros[slot];
      return macroAction(at);
    };
    const b = from.layers[0][id];
    to.layers[0][id] = { ...b, tap: again(b.tap), hold: again(b.hold) };
    return tidy(s, to);
  };

  it("leave just what is another thing in the end, and touch nothing else", () => {
    const seen = { runs: 0, back: 0 };
    for (let seed = 1; seed <= 600; seed++) {
      const r = random(seed * 7919);
      const O = stir(r, defaults(), 5, true);
      const T = stir(r, O, 1 + Math.floor(r() * 3));
      const K = r() < 0.6 ? O : stir(r, O, 2, true);
      const first = sync(initialSync(defaults(), "batch"), { type: "restore", origin: O, draft: T });
      const there = sync(first, on(K, A, true));
      if (!pending(first).length || there.refused) continue;
      const mid = stir(r, there.draft, 1 + Math.floor(r() * 3));
      if (!diff(there.draft, mid).length) continue;
      const since = sync(there, edit(mid));
      // (All of it was set back)
      if (!pending(kept(since)).length) continue;
      let s = reload(since);
      expect(s.draft, `seed ${seed}`).toEqual(mid);

      // What each thing was before it was changed
      const [o, t, k, m] = [O, T, K, mid].map(all);
      const before = new Map<string, { does?: string; plays?: number[] }>();
      for (const n of new Set([o, t, k, m].flatMap((v) => [...v.keys()]))) {
        const [x, y, z] = [o, t, m].map((v) => v.get(n));
        const first = x?.does !== y?.does || `${x?.plays}` !== `${y?.plays}`;
        before.set(n, first && x?.does !== z?.does ? { does: x?.does } : { ...k.get(n) });
      }
      let end = mid;
      const style = r();
      if (style < 0.3 && K === O) end = r() < 0.5 ? O : change(O, sleep(mid.power.sleepMin));
      else for (let id = 0; id < 5; id++) if (style < 0.8 && r() < 0.5 && before.get(`key ${id}`)?.does === o.get(`key ${id}`)?.does) end = setBack(end, O, id);
      s = sync(s, edit(end));
      if (!pending(s).length) continue;
      s = reload(s);
      seen.runs++;
      if (end !== mid) seen.back++;
      const want = all(end);
      // (Numbers mean something only among settings of one keyboard)
      const changed = new Set([...new Set([...before.keys(), ...want.keys()])].filter((n) => {
        const [x, z] = [before.get(n), want.get(n)];
        return x?.does !== z?.does || (x?.plays && `${x.plays}` !== `${z?.plays}`);
      }));

      for (const room of ["some", "one place", "none"]) {
        const device = structuredClone(stir(r, r() < 0.5 ? O : defaults(), 4, true));
        if (room !== "some") for (let i = 0, id = 10; i < (room === "none" ? 16 : 15); i++) if (!device.macros[i]) plays(id++, i, "Z")(device);
        const at = sync(s, on(device, B, r() < 0.3));
        const why = `seed ${seed}, ${room}`;
        const has = all(device);
        const stays = new Set([...has].flatMap(([n, v]) => (changed.has(n) ? [] : v.plays)));
        const goes = new Set([...changed].flatMap((n) => want.get(n)?.plays ?? []));
        if (at.refused) {
          expect(stays.size + goes.size, why).toBeGreaterThan(limits.macros);
          continue;
        }
        const is = all(at.draft);
        for (const n of new Set([...has.keys(), ...want.keys(), ...is.keys()])) {
          const ought = (changed.has(n) ? want : has).get(n);
          expect(is.get(n)?.does, `${why}: ${n}`).toBe(ought?.does);
          // (Under its own numbers)
          if (!changed.has(n)) expect(is.get(n), `${why}: ${n}`).toEqual(ought);
        }
        // What nothing plays there stays, unless it was taken away or changed here
        const played = playedSlots(device);
        if (!at.draft.macros.includes(null)) continue;
        device.macros.forEach((m, i) => {
          if (!m || played.has(i) || text(at.draft.macros[i]) === text(m)) return;
          const mine = [O, K].filter((x) => text(x.macros[i]) === text(m) && text(end.macros[i]) !== text(m));
          const by = mine.map((x) => [...all(x)].filter(([, v]) => v.plays.includes(i)).map(([n]) => n));
          expect(by.some((names) => names.every((n) => changed.has(n))), `${why}: macro ${i}`).toBe(true);
        });
      }
    }
    expect(seen.runs, JSON.stringify(seen)).toBeGreaterThan(300);
    expect(seen.back, JSON.stringify(seen)).toBeGreaterThan(150);
  }, 120_000);
});
