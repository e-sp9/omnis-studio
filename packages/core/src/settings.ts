import { isBuilt, MACRO_SLOTS } from "./actions";
import { chemistries } from "./battery";
import { keys } from "./layout";
import { z } from "./zod";
export const layers = [
  "Base",
  "Space · Numbers",
  "Enter · Symbols",
  "Nav",
] as const;
export const modes = ["Mac", "Windows"] as const;
export type Mode = (typeof modes)[number];
const base = "QWERTYUIOPASDFGHJKL;ZXCVBNM,./";
const numbers = "123450[]'-6789=+[]\\/`~()_*.,;:";
const symbols = '!@#$%{}[]^&*()_=+-|:~`\\<>?",./';
const nav =
  "F1 F2 F3 F4 F5 F6 Home ↑ End PgUp F7 F8 F9 F10 F11 F12 ← ↓ → PgDn Esc Tab Bksp Del Profile Link Mac Windows Ctrl GUI".split(
    " ",
  );
export const shortcuts = {
  serviceMs: 5000,
  shutdown: ["Y", "P", "Enter"],
  unlock: ["N", "/", "Enter"],
  Mac: {
    Primary: "Cmd",
    GUI: "Cmd",
    Alt: "Option",
    Lang: "Ctrl+Space",
    Toggle: "Ctrl+Option+Space",
    PTT: "Ctrl+Option",
  },
  Windows: {
    Primary: "Ctrl",
    GUI: "Win",
    Alt: "Alt",
    Lang: "Win+Space",
    Toggle: "Ctrl+Shift+Space",
    PTT: "Ctrl+Shift",
  },
};
export function label(action: string, mode: Mode) {
  const map: Record<string, string> = shortcuts[mode];
  return map[action] ?? action;
}
// Words that version 1 did not have: the input source (switched, or set to
// one), one word in capitals, and the last key again
const later = ["Lang", "Eisu", "Kana", "Henkan", "Muhenkan", "CapsWord", "Repeat"];
const actions = [
  ...new Set([
    ...base,
    ...numbers,
    ...symbols,
    ...nav,
    "Left",
    "Right",
    "Middle",
    "Toggle",
    "PTT",
    "Shift",
    "Space",
    "Primary",
    "Alt",
    "Nav",
    "Enter",
    "Numbers",
    "Symbols",
    "None",
    "Cmd",
    "Win",
    "Ctrl+Option",
    "Ctrl+Shift",
    "Ctrl+Option+Space",
    "Ctrl+Shift+Space",
    ...later,
  ]),
];
export { actions };
const plain = new Set(actions);
export const isAction = (v: string) => plain.has(v) || isBuilt(v);
const action = z.string().refine(isAction);
// `double` and `again` (tap, then press and hold) are there only when set
const binding = z.strictObject({
  tap: action,
  hold: action,
  double: action.optional(),
  again: action.optional(),
});
export type Binding = z.infer<typeof binding>;
export const dialActions = ["縦スクロール", "横スクロール", "音量"] as const;
const wheel = z.enum(dialActions);
const unassigned = () => ({ tap: "None", hold: "None" });
// Only upgrade complete 39-key files. A short layer in a 40-key file is damage.
const keymap = z.preprocess(
  (value) =>
    Array.isArray(value) && value.length === layers.length &&
    value.every((row) => Array.isArray(row) && row.length === 39)
      ? value.map((row) => [...row, unassigned()])
      : value,
  z.array(z.array(binding).length(keys.length)).length(layers.length),
);

// How many of each the keyboard keeps: the defaults of RMK 0.9.0
// (rmk-config 0.8.0), except that 16 of its 32 macros are offered
export const limits = { combos: 8, swaps: 8, macros: MACRO_SLOTS, multi: 8, macroBytes: 256, steps: 12 } as const;
export const swapMods = ["Shift", "Ctrl", "Alt", "Primary", "GUI"] as const;
const keyId = z.int().min(0).max(keys.length - 1);
// Two or three keys of one layer pressed at the same time
const combo = z.strictObject({
  layer: z.int().min(0).max(layers.length - 1),
  keys: z.array(keyId).min(2).max(3).refine((ids) => new Set(ids).size === ids.length),
  out: action,
});
export type Combo = z.infer<typeof combo>;
// The same keys on the same layer can do one thing only. A file written by
// hand, or another tool, may say it twice: the first one counts, as it does on
// the keyboard, and the slot of the other is free.
export const sameKeys = (a: Pick<Combo, "layer" | "keys">, b: Pick<Combo, "layer" | "keys">) =>
  a.layer === b.layer && a.keys.length === b.keys.length && a.keys.every((id) => b.keys.includes(id));
const once = (list: (Combo | null)[]) => list.map((c, i) => (c && list.slice(0, i).some((o) => o && sameKeys(o, c)) ? null : c));
// Another result for a key while a modifier is held
const swap = z.strictObject({ mod: z.enum(swapMods), key: action, out: action });
export type Swap = z.infer<typeof swap>;
const step = z.union([z.strictObject({ press: action }), z.strictObject({ wait: z.int().min(10).max(5000) })]);
export type Step = z.infer<typeof step>;
const macro = z.strictObject({ steps: z.array(step).min(1).max(limits.steps) });
export type Macro = z.infer<typeof macro>;
// Slots keep their number, so a file may leave out the empty ones at the end
const slots = <T extends z.ZodType>(item: T, count: number) =>
  z.preprocess(
    (v) => (Array.isArray(v) && v.length < count ? [...v, ...Array(count - v.length).fill(null)] : v),
    z.array(item.nullable()).length(count),
  );
export const guards = ["標準", "強め"] as const;
export const sleepChoices = [0, 5, 10, 15, 30, 60] as const;

// What version 2 adds. `extras()` is what a version 1 keyboard did.
export const extras = () => ({
  combos: pad<Combo>(limits.combos, { layer: 0, keys: [13, 16], out: "Lang" }),
  swaps: pad<Swap>(limits.swaps),
  macros: pad<Macro>(limits.macros),
  tri: false,
  feel: { holdMs: 300, comboMs: 45, guard: guards[0] as (typeof guards)[number] },
  drum: { reverse: false, inertia: true, flickMs: 40, glideMs: 384 },
  scroll: { step: 64, invert_x: false, invert_y: false },
  power: { battery: chemistries[0] as (typeof chemistries)[number], sleepMin: 30 as (typeof sleepChoices)[number] },
});
const pad = <T>(count: number, ...first: T[]): (T | null)[] => [...first, ...Array(count - first.length).fill(null)];

const pointer = z
  .strictObject({
    cos: z.int().min(-10000).max(10000),
    sin: z.int().min(-10000).max(10000),
    gain: z.int().min(100).max(3000),
    swap: z.boolean(),
    invert_x: z.boolean(),
    invert_y: z.boolean(),
    autoClickMs: z.int().min(0).max(2000),
  })
  .refine((p) => Math.abs(Math.hypot(p.cos, p.sin) - 10000) < 1);
export type Pointer = z.infer<typeof pointer>;

// Files of version 1 are complete keyboards without the extras, so they get
// what the firmware did at the time. Their trackball is measured from another
// zero (see `fromV1`). Anything else is checked as it is.
export const settingsSchema = z.preprocess(
  (v) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
    const { version, pointer: old } = v as { version?: unknown; pointer?: unknown };
    if (version === 2) return { ...extras(), ...v };
    if (version !== 1) return v;
    const known = pointer.safeParse(old);
    return { ...extras(), ...v, version: 2, ...(known.success && { pointer: fromV1(known.data) }) };
  },
  z.strictObject({
    version: z.literal(2),
    mode: z.enum(modes),
    layers: keymap,
    dial: z.strictObject({ normal: wheel, shift: wheel, nav: wheel }),
    pointer: pointer.transform(upright),
    combos: slots(combo, limits.combos).transform(once),
    swaps: slots(swap, limits.swaps),
    macros: slots(macro, limits.macros),
    // Numbers and Symbols held together open Nav
    tri: z.boolean(),
    feel: z.strictObject({
      holdMs: z.int().min(150).max(500),
      comboMs: z.int().min(20).max(120),
      guard: z.enum(guards),
    }),
    drum: z.strictObject({
      reverse: z.boolean(),
      inertia: z.boolean(),
      // Notches at most this far apart count as a flick
      flickMs: z.int().min(16).max(80),
      // Time constant of the coast
      glideMs: z.int().min(96).max(1600),
    }),
    // Nav + trackball. Counts of the ball per step: fewer is faster
    scroll: z.strictObject({ step: z.int().min(16).max(256), invert_x: z.boolean(), invert_y: z.boolean() }),
    power: z.strictObject({ battery: z.enum(chemistries), sleepMin: z.literal(sleepChoices) }),
  }),
);
export type Settings = z.infer<typeof settingsSchema>;
export function defaults(): Settings {
  return {
    version: 2,
    mode: "Mac",
    layers: [[...base], [...numbers], [...symbols], nav].map((row, i) => [
      ...row.map((tap) => ({ tap, hold: "None" })),
      ...[
        "Left",
        "Right",
        "Toggle",
        i === 1 ? "0" : "Shift",
        "Space",
        "Primary",
        "Alt",
        "None",
        "Enter",
      ].map((tap, j) => ({
        tap,
        hold: [
          "None",
          "None",
          "PTT",
          "None",
          "Numbers",
          "None",
          "None",
          "Nav",
          "Symbols",
        ][j],
      })),
      unassigned(),
    ]),
    dial: {
      normal: dialActions[0],
      shift: dialActions[1],
      nav: dialActions[2],
    },
    // RIGHT_TRACKBALL in firmware/omnis-core/src/sensor.rs
    pointer: {
      cos: 10000,
      sin: 0,
      gain: 1000,
      swap: true,
      invert_x: false,
      invert_y: true,
      autoClickMs: 500,
    },
    ...extras(),
  };
}
export const decode = (json: string) => settingsSchema.parse(JSON.parse(json));

// The trackball. The sensor sits turned in the case, so the firmware swaps
// its axes and inverts Y before the fine correction. What a person chooses is
// how the pointer differs from that: a turn of at most 45° to either side,
// and axes swapped or inverted as seen from the thumb. Larger turns are the
// same as a smaller one with the axes changed.
export const TILT = 45;
export type Facing = Pick<Pointer, "swap" | "invert_x" | "invert_y"> & { angle: number };
// Never -0, which a file would not keep
const share = (v: number) => Math.round(v * 1e4) + 0;
const turned = (degrees: number) => ({
  cos: share(Math.cos((degrees * Math.PI) / 180)),
  sin: share(Math.sin((degrees * Math.PI) / 180)),
});
// Files keep the angle in ten-thousandths. Close to a whole degree is one.
function degrees({ cos, sin }: Pick<Pointer, "cos" | "sin">) {
  const a = (Math.atan2(sin, cos) * 180) / Math.PI;
  return Math.abs(a - Math.round(a)) < 0.01 ? Math.round(a) : a;
}
const seen = ({ swap, invert_x, invert_y }: Omit<Facing, "angle">) =>
  swap ? { swap: false, invert_x, invert_y: !invert_y } : { swap: true, invert_x: !invert_x, invert_y };
export const facing = (p: Pointer): Facing => ({ angle: degrees(p), ...seen(p) });
export const face = ({ angle, ...way }: Facing): Pick<Pointer, "cos" | "sin" | "swap" | "invert_x" | "invert_y"> => ({
  ...turned(angle),
  // The same step back: what is swapped for the thumb is not for the sensor
  ...(way.swap ? { swap: false, invert_x: !way.invert_x, invert_y: way.invert_y } : { swap: true, invert_x: way.invert_x, invert_y: !way.invert_y }),
});
// The same motion with the turn within 45°, exactly: a quarter turn is the
// axes swapped and one of them inverted
export function upright<P extends Pointer>(p: P): P {
  let { cos, sin, swap, invert_x, invert_y } = p;
  while (Math.abs(sin) > cos) {
    if (sin >= 0) [cos, sin, invert_x, invert_y] = [sin, 0 - cos, !invert_y, invert_x];
    else [cos, sin, invert_x, invert_y] = [0 - sin, cos, invert_y, !invert_x];
    swap = !swap;
  }
  return { ...p, cos, sin, swap, invert_x, invert_y };
}
// Version 1 took the sensor for one turned by 35°, with its axes in place.
// What was set there is kept as the difference from that.
const V1_ANGLE = 35;
const mirrored = (f: Omit<Facing, "angle">) => f.swap !== (f.invert_x !== f.invert_y);
function fromV1(p: Pointer): Pointer {
  const { swap, invert_x, invert_y } = p;
  const way = { swap, invert_x, invert_y };
  return upright({ ...p, ...face({ ...way, angle: degrees(p) - (mirrored(way) ? -V1_ANGLE : V1_ANGLE) }) });
}
function toV1(p: Pointer): Pointer {
  const { angle, ...way } = facing(p);
  return { ...p, ...way, ...turned(angle + (mirrored(way) ? -V1_ANGLE : V1_ANGLE)) };
}

// The slots up to the last one in use
export const used = <T>(list: (T | null)[]) => list.slice(0, list.reduce((n, v, i) => (v === null ? n : i + 1), 0));
// The smallest form that says the same. A keyboard that uses nothing new is
// written as version 1, which every released desktop app and Web Studio can
// read; the empty slots at the end are left out.
export function packed(s: Settings) {
  const { version, mode, layers, dial, pointer, ...rest } = s;
  const v1 = toV1(pointer);
  const old = {
    version: 1,
    mode,
    layers,
    dial,
    pointer: v1,
  };
  const known = layers.every((row) =>
    row.every((b) => version1.has(b.tap) && version1.has(b.hold) && b.double === undefined && b.again === undefined),
  );
  // An angle between two degrees may not survive the way there and back
  const back = fromV1(v1);
  const same = (Object.keys(back) as (keyof Pointer)[]).every((k) => back[k] === pointer[k]);
  if (known && same && JSON.stringify(rest) === JSON.stringify(extras())) return old;
  return {
    ...old,
    pointer,
    version,
    ...rest,
    combos: used(rest.combos),
    swaps: used(rest.swaps),
    macros: used(rest.macros),
  };
}
const version1 = new Set(actions.filter((a) => !later.includes(a)));
// The file the Web Studio saves ("書き出す", omnis.json) and the
// desktop app imports: the settings as JSON, indented by two spaces
export const settingsFile = (settings: Settings) => JSON.stringify(packed(settings), null, 2);
export const encode = (settings: Settings) =>
  settingsFile(settingsSchema.parse(settings));
export function rotation(p: Settings["pointer"]) {
  let rx = 0,
    ry = 0;
  const take = (v: number) =>
    Math.max(-32767, Math.min(32767, Math.trunc(v / 1e7)));
  return (x: number, y: number) => {
    if (p.swap) [x, y] = [y, x];
    if (p.invert_x) x = -x;
    if (p.invert_y) y = -y;
    rx += (x * p.cos - y * p.sin) * p.gain;
    ry += (x * p.sin + y * p.cos) * p.gain;
    const dx = take(rx),
      dy = take(ry);
    rx -= dx * 1e7;
    ry -= dy * 1e7;
    return [dx, dy];
  };
}
