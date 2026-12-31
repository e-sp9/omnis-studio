import type { FocusKind } from "@omnis/core";

// Who gets a key that is pressed depends on what has the focus, and on how it
// got there. A button that was clicked keeps the focus, and browsers show it
// with the first key after that, whatever the key is: `:focus-visible` cannot
// tell it from one that was reached with the keyboard.
let clicked = false;
let pointing = false;

export function watchFocus() {
  const down = (e: Event) => {
    pointing = true;
    // It may have the focus already
    if (document.activeElement?.contains(e.target as Node)) clicked = true;
  };
  const key = () => (pointing = false);
  const focus = () => (clicked = pointing);
  document.addEventListener("pointerdown", down, true);
  document.addEventListener("keydown", key, true);
  document.addEventListener("focusin", focus, true);
  return () => {
    document.removeEventListener("pointerdown", down, true);
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("focusin", focus, true);
  };
}

export function focusKind(): FocusKind {
  const a = document.activeElement;
  if (!a || a === document.body || a === document.documentElement) return "none";
  if (a.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return "text";
  if (a.closest(".board-area [data-part]")) return "board";
  if (!a.matches("button, summary, a")) return "none";
  return clicked ? "control" : "keyboard";
}
// Space and Enter press what has the focus
export const presses = (e: KeyboardEvent) => (e.key === " " || e.key === "Enter") && !["none", "text"].includes(focusKind());
