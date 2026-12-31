import type { Live } from "@omnis/core";

// Which layer is on screen for as long as something is held

// Keys on the drawing that open a layer, held down there as they would be on
// the keyboard, each by the pointer that holds it. `show`: the layer that is
// open now, or null once none of them is.
export function holding(show: (layer: number | null) => void) {
  const held = new Map<number, { timer: ReturnType<typeof setTimeout>; layer: number; open: boolean }>();
  // Whether it was held for long enough
  const up = (pointer: number) => {
    const press = held.get(pointer);
    if (!press) return false;
    clearTimeout(press.timer);
    held.delete(pointer);
    if (press.open) show([...held.values()].find((p) => p.open)?.layer ?? null);
    return press.open;
  };
  return {
    // `may`: asked again when the time is up
    down(pointer: number, layer: number, ms: number, may: () => boolean) {
      up(pointer);
      const press = {
        layer,
        open: false,
        timer: setTimeout(() => {
          if (!may()) return;
          press.open = true;
          show(layer);
        }, ms),
      };
      held.set(pointer, press);
    },
    up,
    // One at a time, so that each that was open is known to be over
    none: () => [...held.keys()].map(up).some(Boolean),
  };
}

// Calls `end` once, when this pointer is let go of, or can no longer be
// followed: another finger does not count. Gives back what to call to stop.
export function whileHeld(target: EventTarget, pointer: number, end: (e: Event) => void) {
  const types = ["pointerup", "pointercancel", "blur", "visibilitychange"];
  const over = (e: Event) => {
    if ("pointerId" in e && e.pointerId !== pointer) return;
    stop();
    end(e);
  };
  const stop = () => types.forEach((type) => target.removeEventListener(type, over));
  types.forEach((type) => target.addEventListener(type, over));
  return stop;
}

// A layer that is chosen while keys are held stays, until the next press.
// `passed`: the keys that were down then and still are, or null.
export const stillPassed = (passed: readonly number[] | null, { layer, down }: Live) =>
  !passed || !layer || down.some((id) => !passed.includes(id)) ? null : down;
