import { chord, hidUsage, macroSlot, modifiersOf, onceTarget, parseChord, unshifted, type Mod, type OnceTarget } from "./actions";
import { keys } from "./layout";
import { label, type Binding, type Combo, type Mode, type Settings } from "./settings";

// What the keyboard does with key presses, without a keyboard. The tester
// runs on it, and it follows the rules the settings are written for:
// firmware/omnis-core/src/input.rs for layers, clicks after motion and the
// F+J window, and RMK 0.9.0 for tap/hold, tap dance, one-shot and forks.
// It holds no timer: the caller passes times in and asks `next()` when to
// call `tick` again.

export type Kind =
  | "tap"
  | "hold"
  | "double"
  | "again"
  | "combo"
  | "swap"
  | "macro"
  | "once"
  | "layer"
  | "click";
export type Fired = {
  at: number;
  // The keys that did it
  ids: number[];
  layer: number;
  kind: Kind;
  // As assigned, and what reaches the computer, one entry per stroke
  action: string;
  sent: string[];
};

export const layerActions = ["Base", "Numbers", "Symbols", "Nav"] as const;
export const layerOf = (action: string) => Math.max(0, layerActions.indexOf(action as "Nav"));

// Typing this soon after the last key is typing, not holding (強め)
export const PRIOR_IDLE = 150;

type Press = {
  id: number;
  at: number;
  layer: number;
  binding: Binding;
  second: boolean;
  // combo: may become part of a combo. wait: tap or hold is still open
  state: "combo" | "wait" | "on" | "spent";
  action: string;
};
type Stroke = { id: number; down: boolean; at: number };
const none: Binding = { tap: "None", hold: "None" };

// Modifiers as the computer receives them
const real = (m: Mod, mode: Mode): Mod => (m === "Primary" ? (mode === "Mac" ? "GUI" : "Ctrl") : m);
const isLetter = (a: string) => /^[A-Z]$/.test(a);

export class Engine {
  private down = new Map<number, Press>();
  private buffer: Press[] = [];
  // Released once; a second press before `until` makes it a double tap
  private twice = new Map<number, { press: Press; until: number }>();
  // Keys that came while a guarded tap/hold was still open
  private queue: Stroke[] = [];
  private lastPress = -Infinity;
  private motionAt = -Infinity;
  private lastSent: string[] = [];
  once: OnceTarget | null = null;
  caps = false;
  constructor(private s: Settings) {}

  get held() {
    return [...this.down.keys()];
  }
  get layer() {
    const on = new Set<number>();
    for (const p of this.down.values()) if (p.state === "on") on.add(layerOf(p.action));
    if (this.once) on.add(layerOf(this.once));
    // RMK 0.9.0 resolves from the highest active layer down
    if (this.s.tri && on.has(1) && on.has(2)) on.add(3);
    return Math.max(0, ...on);
  }
  // What the drum does now
  get dial(): keyof Settings["dial"] {
    return this.layer === 3 ? "nav" : this.mods().includes("Shift") ? "shift" : "normal";
  }
  private mods(except?: Press) {
    const all = [...this.down.values()].flatMap((p) => (p !== except && p.state === "on" ? modifiersOf(p.action) : []));
    return [...new Set(all.map((m) => real(m, this.s.mode)))];
  }

  // The ball moved: J, K and L click for a while
  motion(at: number) {
    this.motionAt = at;
  }
  private clicks(id: number, at: number) {
    return this.layer === 0 && at - this.motionAt < this.s.pointer.autoClickMs && id >= 16 && id <= 18;
  }

  next(): number | null {
    const { holdMs, comboMs } = this.s.feel;
    const times = [...this.twice.values()].map((t) => t.until);
    if (this.buffer.length) times.push(this.buffer[0].at + comboMs);
    for (const p of this.down.values()) if (p.state === "wait") times.push(p.at + holdMs);
    return times.length ? Math.min(...times) : null;
  }
  tick(now: number): Fired[] {
    const out: Fired[] = [];
    for (let due = this.next(); due !== null && due <= now; due = this.next()) {
      const { holdMs, comboMs } = this.s.feel;
      if (this.buffer.length && this.buffer[0].at + comboMs === due) {
        out.push(...this.flush(due));
        continue;
      }
      const late = [...this.twice].find(([, t]) => t.until === due);
      if (late) {
        this.twice.delete(late[0]);
        out.push(this.fire([late[0]], late[1].press, "tap", late[1].press.binding.tap, due));
        continue;
      }
      const p = [...this.down.values()].find((p) => p.state === "wait" && p.at + holdMs === due)!;
      out.push(this.hold(p, due), ...this.drain());
    }
    return out;
  }

  press(id: number, at: number): Fired[] {
    return this.take({ id, down: true, at });
  }
  release(id: number, at: number): Fired[] {
    return this.take({ id, down: false, at });
  }
  private take(e: Stroke): Fired[] {
    const out = this.tick(e.at);
    const queued = this.queue.some((q) => q.id === e.id);
    if (e.down) {
      if (this.down.has(e.id) || queued) return out;
      if (!this.guarding()) return [...out, ...this.start(e.id, e.at)];
      this.queue.push(e);
      return out;
    }
    if (!queued) return [...out, ...this.finish(e.id, e.at)];
    // Another key was pressed and released inside the hold: the guarded key
    // is a hold, unless both are letters of the same hand
    this.queue.push(e);
    for (let open = this.guarding(); open; open = this.guarding()) {
      const rolled = open.id < 30 && e.id < 30 && keys[open.id].side === keys[e.id].side;
      out.push(rolled ? this.settle(open, "tap", e.at) : this.hold(open, e.at));
    }
    return [...out, ...this.drain()];
  }
  // Everything is let go, as when the window loses the focus
  reset() {
    this.down.clear();
    this.buffer = [];
    this.twice.clear();
    this.queue = [];
    this.once = null;
    this.caps = false;
  }

  private guarding() {
    if (this.s.feel.guard === "標準") return null;
    return [...this.down.values()].find((p) => p.state === "wait") ?? null;
  }
  // What waited for the guarded key happens now, each at its own time. One of
  // those keys may be guarded itself: what came after it, its own release
  // too, is then weighed against it in turn.
  private drain(): Fired[] {
    if (this.guarding()) return [];
    const waiting = this.queue;
    this.queue = [];
    return waiting.flatMap((e) => this.take(e));
  }

  private start(id: number, at: number): Fired[] {
    const p: Press = { id, at, layer: this.layer, binding: none, second: false, state: "combo", action: "None" };
    this.down.set(id, p);
    if (this.clicks(id, at)) return [...this.flush(at), ...this.begin(p)];
    const layer = this.layer;
    const matching = (ids: number[]) =>
      this.s.combos.filter((c): c is Combo => !!c && c.layer === layer && ids.every((i) => c.keys.includes(i)));
    const together = [...this.buffer.map((b) => b.id), id];
    const found = matching(together);
    if (found.length) {
      this.buffer.push(p);
      // A larger combo may still be coming
      if (found.some((c) => c.keys.length > together.length)) return [];
      return this.flush(at);
    }
    const out = this.flush(at);
    if (matching([id]).length) {
      this.buffer = [p];
      return out;
    }
    return [...out, ...this.begin(p)];
  }
  // The window for a combo is over: the whole combo, or its keys one by one
  private flush(at: number): Fired[] {
    const waiting = this.buffer;
    if (!waiting.length) return [];
    this.buffer = [];
    const layer = this.layer;
    const whole = this.s.combos.find(
      (c) => c && c.layer === layer && c.keys.length === waiting.length && waiting.every((p) => c.keys.includes(p.id)),
    );
    if (!whole) return waiting.flatMap((p) => this.begin(p));
    for (const p of waiting) p.state = "spent";
    // The first key carries the result, so that a held combo stays held
    waiting[0].state = "on";
    waiting[0].action = whole.out;
    this.lastPress = at;
    return [this.fire(waiting.map((p) => p.id), waiting[0], "combo", whole.out, at)];
  }

  private begin(p: Press): Fired[] {
    const out: Fired[] = [];
    // Any other key ends the wait for a second tap, and opens a held layer
    for (const [id, t] of [...this.twice])
      if (id !== p.id) {
        this.twice.delete(id);
        out.push(this.fire([id], t.press, "tap", t.press.binding.tap, p.at));
      }
    if (this.s.feel.guard === "標準")
      for (const q of this.down.values()) if (q !== p && q.state === "wait") out.push(this.hold(q, p.at));
    const quick = p.at - this.lastPress < PRIOR_IDLE;
    this.lastPress = p.at;
    p.layer = this.layer;
    if (this.clicks(p.id, p.at)) {
      p.state = "on";
      p.action = ["Left", "Middle", "Right"][p.id - 16];
      return [...out, this.fire([p.id], p, "click", p.action, p.at)];
    }
    if (this.once && layerOf(this.once)) this.once = null;
    const b = (p.binding = this.s.layers[p.layer][p.id]);
    const earlier = this.twice.get(p.id);
    if (earlier) {
      this.twice.delete(p.id);
      p.second = true;
      p.binding = earlier.press.binding;
      p.layer = earlier.press.layer;
      p.state = "wait";
      return out;
    }
    const multi = b.double !== undefined || b.again !== undefined;
    if (b.tap === "None" && b.hold !== "None" && !multi) out.push(this.settle(p, "hold", p.at));
    else if ((b.hold === "None" && !multi) || (this.s.feel.guard === "強め" && quick && p.id < 30))
      out.push(this.settle(p, "tap", p.at));
    else p.state = "wait";
    return out;
  }
  private settle(p: Press, kind: "tap" | "hold" | "double" | "again", at: number): Fired {
    const b = p.binding;
    p.state = "on";
    p.action = (kind === "tap" ? b.tap : kind === "hold" ? b.hold : kind === "double" ? b.double : b.again) ?? "None";
    return this.fire([p.id], p, kind, p.action, at);
  }
  private hold(p: Press, at: number): Fired {
    const b = p.binding;
    if (p.second && b.again !== undefined) return this.settle(p, "again", at);
    return this.settle(p, b.hold === "None" ? "tap" : "hold", at);
  }
  private finish(id: number, at: number): Fired[] {
    const p = this.down.get(id);
    if (!p) return [];
    const out = this.buffer.includes(p) ? this.flush(at) : [];
    if (p.state === "wait") {
      const { binding: b } = p;
      if (p.second && b.double !== undefined) out.push(this.settle(p, "double", at));
      else if (!p.second && (b.double !== undefined || b.again !== undefined))
        this.twice.set(id, { press: p, until: at + this.s.feel.holdMs });
      else {
        // Two quick taps of a key that has nothing for them are two taps
        if (p.second) out.push(this.fire([id], p, "tap", b.tap, at));
        out.push(this.settle(p, "tap", at));
      }
    }
    this.down.delete(id);
    return [...out, ...this.drain()];
  }

  private fire(ids: number[], p: Press, kind: Kind, action: string, at: number): Fired {
    const done = (kind: Kind, sent: string[], keep = false): Fired => {
      if (!keep) this.lastSent = sent;
      return { at, ids, layer: p.layer, kind, action, sent };
    };
    if (action === "None") return done(kind, [], true);
    if (layerOf(action)) return done("layer", [], true);
    const once = onceTarget(action);
    if (once) {
      this.once = once;
      return done("once", [], true);
    }
    if (action === "CapsWord") {
      this.caps = !this.caps;
      return done(kind, [], true);
    }
    if (action === "Repeat") return done(kind, this.lastSent, true);
    if (modifiersOf(action).length) return done(kind, [action], true);
    const mode = this.s.mode;
    let mods = this.mods(p);
    const swap = this.s.swaps.find((w) => w && w.key === action && mods.includes(real(w.mod, mode)));
    if (swap) {
      mods = mods.filter((m) => m !== real(swap.mod, mode));
      return done("swap", [strokes(swap.out, mods, mode)]);
    }
    const slot = macroSlot(action);
    if (slot !== null) {
      const steps = this.s.macros[slot]?.steps ?? [];
      return done("macro", steps.flatMap((s) => ("press" in s ? [strokes(s.press, [], mode)] : [])));
    }
    if (this.once) {
      mods = [...mods, ...modifiersOf(this.once).map((m) => real(m, mode))];
      this.once = null;
    }
    if (this.caps) {
      if (isLetter(action)) mods = [...mods, "Shift"];
      else if (!/^[0-9]$|^[-_]$|^Bksp$|^Del$/.test(action)) this.caps = false;
    }
    return done(kind, [strokes(action, mods, mode)]);
  }
}

// One stroke as the computer sees it, with the modifiers held around it
export function strokes(action: string, mods: Mod[], mode: Mode): string {
  const text = label(action, mode).replace("Option", "Alt").replace("Win", "GUI").replace("Cmd", "GUI");
  const own = parseChord(text);
  if (own) return chord([...mods, ...own.mods.map((m) => real(m, mode))], own.key);
  if (Object.hasOwn(hidUsage, text)) return chord(mods, text);
  // A symbol already carries Shift
  return Object.hasOwn(unshifted, text) && mods.some((m) => m !== "Shift") ? chord([...mods, "Shift"], unshifted[text]) : text;
}
