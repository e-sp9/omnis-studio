import { anchors, facing, keys, layerActions, macroSlot, onceTarget, parseChord, shortcuts, type Key, type Mod, type Mode, type Settings } from "@omnis/core";

// Words the Web Studio and the desktop app use for layers, assignments and
// key positions.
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
  ["入力", ["Eisu", "Kana", "Lang", "Muhenkan", "Henkan", "CapsWord", "Repeat"]],
  ["本体", ["Profile", "Link", "Mac", "Windows"]],
];

const os = (mode: Mode) => shortcuts[mode] as Record<string, string>;

const symbol: Record<Mod, string> = { Primary: "⌘", GUI: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧" };
const windows: Record<Mod, string> = { Primary: "Ctrl", GUI: "Win", Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift" };
export const modLabel = (m: Mod, mode: Mode) => (mode === "Mac" ? symbol : windows)[m];
const layerNumber = (a: string) => `0${layerActions.indexOf(a as "Nav") + 1}`;
// The keys of a shortcut one by one, e.g. ⌘ ⇧ 4; null when it is not one
export function chordParts(a: string, mode: Mode): string[] | null {
  const c = parseChord(a);
  return c && [...c.mods.map((m) => modLabel(m, mode)), ...(c.key ? [legend(c.key, mode)] : [])];
}

const language = { Eisu: "英数", Kana: "かな", Henkan: "変換", Muhenkan: "無変換" };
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
    case "Lang":
      return "入力切替";
    case "Eisu":
    case "Kana":
    case "Henkan":
    case "Muhenkan":
      return language[a];
    case "CapsWord":
      return "単語大文字";
    case "Repeat":
      return "くり返し";
  }
  const macro = macroSlot(a);
  if (macro !== null) return `手順 ${macro + 1}`;
  const once = onceTarget(a);
  if (once) return `次だけ ${layerActions.includes(once as "Nav") ? layerNumber(once) : modLabel(once as Mod, mode)}`;
  return chordParts(a, mode)?.join(mode === "Mac" ? "" : "+") ?? os(mode)[a] ?? a;
}

const compact: Record<string, string> = {
  Profile: "接続先",
  Numbers: "Num",
  Symbols: "Sym",
  Nav: "Nav",
  Left: "L",
  Right: "R",
  Middle: "M",
  Toggle: "Mic",
  PTT: "発話",
  Mac: "Mac",
  Windows: "Win",
  None: "–",
  Bksp: "⌫",
  Enter: "↵",
  Shift: "⇧",
  Alt: "⌥",
  Primary: "⌘",
  GUI: "⌘",
  "Ctrl+Option": "⌃⌥",
  "Ctrl+Shift": "⌃⇧",
  "Ctrl+Option+Space": "⌃⌥␣",
  "Ctrl+Shift+Space": "⌃⇧␣",
  Lang: "あA",
  CapsWord: "Aa",
  Repeat: "↻",
};
// The few characters that fit on a keycap
export function short(action: string, mode: Mode) {
  if (mode === "Windows" && ["Alt", "Primary", "GUI"].includes(action)) return legend(action, mode);
  return compact[action] ?? legend(action, mode).replace("次だけ ", "次").replace("手順 ", "手順").replace("Shift", "⇧").replace("Bksp", "⌫").replace("Enter", "↵").replace(/(?<=.)Space$/, "␣");
}

// Rough width of a legend, in ems
export const ems = (text: string) => [...text].reduce((sum, c) => sum + (c > "\u2e7f" || "⌘⇧⌥⌃⌫↵".includes(c) ? 1 : 0.6), 0);
export function cut(text: string, room: number) {
  if (ems(text) <= room) return text;
  const c = [...text];
  while (c.length && ems(c.join("") + "…") > room) c.pop();
  return c.join("") + "…";
}
// The same on the keycap itself. A shortcut too wide for one line has its
// modifiers above its key; more of them than fit end in …, and the panel has
// the whole of it.
export function capLines(action: string, mode: Mode): string[] {
  const c = parseChord(action);
  if (!c) return [short(action, mode)];
  const mods = c.mods.map((m) => (m === "Shift" ? "⇧" : modLabel(m, mode)));
  const below = c.key ? [short(c.key, mode)] : mods.splice(Math.ceil(mods.length / 2));
  const one = [...mods, ...below].join("").replace("Space", "␣");
  return ems(one) < 2.7 ? [one] : [mods, below].map((line) => cut(line.join(""), 3.4));
}
export const keyText = (d: Settings, layer: number, id: number) => {
  const b = d.layers[layer][id];
  return short(b.tap === "None" ? b.hold : b.tap, d.mode);
};

const rowNames = ["下段", "中段", "上段"];
const fingers = ["小指", "薬指", "中指", "人差し指", "人差し指の内側"];
// What each of these keys is called, no two the same: by what it types, and
// by where it is as well when another key on the layer types the same. A key
// that does nothing on this layer goes by its name on Base.
export function keyNames(d: Settings, layer: number, ids: readonly number[]): string[] {
  const text = (id: number) => {
    const b = d.layers[layer][id];
    const on = b.tap === "None" && b.hold === "None" ? 0 : layer;
    // A click is not the letter L or R
    const { tap } = d.layers[on][id];
    return ["Left", "Middle", "Right"].includes(tap) ? legend(tap, d.mode) : keyText(d, on, id);
  };
  const texts = keys.map(({ id }) => text(id));
  return ids.map((id) => {
    const twins = keys.filter((k) => k.id !== id && texts[k.id] === texts[id]);
    if (!twins.length) return texts[id];
    const side = (k: Key) => (k.side === "L" ? "左" : "右");
    const line = (k: Key) => (k.id >= 30 ? (k.plane === "corner" ? "コーナー" : "親指") : rowNames[k.row]);
    const finger = (k: Key) => (k.id >= 30 ? String(k.id) : fingers[k.col]);
    // The shortest of these that tells it from all the others
    const ways: ((k: Key) => string)[] = [side, line, (k) => side(k) + line(k), (k) => side(k) + finger(k), (k) => `${side(k)}${line(k)}${finger(k)}`];
    const way = ways.find((w) => twins.every((k) => w(k) !== w(keys[id])));
    return `${(way ?? side)(keys[id])} ${texts[id]}`;
  });
}
export const comboText = (d: Settings, ids: readonly number[], layer: number) => keyNames(d, layer, ids).join(" ＋ ");

// A combo by its keys and what they do together, e.g. "F ＋ J  入力切替"
export const comboLabel = (d: Settings, c: NonNullable<Settings["combos"][number]>) => `${comboText(d, c.keys, c.layer)}  ${legend(c.out, d.mode).replace("Bksp", "⌫")}`;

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
    case "Lang":
      return "入力切替";
    case "CapsWord":
      return "単語だけ大文字";
    case "Repeat":
      return "直前のキー";
  }
  return os(mode)[a] ?? legend(a, mode);
}

// What an action does, as a sentence fragment
export function describe(a: string, mode: Mode) {
  const m = shortcuts[mode];
  switch (a) {
    case "None":
      return "なにもしない";
    case "Bksp":
      return "Backspace";
    case "Del":
      return "Delete";
    case "PgUp":
      return "Page Up";
    case "PgDn":
      return "Page Down";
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
    case "Lang":
      return `日本語と英字の入力を切り替える（${m.Lang} を送信）`;
    case "Eisu":
      return "英数入力にする（IME オフ）";
    case "Kana":
      return "かな入力にする（IME オン）";
    case "Henkan":
      return "変換キー（Windows 向け）";
    case "Muhenkan":
      return "無変換キー（Windows 向け）";
    case "CapsWord":
      return "次の 1 語だけ大文字で入力する";
    case "Repeat":
      return "直前のキーをもう一度入力する";
  }
  if (macroSlot(a) !== null) return "登録した手順を順番に実行する";
  const once = onceTarget(a);
  if (once) return `次の 1 打だけ ${layerActions.includes(once as "Nav") ? `${once} レイヤーを開く` : `${os(mode)[once] ?? once} を付ける`}`;
  const chord = parseChord(a);
  if (chord) return [...chord.mods.map((x) => os(mode)[x] ?? x), ...(chord.key ? [chord.key] : [])].join(" + ");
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
    ...[b.double, b.again].map((a) => (a ? legend(a, mode) : "")),
  ]
    .filter(Boolean)
    .join(" / ");
}

export function where(k: Key) {
  const side = k.side === "L" ? "左手" : "右手";
  if (k.id === 30) return `${side} · ドラム手前の上 · クリックキー 1u`;
  if (k.id === 31) return `${side} · ドラム手前の下 · クリックキー 1u`;
  if (k.id === 32) return `${side} · 上段 · 音声入力バー ${k.width} mm`;
  if (k.name === "macro") return `${side} · ドラム奥 · マクロバー · ${k.width} × ${k.depth} mm`;
  if (k.id >= 33)
    return `${side} · 親指 · ${k.units === 1.25 ? "内側（主親指）1.25u" : k.name === "thumb2" ? "中央 1u" : "外側 1u"}`;
  return `${side} · ${rowNames[k.row]} · ${fingers[k.col]}${k.id === 13 || k.id === 16 ? " · ホーミング突起" : ""}`;
}

// The ways to bring up the given layer: by holding keys where that is
// possible, else for one key only
function openings(s: Settings, layer: number) {
  const ways = layer === 0 ? [] : anchors(s, layer);
  const held = ways.filter((o) => o.how === "held");
  return held.length ? held : ways;
}
export const activators = (s: Settings, layer: number) => [...new Set(openings(s, layer).flatMap((o) => o.ids))];

// Words joined with a space only where Latin text meets Japanese
// ("Space を", "Esc か親指キーを")
const latin = /[\x21-\x7e]/;
export const glue = (words: string[]) => words.reduce((a, w) => a + (latin.test(a.slice(-1)) || latin.test(w.slice(0, 1)) ? " " : "") + w);

// What a key is called when someone is told to press it
export const keyName = (s: Settings, id: number, layer = 0) =>
  legend(s.layers[layer][id].tap, s.mode) || (keys[id].name === "macro" ? "Macro" : "親指キー");

// When a layer is in effect, under its name on the drawing
export function layerKind(s: Settings, layer: number) {
  if (layer === 0) return "いつも有効なレイヤー";
  const list = openings(s, layer);
  const first = list[0]?.layer ?? 0;
  if (s.tri && layer === 3 && (first || !list.length)) return "Numbers と Symbols を同時に開いている間";
  if (!list.length) return "このレイヤーに切り替えるキーがありません";
  const through = first ? activators(s, first).slice(0, 1).flatMap((id) => [keyName(s, id), "を押しながら"]) : [];
  const words = list.flatMap((o, i) => [...(i ? ["か"] : []), ...o.ids.flatMap((id, j) => [...(j ? ["と"] : []), keyName(s, id)])]);
  return glue([...through, ...words, list[0].how === "held" ? "を押している間" : "を押したあとの 1 打だけ"]);
}

// How far the pointer is turned from straight, in whole degrees
export const ballAngle = (p: Settings["pointer"]) => Math.round(facing(p).angle) + 0;

export const batteryNames = { NiMH: "ニッケル水素", アルカリ: "アルカリ", 直線: "その他" } as const;
