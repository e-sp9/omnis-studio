// Where the tray and the HUD get their state. In the app, the Rust side
// keeps it, saves it, and sends every change to both windows as the
// "status" event. In a browser (`pnpm desktop`, the headless checks) the
// same behaviour is reproduced with localStorage: the tray and the HUD are
// two pages, and the storage event tells one about the other's changes.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { packed } from "@omnis/core";
import { failure, Failure } from "./failure";
import { DEFAULT_SHORTCUT, PRODUCTION, type Demo, type Keymap, type Patch, type Picked, type Status } from "./types";

export interface Backend {
  native: boolean;
  load(): Promise<Status>;
  change(patch: Patch): Promise<Status>;
  // null goes back to the default keymap
  setKeymap(keymap: { name: string; settings: ReturnType<typeof packed> } | null): Promise<Status>;
  // The native file dialog. Absent in a browser, which uses <input type=file>
  pick?: () => Promise<Picked | null>;
  subscribe(cb: (s: Status) => void): () => void;
  toggleHud(): Promise<void>;
  // Esc and the close button: hides the HUD, never shows it
  hideHud(): Promise<void>;
  openStudio(): Promise<void>;
}

const tauri: Backend = {
  native: true,
  load: () => invoke<Status>("status", { patch: {} }),
  change: (patch) =>
    invoke<Status>("status", { patch }).catch((e) => {
      throw failure(e);
    }),
  setKeymap: (keymap) => invoke<Status>("set_keymap", { keymap }),
  pick: () => invoke<Picked | null>("pick_settings"),
  subscribe(cb) {
    const off = listen<Status>("status", (e) => cb(e.payload));
    return () => void off.then((f) => f());
  },
  toggleHud: () => invoke("toggle"),
  hideHud: () => invoke("hide_hud"),
  openStudio: () => invoke("studio"),
};

// The virtual keyboard's readings, as in src-tauri/src/device.rs
const readings: Record<Demo, [number, number]> = { normal: [1290, 1240], low: [1140, 1130], absent: [0, 1240] };
const KEY = "omnis-desktop:";
const keys = { prefs: KEY + "preferences", keymap: KEY + "keymap", demo: KEY + "demo", autostart: KEY + "autostart", rev: KEY + "rev" };
type Prefs = Pick<Status, "shortcut" | "type" | "theme" | "case">;
const prefsDefault: Prefs = { shortcut: DEFAULT_SHORTCUT, type: "NiMH", theme: "system", case: "offwhite" };
const one = <T extends string>(v: unknown, of: readonly T[], or: T) => (of.includes(v as T) ? (v as T) : or);

function read(): Status {
  const get = (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  let p: Partial<Prefs> = {};
  try {
    p = JSON.parse(get(keys.prefs) ?? "{}") ?? {};
  } catch {
    /* unreadable: the defaults */
  }
  const prefs: Prefs = {
    shortcut: typeof p.shortcut === "string" ? p.shortcut : prefsDefault.shortcut,
    type: one(p.type, ["NiMH", "アルカリ", "直線"], "NiMH"),
    theme: one(p.theme, ["light", "dark", "system"], "system"),
    case: one(p.case, ["offwhite", "charcoal"], "offwhite"),
  };
  let keymap: Keymap | null = null,
    notice: string | null = null;
  const k = get(keys.keymap);
  if (k !== null) {
    try {
      const v = JSON.parse(k);
      if (v?.format !== 1 || typeof v.name !== "string" || typeof v.importedAt !== "number") throw Error();
      keymap = v;
    } catch {
      notice = "保存してある配列が壊れているため、既定の配列を表示しています。";
    }
  }
  const demo = one(get(keys.demo), ["normal", "low", "absent"], "normal");
  const [left, right] = readings[demo];
  const rev = Number(get(keys.rev)) || 0;
  return { rev, left, right, optical: 1, link: "USB + BLE", ...prefs, autostart: get(keys.autostart) === "true", demo, keymap, notice, prefsNotice: null, shortcutError: null, studio: PRODUCTION, studioNote: null };
}

function browser(): Backend {
  const listeners = new Set<(s: Status) => void>();
  const bump = () => localStorage.setItem(keys.rev, String((Number(localStorage.getItem(keys.rev)) || 0) + 1));
  const tell = () => {
    bump();
    const s = read();
    listeners.forEach((cb) => cb(s));
    return s;
  };
  // Opening the tray page is a launch of the app, which starts the demo
  // battery at normal (src-tauri/src/main.rs, Session::load). The HUD page
  // follows through the storage event.
  if (globalThis.location && !location.search.includes("hud"))
    try {
      if (localStorage.getItem(keys.demo) !== null) {
        localStorage.removeItem(keys.demo);
        bump();
      }
    } catch {
      /* no storage: nothing was kept */
    }
  // Another page saved something; the rev it wrote comes last
  globalThis.window?.addEventListener("storage", (e) => {
    if (e.key === null || e.key === keys.rev) {
      const s = read();
      listeners.forEach((cb) => cb(s));
    }
  });
  return {
    native: false,
    load: async () => read(),
    async change(patch) {
      const s = read();
      const { demo, autostart, ...rest } = patch;
      if (demo) localStorage.setItem(keys.demo, demo);
      if (autostart !== undefined) localStorage.setItem(keys.autostart, String(autostart));
      if (Object.keys(rest).length) {
        if (rest.shortcut !== undefined && !/(^|\+)(CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Alt|Option|Shift|Super)\+/i.test(rest.shortcut)) throw new Failure("shortcut", "修飾キーを指定してください。");
        const prefs: Prefs = { shortcut: s.shortcut, type: s.type, theme: s.theme, case: s.case, ...rest };
        localStorage.setItem(keys.prefs, JSON.stringify(prefs));
      }
      return tell();
    },
    async setKeymap(k) {
      if (k) localStorage.setItem(keys.keymap, JSON.stringify({ format: 1, name: k.name, importedAt: Date.now(), settings: k.settings } satisfies Keymap));
      else localStorage.removeItem(keys.keymap);
      return tell();
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    async toggleHud() {
      if (location.search.includes("hud")) window.dispatchEvent(new Event("omnis:hide"));
      else window.open("./?hud", "omnis-hud");
    },
    async hideHud() {
      if (location.search.includes("hud")) window.dispatchEvent(new Event("omnis:hide"));
    },
    async openStudio() {
      window.open(read().studio, "_blank", "noopener,noreferrer");
    },
  };
}

export const backend: Backend = isTauri() ? tauri : browser();
