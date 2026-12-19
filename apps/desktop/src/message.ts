// The tray's message line: the result of the last action, else what the
// Rust side reports (a damaged keymap, a shortcut another app holds, ...).
import type { ReactNode } from "react";
import { Failure, reasonOf } from "./failure";
import { prettyShortcut } from "./state";
import type { Status } from "./types";

export type Said = { kind: "ok" | "error"; text: ReactNode };
// `at`: when it was said, to tell it from an earlier visit to the tray
export type Msg = (Said & { at: number }) | null;
export type MsgState = { msg: Msg; blurredAt: number };
export type MsgEvent =
  | { type: "say"; said: Said; at: number }
  // Another action succeeded: the old result no longer applies
  | { type: "done" }
  | { type: "blur"; at: number }
  | { type: "focus" };

export const noMsg: MsgState = { msg: null, blurredAt: -Infinity };
export function messages(s: MsgState, e: MsgEvent): MsgState {
  switch (e.type) {
    case "say":
      return { ...s, msg: { ...e.said, at: e.at } };
    case "done":
      return s.msg ? { ...s, msg: null } : s;
    case "blur":
      return { ...s, blurredAt: e.at };
    // The tray was closed and opened again: what was said before is old.
    // A result said after the last blur (a file picked in the dialog) stays.
    case "focus":
      return s.msg && s.msg.at < s.blurredAt ? { ...s, msg: null } : s;
  }
}

// What the line shows, most recent first
export function shownMessage(msg: Msg, s: Status, keymapProblem: string | null): Said | null {
  if (msg) return msg;
  const notice = keymapProblem ?? s.notice;
  if (notice) return { kind: "error", text: notice };
  if (s.shortcutError) return { kind: "error", text: shortcutUnavailable(s) };
  for (const text of [s.prefsNotice, s.studioNote]) if (text) return { kind: "error", text };
  return null;
}

export const shortcutUnavailable = (s: Pick<Status, "shortcut" | "shortcutError">, mac?: boolean) =>
  `HUD のショートカット ${prettyShortcut(s.shortcut, mac)} は、いまは使えません。ほかのアプリが使っていないか確かめるか、下の SETTINGS で別のキーに変えてください（${s.shortcutError}）。`;

// A changed shortcut that failed: not registered (the old one stays), or
// registered but not saved (in effect until the app quits)
export function shortcutRefused(key: string, current: string, e: unknown, mac?: boolean) {
  if (e instanceof Failure && e.kind === "save") return `HUD のショートカットを ${prettyShortcut(key, mac)} にしましたが、${e.message}`;
  return `${middle(key)} は使えません（${reasonOf(e)}）。HUD のショートカットは ${prettyShortcut(current, mac)} のままです。`;
}

// A long file name shortened in the middle, so the reason after it stays in
// view; the extension is kept. The full name goes in a title.
export function middle(name: string, max = 24) {
  const c = Array.from(name);
  if (c.length <= max) return name;
  const tail = Math.min(8, Math.floor((max - 1) / 3));
  return c.slice(0, max - 1 - tail).join("") + "…" + c.slice(c.length - tail).join("");
}
