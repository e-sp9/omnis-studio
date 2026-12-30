import { hidUsage, macroSlot, modifiersOf, onceTarget, parseChord, unshifted, type Mod } from "./actions";
import { layerActions } from "./engine";
import { keys } from "./layout";
import { label, limits, used, type Binding, type Mode, type Settings } from "./settings";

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
  // four keycodes, then the result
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
export function compile(s: Settings): Compiled {
  const problems: string[] = [];
  const morse: number[][] = [];
  const code = (action = "None") => keycode(action, s.mode);
  const one = (b: Binding) => {
    const [tap, hold] = [code(b.tap), code(b.hold)];
    if (b.double === undefined && b.again === undefined) {
      if (!hold) return tap;
      if (!tap) return hold;
      if (basic(tap)) {
        if (hold >> 4 === 0x522) return 0x4000 | ((hold & 15) << 8) | tap;
        const mods = modifiersOf(label(b.hold, s.mode).replace("Option", "Alt"));
        if (mods.length) return 0x2000 | (bits(mods, s.mode) << 8) | tap;
      }
    }
    const entry = [tap, hold, code(b.double), code(b.again), s.feel.holdMs];
    const at = morse.findIndex((m) => String(m) === String(entry));
    return 0x5700 | (at < 0 ? morse.push(entry) - 1 : at);
  };
  const keymap = s.layers.map((row) => row.map(one));
  if (morse.length > limits.multi)
    problems.push(`長押しや 2 回押しの組み合わせは ${limits.multi} 種類までです（いま ${morse.length} 種類）。`);
  const combos = s.combos.flatMap((c) => {
    if (!c) return [];
    const input = c.keys.map((id) => keymap[c.layer][id]);
    if (input.includes(0) || new Set(input).size < input.length)
      problems.push("同時押しに使うキーには、それぞれ別の割り当てが必要です。");
    return [[...input, ...Array(4 - input.length).fill(0), code(c.out)]];
  });
  const macros = macroBytes(s);
  if (macros.length > limits.macroBytes)
    problems.push(`手順の合計が保存できる長さを超えています（${macros.length}／${limits.macroBytes} バイト）。`);
  const strong = Number(s.feel.guard === "強め");
  const behavior: Compiled["behavior"] = [
    [0x02, s.feel.comboMs],
    [0x07, s.feel.holdMs],
    // Permissive hold, hold on another key press, the opposite hand only
    [0x16, strong],
    [0x17, 1 - strong],
    [0x1a, strong],
    [0x1b, strong * 150],
  ];
  return { keymap, morse, combos, macros, behavior, problems };
}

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
// Where each of the 40 keys sits in the 4 x 12 matrix RMK scans: the left
// hand first, then the right
export const matrix = keys.map((k) => [k.row, k.col + (k.side === "R" ? 6 : 0)] as const);
