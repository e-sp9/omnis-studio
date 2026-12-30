import { keys } from "./layout";
import { limits, type Settings } from "./settings";

// The smallest pieces a write is made of. Everything one key does travels
// together, and so does the way the trackball faces (its angle and which axes
// are swapped or inverted), so a write that stops half way never leaves a key
// or the pointer half changed.
const fields = {
  feel: ["holdMs", "comboMs", "guard"],
  drum: ["reverse", "inertia", "flickMs", "glideMs"],
  scroll: ["step", "invert_x", "invert_y"],
  power: ["battery", "sleepMin"],
} as const;
type Section = keyof typeof fields;
const slotted = { macro: "macros", combo: "combos", swap: "swaps" } as const;
type Slotted = keyof typeof slotted;
export type Unit =
  | { kind: "mode" }
  | { kind: Slotted; slot: number }
  | { kind: "key"; layer: number; id: number }
  | { kind: "tri" }
  | { kind: "dial"; slot: "normal" | "shift" | "nav" }
  | { kind: "pointer"; field: (typeof pointerFields)[number] }
  | { [K in Section]: { kind: K; field: (typeof fields)[K][number] } }[Section];

const dialSlots = ["normal", "shift", "nav"] as const;
const pointerFields = ["facing", "gain", "autoClickMs"] as const;
const facingFields = ["cos", "sin", "swap", "invert_x", "invert_y"] as const;
const pointerPart = (field: (typeof pointerFields)[number]) => (field === "facing" ? facingFields : ([field] as const));
const slotUnits = (kind: Slotted) =>
  Array.from({ length: limits[slotted[kind]] }, (_, slot): Unit => ({ kind, slot }));

// Stable order. Macros go before the keys, so that a key never plays a
// macro the keyboard does not have yet.
export const allUnits: readonly Unit[] = [
  { kind: "mode" },
  ...slotUnits("macro"),
  ...Array.from({ length: 4 }, (_, layer) =>
    keys.map(({ id }): Unit => ({ kind: "key", layer, id })),
  ).flat(),
  ...slotUnits("combo"),
  ...slotUnits("swap"),
  { kind: "tri" },
  ...dialSlots.map((slot): Unit => ({ kind: "dial", slot })),
  ...pointerFields.map((field): Unit => ({ kind: "pointer", field })),
  ...(Object.keys(fields) as Section[]).flatMap((kind) =>
    fields[kind].map((field) => ({ kind, field }) as Unit),
  ),
];

export function unitKey(u: Unit) {
  switch (u.kind) {
    case "mode":
    case "tri":
      return u.kind;
    case "key":
      return `key:${u.layer}:${u.id}`;
    case "macro":
    case "combo":
    case "swap":
    case "dial":
      return `${u.kind}:${u.slot}`;
    default:
      return `${u.kind}:${u.field}`;
  }
}

// Plain data, whatever order its properties were written in
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((n) => same((a as Record<string, unknown>)[n], (b as Record<string, unknown>)[n]))
  );
}

export function differs(a: Settings, b: Settings, u: Unit): boolean {
  switch (u.kind) {
    case "mode":
      return a.mode !== b.mode;
    case "tri":
      return a.tri !== b.tri;
    case "key": {
      const left = a.layers[u.layer][u.id];
      const right = b.layers[u.layer][u.id];
      return left.tap !== right.tap || left.hold !== right.hold || left.double !== right.double || left.again !== right.again;
    }
    case "macro":
    case "combo":
    case "swap":
      return !same(a[slotted[u.kind]][u.slot], b[slotted[u.kind]][u.slot]);
    case "dial":
      return a.dial[u.slot] !== b.dial[u.slot];
    case "pointer":
      return pointerPart(u.field).some((f) => a.pointer[f] !== b.pointer[f]);
    default:
      return (a[u.kind] as Record<string, unknown>)[u.field] !== (b[u.kind] as Record<string, unknown>)[u.field];
  }
}

// Units whose values differ between a and b, in the stable order.
export const diff = (a: Settings, b: Settings) =>
  a === b ? [] : allUnits.filter((u) => differs(a, b, u));

// `to` with one unit taken from `from`. Settings are never changed in place,
// so everything else can be shared.
export function applyUnit(to: Settings, from: Settings, u: Unit): Settings {
  const swapIn = <T>(list: T[], source: T[], at: number) => list.map((v, i) => (i === at ? source[at] : v));
  switch (u.kind) {
    case "mode":
      return { ...to, mode: from.mode };
    case "tri":
      return { ...to, tri: from.tri };
    case "key":
      return { ...to, layers: to.layers.map((row, i) => (i === u.layer ? swapIn(row, from.layers[i], u.id) : row)) };
    case "macro":
      return { ...to, macros: swapIn(to.macros, from.macros, u.slot) };
    case "combo":
      return { ...to, combos: swapIn(to.combos, from.combos, u.slot) };
    case "swap":
      return { ...to, swaps: swapIn(to.swaps, from.swaps, u.slot) };
    case "dial":
      return { ...to, dial: { ...to.dial, [u.slot]: from.dial[u.slot] } };
    case "pointer":
      return { ...to, pointer: { ...to.pointer, ...Object.fromEntries(pointerPart(u.field).map((f) => [f, from.pointer[f]])) } };
    default:
      return { ...to, [u.kind]: { ...to[u.kind], [u.field]: (from[u.kind] as Record<string, unknown>)[u.field] } };
  }
}

// Edits made against `origin` (the difference origin -> draft), placed on
// top of `onto`. Used when a keyboard is connected after trying the editor
// without one: what the person changed is kept, everything else comes from
// the keyboard.
export function rebase(origin: Settings, draft: Settings, onto: Settings) {
  return diff(origin, draft).reduce((s, u) => applyUnit(s, draft, u), onto);
}
