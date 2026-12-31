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

// An edit that takes the way into a layer from one key, with another key put
// in its place: on every layer where the first one opened it, and in the same
// way, held or for the next key only. The edit comes first, so that nothing in
// it can undo the move. A way in that no key had (both thumbs together, or a
// key of another layer) becomes a long press on Base.
export function moveOpener(s: Settings, target: number, from: number | null, to: number, change?: ((s: Settings) => void) | null): Settings {
  const next = structuredClone(s);
  change?.(next);
  const opens = (action: string | undefined) => opened(action)?.target === target;
  const give = (layer: number, how: Opener["how"]) =>
    (next.layers[layer][to].hold = how === "held" ? layerActions[target] : `Once:${layerActions[target]}`);
  let given = false;
  s.layers.forEach((row, layer) => {
    const mine = openers(s, layer).filter((o) => o.target === target && from !== null && o.ids.includes(from));
    if (!mine.length) return;
    const b = next.layers[layer][from!];
    if (opens(b.tap)) b.tap = "None";
    if (opens(b.hold)) b.hold = "None";
    if (opens(b.double)) delete b.double;
    if (opens(b.again)) delete b.again;
    next.combos = next.combos.map((c) => (c && c.layer === layer && c.keys.includes(from!) && opens(c.out) ? null : c));
    // Alone on its key it needs no waiting
    give(layer, mine.some((o) => o.how === "held") ? "held" : "next");
    given = true;
  });
  if (!given) give(0, "held");
  return next;
}
// Whether the move worked: the layer opens from its new key, and no other
// layer lost its own way in
export const keepsLayers = (before: Settings, after: Settings, target: number, to: number) =>
  after.layers.some((_, layer) => openers(after, layer).some((o) => o.target === target && o.ids.join() === String(to))) &&
  !lostLayers(before, after).length;
// Keys that can take it over without losing anything. A key that opens
// another layer with a plain press could no longer do so with a long press.
export function canOpen(s: Settings, target: number, id: number): boolean {
  const own = (action: string) => action === "None" || opened(action)?.target === target;
  return s.layers.every((row) => own(row[id].hold) && (opened(row[id].tap)?.how !== "held" || own(row[id].tap))) && s.layers[0][id].again === undefined;
}
