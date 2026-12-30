import { useEffect, useMemo, useRef, useState } from "react";
import { Engine, type Fired, type Settings } from "@omnis/core";

export type Entry = Fired & { n: number };
export type Play = {
  down: number[];
  layer: number;
  once: string | null;
  caps: boolean;
  log: Entry[];
};
const still: Play = { down: [], layer: 0, once: null, caps: false, log: [] };
const LOG = 8;

// Positions of a QWERTY keyboard on Omnis, by what is printed on both. The
// keys Omnis has no place for do nothing.
const rows = ["QWERTYUIOP", "ASDFGHJKL;", "ZXCVBNM,./"].join("");
const named: Record<string, string> = { Semicolon: ";", Comma: ",", Period: ".", Slash: "/" };
const thumbs: Record<string, number> = {
  Space: 34, Enter: 38, ShiftLeft: 33, MetaLeft: 35, ControlLeft: 35, AltLeft: 36,
  AltRight: 37, MetaRight: 37, ControlRight: 37, ShiftRight: 37, Backquote: 39, IntlYen: 39,
};
export function position(code: string): number | null {
  if (Object.hasOwn(thumbs, code)) return thumbs[code];
  const at = rows.indexOf(/^Key([A-Z])$/.exec(code)?.[1] ?? named[code] ?? "?");
  return at < 0 ? null : at;
}

// Runs the settings on screen as the keyboard would. It works without a
// keyboard: presses come from the keyboard in use or from the drawing.
export function useTester(settings: Settings, on: boolean) {
  const engine = useRef<Engine | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const count = useRef(0);
  const [play, setPlay] = useState(still);
  useEffect(() => {
    engine.current = on ? new Engine(settings) : null;
    setPlay((p) => (on ? { ...still, log: p.log } : still));
    return () => clearTimeout(timer.current);
  }, [settings, on]);

  const controls = useMemo(() => {
    function show(fired: Fired[]) {
      const e = engine.current;
      if (!e) return;
      const entries = fired.map((f) => ({ ...f, n: ++count.current })).reverse();
      setPlay((p) => ({
        down: e.held,
        layer: e.layer,
        once: e.once,
        caps: e.caps,
        log: entries.length ? [...entries, ...p.log].slice(0, LOG) : p.log,
      }));
      clearTimeout(timer.current);
      const next = e.next();
      if (next !== null)
        timer.current = setTimeout(() => show(e.tick(performance.now())), Math.max(0, next - performance.now()) + 1);
    }
    const press = (id: number) => show(engine.current?.press(id, performance.now()) ?? []);
    const release = (id: number) => show(engine.current?.release(id, performance.now()) ?? []);
    return {
      press,
      release,
      reset() {
        engine.current?.reset();
        show([]);
      },
      clear: () => setPlay((p) => ({ ...p, log: [] })),
      // Fires keys for the person: down together, kept for `ms`, then up
      async run(steps: { ids: readonly number[]; ms: number }[]) {
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        for (const { ids, ms } of steps) {
          ids.forEach(press);
          await wait(ms);
          ids.forEach(release);
          await wait(110);
        }
      },
    };
  }, []);
  return { play, ...controls };
}
