import { chord, hidUsage, macroAction, macroSlot, modifiersOf, onceTarget, onceTargets, parseChord, unshifted, type Mod } from "./actions";
import { layerActions } from "./engine";
import { keys } from "./layout";
import { actions, defaults, isAction, label, limits, settingsSchema, used, type Binding, type Combo, type Macro, type Mode, type Settings, type Step, type Swap } from "./settings";

// The settings in the form RMK 0.9.0 keeps and its Vial interface carries:
// 16-bit keycodes (rmk src/host/via/keycode_convert.rs), 8 multi-tap slots,
// 8 combos of up to 4 keycodes, and 256 bytes of macros.
//
// Two things need the keyboard's help. "Mac" and "Windows" on the Nav layer
// have no keycode of their own and use User keys 16 and 17. And the codes
// are made for the current mode: when the mode is changed on the keyboard,
// Primary, Lang and the voice keys follow only if the firmware does it.
export type Compiled = {
  keymap: number[][];
  // tap, hold, double tap, tap then hold, term in ms
  morse: number[][];
  // one for each slot: four keycodes, then the result. All zero when unused
  combos: number[][];
  macros: Uint8Array;
  // Vial "QMK settings" and their values
  behavior: [id: number, value: number][];
  problems: string[];
};

const bit: Record<Mod, number> = { Ctrl: 1, Shift: 2, Alt: 4, GUI: 8, Primary: 0 };
const bits = (mods: Mod[], mode: Mode) => mods.reduce((n, m) => n | (m === "Primary" ? (mode === "Mac" ? 8 : 1) : bit[m]), 0);
const special: Record<string, number> = {
  None: 0,
  Left: 0xd1,
  Right: 0xd2,
  Middle: 0xd3,
  CapsWord: 0x7c73,
  Repeat: 0x7c79,
  // User 3 selects the next Bluetooth profile, User 6 switches USB and BLE
  Profile: 0x7e03,
  Link: 0x7e06,
  Mac: 0x7e10,
  Windows: 0x7e11,
};
export function keycode(action: string, mode: Mode): number {
  if (Object.hasOwn(special, action)) return special[action];
  if (Object.hasOwn(hidUsage, action)) return hidUsage[action];
  if (Object.hasOwn(unshifted, action)) return 0x200 | hidUsage[unshifted[action]];
  const slot = macroSlot(action);
  if (slot !== null) return 0x7700 | slot;
  const layer = layerActions.indexOf(action as "Nav");
  if (layer > 0) return 0x5220 | layer;
  const once = onceTarget(action);
  if (once) {
    const l = layerActions.indexOf(once as "Nav");
    return l > 0 ? 0x5280 | l : 0x52a0 | bits(modifiersOf(once), mode);
  }
  const text = label(action, mode).replace("Option", "Alt").replace("Win", "GUI").replace("Cmd", "GUI");
  const c = parseChord(text);
  if (c?.key) return (bits(c.mods, mode) << 8) | hidUsage[c.key];
  const n = bits(modifiersOf(text), mode);
  if (!n) throw Error(`キーコードにできない割り当てです（${action}）。`);
  // One modifier is a key. More are the last one with the others added.
  const last = 31 - Math.clz32(n);
  return ((n & ~(1 << last)) << 8) | (0xe0 + last);
}

const basic = (code: number) => code > 0 && code < 0x100;
// One key as RMK keeps it: a keycode, or the four parts of a Morse entry
function form(b: Binding, mode: Mode): number | number[] {
  const [tap, hold] = [keycode(b.tap, mode), keycode(b.hold, mode)];
  if (b.double === undefined && b.again === undefined) {
    if (!hold) return tap;
    if (!tap) return hold;
    if (basic(tap)) {
      if (hold >> 4 === 0x522) return 0x4000 | ((hold & 15) << 8) | tap;
      const mods = modifiersOf(label(b.hold, mode).replace("Option", "Alt"));
      if (mods.length) return 0x2000 | (bits(mods, mode) << 8) | tap;
    }
  }
  return [tap, hold, keycode(b.double ?? "None", mode), keycode(b.again ?? "None", mode)];
}

// `kept`: the Morse entries the keyboard has now. An entry that is still in
// use stays in its slot, so that one edit does not renumber other keys.
export function compile(s: Settings, kept: readonly number[][] = []): Compiled {
  const problems: string[] = [];
  const forms = s.layers.map((row) => row.map((b) => form(b, s.mode)));
  const wanted = [...new Set(forms.flat().filter((f) => typeof f !== "number").map((f) => [...f, s.feel.holdMs].join()))];
  const slots: (string | undefined)[] = kept.map((e) => e.join()).map((e, i, all) => (wanted.includes(e) && all.indexOf(e) === i ? e : undefined));
  for (const e of wanted) {
    if (slots.includes(e)) continue;
    const free = slots.indexOf(undefined);
    slots[free < 0 ? slots.length : free] = e;
  }
  const morse = Array.from(slots, (e, i) => e?.split(",").map(Number) ?? kept[i]);
  const keymap = forms.map((row) => row.map((f) => (typeof f === "number" ? f : 0x5700 | slots.indexOf([...f, s.feel.holdMs].join()))));
  if (wanted.length > limits.multi)
    problems.push(`長押しや 2 回押しの組み合わせは ${limits.multi} 種類までです（いま ${wanted.length} 種類）。`);
  const combos = s.combos.map((c) => {
    if (!c) return [0, 0, 0, 0, 0];
    const input = c.keys.map((id) => keymap[c.layer][id]);
    if (input.includes(0) || new Set(input).size < input.length)
      problems.push("同時押しに使うキーには、それぞれ別の割り当てが必要です。");
    return [...input, ...Array(4 - input.length).fill(0), keycode(c.out, s.mode)];
  });
  const macros = macroBytes(s);
  if (macros.length > limits.macroBytes)
    problems.push(`手順の合計が保存できる長さを超えています（${macros.length}／${limits.macroBytes} バイト）。`);
  const strong = Number(s.feel.guard === "強め");
  const behavior: Compiled["behavior"] = [
    [setting.combo, s.feel.comboMs],
    [setting.hold, s.feel.holdMs],
    // Hold on another key press, then permissive hold. RMK keeps the first
    // while it is on, so it has to be switched off before the second goes on.
    [0x17, 1 - strong],
    [0x16, strong],
    // The opposite hand only, and never right after another key
    [0x1a, strong],
    [0x1b, strong * 150],
  ];
  return { keymap, morse, combos, macros, behavior, problems };
}
// The two of RMK's settings that are read back
export const setting = { combo: 0x02, hold: 0x07 } as const;

export const macroUse = (s: Settings) => macroBytes(s).length;
function macroBytes(s: Settings) {
  return Uint8Array.from(
    used(s.macros).flatMap((m) => [
      ...(m?.steps ?? []).flatMap((step) => {
        if ("wait" in step) return [1, 4, (step.wait % 255) + 1, Math.floor(step.wait / 255) + 1];
        const c = keycode(step.press, s.mode);
        // A keycode whose low byte is zero has no place in the format
        return c === 0 ? [] : c < 0x100 ? [1, 1, c] : [1, 5, c & 255, c >> 8];
      }),
      0,
    ]),
  );
}

// The other way: what a keyboard holds, in the words of a settings file.
// Several words can share a keycode ("GUI" and "Primary" are both Cmd on a
// Mac), so `hint`, the settings this browser wrote last, decides between
// them. A key set by another tool to something Studio has no word for reads
// as empty, and is not written unless it is changed here.
export type Raw = Pick<Compiled, "keymap" | "morse" | "combos" | "macros"> & { comboMs: number; holdMs: number };
export type Beside = Omit<Settings, "version" | "layers" | "combos" | "swaps" | "macros" | "feel"> & {
  guard: Settings["feel"]["guard"];
  comboLayers: (number | null)[];
  swaps: ({ key: number; out: number; mod: Swap["mod"] } | null)[];
};

const preferred = ["None", "Primary", "GUI", "Ctrl", "Alt", "Shift"];
const words = new Map<Mode, Map<number, string>>();
function wordsFor(mode: Mode) {
  let map = words.get(mode);
  if (map) return map;
  map = new Map();
  const all = [...preferred, ...actions, ...onceTargets.map((t) => `Once:${t}`), ...Array.from({ length: limits.macros }, (_, i) => macroAction(i))];
  for (const a of all) {
    const code = keycode(a, mode);
    if (!map.has(code)) map.set(code, a);
  }
  words.set(mode, map);
  return map;
}
const keyOf = new Map(Object.entries(hidUsage).map(([name, code]) => [code, name]));
const modsOf = (n: number, mode: Mode): Mod[] =>
  ([[1, mode === "Mac" ? "Ctrl" : "Primary"], [2, "Shift"], [4, "Alt"], [8, mode === "Mac" ? "Primary" : "GUI"]] as const).flatMap(([b, m]) => (n & b ? [m] : []));

export function wordOf(code: number, mode: Mode, hint?: string): string | null {
  if (hint !== undefined && isAction(hint) && keycode(hint, mode) === code) return hint;
  const word = wordsFor(mode).get(code);
  if (word !== undefined) return word;
  // Bit 4 means the right-hand modifiers, which Omnis does not have
  if (code < 0x100 || code >= 0x1000) return null;
  const low = code & 255;
  const own = low >= 0xe0 && low < 0xe4 ? 1 << (low - 0xe0) : 0;
  const key = own ? null : keyOf.get(low);
  if (key === undefined) return null;
  const built = chord(modsOf((code >> 8) | own, mode), key);
  return isAction(built) ? built : null;
}

const nothing = (): Binding => ({ tap: "None", hold: "None" });
function bindingOf(code: number, raw: Raw, mode: Mode, hints: Binding[]): Binding {
  const entry = code >> 8 === 0x57 ? raw.morse[code & 255] : undefined;
  const wanted = entry ? entry.slice(0, 4).join() : String(code);
  const same = hints.find((b) => String(form(b, mode)) === wanted);
  if (same) return structuredClone(same);
  if (entry) {
    const [tap, hold, double, again] = entry.slice(0, 4).map((c) => wordOf(c, mode));
    if (tap === null || hold === null) return nothing();
    return { tap, hold, ...(double && double !== "None" && { double }), ...(again && again !== "None" && { again }) };
  }
  if (code >= 0x2000 && code < 0x5000) {
    const tap = wordOf(code & 255, mode);
    const n = (code >> 8) & 31;
    const last = 31 - Math.clz32(n || 1);
    const hold = code >= 0x4000 ? layerActions[(code >> 8) & 15] : n && n < 16 ? wordOf(((n & ~(1 << last)) << 8) | (0xe0 + last), mode) : null;
    return tap && hold && hold !== "Base" ? { tap, hold } : nothing();
  }
  const word = wordOf(code, mode);
  // A layer key says so on its long press, as the thumb key for Nav does
  return word === null ? nothing() : (layerActions as readonly string[]).includes(word) ? { tap: "None", hold: word } : { tap: word, hold: "None" };
}

// Steps are 1, a kind, then a keycode or a wait in one or two bytes, none of
// them zero. A zero ends a macro.
const stepSize = (kind: number) => (kind <= 3 ? 3 : 4);
// The buffer in parts that end after a whole step, for messages of at most
// `size` bytes: however many of them arrive, what is there can be read.
export function macroParts(bytes: Uint8Array, size: number): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let from = 0;
  for (let at = 0, next = 0; at < bytes.length; at = next) {
    next = at + (bytes[at] === 0 ? 1 : stepSize(bytes[at + 1]));
    if (next - from <= size) continue;
    parts.push(bytes.subarray(from, at));
    from = at;
  }
  return [...parts, bytes.subarray(from)];
}

function macrosOf(bytes: Uint8Array, mode: Mode, hint: Settings): (Macro | null)[] {
  let at = 0;
  return Array.from({ length: limits.macros }, (_, slot) => {
    const zero = bytes.indexOf(0, at);
    const own = bytes.subarray(at, zero < 0 ? bytes.length : zero);
    at += own.length + 1;
    const steps: Step[] = [];
    for (let i = 0; i < own.length; ) {
      const [mark, kind, a, b] = own.subarray(i, i + 4);
      if (mark !== 1) return null;
      // A write that was cut off can leave part of a step at the end. The
      // steps before it are whole; sending the macro again brings the rest.
      if (own.length - i < stepSize(kind)) break;
      if (kind === 4) steps.push({ wait: within(a - 1 + (b - 1) * 255, 10, 5000) });
      else {
        const code = kind === 1 ? a : kind === 5 ? (b === 0xff ? a << 8 : a | (b << 8)) : null;
        const before = hint.macros[slot]?.steps[steps.length];
        const word = code === null ? null : wordOf(code, mode, before && "press" in before ? before.press : undefined);
        if (word === null) return null;
        steps.push({ press: word });
      }
      i += stepSize(kind);
    }
    return steps.length > 0 && steps.length <= limits.steps ? { steps } : null;
  });
}
const within = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function decompile(raw: Raw, beside: Beside, hint: Settings = defaults()): Settings {
  const { guard, comboLayers, swaps, ...rest } = beside;
  const { mode } = rest;
  const base = defaults();
  const hints = hint.mode === mode ? [hint, base] : [base];
  const layers = raw.keymap.map((row, l) => row.map((code, id) => bindingOf(code, raw, mode, hints.map((h) => h.layers[l][id]))));
  const combos = raw.combos.map((entry, i): Combo | null => {
    const input = entry.slice(0, 4).filter(Boolean);
    const out = wordOf(entry[4], mode, hint.combos[i]?.out);
    if (input.length < 2 || input.length > 3 || !out || out === "None") return null;
    const known = hints.map((h) => h.combos[i]).find((c) => c && c.layer === comboLayers[i] && c.keys.map((id) => raw.keymap[c.layer][id]).join() === input.join());
    if (known) return { ...known, keys: [...known.keys], out };
    for (const layer of comboLayers[i] === null ? [0, 1, 2, 3] : [comboLayers[i]!]) {
      const ids = input.map((code) => raw.keymap[layer]?.indexOf(code) ?? -1);
      if (!ids.includes(-1) && new Set(ids).size === ids.length) return { layer, keys: ids.sort((a, b) => a - b), out };
    }
    return null;
  });
  return settingsSchema.parse({
    version: 2,
    ...rest,
    layers,
    combos,
    swaps: swaps.map((w, i): Swap | null => {
      if (!w) return null;
      const [key, out] = [wordOf(w.key, mode, hint.swaps[i]?.key), wordOf(w.out, mode, hint.swaps[i]?.out)];
      return key && out ? { mod: w.mod, key, out } : null;
    }),
    macros: macrosOf(raw.macros, mode, hint),
    feel: { holdMs: within(raw.holdMs, 150, 500), comboMs: within(raw.comboMs, 20, 120), guard },
  });
}
// Where each of the 40 keys sits in the 4 x 12 matrix RMK scans: the left
// hand first, then the right
export const matrix = keys.map((k) => [k.row, k.col + (k.side === "R" ? 6 : 0)] as const);
