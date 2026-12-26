import { shortcuts, label, type Settings } from "./settings";

// Resolve a gesture in the editor without injecting events into the host OS.
export function resolve(
  s: Settings,
  id: number,
  held: number[] = [],
  duration = 0,
  sinceMotion = Infinity,
) {
  const down = (action: string) =>
    held.some((n) => s.layers[0][n].hold === action);
  const layer = down("Nav") ? 3 : down("Symbols") ? 2 : down("Numbers") ? 1 : 0;
  const b = s.layers[layer][id];
  if (
    layer === 0 &&
    sinceMotion < s.pointer.autoClickMs &&
    id >= 16 &&
    id <= 18
  )
    return ["Left", "Middle", "Right"][id - 16];
  if (b.hold !== "None" && (duration >= shortcuts.holdMs || b.hold === "Nav"))
    return label(b.hold, s.mode);
  return label(b.tap, s.mode);
}
export const combo = (
  s: Settings,
  first: number,
  second: number,
  elapsed: number,
  {
    layer = 0,
    sinceMotion = Infinity,
  }: { layer?: number; sinceMotion?: number } = {},
) =>
  layer === 0 &&
  // J already emitted a click if it was pressed first inside the mouse window.
  !(first === 16 && sinceMotion < s.pointer.autoClickMs) &&
  ((first === 13 && second === 16) || (first === 16 && second === 13)) &&
  elapsed >= 0 &&
  elapsed < shortcuts.comboMs
    ? shortcuts[s.mode].combo
    : null;
export const wheel = (s: Settings, held: number[]) =>
  held.includes(37)
    ? s.dial.nav
    : held.includes(33)
      ? s.dial.shift
      : s.dial.normal;

// firmware/omnis-core/src/input.rs: +1 pulls the exposed rim towards the user.
export const drumDirections = {
  縦スクロール: { pull: "下へ", push: "上へ" },
  横スクロール: { pull: "右へ", push: "左へ" },
  音量: { pull: "音量が下がる", push: "音量が上がる" },
} as const;

// Physical positions are independent of remapping. Return only the requested
// gesture; actual power transitions require confirmation from the firmware.
export function serviceGesture(
  positions: readonly number[],
  elapsedMs: number,
  rightUsb: boolean,
  released: boolean,
) {
  if (elapsedMs < shortcuts.serviceMs) return null;
  const chord = rightUsb ? [25, 29, 38] : [5, 9, 38];
  if (!chord.every((id) => positions.includes(id))) return null;
  if (rightUsb) return "unlock";
  return released ? "shutdown" : null;
}
