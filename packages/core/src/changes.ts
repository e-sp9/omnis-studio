import { keys } from "./layout";
import type { Settings } from "./settings";

// The smallest pieces a write is made of. A key's tap and hold travel
// together, and the trackball angle keeps cos and sin together, so a write
// that stops half way never leaves a key or the angle half changed.
export type Unit =
  | { kind: "mode" }
  | { kind: "key"; layer: number; id: number }
  | { kind: "dial"; slot: "normal" | "shift" | "nav" }
  | {
      kind: "pointer";
      field: "angle" | "gain" | "autoClickMs" | "swap" | "invert_x" | "invert_y";
    };

const dialSlots = ["normal", "shift", "nav"] as const;
const pointerFields = [
  "angle",
  "gain",
  "autoClickMs",
  "swap",
  "invert_x",
  "invert_y",
] as const;

// Stable order: mode, then layers and keys in id order, then dial, then pointer.
export const allUnits: readonly Unit[] = [
  { kind: "mode" },
  ...Array.from({ length: 4 }, (_, layer) =>
    keys.map(({ id }): Unit => ({ kind: "key", layer, id })),
  ).flat(),
  ...dialSlots.map((slot): Unit => ({ kind: "dial", slot })),
  ...pointerFields.map((field): Unit => ({ kind: "pointer", field })),
];

export function unitKey(u: Unit) {
  switch (u.kind) {
    case "mode":
      return "mode";
    case "key":
      return `key:${u.layer}:${u.id}`;
    case "dial":
      return `dial:${u.slot}`;
    case "pointer":
      return `pointer:${u.field}`;
  }
}

export function differs(a: Settings, b: Settings, u: Unit) {
  switch (u.kind) {
    case "mode":
      return a.mode !== b.mode;
    case "key": {
      const left = a.layers[u.layer][u.id];
      const right = b.layers[u.layer][u.id];
      return left.tap !== right.tap || left.hold !== right.hold;
    }
    case "dial":
      return a.dial[u.slot] !== b.dial[u.slot];
    case "pointer":
      return u.field === "angle"
        ? a.pointer.cos !== b.pointer.cos || a.pointer.sin !== b.pointer.sin
        : a.pointer[u.field] !== b.pointer[u.field];
  }
}

// Units whose values differ between a and b, in the stable order.
export const diff = (a: Settings, b: Settings) =>
  a === b ? [] : allUnits.filter((u) => differs(a, b, u));

// Copy one unit from `from` into a copy of `to`.
export function applyUnit(to: Settings, from: Settings, u: Unit): Settings {
  const next: Settings = {
    ...to,
    dial: { ...to.dial },
    pointer: { ...to.pointer },
    layers: to.layers.map((layer) => layer.map((key) => ({ ...key }))),
  };
  switch (u.kind) {
    case "mode":
      next.mode = from.mode;
      break;
    case "key":
      next.layers[u.layer][u.id] = { ...from.layers[u.layer][u.id] };
      break;
    case "dial":
      next.dial[u.slot] = from.dial[u.slot];
      break;
    case "pointer":
      if (u.field === "angle") {
        next.pointer.cos = from.pointer.cos;
        next.pointer.sin = from.pointer.sin;
      } else if (u.field === "gain" || u.field === "autoClickMs")
        next.pointer[u.field] = from.pointer[u.field];
      else next.pointer[u.field] = from.pointer[u.field];
      break;
  }
  return next;
}

// Edits made against `origin` (the difference origin -> draft), placed on
// top of `onto`. Used when a keyboard is connected after trying the editor
// without one: what the person changed is kept, everything else comes from
// the keyboard.
export function rebase(origin: Settings, draft: Settings, onto: Settings) {
  return diff(origin, draft).reduce((s, u) => applyUnit(s, draft, u), onto);
}
