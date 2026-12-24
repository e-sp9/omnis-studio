import {
  battery,
  type Block,
  type Cause,
  type Device,
  type Settings,
  type Unit,
  type SyncState,
} from "@omnis/core";
import { bindingText, layerNames } from "@omnis/ui/proof";

export const unsupported = "このブラウザでは実機に接続できません。WebHID と WebUSB がなくてもデモは使えます。";

export function writeNotice(s: SyncState, message: string, otherTab = false, ioError = "") {
  if (s.failure) return s.failure.reason;
  if (ioError) return ioError;
  if (otherTab)
    return "別のタブで設定が変わりました。再読み込みすると別のタブの設定に切り替わり、このタブの未反映の変更は消えます。";
  if (message) return message;
  if (s.attached && s.mode === "live" && s.held)
    return "「変更を反映」を押すと、次の変更からすぐに反映します。";
  return "";
}

// A row in the list of pending changes, e.g. "Q → Esc"
export function changeText(u: Unit, before: Settings, after: Settings) {
  switch (u.kind) {
    case "mode":
      return `${before.mode} → ${after.mode}`;
    case "key": {
      const t = `${bindingText(before.layers[u.layer][u.id], before.mode)} → ${bindingText(after.layers[u.layer][u.id], after.mode)}`;
      return u.layer === 0 ? t : `${layerNames[u.layer]}: ${t}`;
    }
    case "dial":
      return `ダイヤル（${{ normal: "そのまま回す", shift: "左手の親指キーを押しながら", nav: "右手の親指キーを押しながら" }[u.slot]}）: ${before.dial[u.slot]} → ${after.dial[u.slot]}`;
    case "pointer":
      return {
        angle: "トラックボールの向き",
        gain: "ポインタの速さ",
        autoClickMs: "自動クリック",
        swap: "縦と横の入れ替え",
        invert_x: "左右の向き",
        invert_y: "上下の向き",
      }[u.field];
  }
}

// Why an update cannot start, in the words of the person holding the keyboard
export function blockText(code: Block, d: Device) {
  switch (code) {
    case "same-version":
      return "左右とも最新のバージョンです。";
    case "no-usb":
      return "左手（ダイヤルのある側）に USB-C ケーブルをつないでください。つなぐと自動で次に進みます。";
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
