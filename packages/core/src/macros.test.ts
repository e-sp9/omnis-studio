// Editing the steps of a key: the places and the limits (PR #24 review, Major 1 and 2)
import { describe, expect, it } from "vitest";
import {
  defaults, dropMacro, freeMacro, initialSync, limits, macroAction, macroProblem, macroSteps, macroUse, putStep, restoreDraft, saveDraft, stepAt, sync,
  type Settings, type Step, type SyncState,
} from "./index";

const BAR = 39;
const press = (...keys: string[]): Step[] => keys.map((k) => ({ press: k }));
const withSteps = (steps: Step[], from = defaults()) => {
  const s = structuredClone(from);
  s.macros[0] = { steps };
  s.layers[0][BAR].tap = macroAction(0);
  return s;
};
const edit = (s: SyncState, draft: Settings) => sync(s, { type: "edit", draft });
const reload = (s: SyncState) => {
  const r = restoreDraft(saveDraft(s.origin, s.draft)!);
  return r.ok ? r.saved.draft : r.reason;
};

describe("a position in the steps", () => {
  it("adds behind the last step once an undo has made it too large", () => {
    let s = initialSync(defaults());
    let at = 0;
    // A, then B twice, as the panel does: each stroke moves on by one
    for (const key of ["A", "B", "B"]) {
      const steps = macroSteps(s.draft, macroAction(0));
      s = edit(s, withSteps(putStep(steps, at, key), s.draft));
      at++;
    }
    s = sync(s, { type: "undo" });
    // The position is still the one from before the undo
    for (const key of ["C", "D"]) {
      const steps = putStep(macroSteps(s.draft, macroAction(0)), at++, key);
      expect(Object.keys(steps)).toHaveLength(steps.length);
      s = edit(s, withSteps(steps, s.draft));
    }
    expect(s.draft.macros[0]).toEqual({ steps: press("A", "B", "C", "D") });
    expect(reload(s)).toEqual(s.draft);
  });
  it("replaces a stroke that is there, and never a wait", () => {
    const steps: Step[] = [{ press: "A" }, { wait: 100 }, { press: "B" }];
    expect(putStep(steps, 2, "C")).toEqual([{ press: "A" }, { wait: 100 }, { press: "C" }]);
    expect(steps[2]).toEqual({ press: "B" });
    expect([-1, 0, 1, 2, 3, 9].map((at) => stepAt(steps, at))).toEqual([3, 0, 3, 2, 3, 3]);
    expect(putStep([], 7, "A")).toEqual(press("A"));
  });
});

describe("the limits of the steps", () => {
  it("are the same for a wait as for a stroke", () => {
    const full = withSteps(press(...Array(limits.steps).fill("B")));
    expect(macroProblem(defaults(), full)).toBeNull();
    for (const step of [{ wait: 100 }, { press: "B" }]) {
      const over = withSteps([...full.macros[0]!.steps, step]);
      expect(macroProblem(full, over)).toBe("1 つの手順は 12 個までです。");
      // What the check prevents: the saved changes would all be lost
      const r = restoreDraft(saveDraft(defaults(), over)!);
      expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("draft.macros.0.steps") });
    }
  });
  it("count the bytes of all macros together", () => {
    const s = withSteps(press("A"));
    // 12 steps of 4 bytes and an end: five of these are 245 bytes, 249 with the first
    for (let i = 1; i <= 5; i++) s.macros[i] = { steps: press(...Array(12).fill("Primary+C")) };
    expect(macroUse(s)).toBe(249);
    const add = (...steps: Step[]) => withSteps([...s.macros[0]!.steps, ...steps], s);
    expect(macroProblem(s, add({ wait: 100 }, { press: "B" }))).toBeNull();
    const over = add({ wait: 100 }, { wait: 100 });
    expect(macroUse(over)).toBe(257);
    expect(macroProblem(s, over)).toContain("257／256 バイト");
    // A file can bring too much. Making it smaller is always allowed.
    const less = withSteps([...s.macros[0]!.steps, { wait: 100 }, { wait: 100 }].slice(0, 2), over);
    expect(macroProblem(over, over)).toBeNull();
    expect(macroProblem(over, less)).toBeNull();
  });
});

describe("the slots", () => {
  it("are free only when nothing plays them", () => {
    const s = defaults();
    expect(freeMacro(s)).toBe(0);
    // A key can point at a slot that is empty
    s.layers[2][5].hold = macroAction(0);
    expect(freeMacro(s)).toBe(1);
    s.macros = s.macros.map(() => ({ steps: press("A") }));
    expect(freeMacro(s)).toBe(-1);
  });
  it("leave no key behind when the last step goes", () => {
    const s = withSteps(press("A"));
    s.layers[1][3] = { tap: "3", hold: macroAction(0), double: macroAction(0) };
    s.combos[1] = { layer: 0, keys: [1, 2], out: macroAction(0) };
    s.swaps[0] = { mod: "Shift", key: "Bksp", out: macroAction(0) };
    dropMacro(s, 0);
    expect(JSON.stringify(s)).not.toContain("Macro:");
    expect(s.layers[1][3]).toEqual({ tap: "3", hold: "None" });
    expect(freeMacro(s)).toBe(0);
  });
});
