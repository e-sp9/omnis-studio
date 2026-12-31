import { everything } from "./everything";
import { describe, expect, it } from "vitest";
import {
  actions, chord, decode, defaults, diff, encode, encodeBlocks, extras, isAction, macroSlot, modifiersOf, onceTarget, parseChord,
  comboAt, restoreDraft, saveDraft, settingsFile, settingsSchema, sync, initialSync, pending, unitKey, allUnits, applyUnit, type Settings,
  face, facing, rotation, upright, TILT, type Pointer,
} from "./index";

// What the released Web Studio wrote: version 1, with 40 or 39 keys
const old = (count: number) => {
  const { mode, layers, dial } = defaults();
  return { version: 1, mode, layers: layers.map((l) => l.slice(0, count)), dial, pointer: straight };
};
const straight = { cos: 8192, sin: 5736, gain: 1000, swap: false, invert_x: false, invert_y: false, autoClickMs: 500 };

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

describe("a combo that is there twice", () => {
  const twice = () => {
    const s = defaults();
    s.combos[1] = { layer: 0, keys: [10, 11], out: "Tab" };
    s.combos[2] = { layer: 0, keys: [11, 10], out: "Esc" };
    s.combos[3] = { layer: 1, keys: [10, 11], out: "Del" };
    s.combos[4] = { layer: 0, keys: [10, 11, 12], out: "Kana" };
    s.combos[5] = { layer: 0, keys: [16, 13], out: "Eisu" };
    return s;
  };
  it("keeps the first one, so that each can be chosen, changed and removed", () => {
    const s = settingsSchema.parse(JSON.parse(JSON.stringify(twice())));
    expect(s.combos.map((c) => c?.out ?? null)).toEqual(["Lang", "Tab", null, "Del", "Kana", null, null, null]);
    s.combos.forEach((c, i) => c && expect(comboAt(s, c)).toBe(i));
    // Read again it stays as it is
    expect(decode(encode(s))).toEqual(s);
  });
  it("counts in no other way: another layer or a third key is another combo", () => {
    const s = twice();
    s.combos[2] = s.combos[5] = null;
    expect(settingsSchema.parse(s)).toEqual(s);
  });
});

describe("files of every version", () => {
  it.each([39, 40])("reads a version 1 file with %i keys and gives it what the firmware did then", (count) => {
    const s = settingsSchema.parse(old(count));
    expect(s).toEqual({ ...defaults(), ...extras() });
    expect(s.combos[0]).toEqual({ layer: 0, keys: [13, 16], out: "Lang" });
  });
  it("sleeps after 30 minutes at first, as the firmware does, and says so in a file when it does not", () => {
    expect(defaults().power).toEqual({ battery: "NiMH", sleepMin: 30 });
    // Block 0x06 of `Config::default()` in firmware/omnis-core/src/config.rs
    expect([...encodeBlocks(defaults()).power]).toEqual([0, 30]);
    expect(settingsSchema.parse(old(40)).power.sleepMin).toBe(30);
    const never = { ...defaults(), power: { ...defaults().power, sleepMin: 0 as const } };
    expect(JSON.parse(settingsFile(never)).version).toBe(2);
    expect(decode(settingsFile(never))).toEqual(never);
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
  it.each(["Lang", "Eisu", "Kana", "Henkan", "Muhenkan"])("writes version 2 for %s, which version 1 has no word for", (word) => {
    const s = defaults();
    s.layers[0][39].tap = word;
    expect(JSON.parse(settingsFile(s)).version).toBe(2);
    expect(decode(settingsFile(s))).toEqual(s);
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

describe("the way the trackball faces", () => {
  const flags = [false, true];
  const ways = flags.flatMap((swap) => flags.flatMap((invert_x) => flags.map((invert_y) => ({ swap, invert_x, invert_y }))));
  const unit = (deg: number) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const at = (deg: number) => { const [cos, sin] = unit(deg); return { cos: Math.round(cos * 1e4) + 0, sin: Math.round(sin * 1e4) + 0 }; };
  // Where the pointer goes when the thumb rolls along (x, y), far enough for
  // a hundredth of a degree to show. The sensor was taken for one turned by
  // 35° in version 1, and reports what PR #77 worked out in version 2.
  const far = 1e5;
  const v2 = (p: Pointer, x: number, y: number) => rotation(p)(-y * far, x * far);
  const v1 = (p: Pointer, x: number, y: number) => {
    const [c, s] = unit(-35);
    return rotation(p)((x * c - y * s) * far, (x * s + y * c) * far);
  };
  const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(30));

  it("reads version 1 as the difference from its 35°, whatever was chosen", () => {
    for (const way of ways)
      for (const angle of [35, 0, 40, -20, 90, 179, -145]) {
        const pointer = { ...straight, ...way, ...at(angle), gain: 100 };
        const s = settingsSchema.parse({ ...old(40), pointer });
        expect(Math.abs(facing(s.pointer).angle)).toBeLessThanOrEqual(TILT);
        for (const [x, y] of [[1, 0], [0, 1]]) close(v2(s.pointer, x, y), v1(pointer, x, y));
        // Written for the apps that only know version 1, it comes back the same
        const file = JSON.parse(settingsFile(s));
        expect(file.version).toBe(1);
        expect(settingsSchema.parse(file)).toEqual(s);
      }
  });
  it("turns an angle past 45° into the same motion with the axes changed", () => {
    for (const way of ways)
      for (const angle of [45, 46, 90, 135, 180, -46, -90, -180]) {
        const p = { ...defaults().pointer, ...way, ...at(angle) };
        const u = upright(p);
        expect(Math.abs(facing(u).angle)).toBeLessThanOrEqual(TILT);
        for (const [x, y] of [[700, 0], [0, 700], [-31, 45]]) expect(rotation(u)(x, y).map((v) => v + 0)).toEqual(rotation(p)(x, y).map((v) => v + 0));
        expect(settingsSchema.parse({ ...defaults(), pointer: p }).pointer).toEqual(u);
        expect(upright(u)).toEqual(u);
      }
  });
  it("shows the way it is mounted as 0° with nothing changed", () => {
    const { pointer } = defaults();
    expect(facing(pointer)).toEqual({ angle: 0, swap: false, invert_x: false, invert_y: false });
    for (const way of ways) for (const angle of [-45, -1, 0, 12, 45]) expect(facing({ ...pointer, ...face({ ...way, angle }) })).toEqual({ ...way, angle });
    // One control in the panel moves the pointer the way its name says
    const roll = (change: Partial<ReturnType<typeof facing>>) => v2({ ...pointer, ...face({ ...facing(pointer), ...change }) }, 1, 0).map((v) => Math.sign(Math.round(v / 100)) + 0);
    expect(roll({})).toEqual([1, 0]);
    expect(roll({ invert_x: true })).toEqual([-1, 0]);
    expect(roll({ invert_y: true })).toEqual([1, 0]);
    expect(roll({ swap: true })).toEqual([0, 1]);
  });
  it("keeps an angle between two degrees, in version 2 when version 1 cannot", () => {
    const pointer = { ...defaults().pointer, cos: 9986, sin: 529 };
    const s = settingsSchema.parse({ ...defaults(), pointer });
    expect(decode(settingsFile(s))).toEqual(s);
    expect(settingsSchema.safeParse({ ...defaults(), pointer: { ...pointer, sin: 700 } }).error?.issues[0].path).toEqual(["pointer"]);
    expect(settingsSchema.safeParse({ ...old(40), pointer: { ...straight, cos: "a" } }).error?.issues[0].path).toEqual(["pointer", "cos"]);
  });
  it("is written as one change", () => {
    const next = defaults();
    Object.assign(next.pointer, face({ angle: 10, swap: true, invert_x: false, invert_y: true }));
    expect(diff(defaults(), next).map(unitKey)).toEqual(["pointer:facing"]);
    expect(applyUnit(defaults(), next, { kind: "pointer", field: "facing" })).toEqual(next);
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
