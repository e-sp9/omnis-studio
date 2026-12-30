// Changes made without the keyboard, meeting what the keyboard holds (PR #24 review, Major 4)
import { describe, expect, it } from "vitest";
import {
  atRisk, basis, compile, defaults, diff, initialSync, limits, macroAction, macroSteps, pending, playedSlots, rebase, restoreDraft, runWrite, saveDraft, sync, unitKey, WebOmnisTransport,
  type Settings, type Step, type SyncState,
} from "./index";
import { FakeKeyboard } from "./fake-keyboard";

const BAR = 39;
const press = (...keys: string[]): Step[] => keys.map((k) => ({ press: k }));
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const play = (s: Settings, id: number, slot: number, ...keys: string[]) => {
  s.macros[slot] = { steps: press(...keys) };
  s.layers[0][id].tap = macroAction(slot);
};
const plays = (s: Settings, id: number) => macroSteps(s, s.layers[0][id].tap);

async function write(s: SyncState, t: WebOmnisTransport) {
  s = sync(s, { type: "commit" });
  while (s.writing) s = sync(s, await runWrite(s.writing, (x) => t.write(x)));
  return s;
}

describe("macros numbered on both sides", () => {
  it("leaves the macro of a key that was not changed alone", async () => {
    const board = new FakeKeyboard(change((s) => play(s, 0, 0, "Z")));
    const t = new WebOmnisTransport({ hid: board.hid });
    await t.connect();
    // Tried without the keyboard: only the macro bar
    let s = sync(initialSync(defaults()), { type: "edit", draft: change((d) => play(d, BAR, 0, "A", "B")) });
    s = sync(s, { type: "attach", device: await t.read() });
    expect(plays(s.draft, 0)).toEqual(press("Z"));
    expect(plays(s.draft, BAR)).toEqual(press("A", "B"));
    expect(pending(s).map(unitKey)).toEqual(["macro:1", `key:0:${BAR}`]);
    s = await write(s, t);
    expect([s.failure, pending(s)]).toEqual([null, []]);
    // As another visit reads it, with nothing remembered
    await t.disconnect();
    const again = new WebOmnisTransport({ hid: board.hid });
    await again.connect();
    const held = await again.read();
    expect(plays(held, 0)).toEqual(press("Z"));
    expect(plays(held, BAR)).toEqual(press("A", "B"));
  });
  it("gives every use of a macro its new number", () => {
    const device = change((s) => play(s, 0, 0, "Z"));
    const draft = change((s) => {
      play(s, BAR, 0, "A");
      play(s, 32, 1, "B");
      s.layers[1][5].hold = macroAction(0);
      s.combos[1] = { layer: 0, keys: [1, 2], out: macroAction(0) };
      s.swaps[0] = { mod: "Shift", key: "Bksp", out: macroAction(1) };
    });
    const r = rebase(defaults(), draft, device);
    expect(plays(r, 0)).toEqual(press("Z"));
    expect(plays(r, 32)).toEqual(press("B"));
    for (const a of [r.layers[0][BAR].tap, r.layers[1][5].hold, r.combos[1]!.out]) expect(macroSteps(r, a)).toEqual(press("A"));
    expect(macroSteps(r, r.swaps[0]!.out)).toEqual(press("B"));
    expect(playedSlots(r).size).toBe(3);
  });
  it("keeps the number where it means the same macro", () => {
    // The same keyboard, back after the cable was out
    const before = change((s) => (play(s, 0, 0, "Z"), play(s, BAR, 1, "A")));
    const draft = change((s) => (s.macros[1] = { steps: press("A", "B") }), before);
    const r = rebase(before, draft, before);
    expect(r).toEqual(draft);
    // A key given up, its slot used for another one
    const reused = change((s) => {
      s.layers[0][0].tap = "Q";
      s.layers[0][BAR].tap = "None";
      play(s, 32, 0, "C");
      s.macros[1] = null;
    }, before);
    expect(rebase(before, reused, before)).toEqual(reused);
    // Another keyboard, where the slot belongs to another key
    const other = change((s) => play(s, 7, 1, "X"));
    const there = rebase(before, draft, other);
    expect(plays(there, 7)).toEqual(press("X"));
    expect(plays(there, BAR)).toEqual(press("A", "B"));
  });
  it("says so when there is no room, and replaces nothing", () => {
    const device = change((s) => {
      for (let i = 0; i < limits.macros; i++) play(s, i, i, "Z");
    });
    let s = sync(initialSync(defaults()), { type: "edit", draft: change((d) => play(d, BAR, 0, "A", "B")) });
    const before = s;
    s = sync(s, { type: "attach", device });
    expect(s.refused?.reason).toContain("連続手順が 16 個すべて使われている");
    // Still without the keyboard, with everything as it was
    expect([s.attached, s.writing, s.draft]).toEqual([false, null, before.draft]);
    expect(sync(s, { type: "commit" }).writing).toBeNull();
    // One key fewer on the keyboard is enough
    const room = change((d) => (d.layers[0][3].tap = "R"), device);
    s = sync(s, { type: "attach", device: room });
    expect([s.attached, s.refused]).toEqual([true, null]);
    expect(s.draft.layers[0][BAR].tap).toBe(macroAction(3));
    expect(plays(s.draft, 4)).toEqual(press("Z"));
  });
});

describe("combos and replacements numbered on both sides", () => {
  it("does not replace what the keyboard has in the same place", () => {
    const device = change((s) => {
      s.combos[1] = { layer: 0, keys: [11, 12], out: "Tab" };
      s.swaps[0] = { mod: "Alt", key: "Bksp", out: "Esc" };
    });
    const draft = change((s) => {
      s.combos[0] = null;
      s.combos[1] = { layer: 0, keys: [1, 2], out: "Esc" };
      s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
    });
    const r = rebase(defaults(), draft, device);
    // The one taken away here leaves its place to the new one
    expect(r.combos.filter(Boolean)).toEqual([draft.combos[1], device.combos[1]]);
    expect(r.swaps.filter(Boolean)).toEqual([device.swaps[0], draft.swaps[0]]);
  });
  it("finds the one for the same keys wherever it is", () => {
    const device = change((s) => {
      s.combos[0] = null;
      s.combos[4] = { layer: 0, keys: [13, 16], out: "Tab" };
      s.combos[5] = { layer: 0, keys: [1, 2], out: "Tab" };
    });
    const draft = change((s) => {
      s.combos[0]!.out = "Esc";
      s.combos[1] = { layer: 0, keys: [2, 1], out: "Del" };
    });
    const r = rebase(defaults(), draft, device);
    expect(r.combos.map((c) => c?.out ?? null)).toEqual([null, null, null, null, "Esc", "Del", null, null]);
    // Taken away here: also there, but nothing else is
    expect(rebase(defaults(), change((s) => (s.combos[0] = null)), device).combos.map((c) => c?.out ?? null)).toEqual([null, null, null, null, null, "Tab", null, null]);
  });
  it("refuses a ninth", () => {
    const device = change((s) => (s.combos = s.combos.map((_, i) => ({ layer: 1, keys: [i, i + 10], out: "Esc" }))));
    const draft = change((s) => (s.combos[1] = { layer: 0, keys: [1, 2], out: "Esc" }));
    expect(() => rebase(defaults(), draft, device)).toThrow("同時押しが 8 個すべて使われている");
  });
});

describe("what a write that was cut off takes along", () => {
  const device = change((s) => (play(s, 0, 0, "Z"), play(s, 1, 1, "X")));
  const cut = (draft: Settings) => {
    let s = sync(initialSync(defaults()), { type: "attach", device });
    s = sync(s, { type: "edit", draft });
    expect(s.writing).not.toBeNull();
    return sync(s, { type: "detach" });
  };
  it("brings back the macros that were in the same buffer", () => {
    const draft = change((s) => play(s, BAR, 2, "A", "B"), device);
    let s = cut(draft);
    // On screen it is one change; the keyboard may have lost more
    expect(pending(s).map(unitKey)).toEqual(["macro:2", `key:0:${BAR}`]);
    const empty = change((d) => (d.macros = d.macros.map(() => null)), device);
    // A reload in between does not forget it
    const r = restoreDraft(saveDraft(basis(s), s.draft)!);
    for (const from of [s, r.ok && sync(initialSync(defaults()), { type: "restore", origin: r.saved.origin, draft: r.saved.draft })]) {
      s = sync(from as SyncState, { type: "attach", device: empty });
      expect(s.draft).toEqual(draft);
      expect(pending(s).map(unitKey)).toEqual(["macro:0", "macro:1", "macro:2", `key:0:${BAR}`]);
    }
    // Nothing lost, nothing more to write
    expect(pending(sync(cut(draft), { type: "attach", device })).map(unitKey)).toEqual(["macro:2", `key:0:${BAR}`]);
  });
  it("brings back a combo whose key was being written, and not one that was removed since", () => {
    const draft = change((s) => (s.layers[0][13].tap = "V"), device);
    const lost = change((s) => (s.combos[0] = null), draft);
    let s = cut(draft);
    expect(pending(sync(s, { type: "attach", device: lost })).map(unitKey)).toEqual(["combo:0"]);
    s = sync(s, { type: "edit", draft: change((d) => (d.combos[0] = null), s.draft) });
    expect(sync(s, { type: "attach", device: draft }).draft.combos[0]).toBeNull();
  });
  it("is nothing but the change itself for any other key", () => {
    const s = change((d) => (d.layers[0][5].tap = "Esc"), device);
    expect(diff(atRisk(device, s, [{ kind: "key", layer: 0, id: 5 }]), device)).toEqual([]);
    expect(compile(s).problems).toEqual([]);
  });
});
