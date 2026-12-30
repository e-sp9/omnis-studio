import { describe, expect, it } from "vitest";
import {
  actions, chord, decode, defaults, diff, encode, extras, isAction, macroSlot, modifiersOf, onceTarget, parseChord,
  restoreDraft, saveDraft, settingsFile, settingsSchema, sync, initialSync, pending, unitKey, allUnits, applyUnit, type Settings,
} from "./index";

// Every new kind of setting used once
export function everything(): Settings {
  const s = defaults();
  s.layers[0][0] = { tap: "Primary+Shift+4", hold: "None" };
  s.layers[0][1] = { tap: "Macro:1", hold: "Once:Shift" };
  s.layers[0][39] = { tap: "Esc", hold: "Nav", double: "CapsWord", again: "Repeat" };
  s.macros[0] = { steps: [{ press: "Primary+C" }, { wait: 100 }, { press: "Enter" }] };
  s.combos[1] = { layer: 0, keys: [2, 3, 4], out: "Esc" };
  s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
  s.tri = true;
  s.feel = { holdMs: 220, comboMs: 60, guard: "強め" };
  s.drum = { reverse: true, inertia: false, flickMs: 30, glideMs: 800 };
  s.scroll = { step: 32, invert_x: true, invert_y: true };
  s.power = { battery: "アルカリ", sleepMin: 15 };
  return s;
}
// What the released Web Studio wrote: version 1, with 40 or 39 keys
const old = (count: number) => {
  const { version: _, mode, layers, dial, pointer } = defaults();
  return { version: 1, mode, layers: layers.map((l) => l.slice(0, count)), dial, pointer };
};

describe("the words of an assignment", () => {
  it("builds and reads chords in one spelling", () => {
    expect(chord(["Shift", "Primary"], "4")).toBe("Primary+Shift+4");
    expect(parseChord("Primary+Shift+4")).toEqual({ mods: ["Primary", "Shift"], key: "4" });
    expect(parseChord("Ctrl+Alt")).toEqual({ mods: ["Ctrl", "Alt"], key: null });
    expect(parseChord("Shift+-")).toEqual({ mods: ["Shift"], key: "-" });
    for (const bad of ["Shift+Primary+4", "+", "Shift", "Shift+", "Shift+!", "Shift+Nav", "4+Shift", "Shift+Shift", "Primary+constructor"])
      expect(parseChord(bad), bad).toBeNull();
    expect(modifiersOf("Ctrl+Option")).toEqual(["Ctrl", "Alt"]);
  });
  it("accepts one-shots and the 16 macros, and nothing near them", () => {
    expect(onceTarget("Once:Nav")).toBe("Nav");
    expect(macroSlot("Macro:16")).toBe(15);
    for (const bad of ["Once:", "Once:A", "Macro:0", "Macro:17", "Macro:01", "Macro:1a", "macro:1"]) expect(isAction(bad), bad).toBe(false);
    expect(actions.every(isAction)).toBe(true);
  });
});

describe("files of every version", () => {
  it.each([39, 40])("reads a version 1 file with %i keys and gives it what the firmware did then", (count) => {
    const s = settingsSchema.parse(old(count));
    expect(s).toEqual({ ...defaults(), ...extras() });
    expect(s.combos[0]).toEqual({ layer: 0, keys: [13, 16], out: "Lang" });
  });
  it("does not take a damaged file for an old one", () => {
    const short = old(40);
    short.layers[2] = short.layers[2].slice(0, 39);
    expect(settingsSchema.safeParse(short).success).toBe(false);
    expect(settingsSchema.safeParse({ ...old(40), version: 3 }).error?.issues[0].path).toEqual(["version"]);
    expect(settingsSchema.safeParse({ ...old(40), extra: 1 }).success).toBe(false);
  });
  it("writes version 1, byte for byte, while nothing new is used", () => {
    expect(settingsFile(defaults())).toBe(JSON.stringify(old(40), null, 2));
    const s = defaults();
    s.mode = "Windows";
    s.layers[3][2].tap = "Esc";
    expect(JSON.parse(settingsFile(s)).version).toBe(1);
  });
  it("writes version 2 as soon as something new is used, and reads it back", () => {
    const s = everything();
    const file = JSON.parse(settingsFile(s));
    expect(file.version).toBe(2);
    expect(file.macros).toHaveLength(1);
    expect(decode(settingsFile(s))).toEqual(s);
    expect(decode(encode(s))).toEqual(s);
    for (const patch of [{ tri: true }, { power: { battery: "アルカリ" as const, sleepMin: 0 as const } }])
      expect(JSON.parse(settingsFile({ ...defaults(), ...patch })).version).toBe(2);
  });
  it.each([
    ["a combo of one key", (s: Settings) => (s.combos[0]!.keys = [1])],
    ["a combo of the same key twice", (s: Settings) => (s.combos[0]!.keys = [1, 1])],
    ["a combo on a key that does not exist", (s: Settings) => (s.combos[0]!.keys = [1, 40])],
    ["a macro without steps", (s: Settings) => (s.macros[0] = { steps: [] })],
    ["a wait that is too long", (s: Settings) => (s.macros[0] = { steps: [{ wait: 6000 }] })],
    ["an unknown action", (s: Settings) => (s.layers[0][0].double = "Script")],
    ["a sleep time that is not offered", (s: Settings) => (s.power.sleepMin = 7 as 5)],
    ["too many combos", (s: Settings) => s.combos.push(null)],
  ])("rejects %s", (_, damage) => {
    const s = everything();
    damage(s);
    expect(settingsSchema.safeParse(s).success).toBe(false);
  });
});

describe("unwritten edits kept in the browser", () => {
  it("brings back edits saved by the version 1 Web Studio", () => {
    const draft = old(39);
    draft.layers[0][0] = { tap: "Esc", hold: "None" };
    const r = restoreDraft(JSON.stringify({ format: 1, savedAt: "2026-12-01T00:00:00.000Z", origin: old(39), draft }));
    expect(r).toMatchObject({ ok: true, count: 1 });
  });
  it("keeps every new setting", () => {
    const r = restoreDraft(saveDraft(defaults(), everything())!);
    expect(r.ok && r.saved.draft).toEqual(everything());
  });
});

describe("writing the new settings", () => {
  it("names each difference, macros before keys, and applies them one by one", () => {
    const units = diff(defaults(), everything());
    expect(units.map(unitKey)).toEqual([
      "macro:0", "key:0:0", "key:0:1", "key:0:39", "combo:1", "swap:0", "tri", "feel:holdMs", "feel:comboMs", "feel:guard",
      "drum:reverse", "drum:inertia", "drum:flickMs", "drum:glideMs", "scroll:step", "scroll:invert_x", "scroll:invert_y",
      "power:battery", "power:sleepMin",
    ]);
    expect(units.reduce((s, u) => applyUnit(s, everything(), u), defaults())).toEqual(everything());
    expect(new Set(allUnits.map(unitKey)).size).toBe(allUnits.length);
  });
  it("writes a key and its macro live as one edit, and undoes them live too", () => {
    let s = sync(initialSync(defaults()), { type: "attach", device: defaults() });
    const drain = () => {
      const order: string[] = [];
      while (s.writing) {
        order.push(unitKey(s.writing.unit));
        s = sync(s, { type: "written", id: s.writing.id, at: 1 });
      }
      return order;
    };
    const draft = defaults();
    draft.macros[0] = { steps: [{ press: "A" }] };
    draft.layers[0][0].tap = "Macro:1";
    s = sync(s, { type: "edit", draft });
    expect(drain()).toEqual(["macro:0", "key:0:0"]);
    s = sync(s, { type: "undo" });
    expect(drain()).toHaveLength(2);
    expect(s.device).toEqual(defaults());
    s = sync(s, { type: "redo" });
    expect(drain()).toHaveLength(2);
    expect(pending(s)).toEqual([]);
    expect(s.device).toEqual(draft);
  });
  it("holds the undo and the redo of a bulk change", () => {
    let s = sync(initialSync(defaults()), { type: "attach", device: defaults() });
    s = sync(s, { type: "edit", draft: everything(), bulk: true });
    s = sync(s, { type: "discard" });
    expect(s.held).toBe(false);
    s = sync(s, { type: "undo" });
    expect(s.writing).toBeNull();
    expect(s.held).toBe(true);
    s = sync(s, { type: "redo" });
    expect(pending(s)).toEqual([]);
    expect(s.held).toBe(false);
  });
});
