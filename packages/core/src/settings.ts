import { keys } from "./layout";
import { z } from "./zod";
export const layers = [
  "Base",
  "Space · Numbers",
  "Enter · Symbols",
  "Nav",
] as const;
export const modes = ["Mac", "Windows"] as const;
export type Mode = (typeof modes)[number];
const base = "QWERTYUIOPASDFGHJKL;ZXCVBNM,./";
const numbers = "123450[]'-6789=+[]\\/`~()_*.,;:";
const symbols = '!@#$%{}[]^&*()_=+-|:~`\\<>?",./';
const nav =
  "F1 F2 F3 F4 F5 F6 Home ↑ End PgUp F7 F8 F9 F10 F11 F12 ← ↓ → PgDn Esc Tab Bksp Del Profile Link Mac Windows Ctrl GUI".split(
    " ",
  );
export const shortcuts = {
  holdMs: 300,
  comboMs: 45,
  serviceMs: 5000,
  shutdown: ["Y", "P", "Enter"],
  unlock: ["N", "/", "Enter"],
  Mac: {
    Primary: "Cmd",
    GUI: "Cmd",
    Alt: "Option",
    combo: "Ctrl+Space",
    Toggle: "Ctrl+Option+Space",
    PTT: "Ctrl+Option",
  },
  Windows: {
    Primary: "Ctrl",
    GUI: "Win",
    Alt: "Alt",
    combo: "Win+Space",
    Toggle: "Ctrl+Shift+Space",
    PTT: "Ctrl+Shift",
  },
};
export function label(action: string, mode: Mode) {
  const map: Record<string, string> = shortcuts[mode];
  return map[action] ?? action;
}
const actions = [
  ...new Set([
    ...base,
    ...numbers,
    ...symbols,
    ...nav,
    "Left",
    "Right",
    "Middle",
    "Toggle",
    "PTT",
    "Shift",
    "Space",
    "Primary",
    "Alt",
    "Nav",
    "Enter",
    "Numbers",
    "Symbols",
    "None",
    "Cmd",
    "Win",
    "Ctrl+Option",
    "Ctrl+Shift",
    "Ctrl+Option+Space",
    "Ctrl+Shift+Space",
  ]),
];
export { actions };
const action = z.enum(actions);
const binding = z.strictObject({ tap: action, hold: action });
export const dialActions = ["縦スクロール", "横スクロール", "音量"] as const;
const wheel = z.enum(dialActions);
const unassigned = () => ({ tap: "None", hold: "None" });
// Only upgrade complete 39-key files. A short layer in a 40-key file is damage.
const keymap = z.preprocess(
  (value) =>
    Array.isArray(value) && value.length === layers.length &&
    value.every((row) => Array.isArray(row) && row.length === 39)
      ? value.map((row) => [...row, unassigned()])
      : value,
  z.array(z.array(binding).length(keys.length)).length(layers.length),
);
export const settingsSchema = z.strictObject({
  version: z.literal(1),
  mode: z.enum(modes),
  layers: keymap,
  dial: z.strictObject({ normal: wheel, shift: wheel, nav: wheel }),
  pointer: z
    .strictObject({
      cos: z.int().min(-10000).max(10000),
      sin: z.int().min(-10000).max(10000),
      gain: z.int().min(100).max(3000),
      swap: z.boolean(),
      invert_x: z.boolean(),
      invert_y: z.boolean(),
      autoClickMs: z.int().min(0).max(2000),
    })
    .refine((p) => Math.abs(Math.hypot(p.cos, p.sin) - 10000) < 1),
});
export type Settings = z.infer<typeof settingsSchema>;
export function defaults(): Settings {
  return {
    version: 1,
    mode: "Mac",
    layers: [[...base], [...numbers], [...symbols], nav].map((row, i) => [
      ...row.map((tap) => ({ tap, hold: "None" })),
      ...[
        "Left",
        "Right",
        "Toggle",
        i === 1 ? "0" : "Shift",
        "Space",
        "Primary",
        "Alt",
        "None",
        "Enter",
      ].map((tap, j) => ({
        tap,
        hold: [
          "None",
          "None",
          "PTT",
          "None",
          "Numbers",
          "None",
          "None",
          "Nav",
          "Symbols",
        ][j],
      })),
      unassigned(),
    ]),
    dial: {
      normal: dialActions[0],
      shift: dialActions[1],
      nav: dialActions[2],
    },
    pointer: {
      cos: 8192,
      sin: 5736,
      gain: 1000,
      swap: false,
      invert_x: false,
      invert_y: false,
      autoClickMs: 500,
    },
  };
}
export const decode = (json: string) => settingsSchema.parse(JSON.parse(json));
// The file the Web Studio saves ("書き出す", omnis.json) and the
// desktop app imports: the settings as JSON, indented by two spaces
export const settingsFile = (settings: Settings) => JSON.stringify(settings, null, 2);
export const encode = (settings: Settings) =>
  JSON.stringify(settingsSchema.parse(settings), null, 2);
export function rotation(p: Settings["pointer"]) {
  let rx = 0,
    ry = 0;
  const take = (v: number) =>
    Math.max(-32767, Math.min(32767, Math.trunc(v / 1e7)));
  return (x: number, y: number) => {
    if (p.swap) [x, y] = [y, x];
    if (p.invert_x) x = -x;
    if (p.invert_y) y = -y;
    rx += (x * p.cos - y * p.sin) * p.gain;
    ry += (x * p.sin + y * p.cos) * p.gain;
    const dx = take(rx),
      dy = take(ry);
    rx -= dx * 1e7;
    ry -= dy * 1e7;
    return [dx, dy];
  };
}
