// The copy from before a guess. The only two interfaces there are can be of two
// keyboards, and then what was read from them says nothing about what is left to write.
// So what was unwritten before is kept beside the edits on screen, and comes back as a
// whole when it turns out that way. It is never merged with anything.
import { describe, expect, it } from "vitest";
import {
  cut, defaults, diff, initialSync, kept as keptBy, lasts, macroAction, owed, pending, restoreDraft, sameDraft, saveDraft, sync, unitKey,
  type Edits, type Settings, type SyncEvent, type SyncState,
} from "./index";

const [A, B] = ["a1b2c3d4e5f60718", "0f1e2d3c4b5a6978"];
type Change = (s: Settings) => void;
const change = (f: Change, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const tap = (id: number, to: string, from = defaults()) => change((s) => void (s.layers[0][id].tap = to), from);
const X = tap(0, "X");
const XY = tap(1, "Y", X);
const guess = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id, guess: true });
const on = (device: Settings, id: string | null = A): SyncEvent => ({ type: "attach", device, id });
const edit = (draft: Settings): SyncEvent => ({ type: "edit", draft, bulk: true });
const run = (events: SyncEvent[], s: SyncState = initialSync(defaults(), "batch")) => events.reduce(sync, s);
const two = (sent = false): SyncEvent[] => [{ type: "detach" }, { type: "judged", two: true, sent }];
const one: SyncEvent[] = [{ type: "detach" }, { type: "judged", two: false }];
// What the page saves (see useStudio.ts), and what it starts from
const saves = (s: SyncState) => {
  const k = keptBy(s);
  const text = saveDraft(k.device, k.draft, new Date(0), lasts(k));
  expect(sameDraft(text, k.device, k.draft, lasts(k))).toBe(true);
  return text;
};
const open = (text: string | null) => {
  const r = restoreDraft(text!);
  if (!r.ok) throw Error(r.reason);
  return sync(initialSync(defaults(), "batch"), { type: "restore", ...r.saved });
};
const reload = (s: SyncState) => open(saves(s));
const left = (s: SyncState) => pending(s).map(unitKey);
const now = (s: SyncState): Edits => ({ origin: s.device, draft: s.draft, ...cut(s) });

// Q is to be X and was never written: with no keyboard at all, for A, or for A after a
// write that did not end well
const whose: [string, Edits][] = [
  ["no keyboard yet", { origin: defaults(), draft: X }],
  ["one keyboard", { origin: defaults(), draft: X, bound: true, id: A }],
  ["one keyboard, and a write to it was cut off", { origin: defaults(), draft: X, tried: X, base: change((s) => (s.combos[3] = { layer: 0, keys: [0, 5], out: "Tab" })), bound: true, id: A }],
];

describe.each(whose)("what was unwritten before a guess, for %s", (_, was) => {
  const start = run([{ type: "restore", ...was }]);
  // The second keyboard holds X already, or something else altogether
  const pairs = [X, tap(3, "Z"), change((s) => s.combos.forEach((_, i) => (s.combos[i] = { layer: 1, keys: [i, i + 10], out: "Del" })))];
  it("is all there again when that was two, whatever was read and changed in between", () => {
    expect(now(start)).toEqual(was);
    for (const device of pairs)
      for (const since of [[], [edit(XY)], [edit(tap(5, "P")), edit(defaults())], [edit(XY), { type: "commit" }]] as SyncEvent[][]) {
        const s = run([guess(device), ...since], start);
        expect(s.attached).toBe(true);
        for (const back of [run(two(), s), run(two(true), s), run(two(), sync(reload(s), guess(device)))]) {
          expect([now(back), back.attached, back.before, back.undo]).toEqual([was, false, null, []]);
          // It is saved like that, too, with nothing beside it
          expect(now(reload(back))).toEqual(was);
          expect(JSON.parse(saves(back)!)).not.toHaveProperty("before");
        }
      }
  });
  it("is there after a reload with several keyboards, without one being connected", () => {
    for (const since of [[], [edit(XY)]]) {
      const s = reload(run([guess(X), ...since], start));
      expect(now(sync(s, { type: "judged", two: true }))).toEqual(was);
    }
  });
  it("is saved beside the edits on screen, and only once however often the page is loaded", () => {
    let s = run([guess(tap(3, "Z")), edit(tap(1, "Y", tap(0, "X", tap(3, "Z"))))], start);
    const text = saves(s)!;
    expect(JSON.parse(text).before).toEqual(JSON.parse(JSON.stringify(was)));
    for (let n = 0; n < 3; n++) {
      s = sync(reload(s), guess(tap(3, "Z")));
      expect([saves(s), left(s)]).toEqual([text, ["key:0:0", "key:0:1"]]);
    }
  });
  it("is over when that was one keyboard, a write ended well, or it is given up", () => {
    const s = run([guess(tap(3, "Z")), edit(XY)], start);
    expect(run(one, s)).toMatchObject({ before: null, draft: XY, bound: true, id: A });
    const writes = sync(s, { type: "commit" });
    const some = sync(writes, { type: "written", id: writes.writing!.id, at: 1 });
    expect(some.before).toBeNull();
    // (From there on two keyboards are nothing to go back for)
    expect(run(two(true), some).draft).toEqual(XY);
    let none = sync(s, { type: "discard" });
    expect(none.before).toBeNull();
    // (What the write has taken off that keyboard is put back there first)
    expect(none.writing !== null).toBe(was.base !== undefined);
    if (none.writing) none = sync(none, { type: "written", id: none.writing.id, at: 1 });
    expect([left(none), saves(none)]).toEqual([[], null]);
    expect(diff(run(two(), none).draft, none.draft)).toEqual([]);
    expect(run([{ type: "reset", settings: defaults() }, ...two()], sync(s, { type: "detach" })).draft).toEqual(defaults());
  });
  it("is what is left while the keyboard seems to hold it, and is over once that was one", () => {
    const s = sync(start, guess(change((d) => void (d.combos = (was.base ?? was.origin).combos), X)));
    expect([pending(s), now(reload(s))]).toEqual([[], was]);
    expect(owed(keptBy(s))?.id ?? null).toBe(was.id ?? null);
    const done = run(one, s);
    expect([pending(done), saves(done), owed(done)]).toEqual([[], null, null]);
  });
});

describe("an unwritten change that was set back by hand on a guess", () => {
  it("does not come back with a reload", () => {
    const s = run([{ type: "restore", origin: defaults(), draft: X }, guess(defaults()), edit(defaults())]);
    expect([pending(s), saves(s)]).toEqual([[], null]);
  });
});

describe("edits that were made on a guess, with nothing unwritten before", () => {
  // Another one was plugged in beside it, or it was two from the start: nobody can tell
  it("stay, for the keyboard that said its number", () => {
    const s = run([guess(defaults()), edit(X)]);
    expect(s.before).toBeNull();
    for (const t of [run(two(), s), reload(s), run(two(), sync(reload(s), guess(defaults())))]) {
      expect(now(t)).toEqual({ origin: defaults(), draft: X, bound: true, id: A });
      expect(sync(t, on(defaults(), B))).toMatchObject({ attached: false, draft: X, refused: expect.anything() });
      expect(sync(t, on(defaults()))).toMatchObject({ attached: true, draft: X });
    }
  });
  it("say nothing of a write that was turned down before any of it went out", () => {
    const s = run([guess(defaults()), edit(X), { type: "commit" }]);
    expect(cut(run(two(), s))).toEqual({ bound: true, id: A });
    expect(cut(run(two(true), s))).toEqual({ tried: X, bound: true, id: A });
    expect(cut(run(one, s))).toEqual({ tried: X, bound: true, id: A });
  });
  it("are still the same ones after a reload, so there is nothing to go back to", () => {
    let s = run([guess(defaults()), edit(X)]);
    s = run([guess(defaults()), edit(XY)], reload(s));
    expect([s.before, now(run(two(), s)).draft]).toEqual([null, XY]);
  });
});

describe("a guess that nobody has judged when the next keyboard is there", () => {
  const start: SyncEvent = { type: "restore", origin: defaults(), draft: X };
  it("goes on with the edits on screen, on the same keyboard with other settings", () => {
    const s = reload(run([start, guess(defaults()), edit(XY)]));
    const device = tap(5, "P");
    for (const e of [on(device), guess(device)]) {
      const there = sync(s, e);
      expect([there.draft, left(there), there.bound]).toEqual([tap(1, "Y", tap(0, "X", device)), ["key:0:0", "key:0:1"], true]);
      expect(there.before).toEqual(e === undefined || !("guess" in e) ? null : whose[0][1]);
    }
  });
  it("goes back when this keyboard does not have what the other one had", () => {
    // That one held X, so only Y was left on screen
    const s = run([start, guess(X), edit(XY)]);
    for (const t of [reload(s), sync(s, { type: "detach" })]) {
      const there = sync(t, on(defaults()));
      expect([there.draft, left(there)]).toEqual([X, ["key:0:0"]]);
    }
  });
  it("is for no other keyboard, and nothing of it is lost when one is turned down", () => {
    const s = reload(run([start, guess(defaults()), edit(XY)]));
    expect(sync(s, on(defaults(), B))).toMatchObject({ attached: false, draft: XY, before: whose[0][1], refused: expect.anything() });
  });
});

// PR #32 review, round 8, Major 1. The same keyboard, loaded again after something else
// was changed on it elsewhere: what was set back by hand does not come back, and what was
// changed since stays.
describe("the same keyboard after a reload, with a change that was made elsewhere", () => {
  const again = (offline: Settings, held: Settings, edits: (shown: Settings) => Settings[], now: Settings) => {
    const first = run([{ type: "restore", origin: defaults(), draft: offline }, guess(held)]);
    const s = reload(edits(first.draft).map(edit).reduce(sync, first));
    return [guess(now), on(now)].map((e) => sync(s, e));
  };
  const [W, QW] = [(s: Settings) => tap(1, "Y", s), (s: Settings) => tap(0, "Q", tap(1, "Y", s))];
  it("keeps the change made on it when the first one was set back", () => {
    for (const s of again(X, defaults(), (d) => [W(d), QW(d)], tap(2, "Z")))
      expect([s.draft, left(s), s.bound]).toEqual([tap(1, "Y", tap(2, "Z")), ["key:0:1"], true]);
  });
  it("does so when it held another one of the first changes, and still does", () => {
    const P = (s: Settings) => tap(5, "P", s);
    for (const s of again(P(X), P(defaults()), (d) => [W(d), QW(d)], tap(2, "Z", P(defaults()))))
      expect([s.draft, left(s)]).toEqual([tap(1, "Y", tap(2, "Z", P(defaults()))), ["key:0:1"]]);
  });
  it("does so when it held the first one, which was then set back and is gone from it", () => {
    for (const s of again(X, X, (d) => [W(d), QW(d)], tap(2, "Z"))) expect([s.draft, left(s)]).toEqual([tap(1, "Y", tap(2, "Z")), ["key:0:1"]]);
  });
  it("does so when the place of a combo that was set back is taken by now", () => {
    const J = (keys: number[], from = defaults()) => change((s) => void (s.combos[s.combos.indexOf(null)] = { layer: 0, keys, out: "Tab" }), from);
    for (const s of again(J([5, 6]), defaults(), () => [J([5, 6], W(defaults())), W(defaults())], J([7, 8])))
      expect([s.draft, left(s)]).toEqual([W(J([7, 8])), ["key:0:1"]]);
  });
  it("still brings back what it held from the start, when that is gone from it", () => {
    for (const s of again(X, X, (d) => [d], tap(2, "Z"))) expect([s.draft, left(s)]).toEqual([tap(0, "X", tap(2, "Z")), ["key:0:0"]]);
  });
});

it("a draft with anything else beside the copy is turned down", () => {
  const text = JSON.parse(saves(run([{ type: "restore", origin: defaults(), draft: X }, guess(defaults())]))!);
  expect(restoreDraft(JSON.stringify(text)).ok).toBe(true);
  for (const more of [{ shown: text.draft }, { before: text.before }, { guess: true }]) expect(restoreDraft(JSON.stringify({ ...text, before: { ...text.before, ...more } })).ok).toBe(false);
});

it("a macro goes back with its key, under the numbers it had", () => {
  const was = { origin: defaults(), draft: change((s) => ((s.macros[0] = { steps: [{ press: "A" }] }), (s.layers[0][1].tap = macroAction(0)))) };
  const device = change((s) => ((s.macros[0] = { steps: [{ press: "Z" }] }), (s.layers[0][7].tap = macroAction(0))));
  const s = run([{ type: "restore", ...was }, guess(device)]);
  expect(s.draft.layers[0][1].tap).toBe(macroAction(1));
  expect(now(run(two(), s))).toEqual(was);
  expect(diff(run(two(), s).draft, was.draft)).toEqual([]);
});
