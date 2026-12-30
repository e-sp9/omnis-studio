import { defaults, type Settings } from "./index";

// Test helper, not part of the package's exports: settings that use every
// kind of assignment at once.
export function everything(): Settings {
  const s = defaults();
  s.layers[0][0] = { tap: "Primary+Shift+4", hold: "None" };
  s.layers[0][1] = { tap: "Macro:1", hold: "Once:Shift" };
  s.layers[0][39] = { tap: "Esc", hold: "Nav", double: "CapsWord", again: "Repeat" };
  s.macros[0] = { steps: [{ press: "Primary+C" }, { wait: 100 }, { press: "Enter" }] };
  s.combos[1] = { layer: 0, keys: [2, 3, 4], out: "Esc" };
  s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
  s.tri = true;
  s.feel = { holdMs: 220, comboMs: 60, guard: "強め" };
  s.drum = { reverse: true, inertia: false, flickMs: 30, glideMs: 800 };
  s.scroll = { step: 32, invert_x: true, invert_y: true };
  s.power = { battery: "アルカリ", sleepMin: 15 };
  return s;
}
