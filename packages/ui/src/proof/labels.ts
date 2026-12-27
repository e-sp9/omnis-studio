import { keys, shortcuts, type Key, type Mode, type Settings } from "@omnis/core";

// Words the PROOF screens use for layers, assignments and key positions.
export const layerNames = ["Base", "Numbers", "Symbols", "Nav"] as const;

// The assignment palette, one flat list grouped by kind
export const groups: readonly (readonly [string, readonly string[]])[] = [
  ["文字", [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]],
  ["数字", [..."1234567890"]],
  ["編集", ["Esc", "Tab", "Bksp", "Del", "Enter", "Space"]],
  ["移動", ["←", "↓", "↑", "→", "Home", "End", "PgUp", "PgDn"]],
  ["修飾", ["Shift", "Ctrl", "Alt", "Primary", "GUI"]],
  ["レイヤー", ["Numbers", "Symbols", "Nav"]],
  ["マウス", ["Left", "Middle", "Right"]],
  ["記号", [...";,./[]'-=+\\`~()_*:!@#$%{}^&|<>?\""]],
  [
    "F",
    ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"],
  ],
  ["音声", ["Toggle", "PTT"]],
  ["本体", ["Profile", "Link", "Mac", "Windows"]],
];

const os = (mode: Mode) => shortcuts[mode] as Record<string, string>;

// Legend printed on a keycap
export function legend(a: string, mode: Mode) {
  switch (a) {
    case "None":
      return "";
    case "Toggle":
      return "Voice";
    case "PTT":
      return "PTT";
    case "Left":
      return "Click L";
    case "Middle":
      return "Click M";
    case "Right":
      return "Click R";
    case "Numbers":
      return "02 Num";
    case "Symbols":
      return "03 Sym";
    case "Nav":
      return "04 Nav";
    case "Mac":
      return "Mac OS";
    case "Windows":
      return "Win OS";
  }
  return os(mode)[a] ?? a;
}

// Label on a palette button
export function paletteLabel(a: string, mode: Mode) {
  switch (a) {
    case "None":
      return "なし";
    case "Primary":
      return "Cmd/Ctrl";
    case "Left":
      return "左クリック";
    case "Middle":
      return "中クリック";
    case "Right":
      return "右クリック";
    case "Toggle":
      return "音声 切り替え";
    case "PTT":
      return "音声 押す間だけ";
    case "Numbers":
      return "02 Numbers";
    case "Symbols":
      return "03 Symbols";
    case "Nav":
      return "04 Nav";
  }
  return os(mode)[a] ?? a;
}

// What an action does, as a sentence fragment
export function describe(a: string, mode: Mode) {
  const m = shortcuts[mode];
  switch (a) {
    case "None":
      return "なにもしない";
    case "Primary":
      return `${m.Primary}（Mac では Cmd、Windows では Ctrl）`;
    case "GUI":
      return `${m.GUI} キー`;
    case "Alt":
      return `${m.Alt} キー`;
    case "Left":
      return "左クリック";
    case "Middle":
      return "中クリック";
    case "Right":
      return "右クリック";
    case "Toggle":
      return `音声入力を切り替える（${m.Toggle} を送信）`;
    case "PTT":
      return `押している間だけ音声入力（${m.PTT} を送信）`;
    case "Numbers":
    case "Symbols":
    case "Nav":
      return `押している間 ${a} レイヤーに切り替える`;
    case "Mac":
      return "Mac 用の割り当てに切り替える";
    case "Windows":
      return "Windows 用の割り当てに切り替える";
  }
  return a;
}

// Large label in the tap / hold slots
export const slotLabel = (a: string, mode: Mode) =>
  a === "None"
    ? "なし"
    : a === "Toggle"
      ? "音声 切り替え"
      : a === "PTT"
        ? "音声 押す間だけ"
        : legend(a, mode);

// Tap / hold in one line, e.g. "Space / 02 Num"
export function bindingText(b: Settings["layers"][number][number], mode: Mode) {
  return [
    legend(b.tap, mode) || (b.hold === "None" ? "なし" : ""),
    b.hold === "None" ? "" : legend(b.hold, mode),
  ]
    .filter(Boolean)
    .join(" / ");
}

const fingers = ["小指", "薬指", "中指", "人差し指", "人差し指の内側"];
export function where(k: Key) {
  const side = k.side === "L" ? "左手" : "右手";
  if (k.id === 30) return `${side} · ドラム手前の上 · 左クリック ${k.width} mm`;
  if (k.id === 31) return `${side} · ドラム手前の下 · 右クリック ${k.width} mm`;
  if (k.id === 32) return `${side} · 上段 · 音声入力バー ${k.width} mm`;
  if (k.name === "macro") return `${side} · ドラム奥 · マクロバー · ${k.width} × ${k.depth} mm`;
  if (k.id >= 33)
    return `${side} · 親指 · ${k.units === 1.25 ? "内側（主親指）1.25u" : k.name === "thumb2" ? "中央 1u" : "外側 1u"}`;
  return `${side} · ${["下段", "中段", "上段"][k.row]} · ${fingers[k.col]}${k.id === 13 || k.id === 16 ? " · ホーミング突起" : ""}`;
}

// Keys whose hold, on Base, brings up the given layer
export const activators = (s: Settings, layer: number) =>
  layer === 0
    ? []
    : s.layers[0].flatMap((b, id) => (b.hold === layerNames[layer] ? [id] : []));

// Words joined with a space only where Latin text meets Japanese
// ("Space を", "Esc か親指キーを")
const latin = /[\x21-\x7e]/;
const glue = (words: string[]) => words.reduce((a, w) => a + (latin.test(a.slice(-1)) || latin.test(w.slice(0, 1)) ? " " : "") + w);

// When a layer is in effect, under its name on the drawing
export function layerKind(s: Settings, layer: number) {
  if (layer === 0) return "いつも有効なレイヤー";
  const ids = activators(s, layer);
  if (!ids.length) return "このレイヤーに切り替えるキーがありません";
  const names = ids.map((i) => legend(s.layers[0][i].tap, s.mode) || (keys[i].name === "macro" ? "Macro" : "親指キー"));
  return glue([...names.flatMap((n, i) => (i ? ["か", n] : [n])), "を押している間"]);
}

// Trackball correction angle in whole degrees
export const ballAngle = (p: Settings["pointer"]) => Math.round((Math.atan2(p.sin, p.cos) * 180) / Math.PI);
