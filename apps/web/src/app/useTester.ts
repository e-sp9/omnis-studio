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

// Follows the keys of the keyboard in use for the tester, in `down`: from the
// code of each key it took to the Omnis key it stands for. A shortcut stays
// with the browser, and so do keys for the page (`busy`), but only from the
// press on: what was taken is always let go of, whatever is held by then.
export type Stroke = Pick<KeyboardEvent, "type" | "code" | "key" | "metaKey" | "ctrlKey" | "repeat">;
export function follow(down: Map<string, number>, e: Stroke, busy = false) {
  const id = position(e.code);
  const result = { taken: false, press: null as number | null, release: [] as number[] };
  const lift = (code: string) => {
    const was = down.get(code);
    if (was === undefined) return;
    down.delete(code);
    // Two keys can stand for the same one
    if (![...down.values()].includes(was)) result.release.push(was);
  };
  if (e.type === "keyup") {
    result.taken = down.has(e.code);
    lift(e.code);
    // macOS keeps the release of other keys to itself while Cmd is down
    if (/^Meta/.test(e.key)) for (const code of [...down.keys()]) if (!/^(Shift|Control|Alt|Meta)/.test(code)) lift(code);
    return result;
  }
  if (e.repeat && down.has(e.code)) return { ...result, taken: true };
  const shortcut = (e.metaKey && !/^Meta/.test(e.key)) || (e.ctrlKey && e.key !== "Control");
  if (id === null || shortcut || busy) return result;
  if (e.repeat) return { ...result, taken: true };
  // Its release never came
  lift(e.code);
  if (![...down.values()].includes(id)) result.press = id;
  down.set(e.code, id);
  return { ...result, taken: true };
}

// Runs the settings on screen as the keyboard would. It works without a
// keyboard: presses come from the keyboard in use or from the drawing.
// "test" writes down what comes out; "follow" only knows which layer is open.
export function useTester(settings: Settings, mode: "test" | "follow" | "off") {
  const engine = useRef<Engine | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const count = useRef(0);
  const clock = useRef(0);
  const down = useRef(new Map<string, number>());
  const [play, setPlay] = useState(still);
  useEffect(() => {
    engine.current = mode === "off" ? null : new Engine(settings);
    down.current.clear();
    setPlay((p) => (mode === "test" ? { ...still, log: p.log } : still));
    return () => clearTimeout(timer.current);
  }, [settings, mode]);
  const logs = useRef(false);
  logs.current = mode === "test";

  const controls = useMemo(() => {
    function show(fired: Fired[]) {
      const e = engine.current;
      if (!e) return;
      const entries = logs.current ? fired.map((f) => ({ ...f, n: ++count.current })).reverse() : [];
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
        timer.current = setTimeout(() => show(e.tick(at())), Math.max(0, next - performance.now()) + 1);
    }
    // What counts is when a key was pressed, not when a busy page got to it
    const at = (time = performance.now()) => (clock.current = Math.max(clock.current, time));
    const press = (id: number, time?: number) => show(engine.current?.press(id, at(time)) ?? []);
    const release = (id: number, time?: number) => show(engine.current?.release(id, at(time)) ?? []);
    return {
      press,
      release,
      // A key event of the page: whether it was for the tester
      type(e: KeyboardEvent, busy: boolean) {
        const { taken, press: id, release: ids } = follow(down.current, e, busy);
        for (const up of ids) release(up, e.timeStamp);
        if (id !== null) press(id, e.timeStamp);
        return taken;
      },
      reset() {
        down.current.clear();
        engine.current?.reset();
        show([]);
      },
      clear: () => setPlay((p) => ({ ...p, log: [] })),
      // Fires keys for the person: down together, kept for `ms`, then up
      async run(steps: { ids: readonly number[]; ms: number }[]) {
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        for (const { ids, ms } of steps) {
          for (const id of ids) press(id);
          await wait(ms);
          for (const id of ids) release(id);
          await wait(110);
        }
      },
    };
  }, []);
  return { play, ...controls };
}
