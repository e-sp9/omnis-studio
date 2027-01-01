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
// `plays`: the numbers of its macros. `full`: what it does, and by which numbers, which
// mean something only among settings of one keyboard.
type Part = { u: Unit; says: string; plays: number[]; full: string };
function parts(s: Settings, macros = s.macros): Map<string, Part> {
  const all = new Map<string, Part>();
  for (const u of allUnits) {
    const text = says(s, u);
    if (text === undefined) continue;
    let name = unitKey(u);
    let plays: number[] = [];
    if (u.kind === "key") plays = slotsIn(s.layers[u.layer][u.id]);
    if (u.kind === "combo") {
      const c = s.combos[u.slot]!;
      [name, plays] = [`combo:${pressed(c)}`, slotsIn(c)];
    }
    if (u.kind === "swap") {
      const w = s.swaps[u.slot]!;
      [name, plays] = [`swap:${w.mod}:${JSON.stringify(macros[macroSlot(w.key) ?? -1]?.steps ?? w.key)}`, slotsIn(w)];
    }
    // (Another tool may have left two for the same)
    while (all.has(name)) name += "+";
    all.set(name, { u, says: text, plays, full: [text, ...plays].join("\n") });
  }
  return all;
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

// What was there before the edits on screen. A change is where that is not what is
// on screen now. After a write that was cut off the keyboard may hold one of two
// things: both are listed, and it is a change unless each of them is on screen.
// `names`: see `parts`, `full` where the numbers are those on screen and `says`
// where they are not. `macros`: by their numbers on screen, and what played them
// (`by`). With more than one in `was`, the first is the one from before that write.
// `gone`: macros that were taken away, and have no number on screen.
type Held = { was: (Macro | null)[]; by: string[] };
type Gone = Held & { slot: number };
export type Known = { names: Map<string, (string | undefined)[]>; macros: Held[]; gone: Gone[] };
export function known(...held: Settings[]): Known {
  const [{ macros }] = held;
  const all = held.map((s) => parts(s, macros));
  return {
    names: new Map(all.flatMap((p) => [...p.keys()]).map((n) => [n, [...new Set(all.map((p) => p.get(n)?.full))]])),
    macros: macros.map((m, i) => ({
      was: [m, ...held.slice(1).flatMap((s) => (same(s.macros[i], m) ? [] : [s.macros[i]]))],
      by: [...all[0]].flatMap(([n, p]) => (p.plays.includes(i) ? [n] : [])),
    })),
    gone: [],
  };
}
const changes = ({ names }: Pick<Known, "names">, now: Map<string, Part>) =>
  new Set([...names.keys(), ...now.keys()].filter((n) => (names.get(n) ?? [undefined]).some((v) => v !== now.get(n)?.says && v !== now.get(n)?.full)));
const altered = ({ was }: Held, now: Macro | null) => was.some((m) => !same(m, now));

// The edits on screen, laid on what a keyboard holds: what the person changed is
// kept, and everything else comes from the keyboard. Combos and replacements go
// where that one has the one for the same, or to a free slot.
//
// "Macro:1" on the screen and on the keyboard may be two different macros. A key
// counts as changed when its steps were, and goes on playing the steps it had on
// screen. A macro goes along when a change plays it, or when it was changed and
// nothing plays it: one that only an undone change would have played stays here.
// It goes to (`slots`, by the numbers on screen)
// - the slot of the same macro, when the change is only what plays it
// - the slot of the macro it was made from, or that holds these steps already,
//   unless something that was not changed plays that
// - an empty slot, its own one first
// - when none is empty, one that nothing plays.
// Throws when there is none, so that no macro is ever replaced for a key nobody
// touched. One that was taken away here goes from the keyboard too, if it is there
// with the same steps and nothing else plays it. If not, it is in `gone`. (It was not
// taken away, nor changed, if something that played it does what it did: that plays
// another copy now.)
export function lay(was: Known, draft: Settings, onto: Settings): { to: Settings; slots: (number | undefined)[]; gone: Gone[] } {
  // A write of macros was cut off on this keyboard, so a slot may hold the beginning of
  // one, or what was next to it: it is known by its number only
  const cutOff = was.macros.some((m) => m.was.length > 1);
  const [now, there] = [parts(draft), parts(onto, cutOff ? draft.macros : onto.macros)];
  const changed = changes(was, now);
  const moved = draft.macros.map((m, i) => altered(was.macros[i], m));
  if (!changed.size && !moved.includes(true) && !was.gone.length) return { to: onto, slots: [], gone: [] };
  const played = playedSlots(draft);
  // (What plays it here may not do so there, and then it has to be put back all the same)
  const wanted = new Set(draft.macros.flatMap((m, i) => (m && moved[i] && (!played.has(i) || was.macros[i].was.length > 1) ? [i] : [])));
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
  // Played by what was not changed
  const kept = playedSlots(next);
  const taken = new Set(kept);
  // Played by nothing but what was changed
  const freed = [...playedSlots(onto)].filter((at) => !kept.has(at));
  const slots: (number | undefined)[] = [];
  const put = (i: number, at: number | undefined) => {
    if (at === undefined) return;
    slots[i] = at;
    taken.add(at);
  };
  const begins = (m: Macro | null, whole: Macro | null) => !!m && !!whole && (cutOff ? m.steps.every((step, i) => same(step, whole.steps[i])) : same(m, whole));
  const find = (i: number, one: (Macro | null)[]) => [i, ...freed].find((at) => !taken.has(at) && one.some((m) => begins(macros[at], m)));
  const spared = ({ by }: Held) => by.some((n) => !changed.has(n));
  const wants = all.filter((i) => wanted.has(i));
  for (const i of wants) if (!moved[i]) put(i, [i, ...kept, ...all].find((at) => same(macros[at], draft.macros[i])));
  for (const i of wants)
    if (moved[i]) put(i, !taken.has(i) && (cutOff || same(macros[i], draft.macros[i])) ? i : spared(was.macros[i]) ? undefined : find(i, was.macros[i].was));
  const gone = [...was.gone, ...draft.macros.flatMap((m, i) => (!m && moved[i] ? [{ ...was.macros[i], slot: i }] : []))].filter((g) => {
    // (Another keyboard had it since, so it is on screen again)
    const shown = draft.macros[g.slot];
    if (shown && g.was.some((m) => same(m, shown))) return true;
    const at = find(g.slot, g.was);
    if (spared(g)) {
      // (It stays as it was there, also when a write that was cut off got to it)
      if (g.was.length > 1 && at === g.slot) macros[at] = g.was[0];
      return false;
    }
    if (at !== undefined) macros[at] = null;
    return at === undefined;
  });
  for (const i of wants) {
    if (i in slots) continue;
    const at = [i, ...all].find((at) => !taken.has(at) && !macros[at]) ?? [...freed, i, ...all].find((at) => !taken.has(at));
    if (at === undefined) throw full("連続手順", limits.macros);
    put(i, at);
  }
  for (const i of wants) macros[slots[i]!] = draft.macros[i];
  // (A key may play a slot that is empty)
  const silent = macros.indexOf(null);
  const settle = <T extends Binding | Combo | Swap>(v: T) =>
    mapActions(v, (a) => {
      if (!a.startsWith(mark)) return a;
      const slot = macroSlot(a.slice(mark.length))!;
      const at = slots[slot] ?? (macros[slot] ? silent : slot);
      return at < 0 ? "None" : macroAction(at);
    });
  return {
    to: {
      ...next,
      macros,
      layers: next.layers.map((row) => row.map(settle)),
      combos: next.combos.map((c) => c && settle(c)),
      swaps: next.swaps.map((w) => w && settle(w)),
    },
    slots,
    gone,
  };
}

// Edits made against `origin` (the difference origin -> draft), laid on `onto`
export const rebase = (origin: Settings, draft: Settings, onto: Settings): Settings =>
  diff(origin, onto).length ? lay(known(origin), draft, onto).to : draft;

// Edits of two times as one. Those of `was` were made against `first`, and were laid
// on a keyboard that held `device` (`laid`; `here`: the same, with what it may hold
// besides). On top of that it was changed to `draft`.
//
// Where something was changed both times, it is a change from what was there before
// the first time. If that is where it ends, it was taken back, and it is none. But
// it is one from what this keyboard has, if that is something else: the person saw
// that, and chose the other.
//
// `origin`: the settings to show as the ones before, of the same numbers as `draft`.
// What has no place there is missing in them only, and not in `known`.
export function chained(
  first: Known,
  was: { device: Settings; draft: Settings },
  { slots, gone }: Pick<ReturnType<typeof lay>, "slots" | "gone">,
  here: Known,
  device: Settings,
  draft: Settings,
): { known: Known; origin: Settings } {
  const now = parts(draft);
  const mid = changes(first, parts(was.draft));
  // (The numbers in `draft` are others)
  const names = new Map([...first.names].map(([n, all]) => [n, all.map((v) => v?.split("\n")[0])]));
  const later = changes({ names }, now);
  const old = [...mid].filter((n) => later.has(n));
  // (And one that only went along with what plays it is as it was before the first time)
  const from = draft.macros.map((m, at) =>
    slots.findIndex((to, i) => to === at && (altered(first.macros[i], was.draft.macros[i]) ? altered(first.macros[i], m) : !same(device.macros[at], was.draft.macros[i]))),
  );
  const both = new Map(here.names);
  for (const n of old) both.set(n, [...(names.get(n) ?? [undefined]), ...(here.names.get(n) ?? []).slice(1)]);
  const macros = here.macros.map((m, at) => {
    const held = first.macros[from[at]];
    return held ? { ...held, was: m.was.length > 1 ? [...m.was, ...held.was] : held.was } : m;
  });

  const [then, there] = [parts(was.device), parts(device)];
  const numbered = <T extends Binding | Combo | Swap>(v: T) =>
    mapActions(v, (a) => (macroSlot(a) === null ? a : macroAction(slots[macroSlot(a)!] ?? macroSlot(a)!)));
  const before: Settings = {
    ...was.device,
    layers: was.device.layers.map((row) => row.map(numbered)),
    combos: was.device.combos.map((c) => c && numbered(c)),
    swaps: was.device.swaps.map((w) => w && numbered(w)),
  };
  let origin: Settings = {
    ...device,
    macros: device.macros.map((m, at) => {
      if (from[at] >= 0) return was.device.macros[from[at]];
      return m ?? (draft.macros[at] ? null : (gone.find((g) => g.slot === at)?.was[0] ?? null));
    }),
  };
  for (const n of old) {
    const [w, t, d] = [then, there, now].map((p) => p.get(n));
    if (w?.says === d?.says) continue;
    const u = (d ?? t ?? w)!.u;
    if (u.kind === "combo" || u.kind === "swap") {
      const list = slotted[u.kind];
      const slot = d || t ? u.slot : origin[list].findIndex((v, i) => !v && !draft[list][i]);
      if (slot < 0) continue;
      const v = w?.u.kind === u.kind ? before[list][w.u.slot] : null;
      origin = { ...origin, [list]: origin[list].map((x, i) => (i === slot ? v : x)) };
    } else {
      const next = applyUnit(origin, before, u);
      if (says(next, u) !== d?.says) origin = next;
      else if (u.kind === "key" && t?.says === d?.says)
        origin = { ...origin, layers: origin.layers.map((row, l) => (l === u.layer ? row.map((b, id) => (id === u.id ? { tap: "None", hold: "None" } : b)) : row)) };
    }
  }
  return { known: { names: both, macros, gone }, origin };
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
