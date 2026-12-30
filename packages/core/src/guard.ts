import { onceTarget } from "./actions";
import { layerActions } from "./engine";
import type { Binding, Settings } from "./settings";

// Which keys open which layer, and what would close the way in.
export type Opener = {
  target: number;
  // The layer the keys are pressed on
  layer: number;
  ids: number[];
  // held: open while held. next: open for one key
  how: "held" | "next";
};
const opened = (action: string | undefined) => {
  const once = action ? onceTarget(action) : null;
  const target = layerActions.indexOf((once ?? action) as "Nav");
  return target > 0 ? { target, how: once ? ("next" as const) : ("held" as const) } : null;
};
// A tap that shares its key with a hold ends the moment it is known to be a
// tap, so it cannot keep a layer open. A one-shot can come from any of them.
function ways(b: Binding) {
  const alone = b.hold === "None" && b.double === undefined && b.again === undefined;
  return [
    ...[b.hold, b.again].map(opened),
    ...[b.tap, b.double].map(opened).filter((w) => w?.how === "next"),
    ...(alone ? [opened(b.tap)] : []),
  ].filter((w) => w !== null && w !== undefined);
}

export function openers(s: Settings, layer = 0): Opener[] {
  const seen = new Set<string>();
  const list = [
    ...s.layers[layer].flatMap((b, id) => ways(b).map((w) => ({ ...w, layer, ids: [id] }))),
    ...s.combos.flatMap((c) => {
      const w = c && c.layer === layer ? opened(c.out) : null;
      return w ? [{ ...w, layer, ids: c!.keys }] : [];
    }),
  ];
  return list.filter((o) => {
    const k = `${o.target}:${o.ids}:${o.how}`;
    return !seen.has(k) && seen.add(k);
  });
}
// Layers that can be opened, starting from Base. While one is held open, only
// a higher one comes to the top, so a way to a lower one does not count.
export function reachable(s: Settings): Set<number> {
  const found = new Set([0]);
  for (const layer of found) for (const o of openers(s, layer)) if (o.target > layer) found.add(o.target);
  if (s.tri && both(s)) found.add(3);
  return found;
}
// Numbers and Symbols can be held together, in either order
export function both(s: Settings): boolean {
  const holds = (layer: number, target: number) => openers(s, layer).some((o) => o.target === target && o.how === "held");
  return (holds(0, 1) && holds(1, 2)) || (holds(0, 2) && holds(2, 1));
}
// The same with the keys of Base alone: what one thumb can do
const direct = (s: Settings) => new Set([...openers(s, 0).map((o) => o.target), ...(s.tri && both(s) ? [3] : [])]);
// Layers an edit makes harder or impossible to get to. The thumbs do the
// same on every layer, so without its own key on Base a layer may still
// open through another one; that is a loss too.
export function lostLayers(before: Settings, after: Settings): number[] {
  return [1, 2, 3].filter((l) => [direct, reachable].some((ways) => ways(before).has(l) && !ways(after).has(l)));
}
// Where the way into a layer is: keys on Base if there are any, else the
// first layer that has some
export function anchors(s: Settings, target: number): Opener[] {
  for (const layer of [...reachable(s)].sort()) {
    const list = openers(s, layer).filter((o) => o.target === target && target > layer);
    if (list.length) return list;
  }
  return [];
}
// Keys that are already down whenever the layer is open, so that what they
// have on that layer is never used
export function occupied(s: Settings, target: number): number[] {
  const list = anchors(s, target);
  return list.length === 1 && list[0].how === "held" ? list[0].ids : [];
}

// Give the way into a layer to another key, on every layer where the first
// one has it
export function moveOpener(s: Settings, target: number, from: number, to: number): Settings {
  const action = layerActions[target];
  const next = structuredClone(s);
  for (const row of next.layers) {
    if (row[from].hold !== action && row[from].tap !== action) continue;
    if (row[from].hold === action) row[from].hold = "None";
    else row[from].tap = "None";
    // Alone on its key it needs no waiting
    row[to] = { ...row[to], hold: action };
  }
  return next;
}
// Keys that can take it over without losing anything
export function canOpen(s: Settings, target: number, id: number): boolean {
  const action = layerActions[target];
  return s.layers.every((row) => row[id].hold === "None" || row[id].hold === action) && s.layers[0][id].again === undefined;
}
