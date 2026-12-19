import type { Chemistry, Device } from "@omnis/core";
import type { CaseColor } from "@omnis/ui/proof";

// What the Rust side sends to both windows (src-tauri/src/main.rs, Status)
export type Theme = "light" | "dark" | "system";
export type Demo = "normal" | "low" | "absent";
export type Keymap = { format: 1; name: string; importedAt: number; settings: unknown };
export type Status = {
  // Grows with every change; a reply older than the last event is dropped
  rev: number;
  left: number;
  right: number;
  optical: number;
  link: Device["link"];
  shortcut: string;
  type: Chemistry;
  theme: Theme;
  case: CaseColor;
  autostart: boolean;
  demo: Demo;
  keymap: Keymap | null;
  notice: string | null;
  // The saved preferences could not be read; the defaults are in use
  prefsNotice: string | null;
  // Why the shortcut in `shortcut` is not registered (another app has it)
  shortcutError: string | null;
  studio: string;
  studioNote: string | null;
};
export type Patch = Partial<Pick<Status, "type" | "shortcut" | "autostart" | "theme" | "case" | "demo">>;
export type Picked = { name: string; text: string };

export const PRODUCTION = "https://omnis-studio.e-sp9.dev/";
export const DEFAULT_SHORTCUT = "CommandOrControl+Shift+K";
