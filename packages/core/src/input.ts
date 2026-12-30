import { shortcuts } from "./settings";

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
