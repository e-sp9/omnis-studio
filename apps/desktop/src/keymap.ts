// Reading the settings file the Web Studio saves (omnis.json). The check is
// @omnis/core's schema (zod, jitless, so no CSP violation); this module turns
// its first problem into one sentence the tray can show.
import { defaults, diff, keys, settingsSchema, type Settings } from "@omnis/core";
import { layerNames, legend, where } from "@omnis/ui/proof";
import type { Keymap } from "./types";

// Same limit as the Rust side. A file the Web Studio saves is about 15 KB.
export const SETTINGS_LIMIT = 256 * 1024;

export type Read = { ok: true; settings: Settings } | { ok: false; reason: string };

const base = defaults();
const layerLabel = (i: unknown) => (typeof i === "number" && i < 4 ? `${layerNames[i]} レイヤー` : "レイヤー");
// A key named by what Base has on it by default, else by its place
function keyLabel(id: unknown) {
  if (typeof id !== "number" || !keys[id]) return "キー";
  if (keys[id].name === "macro") return "マクロバー";
  const name = legend(base.layers[0][id].tap, base.mode);
  return name ? `既定で ${name} があるキー` : `${where(keys[id])} のキー`;
}
const dialSlot: Record<string, string> = { normal: "ドラムを回したとき", shift: "Shift を押しながらドラムを回したとき", nav: "Nav レイヤーでドラムを回したとき" };
const pressed: Record<string, string> = { tap: "短く押したとき", hold: "押し続けたとき", double: "2 回押したとき", again: "押してから長押ししたとき" };
// What version 2 added, by its name in the file
const lists: Record<string, string> = { combos: "同時押し", swaps: "キーの置き換え", macros: "連続手順" };
const groups: Record<string, string> = {
  tri: "2 つのレイヤーキーで Nav を開く設定（tri）",
  feel: "長押しと同時押しの反応の設定（feel）",
  drum: "ドラムの慣性の設定（drum）",
  scroll: "ボールで行うスクロールの設定（scroll）",
  power: "電池とスリープの設定（power）",
};
const pointerField: Record<string, string> = {
  cos: "向き（cos）",
  sin: "向き（sin）",
  gain: "速さ（gain）",
  swap: "縦と横の入れ替え（swap）",
  invert_x: "左右の向き（invert_x）",
  invert_y: "上下の向き（invert_y）",
  autoClickMs: "自動クリックの時間（autoClickMs）",
};
function shown(v: unknown) {
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
  return s.length > 16 ? s.slice(0, 15) + "…" : s;
}
const at = (data: unknown, path: readonly PropertyKey[]) => path.reduce<unknown>((v, k) => (v !== null && typeof v === "object" ? (v as Record<PropertyKey, unknown>)[k] : undefined), data);

type Issue = { code: string; path: readonly PropertyKey[]; keys?: string[] };
function reason(issue: Issue, data: unknown): string {
  const p = issue.path;
  // A field that is not there at all is named as missing, not as "undefined"
  const missing = p.length > 0 && at(data, p) === undefined;
  const value = shown(at(data, p));
  if (issue.code === "unrecognized_keys") {
    const where = p[0] === "layers" ? `${layerLabel(p[1])}の${keyLabel(p[2])}に ` : p.length ? `${String(p[0])} に ` : "";
    return `${where}Omnis の設定にない項目「${shown(issue.keys?.[0])}」があります。`;
  }
  switch (p[0]) {
    case undefined:
      return "Omnis の設定ファイルではありません（中身が JSON のオブジェクトではありません）。";
    case "version":
      if (missing) return "形式のバージョン（version）が書かれていません。読み込めるのは version 1 か 2 のファイルです。";
      return `形式のバージョン（version: ${value}）が違います。読み込めるのは version 1 か 2 のファイルです。`;
    case "mode":
      if (missing) return "パソコンの種類（mode）が書かれていません。Mac か Windows を書きます。";
      return `パソコンの種類（mode: ${value}）が違います。Mac か Windows です。`;
    case "layers":
      if (p.length === 1) return missing ? "レイヤー（layers）が書かれていません。" : "レイヤーが 4 つではありません。";
      if (p.length === 2) return `${layerLabel(p[1])}のキーが ${keys.length} 個ではありません。`;
      if (p.length === 3) return `${layerLabel(p[1])}の${keyLabel(p[2])}の形式が違います（tap と hold を書きます）。`;
      if (missing) return `${layerLabel(p[1])}の${keyLabel(p[2])}に、${pressed[String(p[3])]}の割り当て（${String(p[3])}）がありません。`;
      return `${layerLabel(p[1])}の${keyLabel(p[2])}で、${pressed[String(p[3])]}の割り当て「${value}」は使えません。`;
    case "dial": {
      if (p.length === 1) return "ドラムの設定（dial）がありません。";
      const slot = dialSlot[String(p[1])] ?? "ドラムを回したとき";
      return missing ? `${slot}の動き（${String(p[1])}）が書かれていません。` : `${slot}の動き「${value}」は使えません。`;
    }
    case "pointer": {
      if (p.length === 1) return issue.code === "custom" ? "トラックボールの向き（cos と sin）の組み合わせが正しくありません。" : "トラックボールの設定（pointer）がありません。";
      const field = pointerField[String(p[1])] ?? String(p[1]);
      return missing ? `トラックボールの${field}が書かれていません。` : `トラックボールの${field}が範囲外か、形式が違います（${value}）。`;
    }
  }
  const field = String(p[0]);
  if (lists[field])
    return typeof p[1] === "number" ? `${p[1] + 1} 番目の${lists[field]}（${field}）の内容が正しくありません。` : `${lists[field]}（${field}）の数が多すぎるか、形式が違います。`;
  if (groups[field]) return `${groups[field]}が範囲外か、形式が違います。`;
  return `Omnis の設定ファイルとして読み取れません（${p.map(String).join(".")}）。`;
}

// `bytes`: the size of the file, when known before reading it
export function readSettingsFile(text: string, bytes = new TextEncoder().encode(text).length): Read {
  if (bytes > SETTINGS_LIMIT) return { ok: false, reason: `ファイルが大きすぎます（${Math.ceil(bytes / 1024)} KB）。Omnis の設定ファイルは ${SETTINGS_LIMIT / 1024} KB までです。` };
  const body = text.replace(/^\uFEFF/, "");
  if (!body.trim()) return { ok: false, reason: "ファイルが空です。" };
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, reason: "JSON として読み取れません。Web Studio の「書き出す」で保存したファイルを選んでください。" };
  }
  const r = settingsSchema.safeParse(data);
  if (!r.success) return { ok: false, reason: reason(r.error.issues[0] as Issue, data) };
  return { ok: true, settings: r.data };
}

// What the windows show for the keymap the Rust side keeps. The stored file
// is checked again here: anything the schema refuses shows the default.
export type Applied = {
  settings: Settings;
  name: string | null;
  importedAt: number | null;
  // Places that differ from the default keymap
  changes: number;
  problem: string | null;
};
export function applied(k: Keymap | null): Applied {
  if (!k) return { settings: defaults(), name: null, importedAt: null, changes: 0, problem: null };
  const r = settingsSchema.safeParse(k.settings);
  if (!r.success) return { settings: defaults(), name: null, importedAt: null, changes: 0, problem: "保存してある配列を読み取れないため、既定の配列を表示しています。" };
  return { settings: r.data, name: k.name, importedAt: k.importedAt, changes: diff(base, r.data).length, problem: null };
}
