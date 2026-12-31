import { useEffect, useState } from "react";
import { backend } from "./backend";
import type { Status, Theme } from "./types";

// The latest status: the first load, then every change either window makes
export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const take = (s: Status) => setStatus((prev) => (!prev || s.rev >= prev.rev ? s : prev));
  useEffect(() => {
    let live = true;
    const off = backend.subscribe((s) => live && take(s));
    backend.load().then(
      (s) => live && take(s),
      (e) => live && setError(String(e)),
    );
    // The battery reading is refreshed each time the tray opens
    const refresh = () =>
      void backend.load().then(
        (s) => live && take(s),
        () => {},
      );
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      off();
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return { status, take, error, setError };
}

// LIGHT and DARK as chosen; SYSTEM follows the OS and changes with it
export function useTheme(theme: Theme | undefined) {
  useEffect(() => {
    if (!theme) return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
    };
    apply();
    if (theme !== "system") return;
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// "CommandOrControl+Shift+K" as printed on the keys of this computer
export function prettyShortcut(accel: string, mac = isMac) {
  const m: Record<string, string> = mac
    ? { commandorcontrol: "⌘", cmdorctrl: "⌘", command: "⌘", cmd: "⌘", super: "⌘", meta: "⌘", control: "⌃", ctrl: "⌃", alt: "⌥", option: "⌥", shift: "⇧" }
    : { commandorcontrol: "Ctrl", cmdorctrl: "Ctrl", control: "Ctrl", ctrl: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift", super: "Win", meta: "Win", command: "Win", cmd: "Win" };
  // Keys other than letters and digits come by their place on the keyboard
  const named: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`", Minus: "-", Equal: "=" };
  const parts = accel.split("+").map((p) => m[p.toLowerCase()] ?? named[p] ?? p.replace(/^(Key|Digit)/, ""));
  return parts.join(mac ? "" : "+");
}

export function when(ms: number) {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
