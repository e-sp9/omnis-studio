import type { Settings } from "./settings";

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
  if (e.isComposing || e.keyCode === 229) return ignore("composing");
  if (e.repeat) return ignore("repeat");
  if (e.ctrlKey || e.metaKey || e.altKey) return ignore("shortcut");
  if (reserved.has(e.key) || /^F\d{1,2}$/.test(e.key)) return ignore("reserved");
  if (c.focus === "text" || c.focus === "keyboard") return ignore("focus");
  if ((c.focus === "control" || c.focus === "board") && activates.has(e.key))
    return ignore("focus");
  if (c.focus === "board" && moves.has(e.key)) return ignore("focus");
  const action = actionOf(e.key);
  if (!action) return ignore("unknown");
  const here = find(s, c.layer, action);
  if (!here) {
    let elsewhere: { layer: number; ids: number[] } | null = null;
    for (let layer = 0; layer < s.layers.length && !elsewhere; layer++) {
      const hit = layer === c.layer ? null : find(s, layer, action);
      if (hit) elsewhere = { layer, ids: hit.ids };
    }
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
// - A modifier (Cmd, Ctrl, Option, Shift) is assigned when it is released
//   without any other key, composition or window switch in between. Its
//   key down is left to the browser, because it usually starts a shortcut.
// - Shortcuts (Cmd, Ctrl or Option held), IME composition and key repeat
//   pass through to the browser and the page, the same as when nothing is
//   waiting. Waiting goes on.
// - With only Shift held, the character it types is assigned (Shift+1 is
//   "!"), never Shift itself.
// `alone` is the modifier that is down on its own, kept by the caller
// between events; every result says what it becomes.
export type CaptureInput = KeyInput & {
  type: "keydown" | "keyup" | "blur";
  shiftKey?: boolean;
};
export type Capture =
  | { kind: "pass" }
  | { kind: "cancel" }
  | { kind: "assign"; action: string };
const modifiers: Record<string, string> = {
  Meta: "GUI",
  Control: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
};
const captureNames: Record<string, string> = {
  Backspace: "Bksp",
  Delete: "Del",
  " ": "Space",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  PageUp: "PgUp",
  PageDown: "PgDn",
};
// Modifiers held besides `key` itself
function othersHeld(e: CaptureInput) {
  const held = { Meta: e.metaKey, Control: e.ctrlKey, Alt: e.altKey, Shift: e.shiftKey };
  return Object.entries(held).some(([k, on]) => k !== e.key && on);
}
export function captureKey(
  e: CaptureInput,
  alone: string | null,
): Capture & { alone: string | null } {
  const pass = (next: string | null) => ({ kind: "pass" as const, alone: next });
  if (e.type === "blur") return pass(null);
  if (e.type === "keyup") {
    if (Object.hasOwn(modifiers, e.key) && alone === e.key)
      return { kind: "assign", action: modifiers[e.key], alone: null };
    return pass(alone);
  }
  if (e.isComposing || e.keyCode === 229 || e.key === "Process") return pass(null);
  if (e.repeat) return pass(alone);
  if (e.key === "Escape") return { kind: "cancel", alone: null };
  if (Object.hasOwn(modifiers, e.key)) return pass(othersHeld(e) ? null : e.key);
  if (e.ctrlKey || e.metaKey || e.altKey) return pass(null);
  const action = captureNames[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return { kind: "assign", action, alone: null };
}
