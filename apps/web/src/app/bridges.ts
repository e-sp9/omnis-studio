import { keys, project, type Key } from "@omnis/core";

// Where the lines and the names of what keys do together go, over the
// drawing. Everything is worked out on the key planes, in mm, and put on the
// screen by the way the keys stand there now, so lines run in the gaps
// between the keys whatever view they are drawn in.
export type Point = { x: number; y: number };
// Its middle and its size, in px
export type Box = Point & { w: number; h: number };
// Where a square of 24 px fits on a key: from row `y` down, between two edges
export type Room = readonly { y: number; from: number; to: number }[];
export type Spots = {
  keys: ReadonlyMap<number, Box>;
  names: ReadonlyMap<number, Box>;
  sizes: ReadonlyMap<string, Box>;
  room: ReadonlyMap<number, Room>;
  pane: { from: number; to: number };
};
// `label`: with no room for a button, only the name is written
export type Bridge = { badge: Point; dots: Point[]; lines: string[]; far: boolean; label: boolean };
type Plane = (u: number, v: number) => Point;

const main = (k: Key) => k.plane === "main";
const thumb = (k: Key) => main(k) && k.id >= 30;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

// The least that can be pressed, in px
export const TARGET = 24;
// What is seen of a name: its button is a little higher
export const SEEN = 18;

// The widest run in each row of px, from the top of a key down
type Runs = ReadonlyMap<number, readonly [number, number]>;
export function roomIn(runs: Runs): Room {
  const room: { y: number; from: number; to: number }[] = [];
  for (const y of runs.keys()) {
    let [from, to] = [-Infinity, Infinity];
    for (let i = y; i < y + TARGET && from < to; i++) {
      const run = runs.get(i) ?? [0, 0];
      [from, to] = [Math.max(from, run[0]), Math.min(to, run[1])];
    }
    if (to - from >= TARGET) room.push({ y, from, to });
  }
  return room;
}
// Whether what lies on a key leaves such a square of it. The places of names
// and keys are between two px: they stay half of one apart.
function roomLeft(room: Room, over: readonly Box[]) {
  return room.some((r) => {
    let from = r.from;
    const cuts = over.filter((b) => shared(b, { x: (r.from + r.to) / 2, y: r.y + TARGET / 2, w: r.to - r.from, h: TARGET }, 0.5)).sort((a, b) => a.x - b.x);
    for (const b of cuts) {
      if (b.x - b.w / 2 - 0.5 - from >= TARGET) return true;
      from = Math.max(from, b.x + b.w / 2 + 0.5);
    }
    return r.to - from >= TARGET;
  });
}

// What answers the pointer on a key, in px from the middle of its box. The
// model cuts each key out row by row. On the flat drawing it is a turned
// rectangle with round corners, or a polygon.
export function shape(clip: string, w: number, h: number, angle: number): Runs {
  const runs = new Map<number, readonly [number, number]>();
  if (clip.startsWith("path")) {
    for (const [, x, y, length] of clip.matchAll(/M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*h\s*([\d.]+)/g)) {
      const [row, from, to] = [+y - h / 2, +x - w / 2, +x + +length - w / 2];
      const run = runs.get(row);
      if (!run || to - from > run[1] - run[0]) runs.set(row, [from, to]);
    }
    return runs;
  }
  const round = 4;
  const corners: (readonly [number, number])[] = clip.startsWith("polygon")
    ? [...clip.matchAll(/(-?[\d.]+)(?:%|px)? (-?[\d.]+)(?:%|px)?/g)].map((m) => [(+m[1] / 100 - 0.5) * w, (+m[2] / 100 - 0.5) * h])
    : [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([sx, sy]) => {
        const [x, y] = [(sx * w) / 2, (sy * h) / 2];
        const ends = [[x, y - sy * round], [x - sx * round, y]] as const;
        return sx === sy ? ends : [ends[1], ends[0]];
      });
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const points = corners.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos] as const);
  const [low, high] = [Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1]))];
  for (let y = Math.ceil(low); y + 1 <= high; y++) {
    // A row counts where it is on the key at its top and at its bottom
    let [from, to] = [-Infinity, Infinity];
    for (const at of [y, y + 1]) {
      const cut = points.flatMap(([x0, y0], i) => {
        const [x1, y1] = points[(i + 1) % points.length];
        return y0 !== y1 && at >= Math.min(y0, y1) && at <= Math.max(y0, y1) ? [x0 + ((x1 - x0) * (at - y0)) / (y1 - y0)] : [];
      });
      [from, to] = [Math.max(from, Math.min(...cut)), Math.min(to, Math.max(...cut))];
    }
    if (from < to) runs.set(y, [from, to]);
  }
  return runs;
}
// Reading a key's shape again is only needed when it is cut anew
const known = new WeakMap<Element, { of: string; room: Room }>();
function roomOn(el: HTMLElement, id: number, at: Box): Room {
  const clip = el.style.clipPath;
  const angle = clip.startsWith("path") ? 0 : project(keys[id]).angle;
  // To the pixel for a turned key, whose box is larger than itself
  const [w, h] = angle ? [el.offsetWidth, el.offsetHeight] : [at.w, at.h];
  const of = `${clip} ${w} ${h}`;
  let on = known.get(el);
  if (on?.of !== of) {
    on = { of, room: roomIn(shape(clip, w, h, angle)) };
    known.set(el, on);
  }
  return on.room.map((r) => ({ y: r.y + at.y, from: r.from + at.x, to: r.to + at.x }));
}

// Read the drawing: the keys, what is printed on them, and the names over it
export function readDrawing(area: HTMLElement, names: Element): Spots {
  const box = area.getBoundingClientRect();
  const pane = area.parentElement!;
  const read = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { x: r.x - box.x + r.width / 2, y: r.y - box.y + r.height / 2, w: r.width, h: r.height };
  };
  const [on, printed, sizes, room] = [new Map<number, Box>(), new Map<number, Box>(), new Map<string, Box>(), new Map<number, Room>()];
  for (const el of area.querySelectorAll<HTMLElement>("[data-key]")) {
    const id = Number(el.dataset.key);
    on.set(id, read(el));
    room.set(id, roomOn(el, id, on.get(id)!));
    const name = el.querySelector(".legend");
    if (name?.textContent) printed.set(id, read(name));
  }
  for (const el of names.querySelectorAll("[data-link]")) sizes.set(el.getAttribute("data-link")!, read(el));
  return { keys: on, names: printed, sizes, room, pane: { from: pane.scrollLeft, to: pane.scrollLeft + pane.clientWidth } };
}

// The view has no perspective: each plane is on the screen by one affine map,
// found from the keys on it. Keys that are pressed in do not count.
function fit(points: readonly { u: number; v: number; at: Point }[]): Plane | null {
  const n = points.length;
  if (n < 3) return null;
  const mean = (f: (p: (typeof points)[number]) => number) => points.reduce((sum, p) => sum + f(p), 0) / n;
  const [u0, v0, x0, y0] = [mean((p) => p.u), mean((p) => p.v), mean((p) => p.at.x), mean((p) => p.at.y)];
  const [uu, uv, vv] = [mean((p) => (p.u - u0) ** 2), mean((p) => (p.u - u0) * (p.v - v0)), mean((p) => (p.v - v0) ** 2)];
  const det = uu * vv - uv * uv;
  if (det < 1e-6) return null;
  const solve = (of: (p: Point) => number, o: number) => {
    const [a, b] = [mean((p) => (p.u - u0) * (of(p.at) - o)), mean((p) => (p.v - v0) * (of(p.at) - o))];
    return [(a * vv - b * uv) / det, (b * uu - a * uv) / det] as const;
  };
  const [xu, xv] = solve((p) => p.x, x0),
    [yu, yv] = solve((p) => p.y, y0);
  return (u, v) => ({ x: x0 + xu * (u - u0) + xv * (v - v0), y: y0 + yu * (u - u0) + yv * (v - v0) });
}
export function planes(spots: Spots, pressed: readonly unknown[]) {
  const of = (test: (k: Key) => boolean) => {
    const own = keys.filter((k) => test(k) && spots.keys.has(k.id));
    const flat = own.filter((k) => !pressed.includes(k.id));
    return fit((flat.length > 2 ? flat : own).map((k) => ({ u: k.u, v: k.v, at: spots.keys.get(k.id)! })));
  };
  return { L: of((k) => main(k) && k.side === "L"), R: of((k) => main(k) && k.side === "R"), corner: of((k) => !main(k)) };
}

// The gaps between the rows, from above the top row (0) to over the thumb
// keys (3), column by column
const row = (r: number, col: number) => keys[(2 - r) * 10 + col].v;
const roomForThumbs = [0, 0.7, 4, 2.3, 2.4];
const gap = (g: number, col: number) => (g < 3 ? row(2 - g, col) + 8.5 : row(0, col) - 8.5 - roomForThumbs[col]);
const column = (k: Key) => clamp(Math.round(k.u / 17), 0, 4);
// Where the inner edge of the key plane is
const EDGE = 80;

// A way along the gaps with its corners taken off
export function rounded(points: readonly Point[], r = 7) {
  const p = points.filter((a, i) => !i || Math.hypot(a.x - points[i - 1].x, a.y - points[i - 1].y) > 0.5);
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(p[0].x)} ${f(p[0].y)}`;
  for (let i = 1; i < p.length; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    if (!c) return `${d}L${f(b.x)} ${f(b.y)}`;
    const before = Math.hypot(b.x - a.x, b.y - a.y),
      after = Math.hypot(c.x - b.x, c.y - b.y);
    const cut = Math.min(r, before / 2, after / 2);
    const on = (to: Point, length: number) => `${f(b.x + ((to.x - b.x) * cut) / length)} ${f(b.y + ((to.y - b.y) * cut) / length)}`;
    d += `L${on(a, before)}Q${f(b.x)} ${f(b.y)} ${on(c, after)}`;
  }
  return d;
}

// How much of two boxes is in the same place
function shared(a: Box, b: Box, margin = 0) {
  const w = (a.w + b.w) / 2 + margin - Math.abs(a.x - b.x),
    h = (a.h + b.h) / 2 + margin - Math.abs(a.y - b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
// Points along a line, 3 px from one to the next
function dotted(a: Point, b: Point): Point[] {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3);
  return Array.from({ length: steps + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }));
}
function outside(p: Point, b: Box) {
  const x = Math.max(0, Math.abs(p.x - b.x) - b.w / 2),
    y = Math.max(0, Math.abs(p.y - b.y) - b.h / 2);
  return Math.sqrt(x * x + y * y);
}

export type Joint = { id: string; ids: readonly number[] };
// Keys next to each other: the name fits between them
export function close(ids: readonly number[]) {
  const all = ids.map((id) => keys[id]);
  if (all.some((k) => k.side !== all[0].side || k.plane !== all[0].plane)) return false;
  const [u, v] = [all.reduce((sum, k) => sum + k.u, 0) / all.length, all.reduce((sum, k) => sum + k.v, 0) / all.length];
  return all.every((k) => Math.hypot(k.u - u, k.v - v) < (all.length > 2 ? 20 : 14.5));
}

// One hand's part of a way across: along a gap to the inner edge of the keys
type Way = { id: number; dot: Point; points: Point[]; end: Point };

export function bridges(joints: readonly Joint[], spots: Spots, { pressed = [], taken = [] }: { pressed?: readonly unknown[]; taken?: readonly Box[] } = {}) {
  const placed = new Map<string, Bridge>();
  const on = planes(spots, pressed);
  if (!on.L || !on.R) return placed;
  const plane = (k: Key): Plane | null => (main(k) ? on[k.side] : on.corner);
  // A place on a key, in mm from its middle
  const spot = (k: Key, du: number, dv: number) => {
    const a = main(k) ? (k.rotation * Math.PI) / 180 : 0;
    return plane(k)!(k.u + du * Math.cos(a) - dv * Math.sin(a), k.v + du * Math.sin(a) + dv * Math.cos(a));
  };
  const size = (j: Joint) => spots.sizes.get(j.id) ?? null;
  const badges: Box[] = [...taken];
  const dots: Point[] = [];
  const all = joints.filter((j) => size(j) && j.ids.length > 1 && j.ids.every((id) => plane(keys[id])));

  // What a name must not lie on: what is printed on a key, and the middle of
  // it, where it is pressed. Both as they are while the key is up, so that
  // nothing moves when a key is chosen.
  const middles = keys.flatMap((k) => (plane(k) ? [{ ...spot(k, 0, 0), w: 24, h: 24 }] : []));
  const printed = new Map([...spots.names].flatMap(([id, n]) => (plane(keys[id]) ? [[id, { ...n, ...spot(keys[id], 0, 0) }] as const] : [])));
  function cost(b: Box, home: Point, ends: readonly Point[], names: readonly Box[], middles: readonly Box[]) {
    let sum = Math.hypot(b.x - home.x, b.y - home.y) * 0.7;
    for (const n of names) sum += shared(b, n, 3) * 2;
    for (const m of middles) sum += shared(b, m) * 0.25;
    for (const o of badges) sum += shared(b, o, 5) * 3;
    for (const p of ends) sum += Math.max(0, 5 - outside(p, b)) * 200;
    for (const p of dots) sum += Math.max(0, 5 - outside(p, b)) * 60;
    return sum;
  }
  // The drawing ends where the keys do
  const ends = [...spots.keys.values()];
  const [left, right] = [Math.min(...ends.map((k) => k.x - k.w / 2)), Math.max(...ends.map((k) => k.x + k.w / 2))];
  // How far a name is from the line it belongs to
  const off = (b: Box, line: readonly Point[]) => {
    let least = line.length ? Infinity : 0;
    for (const p of line) if (!(least = Math.min(least, outside(p, b)))) break;
    return least;
  };
  // The letters themselves, without the room above and below them
  const letters = [...printed.values()].map((n) => ({ ...n, h: n.h * 0.72 }));
  // The short bar under the letter of a chosen key
  const bars = [...printed.values()].map((n) => ({ x: n.x, y: n.y + n.h * 0.55 + 1, w: 10, h: 4 }));
  // On no letter and no other name. A button also leaves every key under it a
  // square to press, and the middle of it.
  const clear = (b: Box) => !letters.some((n) => shared(b, n, 1)) && !badges.some((o) => shared(b, o, 1));
  const rooms = [...spots.room.values()].flatMap((room) => {
    if (!room.length) return [];
    const [from, to, top] = [Math.min(...room.map((r) => r.from)), Math.max(...room.map((r) => r.to)), room[0].y];
    const h = room.at(-1)!.y + TARGET - top;
    return [{ room, all: { x: (from + to) / 2, y: top + h / 2, w: to - from, h } }];
  });
  const presses = (b: Box) =>
    !middles.some((m) => shared(b, { ...m, w: 4, h: 4 })) && rooms.every(({ room, all }) => !shared(b, all, 1) || roomLeft(room, [b, ...buttons]) || !roomLeft(room, buttons));
  const buttons: Box[] = [...taken];
  // The best place for a name near `ways`, on its own line and beside the dots
  // of it: as a button, or else as a label
  function look(size: Box, home: Point, ways: readonly Point[], reach: number, ends: readonly Point[] = [], free = new Map<string, boolean>()) {
    const places: { box: Box; cost: number }[] = [];
    // From its middle, where most of them are
    const line = ends.length ? [home, ...ends.slice(1).flatMap((b, i) => dotted(ends[i], b))] : [];
    // Only what a name can get to here
    const within = (all: Iterable<Box>) => [...all].filter((b) => ways.some((at) => shared({ ...at, w: size.w + reach * 2, h: size.h + reach * 2 }, b, 4)));
    const [names, beneath] = [within(printed.values()), within(middles)];
    for (const at of ways)
      for (let dy = -reach; dy <= reach; dy += 2)
        for (let dx = -reach; dx <= reach; dx += 2) {
          const box = { ...size, x: Math.round(at.x + dx), y: Math.round(at.y + dy) };
          if (box.x - size.w / 2 < left || box.x + size.w / 2 > right) continue;
          places.push({ box, cost: cost(box, home, ends, names, beneath) + off(box, line) * 20 });
        }
    places.sort((a, b) => a.cost - b.cost);
    // (`free`: the answers so far, for the same name tried on other lines)
    const button = places.find(({ box }) => {
      const at = `${box.x} ${box.y}`;
      if (!free.has(at)) free.set(at, clear(box) && presses(box));
      return free.get(at);
    });
    if (button) return { ...button, label: false, free: true };
    const low = places.map((p) => ({ ...p, box: { ...p.box, h: SEEN } }));
    const found = low.find((p) => clear(p.box));
    // (None at all: it would be off the drawing)
    const { box, cost: least } = found ?? low[0] ?? { box: { ...size, ...home, h: SEEN }, cost: 10000 };
    return { box, cost: least + 1000, label: true, free: !!found };
  }
  const take = (box: Box, label: boolean) => {
    badges.push(box);
    if (!label) buttons.push(box);
  };

  // The free place nearest to `home` in its lane, or else in another one. What
  // shows of the drawing can be too narrow for all of them where they belong.
  function lie(home: Box, within: (x: number) => number, down = 6) {
    const at = (h: number, fits: (b: Box) => boolean) => {
      for (let far = 0; far <= 1200; far += 4)
        for (let dy = 0; dy <= 160 && dy * down <= far; dy += 4)
          for (const x of new Set([within(home.x - far + dy * down), within(home.x + far - dy * down)]))
            for (const y of dy ? [home.y - dy, home.y + dy] : [home.y]) {
              const box = { ...home, x, y, h };
              if (y >= 14 && fits(box)) return box;
            }
      return null;
    };
    const button = at(home.h, (b) => clear(b) && presses(b));
    return { box: button ?? at(SEEN, clear) ?? home, label: !button };
  }
  // Close to where it belongs, or else wherever there is room
  function name(size: Box, home: Point, ways: readonly Point[], reach: number) {
    const best = look(size, home, ways, reach);
    const inside = (x: number) => Math.round(clamp(x, left + size.w / 2, right - size.w / 2));
    return best.free ? best : lie({ ...size, x: Math.round(home.x), y: Math.round(home.y) }, inside, 1);
  }

  // A dot too close to another one, or under a name
  const crowded = (p: Point, own: Box | null = null) =>
    dots.reduce((sum, q) => sum + Math.max(0, 9 - Math.hypot(p.x - q.x, p.y - q.y)) * 8, 0) +
    badges.reduce((sum, b) => sum + (b === own ? 0 : Math.max(0, 5 - outside(p, b)) * 12), 0) +
    [...printed.values()].reduce((sum, n) => sum + Math.max(0, 5 - outside(p, n)) * 12, 0);
  // A line through a letter or the bar under it, or too close to one to read
  // it, or beside another line
  const drawn: Point[] = [];
  const through = (a: Point, b: Point) =>
    dotted(a, b).reduce((sum, p) => {
      for (const n of letters) sum += Math.max(0, 6 - outside(p, n)) ** 2 * 12;
      for (const n of bars) sum += Math.max(0, 3 - outside(p, n)) * 4;
      let most = 0;
      for (const q of drawn) if (Math.abs(p.x - q.x) < 9 && Math.abs(p.y - q.y) < 9) most = Math.max(most, 9 - Math.hypot(p.x - q.x, p.y - q.y));
      sum += most * 2;
      return sum;
    }, 0);
  const put = (id: string, bridge: Bridge) => {
    dots.push(...bridge.dots);
    placed.set(id, bridge);
  };

  // Side by side in a row: a line under their names, or over them, with what
  // they do between two of them. Else a short line from the middle to each.
  const near = all.filter((j) => close(j.ids));
  for (const j of near) {
    const own = j.ids.map((id) => keys[id]).sort((a, b) => a.u - b.u);
    const inRow = own.every((k, i) => (thumb(k) ? 3 : 2 - k.row) === (thumb(own[0]) ? 3 : 2 - own[0].row) && main(k) && (!i || k.u - own[i - 1].u < 25));
    if (inRow) {
      let best: { at: Box; dots: Point[]; cost: number; label: boolean } | null = null;
      // Shorter or further out where it would run through a letter
      const tries = [-1, 1]
        .flatMap((side) => [5.8, 7].flatMap((out) => [-2, 0, 2].map((inset) => ({ side, out, inset }))))
        .map(({ side, out, inset }) => {
          const ends = own.map((k, i) => spot(k, i === 0 ? inset : i === own.length - 1 ? -inset : 0, side * out));
          const rest = ends.reduce((sum, p, i) => sum + crowded(p) + (i ? through(ends[i - 1], p) * 6 : 0), (side < 0 ? 0 : 14) + (inset + 2) * 4 + (out - 5.8) * 4);
          return { ends, rest };
        })
        .sort((a, b) => a.rest - b.rest);
      const free = new Map<string, boolean>();
      for (const { ends, rest } of tries) {
        if (best && rest >= best.cost) break;
        for (let i = 1; i < ends.length; i++) {
          const home = { x: (ends[i - 1].x + ends[i].x) / 2, y: (ends[i - 1].y + ends[i].y) / 2 };
          const { box, cost, label } = look(size(j)!, home, [home], 18, ends, free);
          if (!best || cost + rest < best.cost) best = { at: box, dots: ends, cost: cost + rest, label };
        }
      }
      take(best!.at, best!.label);
      drawn.push(...best!.dots.slice(1).flatMap((p, i) => dotted(best!.dots[i], p)));
      put(j.id, { badge: best!.at, dots: best!.dots, lines: [rounded(best!.dots, 0)], far: false, label: best!.label });
      continue;
    }
    const centres = own.map((k) => spot(k, 0, 0));
    const home = { x: centres.reduce((sum, p) => sum + p.x, 0) / own.length, y: centres.reduce((sum, p) => sum + p.y, 0) / own.length };
    const { box: badge, label } = name(size(j)!, home, [home], 18);
    take(badge, label);
    const ends = own.map((k) => {
      const [w, h] = [k.width / 2 - 2.6, k.depth / 2 - 2.6];
      let best = spot(k, 0, 0),
        least = Infinity;
      for (const du of [-w, -w / 2, 0, w / 2, w])
        for (const dv of [-h, -h / 2, 0, h / 2, h]) {
          const p = spot(k, du, dv);
          const c = outside(p, badge) + Math.max(0, 7 - outside(p, badge)) * 20 + crowded(p, badge) + through(badge, p) * 4;
          if (c < least) [best, least] = [p, c];
        }
      return best;
    });
    put(j.id, { badge, dots: ends, lines: ends.map((p) => rounded([badge, p])), far: false, label });
  }

  // Further apart: along the gaps between the rows, never over another key.
  // Lines that share a gap run side by side.
  type Run = { side: string; g: number; from: number; to: number };
  const used: (Run & { track: number })[] = [];
  function track(r: Run) {
    const [low, high] = [Math.min(r.from, r.to), Math.max(r.from, r.to)];
    const others = used.filter((o) => o.side === r.side && o.g === r.g && o.from < high && low < o.to).map((o) => o.track);
    return [0, 1, -1, 2, -2].find((n) => !others.includes(n)) ?? 0;
  }
  const shiftOf = (r: Run) => track(r) * 0.9;
  const keep = (r: Run) => void used.push({ ...r, from: Math.min(r.from, r.to), to: Math.max(r.from, r.to), track: track(r) });
  // Along gap `g` from the middle of one column to `to`, in mm
  function along(p: Plane, g: number, from: number, to: number, shift: number) {
    const points: Point[] = [];
    const step = to > from ? 1 : -1;
    for (let c = clamp(Math.round(from / 17), 0, 4); ; c += step) {
      const v = gap(g, c) + shift;
      const end = 17 * c + step * 8.5;
      points.push(p(c === clamp(Math.round(from / 17), 0, 4) ? from : 17 * c - step * 8.5, v));
      if (step > 0 ? end >= to || c === 4 : end <= to || c === 0) {
        points.push(p(to, v));
        return points;
      }
      points.push(p(end, v));
    }
  }
  const gapOf = (k: Key, up: boolean) => (thumb(k) ? 3 : 2 - k.row + (up ? 0 : 1));
  // Where a line can leave a key: into the gap over or under it, or into the
  // seam beside it. A long name takes most of its width, and a short key most
  // of its height, so what is printed on it says which of them will do.
  type Exit = { dot: Point; u: number; g: number | null; seam: number };
  const over = (k: Key, up: boolean, du = 0): Exit => ({ dot: spot(k, du, up || thumb(k) ? 5.4 : -5.4), u: k.u + du, g: gapOf(k, up), seam: 0 });
  const beside = (k: Key, right: boolean): Exit => ({ dot: spot(k, right ? 5.8 : -5.8, 0), u: k.u, g: null, seam: column(k) + (right ? 1 : 0) });
  const seamAt = (n: number) => 17 * n - 8.5;
  // From one exit to the other: along a gap, or down a seam in between
  function route(k: Key, a: Exit & { g: number }, b: Exit, seam: number) {
    const p = plane(k)!;
    const side = k.side;
    if (a.g === b.g) {
      const run = { side, g: a.g, from: a.u, to: b.u };
      return { runs: [run], points: [a.dot, ...along(p, a.g, a.u, b.u, shiftOf(run)), b.dot] };
    }
    const at = seamAt(seam);
    const first = { side, g: a.g, from: a.u, to: at };
    const points = [a.dot, ...along(p, a.g, a.u, at, shiftOf(first))];
    if (b.g === null) return { runs: [first], points: [...points, p(at, k.v), b.dot] };
    const second = { side, g: b.g, from: at + (b.u > at ? 0.1 : -0.1), to: b.u };
    return { runs: [first, second], points: [...points, ...along(p, b.g, second.from, b.u, shiftOf(second)), b.dot] };
  }
  // Whether the letters stay clear of it: of its lines, and of its dots
  const legible = (points: readonly Point[]) =>
    ![points[0], points.at(-1)!].some((p) => letters.some((n) => outside(p, n) < 4)) && !points.some((p, i) => i > 0 && dotted(points[i - 1], p).some((q) => letters.some((n) => outside(q, n) < 1.5)));
  const long = (points: readonly Point[]) => points.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
  // Every way there is from the first key to the others, and the best of them
  function around(first: Key, rest: readonly Key[]) {
    const exits = (k: Key) => (thumb(k) ? [0, -5, 5].map((du) => over(k, true, du)) : [over(k, true), over(k, false)]);
    let best: { ways: ReturnType<typeof route>[]; cost: number } | null = null;
    for (const a of exits(first)) {
      let sum = crowded(a.dot);
      const ways = rest.map((k) => {
        const [low, high] = [Math.min(column(first), column(k)), Math.max(column(first), column(k)) + 1];
        const seams = Array.from({ length: high - low + 1 }, (_, i) => low + i);
        const to = (b: Exit, seam: number) => route(k, a as Exit & { g: number }, b, seam);
        const tries = [
          ...exits(k).flatMap((b) => (b.g === a.g ? [to(b, 0)] : seams.map((n) => to(b, n)))),
          ...(thumb(k) ? [] : [beside(k, false), beside(k, true)].map((b) => to(b, b.seam))),
        ]
          .map((way) => ({ way, cost: long(way.points) * 0.5 + way.points.length + crowded(way.points.at(-1)!) + (legible(way.points) ? 0 : 100000) }))
          .sort((a, b) => a.cost - b.cost);
        // The cheap part first: the rest only adds to it
        let [way, least] = [tries[0].way, Infinity];
        for (const t of tries) {
          let cost = t.cost;
          for (let i = 1; i < t.way.points.length && cost < least; i++) cost += through(t.way.points[i - 1], t.way.points[i]);
          if (cost < least) [way, least] = [t.way, cost];
        }
        sum += least;
        return way;
      });
      if (!best || sum < best.cost) best = { ways, cost: sum };
    }
    return best!.ways;
  }
  const hands: { j: Joint; ways: Way[]; want: number }[] = [];
  for (const j of all.filter((j) => !near.includes(j))) {
    const own = j.ids.map((id) => keys[id]).sort((a, b) => a.u - b.u);
    const one = own.every((k) => main(k) && k.side === own[0].side);
    if (one) {
      // On one hand: from the first key along its gap to the seam beside the
      // last one, and over to that. Where something printed is in the way,
      // the shortest way around it.
      const [first, ...rest] = own;
      const up = !thumb(first) && (first.row === 2 ? rest.every((k) => k.row === 2 && !thumb(k)) : rest.some((k) => !thumb(k) && k.row > first.row));
      const usual = rest.map((k) => {
        const level = gapOf(k, up) === gapOf(first, up);
        return route(k, over(first, up) as Exit & { g: number }, level ? over(k, up) : beside(k, false), column(k));
      });
      const ways = usual.every((w) => legible(w.points)) ? usual : around(first, rest);
      const lines = ways.map((w) => rounded(w.points));
      const longest = ways.at(-1)!.points;
      const total = long(longest);
      const on: Point[] = [];
      let middle = longest[0];
      for (let i = 1, past = 0; i < longest.length; i++) {
        const [a, b] = [longest[i - 1], longest[i]];
        const l = Math.hypot(a.x - b.x, a.y - b.y);
        for (let t = 0; t < l; t += 6) {
          const at = { x: a.x + ((b.x - a.x) * t) / l, y: a.y + ((b.y - a.y) * t) / l };
          if (past + t > total * 0.2 && past + t < total * 0.8) on.push(at);
          if (past + t <= total / 2) middle = at;
        }
        past += l;
      }
      const { box: badge, label } = name(size(j)!, middle, on, 6);
      take(badge, label);
      for (const { runs, points } of ways) {
        runs.forEach(keep);
        drawn.push(...points.slice(1).flatMap((p, i) => dotted(points[i], p)));
      }
      put(j.id, { badge, dots: [longest[0], ...ways.map((w) => w.points.at(-1)!)], lines, far: true, label });
      continue;
    }
    // Over the open case between the hands
    // Out under the keys, or over them where something else is there, the same
    // on both hands. Over the top row and the thumb keys the case is free.
    const level = own.filter((k) => main(k) && !thumb(k) && k.row < 2);
    const at = (up: boolean) => level.reduce((sum, k) => sum + crowded(spot(k, 0, up ? 5.4 : -5.4)), 0);
    const above = at(true) + 6 < at(false);
    const ways = own.map((k): Way => {
      if (main(k)) {
        const p = plane(k)!;
        const up = above || !level.includes(k);
        const g = gapOf(k, up);
        const dot = spot(k, 0, up ? 5.4 : -5.4);
        const run = { side: k.side, g, from: k.u, to: EDGE };
        const points = along(p, g, k.u, EDGE, shiftOf(run));
        keep(run);
        return { id: k.id, dot, points, end: points.at(-1)! };
      }
      const [du, dv] = k.name === "voice" ? [0, 1] : k.name === "macro" ? [-1, 0] : [1, 0];
      const [w, h] = [k.width / 2, k.depth / 2];
      const end = spot(k, du * (w + 3), dv * (h + 3));
      return { id: k.id, dot: spot(k, du * (w - 2.6), dv * (h - 2.6)), points: [end], end };
    });
    const levels = ways.filter((w) => main(keys[w.id]));
    hands.push({ j, ways, want: levels.length ? levels.reduce((sum, w) => sum + w.end.y, 0) / levels.length : Infinity });
  }
  // One lane each, above the controls of the corners, the lowest ways first
  const corner = keys.flatMap((k) => (main(k) ? [] : (spots.keys.get(k.id) ?? [])));
  const floor = Math.min(...corner.map((b) => b.y - b.h / 2)) - 28;
  const top = 17;
  hands.sort((a, b) => b.want - a.want);
  const lanes = clamp((floor - top) / Math.max(1, hands.length - 1), 10, 28);
  const levels = hands.map(() => 0);
  hands.forEach(({ want }, i) => (levels[i] = Math.min(want, floor, i ? levels[i - 1] - lanes : Infinity)));
  // Those that would end up over the top move the ones below them down
  for (let i = hands.length - 1; i >= 0; i--) levels[i] = Math.max(levels[i], i === hands.length - 1 ? top : levels[i + 1] + lanes);
  const inner = (on.L(EDGE, 0).x + on.R(EDGE, 0).x) / 2;
  const { from, to } = spots.pane;
  hands.forEach(({ j, ways }, i) => {
    const own = size(j)!;
    const both = new Set(j.ids.map((id) => keys[id].side)).size > 1;
    let x = both ? inner : ways.reduce((sum, w) => sum + w.end.x, 0) / ways.length;
    // Too many for one below the other: by turns to the left and to the right
    if (lanes < 26) x += (i % 2 ? 0.5 : -0.5) * (own.w + 8);
    const half = own.w / 2 + 8;
    const within = (x: number) => Math.round(clamp(x, from + half, Math.max(from + half, to - half)));
    const home = { ...own, x: within(x), y: Math.round(levels[i]) };
    const { box, label } = lie(home, within);
    const { y } = box;
    const badge = { x: box.x, y };
    take(box, label);
    // The lowest way goes up furthest from the keys, so that none cross
    const aside = (hands.length - 1 - i) * 5;
    const lines = ways.map((w) => {
      const turn = main(keys[w.id]) ? w.end.x + (keys[w.id].side === "L" ? 1 : -1) * aside : w.end.x;
      return rounded([w.dot, ...w.points, { x: turn, y: w.end.y }, { x: turn, y }, badge]);
    });
    put(j.id, { badge, dots: ways.map((w) => w.dot), lines, far: true, label });
  });
  return placed;
}
