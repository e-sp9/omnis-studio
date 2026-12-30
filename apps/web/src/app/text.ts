import {
  battery,
  type Block,
  type Cause,
  type Device,
  type Mod,
  type Mode,
  type Settings,
  type Unit,
  type SyncState,
} from "@omnis/core";
import { bindingText, layerNames, legend, modLabel } from "@omnis/ui/proof";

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
  return compact[action] ?? legend(action, mode).replace("次だけ ", "次").replace("手順 ", "手順").replace("Shift+", "⇧").replace("Bksp", "⌫").replace("Enter", "↵").replaceAll("+", mode === "Windows" ? "" : "+");
}
export const keyText = (d: Settings, layer: number, id: number) => {
  const b = d.layers[layer][id];
  return short(b.tap === "None" ? b.hold : b.tap, d.mode);
};
export const comboText = (d: Settings, ids: readonly number[], layer: number) => ids.map((id) => keyText(d, layer, id)).join(" ＋ ");
// The four modifiers a computer has, in the order of its keyboard's row
export const modsFor = (mode: Mode): Mod[] => ["Primary", "Alt", mode === "Mac" ? "Ctrl" : "GUI", "Shift"];

export const unsupported = "このブラウザでは Omnis をつなげません。パソコンの Chrome か Edge で開いてください。デモはこのまま使えます。";

export function writeNotice(s: SyncState, message: string, otherTab = false, ioError = "") {
  if (s.failure) return s.failure.reason;
  if (ioError) return ioError;
  if (otherTab)
    return "別のタブで設定が変わりました。再読み込みすると別のタブの設定に切り替わり、このタブの未反映の変更は消えます。";
  if (message) return message;
  if (s.attached && s.mode === "live" && s.held)
    return "まとめて変えた内容は、「変更を反映」を押すまで書き込みません。";
  return "";
}

// A row in the list of pending changes, e.g. "Q → Esc"
export function changeText(u: Unit, before: Settings, after: Settings) {
  const from = (text: string, a: string | number, b: string | number) => `${text}: ${a} → ${b}`;
  const on = (v: boolean) => (v ? "オン" : "オフ");
  switch (u.kind) {
    case "mode":
      return from("使う OS", before.mode, after.mode);
    case "key": {
      const t = `${bindingText(before.layers[u.layer][u.id], before.mode)} → ${bindingText(after.layers[u.layer][u.id], after.mode)}`;
      return u.layer === 0 ? t : `${layerNames[u.layer]}: ${t}`;
    }
    case "macro":
      return `連続手順 ${u.slot + 1}: ${after.macros[u.slot] ? `${after.macros[u.slot]!.steps.length} 手順` : "削除"}`;
    case "combo": {
      const c = after.combos[u.slot] ?? before.combos[u.slot];
      const name = `同時押し ${comboText(after, c!.keys, c!.layer)}`;
      return after.combos[u.slot] ? `${name} → ${legend(c!.out, after.mode)}` : `${name}: 削除`;
    }
    case "swap": {
      const w = after.swaps[u.slot] ?? before.swaps[u.slot];
      const name = `置き換え ${modLabel(w!.mod, after.mode)} ＋ ${legend(w!.key, after.mode)}`;
      return after.swaps[u.slot] ? `${name} → ${legend(w!.out, after.mode)}` : `${name}: 削除`;
    }
    case "tri":
      return from("同時押しで Nav を開く", on(before.tri), on(after.tri));
    case "dial":
      return `ドラム（${{ normal: "そのまま回す", shift: "左手の親指キーを押しながら", nav: "右手の親指キーを押しながら" }[u.slot]}）: ${before.dial[u.slot]} → ${after.dial[u.slot]}`;
    case "pointer":
      return { facing: "トラックボールの向き", gain: "ポインタの速さ", autoClickMs: "自動クリック" }[u.field];
    case "feel":
      return u.field === "guard"
        ? from("誤った長押しを防ぐ強さ", before.feel.guard, after.feel.guard)
        : from(u.field === "holdMs" ? "長押しまでの時間" : "同時とみなす時間の差", before.feel[u.field], `${after.feel[u.field]} ミリ秒`);
    case "drum":
      return { reverse: "ドラムの向き", inertia: "ドラムの慣性", flickMs: "慣性の始まりやすさ", glideMs: "慣性の長さ" }[u.field];
    case "scroll":
      return { step: "ボールでスクロールする速さ", invert_x: "ボールでスクロールする左右の向き", invert_y: "ボールでスクロールする上下の向き" }[u.field];
    case "power":
      return u.field === "battery"
        ? from("電池の種類", batteryNames[before.power.battery], batteryNames[after.power.battery])
        : from("スリープ", sleepText(before.power.sleepMin), sleepText(after.power.sleepMin));
  }
}
export const batteryNames = { NiMH: "ニッケル水素", アルカリ: "アルカリ", 直線: "その他" } as const;
export const sleepText = (min: number) => (min ? `${min} 分` : "しない");

// Why an update cannot start, in the words of the person holding the keyboard
export function blockText(code: Block, d: Device) {
  switch (code) {
    case "same-version":
      return "左右とも最新のバージョンです。";
    case "no-usb":
      if (d.link === "USB") return "右手が見つかりません。右手の電源を入れ、左手のそばに置いてください。つながると自動で次に進みます。";
      return "左手（ドラムのある側）に USB-C ケーブルをつないでください。つなぐと自動で次に進みます。";
    case "charge-only":
      return "このケーブルではデータを送れません。充電専用のケーブルのようです。データ通信できる USB-C ケーブルに替えてください。";
    case "battery": {
      const left = battery(d.left, d.type, true).state === "低残量";
      const side = d.right < 1150 && !left ? "右手" : left && d.right >= 1150 ? "左手" : "電池";
      return side === "電池"
        ? "電池が少なくなっています。単3電池を交換してから更新してください。"
        : `${side}の電池が少なくなっています。単3電池を交換してから更新してください。`;
    }
    case "optical":
      return "右手のトラックボールのセンサーが止まるのを待っています。ボールに触れずに、少しお待ちください。";
  }
}

// What happened when an update rolled back, and what to do next
export function rollbackText(cause: Cause | undefined): { reason: string; advice: string } {
  switch (cause) {
    case "cancel":
      return { reason: "更新をやめました。", advice: "" };
    case "left":
      return { reason: "左手への書き込みが途中で切れました。", advice: "USB ケーブルを挿し直してから、もう一度更新してください。" };
    case "start":
      return { reason: "新しいバージョンで起動できませんでした。", advice: "USB ケーブルを挿し直してから、もう一度更新してください。" };
    case "transfer":
      return {
        reason: "右手への転送が途中で切れました。",
        advice: "右手を左手のそばに置き、右手の電源が入っていることを確かめてから、もう一度更新してください。",
      };
    case "crc":
      return {
        reason: "書き込んだ内容の検証に通りませんでした。",
        advice: "そのままもう一度更新してください。続くときは、ケーブルを替えて試してください。",
      };
    case "no-usb":
      return { reason: "USB ケーブルが抜けました。", advice: "" };
    case "charge-only":
      return { reason: "データを送れないケーブルに替わりました。", advice: "" };
    case "battery":
      return { reason: "電池が少なくなりました。", advice: "単3電池を交換してから、もう一度更新してください。" };
    case "optical":
      return { reason: "右手のトラックボールのセンサーが動き始めました。", advice: "" };
    default:
      return { reason: "更新が止まりました。", advice: "" };
  }
}
