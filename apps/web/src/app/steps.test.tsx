import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { defaults, initial, initialSync, macroAction, macroSteps, notRecording, putStep, sync, type Settings, type Step } from "@omnis/core";
import { ComboPanel } from "./Combos";
import { KeyPanel } from "./KeyPanel";
import type { Studio, UI } from "./useStudio";

vi.hoisted(() => vi.stubGlobal("location", { search: "" }));
vi.mock("../sources", () => ({ demo: {}, keyboards: { hid: {}, bluetooth: {} }, supported: { hid: true, bluetooth: true } }));
const { placed } = await import("./useStudio");

const ui = (p: Partial<UI>) =>
  ({ sel: 0, slot: "step", layer: 0, step: 0, swapMod: "Shift", link: null, linking: false, move: null, guard: null, rec: notRecording, list: false, capture: false, advance: false, peek: null, mark: [], ...p }) as UI;
const studio = (draft: Settings, p: Partial<UI>, act = {}) =>
  ({ ui: ui(p), s: { ...initialSync(defaults()), draft }, act, linked: true, supported: { hid: true, bluetooth: true }, layer: p.layer ?? 0, held: [], snap: { device: initial } }) as unknown as Studio;
const macro = (steps: Step[], change?: (s: Settings) => void) => {
  const s = defaults();
  s.layers[0][0].tap = macroAction(0);
  s.macros[0] = { steps };
  change?.(s);
  return s;
};
const key = (press: string): Step => ({ press });
const button = (s: Settings, name: string, p: Partial<UI> = {}) => {
  const html = renderToStaticMarkup(<KeyPanel st={studio(s, p)} id={0} />);
  return new RegExp(`<button[^>]*>${name}</button>`).exec(html)![0];
};

describe("the step being edited, after an undo (PR #24 review, Major 1)", () => {
  it("is one that is there, or the next one", () => {
    const [ab, abb] = [macro([key("A"), key("B")]), macro([key("A"), key("B"), key("B")])];
    // "Add" after three steps, then an undo: the place to add at is the third
    expect(placed(ui({ step: 3 }), abb).step).toBe(3);
    expect(placed(ui({ step: 3 }), ab).step).toBe(2);
    expect(placed(ui({ step: 9 }), defaults()).step).toBe(0);
    // A step that still is there stays chosen, and a wait takes no key
    expect(placed(ui({ step: 1 }), ab).step).toBe(1);
    expect(placed(ui({ step: 1 }), macro([key("A"), { wait: 100 }])).step).toBe(2);
    // Nothing to correct: the same object, so nothing is drawn again
    const same = ui({ step: 1 });
    expect(placed(same, ab)).toBe(same);
  });
  it("draws and extends the steps left by it, without a hole", () => {
    const ab = macro([key("A"), key("B")]);
    const u = placed(ui({ step: 3 }), ab);
    const steps = putStep(macroSteps(ab, macroAction(0)), u.step, "C");
    expect(steps).toEqual([key("A"), key("B"), key("C")]);
    expect(() => renderToStaticMarkup(<KeyPanel st={studio(macro(steps), { step: 3 })} id={0} />)).not.toThrow();
  });
  it("makes a combo that is gone a new one", () => {
    const s = defaults();
    const link = { keys: [13, 16], at: 0 };
    expect(placed(ui({ sel: "combo", slot: "out", link }), s).link).toBe(link);
    s.combos[0] = null;
    const u = placed(ui({ sel: "combo", slot: "out", link }), s);
    expect(u.link).toEqual({ keys: [13, 16], at: null });
    expect(() => renderToStaticMarkup(<ComboPanel st={studio(s, u)} />)).not.toThrow();
  });
});

describe("the combo being edited, after its number changed (PR #24 review, round 3, Major 1)", () => {
  const [W, E, S, D] = [1, 2, 11, 12];
  const combo = (keys: number[], out: string, layer = 0) => ({ layer, keys, out });
  const shown = (s: Settings, p: Partial<UI>) => placed(ui({ sel: "combo", slot: "out", ...p }), s).link;
  it("is the one with these keys, whatever the keyboard has in its old place", () => {
    // W + E, made while the cable was out. The keyboard comes back with S + D
    // in the same place.
    const [draft, device] = [defaults(), defaults()];
    draft.combos[1] = combo([W, E], "Esc");
    device.combos[1] = combo([S, D], "Tab");
    let s = sync(initialSync(defaults()), { type: "edit", draft });
    const link = { keys: [W, E], at: 1 };
    expect(shown(s.draft, { link })).toBe(link);
    s = sync(s, { type: "attach", device });
    expect(s.draft.combos.slice(1, 3)).toEqual([device.combos[1], draft.combos[1]]);
    expect(shown(s.draft, { link })).toEqual({ keys: [W, E], at: 2 });
    // It is not there at all: not the other one, but one to make
    expect(shown(device, { link })).toEqual({ keys: [W, E], at: null });
    const html = renderToStaticMarkup(<ComboPanel st={studio(device, placed(ui({ sel: "combo", slot: "out", link }), device))} />);
    expect(html).toContain("同時押しを追加");
    expect(html).not.toContain("この同時押しを消す");
    // The same keys on another layer are another combo
    device.combos[1] = combo([W, E], "Tab", 1);
    expect(shown(device, { link })?.at).toBeNull();
    // One that was still to be made, and is on the keyboard already
    expect(shown(device, { layer: 1, link: { keys: [E, W], at: null } })?.at).toBe(1);
  });
  it("is the one whose keys are being chosen anew", () => {
    const s = defaults();
    s.combos[2] = combo([W, E], "Esc");
    // E was taken out on the drawing, and nothing has taken its place yet
    expect(shown(s, { link: { keys: [W], at: 1, of: [W, E] } })?.at).toBe(2);
    expect(shown(defaults(), { link: { keys: [W], at: 1, of: [W, E] } })?.at).toBeNull();
  });
});

describe("no room for one more step (PR #24 review, Major 2)", () => {
  it("offers neither a wait nor a key after 12 steps", () => {
    const eleven = Array(11).fill(key("B")) as Step[];
    for (const name of ["＋ 待ち時間", "＋ 次のキー"]) {
      expect(button(macro(eleven), name)).not.toContain("disabled");
      const full = button(macro([key("A"), ...eleven]), name);
      expect(full).toContain('disabled=""');
      expect(full).toContain('title="1 つの手順は 12 個までです。"');
    }
  });
  it("offers neither when all steps together are too long", () => {
    // 4 bytes for a shortcut: 62 of them and 6 ends are 254 of 256 bytes
    const s = macro(Array(2).fill(key("Primary+A")), (d) => {
      for (let i = 1; i < 6; i++) {
        d.layers[0][i].tap = macroAction(i);
        d.macros[i] = { steps: Array(12).fill(key("Primary+A")) as Step[] };
      }
    });
    for (const name of ["＋ 待ち時間", "＋ 次のキー"]) expect(button(s, name)).toMatch(/disabled="" title="手順の合計が保存できる長さを超えるため/);
  });
});
