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

// What a unit does, as text: with the steps of the macros it plays, whatever their
// numbers are. Nothing for an empty slot, or for a macro: that does something only
// where it is played.
function says(s: Settings, u: Unit): string | undefined {
  const does = (action: string | undefined) => {
    const slot = macroSlot(action ?? "");
    return slot === null ? action : (s.macros[slot]?.steps ?? []);
  };
  switch (u.kind) {
    case "mode":
    case "tri":
      return String(s[u.kind]);
    case "key": {
      const { tap, hold, double, again } = s.layers[u.layer][u.id];
      return JSON.stringify([tap, hold, double, again].map(does));
    }
    case "macro":
      return undefined;
    case "combo": {
      const c = s.combos[u.slot];
      return c ? JSON.stringify(does(c.out)) : undefined;
    }
    case "swap": {
      const w = s.swaps[u.slot];
      return w ? JSON.stringify([w.key, w.out].map(does)) : undefined;
    }
    case "dial":
      return s.dial[u.slot];
    case "pointer":
      return String(pointerPart(u.field).map((f) => s.pointer[f]));
    default:
      return String((s[u.kind] as Record<string, unknown>)[u.field]);
  }
}

// All that is set, by what it is for and not by its number: a combo by its keys, a
// replacement by its modifier and what the key does (with the steps in `macros`).
// `plays`: the number of the macro in each of its places, which are always in the same
// order. `text`: what it does. `full`: that, and by which numbers.
type Part = { u: Unit; plays: (number | null)[]; text: string; full: string };
function parts(s: Settings, macros = s.macros): Map<string, Part> {
  const all = new Map<string, Part>();
  const slots = (...actions: (string | undefined)[]) => actions.map((a) => macroSlot(a ?? ""));
  for (const u of allUnits) {
    const text = says(s, u);
    if (text === undefined) continue;
    let name = unitKey(u);
    let plays: Part["plays"] = [];
    if (u.kind === "key") {
      const { tap, hold, double, again } = s.layers[u.layer][u.id];
      plays = slots(tap, hold, double, again);
    }
    if (u.kind === "combo") {
      const c = s.combos[u.slot]!;
      [name, plays] = [`combo:${pressed(c)}`, slots(c.out)];
    }
    if (u.kind === "swap") {
      const w = s.swaps[u.slot]!;
      [name, plays] = [`swap:${w.mod}:${JSON.stringify(macros[macroSlot(w.key) ?? -1]?.steps ?? w.key)}`, slots(w.key, w.out)];
    }
    // (Another tool may have left two for the same)
    while (all.has(name)) name += "+";
    all.set(name, { u, plays, text, full: [text, ...plays].join("\n") });
  }
  return all;
}

// Whether any of the edits origin -> draft was there already on all of `held`, and is
// not there `now`
export function goneSince(origin: Settings, draft: Settings, held: Settings[], now: Settings): boolean {
  const [was, want, is, ...there] = [origin, draft, now, ...held].map((s) => parts(s));
  const has = (all: Map<string, Part>, n: string) => all.get(n)?.text === want.get(n)?.text;
  return [...new Set([...was.keys(), ...want.keys()])].some((n) => !has(was, n) && there.every((all) => has(all, n)) && !has(is, n));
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

// Edits made against `origin` (the difference origin -> draft), laid on what a
// keyboard holds: what the person changed is kept, and everything else comes from
// the keyboard. Combos and replacements go where that one has the one for the same,
// or to a free slot.
//
// "Macro:1" on the screen and on the keyboard may be two different macros. A key
// counts as changed when its steps were, and goes on playing the steps it had on
// screen. Each macro that a change plays gets a slot of its own there:
// - the one that holds these steps already, or the steps it was made from
// - an empty slot, its own one first
// - when none is empty, one that nothing plays.
// A slot that was given to another macro, or that is played by something that was not
// changed, is none of these, even with the same steps: whoever edits the steps of one
// key later on must not change those of another. Only what played the same macro on
// screen goes on sharing one. Throws when there is no room, so that no macro is ever
// replaced for a key nobody touched.
//
// A macro that was taken away here goes from the keyboard too, if it is there with the
// same steps and nothing that was not changed plays it.
//
// `tried`: a write of that was cut off on the keyboard, so a slot may hold only the
// beginning of a macro. It is known by its number then.
export function rebase(origin: Settings, draft: Settings, onto: Settings, tried: Settings | null = null): Settings {
  if (!diff(origin, draft).length) return onto;
  // The same as it was: all is as it is on screen, with the same numbers
  if (!diff(origin, onto).length) return draft;
  const [was, now, there] = [origin, draft, onto].map((s) => parts(s, tried ? draft.macros : s.macros));
  const changed = new Set([...was.keys(), ...now.keys()].filter((n) => was.get(n)?.full !== now.get(n)?.full));
  const moved = (i: number) => !same(origin.macros[i], draft.macros[i]);
  const wanted = new Set(draft.macros.flatMap((m, i) => (m && moved(i) ? [i] : [])));
  // Until every slot is known, macros of the screen are told apart by a mark
  const mark = "screen:";
  const own = <T extends Binding | Combo | Swap>(v: T) => {
    for (const slot of slotsIn(v)) if (draft.macros[slot]) wanted.add(slot);
    return mapActions(v, (a) => (macroSlot(a) === null ? a : mark + a));
  };
  const listed = <T extends Combo | Swap>(kind: "combo" | "swap", mine: (T | null)[], list: (T | null)[], what: string) => {
    const next = [...list];
    const at = (p: Part | undefined) => (p?.u.kind === kind ? p.u.slot : -1);
    const names = [...changed].filter((n) => n.startsWith(`${kind}:`)).map((n) => [at(now.get(n)), at(there.get(n))]);
    for (const [i, slot] of names) if (slot >= 0) next[slot] = i < 0 ? null : own(mine[i]!);
    for (const [i, slot] of names.sort(([a], [b]) => a - b)) {
      if (i < 0 || slot >= 0) continue;
      const free = next[i] === null ? i : next.indexOf(null);
      if (free < 0) throw full(what, next.length);
      next[free] = own(mine[i]!);
    }
    return next;
  };
  const plain = [...changed].flatMap((n) => now.get(n)?.u ?? []).filter((u) => !["key", "combo", "swap"].includes(u.kind));
  const next: Settings = {
    ...plain.reduce((s, u) => applyUnit(s, draft, u), onto),
    layers: draft.layers.map((row, layer) => row.map((b, id) => (changed.has(unitKey({ kind: "key", layer, id })) ? own(b) : onto.layers[layer][id]))),
    combos: listed("combo", draft.combos, onto.combos, "同時押し"),
    swaps: listed("swap", draft.swaps, onto.swaps, "キーの置き換え"),
  };

  const macros = [...onto.macros];
  const all = macros.map((_, at) => at);
  // Played by what was not changed, and by nothing but what was
  const kept = playedSlots(next);
  const freed = [...playedSlots(onto)].filter((at) => !kept.has(at));
  const taken = new Set(kept);
  const slots = new Map<number, number>();
  const put = (i: number, at: number | undefined) => {
    if (at === undefined) return;
    slots.set(i, at);
    taken.add(at);
  };
  // What plays it on screen, and what the same place of that (its long press, say)
  // plays on the keyboard
  const users = (i: number, those: (name: string) => boolean) =>
    [...now].flatMap(([n, p]) => (those(n) ? p.plays.flatMap((slot, place) => (slot === i ? (there.get(n)?.plays[place] ?? []) : [])) : []));
  const wants = [...wanted].sort((a, b) => a - b);
  // (Shared on screen with something that was not changed)
  for (const i of wants) {
    const given = [...slots.values()];
    put(i, users(i, (n) => !changed.has(n)).find((at) => !given.includes(at) && same(macros[at], draft.macros[i])));
  }
  const find = (i: number, among: number[], fits: (m: Macro | null, at: number) => boolean) => among.find((at) => !taken.has(at) && fits(macros[at], at));
  const near = (i: number) => [...(tried ? [i] : []), ...users(i, () => true), i, ...freed];
  for (const i of wants) if (!slots.has(i)) put(i, find(i, [...near(i), ...all], (m, at) => same(m, draft.macros[i]) || (!!tried && moved(i) && at === i)));
  const begins = (m: Macro | null, whole: Macro | null) => !!m && !!whole && (tried ? m.steps.every((step, k) => same(step, whole.steps[k])) : same(m, whole));
  for (const i of wants) if (!slots.has(i) && moved(i)) put(i, find(i, near(i), (m) => begins(m, origin.macros[i])));
  for (const [i, m] of draft.macros.entries()) {
    if (m || !moved(i)) continue;
    const at = find(i, tried ? [i] : [i, ...freed], (m) => begins(m, origin.macros[i]) || begins(m, tried?.macros[i] ?? null));
    if (at !== undefined) macros[at] = null;
  }
  for (const i of wants) {
    if (slots.has(i)) continue;
    const at = find(i, [i, ...all], (m) => !m) ?? find(i, [...freed, i, ...all], () => true);
    if (at === undefined) throw full("連続手順", limits.macros);
    put(i, at);
  }
  for (const [i, at] of slots) macros[at] = draft.macros[i];
  // (A key may play a slot that is empty)
  const silent = macros.indexOf(null);
  const settle = <T extends Binding | Combo | Swap>(v: T) =>
    mapActions(v, (a) => {
      if (!a.startsWith(mark)) return a;
      const slot = macroSlot(a.slice(mark.length))!;
      const at = slots.get(slot) ?? (macros[slot] ? silent : slot);
      return at < 0 ? "None" : macroAction(at);
    });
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
