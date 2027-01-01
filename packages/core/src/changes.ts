import { macroAction, macroSlot } from "./actions";
import { keys } from "./layout";
import { mapActions, playedSlots, slotsIn } from "./macros";
import { limits, sameKeys, type Binding, type Combo, type Macro, type Settings, type Swap } from "./settings";
import { compile } from "./vial";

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

// What is still to be sent: units that differ on screen, and those of `tried`,
// what a write that did not end well was sending. The keyboard may hold either.
export const unsent = (device: Settings, draft: Settings, tried?: Settings | null) =>
  allUnits.filter((u) => differs(device, draft, u) || (!!tried && differs(device, tried, u)));

// A combo by its layer and keys: its number changes when edits meet another
// keyboard. -1 when there is none.
const pressed = (c: Pick<Combo, "layer" | "keys">) => `${c.layer}:${[...c.keys].sort()}`;
export const comboAt = (s: Settings, c: Pick<Combo, "layer" | "keys">) => s.combos.findIndex((x) => !!x && sameKeys(x, c));

const replaced = (w: Swap) => `${w.mod}:${w.key}`;
const named = (kind: "combo" | "swap", v: Combo | Swap) => `${kind}:${"keys" in v ? pressed(v) : replaced(v)}`;

// What is not the same in `a` and `b`, or plays a macro that is not: combos by
// their keys and replacements by theirs, whatever their numbers are, and the rest
// by unit.
export function changedIn(a: Settings, b: Settings): Set<string> {
  const edited = new Set(diff(a, b).map(unitKey));
  const replays = (v: Binding | Combo | Swap | null) => slotsIn(v).some((slot) => edited.has(unitKey({ kind: "macro", slot })));
  const names = new Set([...edited].filter((k) => !/^(combo|swap):/.test(k)));
  b.layers.forEach((row, layer) => row.forEach((v, id) => replays(v) && names.add(unitKey({ kind: "key", layer, id }))));
  for (const kind of ["combo", "swap"] as const) {
    const entries = (s: Settings) => new Map(s[slotted[kind]].flatMap((v) => (v ? [[named(kind, v), v] as const] : [])));
    const [was, now] = [entries(a), entries(b)];
    for (const name of new Set([...was.keys(), ...now.keys()]))
      if (!same(was.get(name), now.get(name)) || replays(now.get(name) ?? null)) names.add(name);
  }
  return names;
}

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

// Settings to rebase onto that have no room for what was added
const full = (what: string, count: number) =>
  Error(`キーボードの${what}が ${count} 個すべて使われているため、追加した${what}を入れられません。キーボードには書き込んでいません。追加した${what}を減らしてから、もう一度つないでください。`);

// The entries of a list whose numbers were given out on each side on its own.
// `about` says what an entry is for: the change finds the entry for the same
// thing, wherever it is, and a new one takes a slot that is free.
function placed<T>(was: (T | null)[], now: (T | null)[], there: (T | null)[], changed: (i: number) => boolean, about: (v: T) => string, what: string) {
  const left = [...there];
  const next = [...there];
  const added: [number, T][] = [];
  const take = (v: T | null, i: number) => {
    if (!v) return -1;
    const fits = (w: T | null) => !!w && about(w) === about(v);
    const at = fits(left[i]) ? i : left.findIndex(fits);
    if (at >= 0) left[at] = next[at] = null;
    return at;
  };
  for (const [i, v] of now.entries()) {
    if (!changed(i)) continue;
    const [old, same] = [take(was[i], i), take(v, i)];
    const at = old < 0 ? same : old;
    if (v && at >= 0) next[at] = v;
    else if (v) added.push([i, v]);
  }
  for (const [i, v] of added) {
    const at = next[i] === null ? i : next.indexOf(null);
    if (at < 0) throw full(what, next.length);
    next[at] = v;
  }
  return next;
}

// Edits made against `origin` (the difference origin -> draft), placed on
// top of `onto`. Used when a keyboard is connected after trying the editor
// without one: what the person changed is kept, everything else comes from
// the keyboard.
//
// "Macro:1" on the screen and on the keyboard may be two different macros. A
// key counts as changed when its steps were, and goes on playing the steps it
// had on screen. They keep their slot, unless a key that was not changed plays
// that slot on the keyboard; then they move to a free one. Throws when there
// is none, so that no macro is ever replaced for a key nobody touched.
//
// `except`: changes that do not count (`names`, see `changedIn`). What `onto` has
// there stays, and of the macros only those in `macros` go along unless a change
// that counts plays them.
export type Except = { names: ReadonlySet<string>; macros: readonly (Macro | null)[] };
export function rebase(origin: Settings, draft: Settings, onto: Settings, except?: Except): Settings {
  const skips = (name: string) => !!except?.names.has(name);
  const edits = diff(origin, draft).filter((u) => u.kind === "macro" || !skips(unitKey(u)));
  if (!edits.length) return onto;
  const edited = new Set(edits.map(unitKey));
  const moved = (slot: number) => edited.has(unitKey({ kind: "macro", slot }));
  const replays = (v: Binding | Combo | Swap | null) => slotsIn(v).some(moved);
  // For its own sake, and not only for what plays it
  const counts = (slot: number) => moved(slot) && !skips(unitKey({ kind: "macro", slot }));
  // Until every slot is known, macros of the screen are told apart by a mark
  const mark = "screen:";
  const own = <T extends Binding | Combo | Swap>(v: T) => mapActions(v, (a) => (macroSlot(a) === null ? a : mark + a));
  const wanted = new Set(draft.macros.flatMap((m, i) => (m && counts(i) && (!except || except.macros.some((x) => same(x, m))) ? [i] : [])));
  const listed = <T extends Combo | Swap>(kind: "combo" | "swap", from: (T | null)[], to: (T | null)[], there: (T | null)[], about: (v: T) => string, what: string) => {
    const [was, now] = [from, to].map((list) => list.map((v) => (v && skips(named(kind, v)) ? null : v)));
    const changed = now.map((v, slot) => edited.has(unitKey({ kind, slot })) || replays(v));
    now.forEach((v, i) => changed[i] && slotsIn(v).forEach((slot) => wanted.add(slot)));
    return placed(was, now.map((v) => v && own(v)), there, (i) => changed[i], about, what);
  };
  const next: Settings = {
    ...edits.filter((u) => !["key", "macro", "combo", "swap"].includes(u.kind)).reduce((s, u) => applyUnit(s, draft, u), onto),
    layers: draft.layers.map((row, layer) =>
      row.map((b, id) => {
        const key = unitKey({ kind: "key", layer, id });
        if (skips(key) || (!edited.has(key) && !replays(b))) return onto.layers[layer][id];
        slotsIn(b).forEach((slot) => wanted.add(slot));
        return own(b);
      }),
    ),
    combos: listed("combo", origin.combos, draft.combos, onto.combos, pressed, "同時押し"),
    swaps: listed("swap", origin.swaps, draft.swaps, onto.swaps, replaced, "キーの置き換え"),
  };
  // Played by what was not changed
  const kept = playedSlots(next);
  const macros = [...onto.macros];
  // Taken away here: also there, or the beginning a write that was cut off left
  const begins = (m: Macro, whole: Macro | null) => m.steps.every((step, i) => same(step, whole?.steps[i]));
  for (const [i, m] of draft.macros.entries())
    if (!m && counts(i) && !kept.has(i) && onto.macros[i] && begins(onto.macros[i], origin.macros[i])) macros[i] = null;
  const place = new Map<number, number>();
  for (const i of wanted) if (!kept.has(i) || (!moved(i) && same(onto.macros[i], draft.macros[i]))) place.set(i, i);
  for (const i of wanted) {
    if (place.has(i)) continue;
    const taken = new Set([...kept, ...place.values()]);
    const free = (empty: boolean) => macros.findIndex((m, at) => !taken.has(at) && !(empty && m));
    // An empty slot, or else one that nothing plays any more
    const at = free(true) < 0 ? free(false) : free(true);
    if (at < 0) throw full("連続手順", limits.macros);
    place.set(i, at);
  }
  for (const [i, at] of place) macros[at] = draft.macros[i];
  const settle = <T extends Binding | Combo | Swap>(v: T) =>
    mapActions(v, (a) => (a.startsWith(mark) ? macroAction(place.get(macroSlot(a.slice(mark.length))!)!) : a));
  return {
    ...next,
    macros,
    layers: next.layers.map((row) => row.map(settle)),
    combos: next.combos.map((c) => c && settle(c)),
    swaps: next.swaps.map((w) => w && settle(w)),
  };
}

// What a key is on the keyboard, wherever its Morse entry is
const codes = (s: Settings) => {
  const { keymap, morse } = compile(s);
  return keymap.map((row) => row.map((code) => (code >> 8 === 0x57 ? morse[code & 255].join() : String(code))));
};
// What a write from `from` to `tried` can take along besides what it is for,
// when it is cut off. All macros are one buffer (`steps`), a combo is kept by
// the keycodes of its keys and is taken out while they change, and a new mode
// (`all`) or long press time gives other keys new codes as well (`moved`).
function alongWith(from: Settings, tried: Settings, sent: Unit[]) {
  const all = from.mode !== tried.mode;
  const steps = all || sent.some((u) => u.kind === "macro");
  const [was, now] = [codes(from), codes(tried)];
  const moved = (layer: number, id: number) => was[layer][id] !== now[layer][id] || differs(from, tried, { kind: "key", layer, id });
  return { all, steps, was, moved };
}
// `from`, what the keyboard held, once a write to `tried` was cut off: without
// what `draft` has that the write may have taken along, so that it counts as
// an edit to bring back. What was sent and set back on screen since counts too.
export function atRisk(from: Settings, draft: Settings, tried: Settings | null): Settings {
  const sent = tried ? diff(from, tried) : [];
  if (!tried || !sent.length) return from;
  const { all, steps, moved } = alongWith(from, tried, sent);
  const next = sent.filter((u) => !differs(from, draft, u)).reduce((s, u) => applyUnit(s, tried, u), from);
  const without = <T>(list: T[], shown: T[], empty: T, gone: (v: T, i: number) => boolean) =>
    list.map((v, i) => (gone(v, i) && same(v, shown[i]) ? empty : v));
  return {
    ...next,
    layers: next.layers.map((row, layer) => without(row, draft.layers[layer], { tap: "None", hold: "None" }, (_, id) => moved(layer, id))),
    macros: without(next.macros, draft.macros, null, () => steps),
    combos: without(next.combos, draft.combos, null, (c) => all || !!c?.keys.some((id) => moved(c.layer, id))),
    swaps: without(next.swaps, draft.swaps, null, () => all),
  };
}
// Whether a keyboard that holds `now` can be the one that held `from` until a
// write to `tried` was cut off (null: it was not, and still holds `from`).
// Whatever that write had nothing to do with has to be there as it was.
export function leftBy(from: Settings, tried: Settings | null, now: Settings): boolean {
  const other = diff(from, now);
  if (!tried || !other.length) return !other.length;
  const sent = diff(from, tried);
  const { all, steps, was, moved } = alongWith(from, tried, sent);
  const own = new Set(sent.map(unitKey));
  const is = codes(now);
  return other.every((u) => {
    if (own.has(unitKey(u))) return true;
    switch (u.kind) {
      case "key":
        // (In another mode the same code can go by another name)
        return moved(u.layer, u.id) || is[u.layer][u.id] === was[u.layer][u.id];
      case "macro":
        return steps;
      case "combo":
        return all || !!from.combos[u.slot]?.keys.some((id) => moved(from.combos[u.slot]!.layer, id));
      case "swap":
        return all;
      default:
        return false;
    }
  });
}
