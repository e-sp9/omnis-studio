import { chord, chordMods, hidUsage, unshifted, type Mod } from "./actions";
import { isAction, type Mode, type Settings } from "./settings";

// Choosing the key to edit by pressing it on the keyboard in use. The rules
// are kept here so they can be tested without a browser.

// Where the focus is when the key goes down.
// - "text": a text field, select, slider or anything editable
// - "keyboard": a control reached with the keyboard (focus is visible)
// - "control": a button or link that was clicked with the pointer
// - "board": a key, the dial or the trackball on the diagram
// - "none": nothing in particular
export type FocusKind = "text" | "keyboard" | "control" | "board" | "none";

export type KeyInput = {
  key: string;
  code?: string;
  keyCode?: number;
  isComposing?: boolean;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
};

export type PickContext = {
  enabled: boolean;
  // A dialog is open or "press a key to assign" is waiting
  blocked: boolean;
  focus: FocusKind;
  layer: number;
  selected: number | "dial" | "ball" | null;
};

export type Pick =
  | {
      kind: "ignore";
      reason:
        | "off"
        | "blocked"
        | "composing"
        | "repeat"
        | "shortcut"
        | "reserved"
        | "focus"
        | "unknown";
    }
  | {
      kind: "select";
      id: number;
      // Every key on this layer with the same assignment, in id order
      matches: number[];
      index: number;
      side: "tap" | "hold";
    }
  | {
      kind: "missing";
      action: string;
      elsewhere: { layer: number; ids: number[] } | null;
    };

const named: Record<string, string> = {
  Enter: "Enter",
  Backspace: "Bksp",
  Delete: "Del",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Home: "Home",
  End: "End",
  PageUp: "PgUp",
  PageDown: "PgDn",
};

// Keys that belong to the browser, the OS or focus movement. F1-F12 are
// browser shortcuts (help, reload, full screen, developer tools).
const reserved = new Set([
  "Tab",
  "Escape",
  "Shift",
  "Control",
  "Alt",
  "AltGraph",
  "Meta",
  "OS",
  "Fn",
  "FnLock",
  "Hyper",
  "Super",
  "Symbol",
  "CapsLock",
  "NumLock",
  "ScrollLock",
  "ContextMenu",
  "PrintScreen",
  "Pause",
  "Insert",
  "Dead",
  "Process",
  "Unidentified",
]);

// The language keys of a Japanese keyboard. Browsers and systems name them in
// several ways, and some report them like a key the IME has taken (229), so
// where the key is counts as much as what it is called.
const language: Record<string, string> = {
  Lang1: "Kana", KanaMode: "Kana",
  Lang2: "Eisu", Eisu: "Eisu", Alphanumeric: "Eisu",
  Convert: "Henkan", NonConvert: "Muhenkan",
};
const languageOf = (e: KeyInput) => language[e.code ?? ""] ?? language[e.key] ?? null;
// The IME has it: a composition is going on, or it took the key
const composing = (e: KeyInput) => !!e.isComposing || ((e.keyCode === 229 || e.key === "Process") && !languageOf(e));

// The assignment a key press stands for, or null when it has none
export function actionOf(key: string): string | null {
  if (key === " ") return "Space";
  if (key.length === 1) return /[a-z]/.test(key) ? key.toUpperCase() : key;
  return named[key] ?? null;
}

// Keys a focused control or the board uses itself
const activates = new Set([" ", "Enter"]);
const moves = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
]);

function find(s: Settings, layer: number, action: string) {
  const ids = (side: "tap" | "hold") =>
    s.layers[layer].flatMap((b, id) => (b[side] === action ? [id] : []));
  const tap = ids("tap");
  if (tap.length) return { side: "tap" as const, ids: tap };
  const hold = ids("hold");
  return hold.length ? { side: "hold" as const, ids: hold } : null;
}

export function pickKey(s: Settings, e: KeyInput, c: PickContext): Pick {
  const ignore = (reason: Extract<Pick, { kind: "ignore" }>["reason"]) =>
    ({ kind: "ignore", reason }) as const;
  if (!c.enabled) return ignore("off");
  if (c.blocked) return ignore("blocked");
  if (composing(e)) return ignore("composing");
  if (e.repeat) return ignore("repeat");
  if (e.ctrlKey || e.metaKey || e.altKey) return ignore("shortcut");
  if (reserved.has(e.key) || /^F\d{1,2}$/.test(e.key)) return ignore("reserved");
  if (c.focus === "text" || c.focus === "keyboard") return ignore("focus");
  if ((c.focus === "control" || c.focus === "board") && activates.has(e.key))
    return ignore("focus");
  if (c.focus === "board" && moves.has(e.key)) return ignore("focus");
  const own = languageOf(e);
  const action = own ?? actionOf(e.key);
  if (!action) return ignore("unknown");
  const here = find(s, c.layer, action);
  if (!here) {
    let elsewhere: { layer: number; ids: number[] } | null = null;
    for (let layer = 0; layer < s.layers.length && !elsewhere; layer++) {
      const hit = layer === c.layer ? null : find(s, layer, action);
      if (hit) elsewhere = { layer, ids: hit.ids };
    }
    // Pressed to change the input source of the computer
    if (own && !elsewhere) return ignore("reserved");
    return { kind: "missing", action, elsewhere };
  }
  // Pressing the same key again moves on to the next key with that assignment
  const at = typeof c.selected === "number" ? here.ids.indexOf(c.selected) : -1;
  const index = at < 0 ? 0 : (at + 1) % here.ids.length;
  return {
    kind: "select",
    id: here.ids[index],
    matches: here.ids,
    index,
    side: here.side,
  };
}

// "Press a key to assign": what a key event while waiting means.
// - A key with modifiers is one assignment ("Primary+Shift+4"). Cmd on a Mac
//   and Ctrl on Windows become Primary, so the shortcut follows the mode.
// - With only Shift held, a symbol is the character it types (Shift+1 is
//   "!"); a letter or a named key keeps Shift ("Shift+A", "Shift+Enter").
// - A modifier pressed and released on its own is that modifier.
// - Two or more modifiers released without a key are kept: macOS takes some
//   shortcuts (Cmd+Shift+4) before the page sees the last key. The next key
//   completes them.
// - 英数, かな, 変換 and 無変換 are keys like any other.
// - Tab, IME composition and key repeat pass through. Esc cancels. Undo and
//   redo always undo and redo; those two are chosen from the list instead.
export type CaptureInput = KeyInput & {
  type: "keydown" | "keyup" | "blur";
  shiftKey?: boolean;
};
export type Recording = {
  // Modifiers down now that belong to the assignment being made
  down: Mod[];
  // Every modifier of this gesture
  seen: Mod[];
  // Modifiers chosen earlier, waiting for the key
  kept: Mod[];
};
export const notRecording: Recording = { down: [], seen: [], kept: [] };
export type Capture =
  | { kind: "pass" | "cancel" }
  | { kind: "wait" }
  | { kind: "assign"; action: string };

const modKeys = (mode: Mode): Record<string, Mod> => ({
  Meta: mode === "Mac" ? "Primary" : "GUI",
  Control: mode === "Mac" ? "Ctrl" : "Primary",
  Alt: "Alt",
  Shift: "Shift",
});
// On its own, a modifier key is the key itself rather than "Primary"
const single: Record<string, string> = { Meta: "GUI", Control: "Ctrl", Alt: "Alt", Shift: "Shift" };
const captureNames: Record<string, string> = { ...named, " ": "Space", Escape: "Esc" };
// US positions, for when a modifier changes the character ("¡" for Option+1)
const codes: Record<string, string> = {
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Backquote: "`", Comma: ",", Period: ".", Slash: "/",
};
function baseKey(e: CaptureInput): string | null {
  const own = languageOf(e);
  if (own) return own;
  const name = captureNames[e.key] ?? e.key;
  if (/^[a-z]$/i.test(name)) return name.toUpperCase();
  if (name.length > 1 && Object.hasOwn(hidUsage, name)) return name;
  const at = /^(?:Key|Digit)([A-Z0-9])$/.exec(e.code ?? "")?.[1] ?? codes[e.code ?? ""];
  if (at) return at;
  const plain = unshifted[name] ?? name;
  return Object.hasOwn(hidUsage, plain) ? plain : null;
}
export const isHistory = (e: Omit<KeyInput, "keyCode">) =>
  !!(e.metaKey || e.ctrlKey) && !e.altKey && (/^z$/i.test(e.key) || (/^y$/i.test(e.key) && !!e.ctrlKey));

export function captureKey(e: CaptureInput, rec: Recording, mode: Mode): Capture & { rec: Recording } {
  const clear = { ...notRecording, kept: rec.kept };
  const pass = (next: Recording) => ({ kind: "pass" as const, rec: next });
  if (e.type === "blur") return pass(clear);
  const names = modKeys(mode);
  const mod = Object.hasOwn(names, e.key) ? names[e.key] : null;
  if (e.type === "keyup") {
    if (!mod || !rec.down.includes(mod)) return pass(rec);
    const down = rec.down.filter((m) => m !== mod);
    if (down.length) return pass({ ...rec, down });
    if (rec.seen.length > 1 || rec.kept.length)
      return { kind: "wait", rec: { down: [], seen: [], kept: chordMods.filter((m) => rec.seen.includes(m) || rec.kept.includes(m)) } };
    return { kind: "assign", action: single[e.key], rec: notRecording };
  }
  if (composing(e)) return pass(clear);
  if (e.repeat) return pass(rec);
  if (e.key === "Escape") return { kind: "cancel", rec: notRecording };
  if (e.key === "Tab" || isHistory(e)) return pass(clear);
  const flags: Record<string, boolean | undefined> = { Meta: e.metaKey, Control: e.ctrlKey, Alt: e.altKey, Shift: e.shiftKey };
  const held = Object.keys(names).filter((k) => flags[k] || k === e.key).map((k) => names[k]);
  if (mod)
    return { kind: "wait", rec: { down: held, seen: chordMods.filter((m) => held.includes(m) || rec.seen.includes(m)), kept: rec.kept } };
  const all = chordMods.filter((m) => held.includes(m) || rec.kept.includes(m));
  if ((all.length === 0 || (all.length === 1 && all[0] === "Shift" && !rec.kept.length)) && [...e.key].length === 1 && !/^[a-z ]$/i.test(e.key))
    return isAction(e.key) ? { kind: "assign", action: e.key, rec: notRecording } : pass(rec);
  const key = baseKey(e);
  if (!key) return pass(rec);
  return { kind: "assign", action: chord(all, key), rec: notRecording };
}
