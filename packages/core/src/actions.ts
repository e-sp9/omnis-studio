// The words an assignment is written with. Plain names ("Esc", "Numbers")
// are listed in settings.ts. The three families below are built from them,
// so that a settings file stays readable:
//   "Primary+Shift+4"  a key with modifiers, or two or more modifiers alone
//   "Once:Shift"       applies to the next key only
//   "Macro:1"          plays the steps kept in `settings.macros[0]`

// Canonical order inside a chord. Primary is Cmd on a Mac, Ctrl on Windows.
export const chordMods = ["Primary", "Ctrl", "Alt", "Shift", "GUI"] as const;
export type Mod = (typeof chordMods)[number];
const isMod = (v: string): v is Mod => (chordMods as readonly string[]).includes(v);

// Keys that a chord can end with: one HID usage each, never a character that
// needs Shift itself
const HID: Record<string, number> = { Enter: 0x28, Esc: 0x29, Bksp: 0x2a, Tab: 0x2b, Space: 0x2c, Home: 0x4a, PgUp: 0x4b, Del: 0x4c, End: 0x4d, PgDn: 0x4e, "→": 0x4f, "←": 0x50, "↓": 0x51, "↑": 0x52 };
[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].forEach((c, i) => (HID[c] = 4 + i));
[..."1234567890"].forEach((c, i) => (HID[c] = 0x1e + i));
[..."-=[]\\"].forEach((c, i) => (HID[c] = 0x2d + i));
[...";'`,./"].forEach((c, i) => (HID[c] = 0x33 + i));
for (let i = 1; i <= 12; i++) HID["F" + i] = 0x39 + i;
// The language keys of a Japanese keyboard: LANG1 and LANG2 (かな and 英数 on a
// Mac, IME on and off on Windows), and 変換 and 無変換 beside its space bar
Object.assign(HID, { Kana: 0x90, Eisu: 0x91, Henkan: 0x8a, Muhenkan: 0x8b });
export const hidUsage: Readonly<Record<string, number>> = HID;
export const chordKeys = Object.keys(HID);

// US layout: the character Shift makes, and the key it is on
const shiftedRow = '!@#$%^&*()_+{}|:"~<>?';
const plainRow = "1234567890-=[]\\;'`,./";
export const unshifted: Readonly<Record<string, string>> = Object.fromEntries(
  [...shiftedRow].map((c, i) => [c, plainRow[i]]),
);

export type Chord = { mods: Mod[]; key: string | null };
export function chord(mods: Iterable<Mod>, key: string | null): string {
  const set = new Set(mods);
  const list: string[] = chordMods.filter((m) => set.has(m));
  if (key) list.push(key);
  return list.join("+");
}
export function parseChord(action: string): Chord | null {
  if (!action.includes("+") || action.length < 3) return null;
  const parts = action.split("+");
  const last = parts.pop()!;
  const mods = [...parts, ...(isMod(last) ? [last] : [])];
  const key = isMod(last) ? null : last;
  if (!mods.every(isMod) || (key !== null && !Object.hasOwn(HID, key))) return null;
  // One spelling per chord, so that two settings compare as text
  return chord(mods, key) === action && (key !== null || mods.length > 1) ? { mods: mods as Mod[], key } : null;
}

export const onceTargets = ["Shift", "Ctrl", "Alt", "Primary", "GUI", "Numbers", "Symbols", "Nav"] as const;
export type OnceTarget = (typeof onceTargets)[number];
export function onceTarget(action: string): OnceTarget | null {
  const t = action.startsWith("Once:") ? action.slice(5) : "";
  return (onceTargets as readonly string[]).includes(t) ? (t as OnceTarget) : null;
}

export const MACRO_SLOTS = 16;
export function macroSlot(action: string): number | null {
  const m = /^Macro:(\d{1,2})$/.exec(action);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= MACRO_SLOTS && String(n) === m![1] ? n - 1 : null;
}
export const macroAction = (slot: number) => `Macro:${slot + 1}`;

export const isBuilt = (action: string) =>
  parseChord(action) !== null || onceTarget(action) !== null || macroSlot(action) !== null;

// Modifier keys an action holds down while it is pressed on its own
export function modifiersOf(action: string): Mod[] {
  if (isMod(action)) return [action];
  if (action === "Cmd" || action === "Win") return ["GUI"];
  // "Ctrl+Option" and "Ctrl+Shift" are what the first files called PTT
  if (action === "Ctrl+Option") return ["Ctrl", "Alt"];
  const c = parseChord(action);
  return c && c.key === null ? c.mods : [];
}
