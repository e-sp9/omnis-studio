import { macroAction, macroSlot } from "./actions";
import { limits, type Binding, type Combo, type Macro, type Settings, type Step, type Swap } from "./settings";
import { macroUse } from "./vial";

// Editing the steps one key plays. Slots and positions are only good for the
// settings they were taken from: an undo, a file or another keyboard can
// leave fewer steps than there were.
export const macroSteps = (s: Settings, action: string): Macro["steps"] => s.macros[macroSlot(action) ?? -1]?.steps ?? [];

// Where a stroke meant for position `at` goes: onto the stroke that is there,
// else behind the last step
export const stepAt = (steps: readonly Step[], at: number) => (steps[at] && "press" in steps[at] ? at : steps.length);
export function putStep(steps: readonly Step[], at: number, press: string): Step[] {
  const i = stepAt(steps, at);
  return i < steps.length ? steps.map((step, n) => (n === i ? { press } : step)) : [...steps, { press }];
}

// Why the steps after an edit cannot be kept, or null. The same limits hold
// for a stroke and a wait. A file may already be over the size: it can still
// be made smaller.
export function macroProblem(before: Settings, after: Settings): string | null {
  if (after.macros.some((m) => m && m.steps.length > limits.steps)) return `1 つの手順は ${limits.steps} 個までです。`;
  const size = macroUse(after);
  return size > limits.macroBytes && size > macroUse(before)
    ? `手順の合計が保存できる長さを超えるため、追加できません（${size}／${limits.macroBytes} バイト）。`
    : null;
}

// Every action of a key, a combo or a replacement, changed by `f`
export const mapActions = <T extends Binding | Combo | Swap>(v: T, f: (action: string) => string) =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? f(x) : x])) as T;
export const slotsIn = (v: Binding | Combo | Swap | null) =>
  Object.values(v ?? {}).flatMap((x) => (typeof x === "string" ? (macroSlot(x) ?? []) : []));
// The slots something plays, whether or not there is a macro in them
export const playedSlots = (s: Settings) => new Set([...s.layers.flat(), ...s.combos, ...s.swaps].flatMap(slotsIn));
// -1 when all are taken
export function freeMacro(s: Settings) {
  const played = playedSlots(s);
  return s.macros.findIndex((m, i) => !m && !played.has(i));
}
// Nothing is left to play: whatever played it does nothing any more. Changes
// `s`, like every edit does with its copy.
export function dropMacro(s: Settings, slot: number) {
  const gone = macroAction(slot);
  s.macros[slot] = null;
  s.combos = s.combos.map((c) => (c?.out === gone ? null : c));
  s.swaps = s.swaps.map((w) => (w?.key === gone || w?.out === gone ? null : w));
  for (const b of s.layers.flat()) {
    if (b.tap === gone) b.tap = "None";
    if (b.hold === gone) b.hold = "None";
    if (b.double === gone) delete b.double;
    if (b.again === gone) delete b.again;
  }
}
