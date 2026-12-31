import { describe, expect, it } from "vitest";
import { keys, project } from "@omnis/core";
import { bridges, close, roomIn, SEEN, shape, TARGET, type Box, type Joint, type Room, type Spots } from "./bridges";

// The two views at 1440 px, as the browser would measure them: the drawing
// laid flat, and the key planes at a slant, one the mirror image of the other.
const views = {
  "2D": (id: number) => {
    const { x, y } = project(keys[id]);
    return { x: x * 3.2, y: 90 + y * 3.2 };
  },
  // At 1024 px, and with keys that have no room for anything else
  small: (id: number) => {
    const { x, y } = project(keys[id]);
    return { x: x * 2.28, y: 90 + y * 2.28 };
  },
  tiny: (id: number) => {
    const { x, y } = project(keys[id]);
    return { x: x * 2, y: 90 + y * 2 };
  },
  "3D": (id: number) => {
    const k = keys[id];
    if (k.plane === "corner") return { x: 380 + k.u * 1.6 + k.v * 0.5, y: 440 - k.v * 1.5 + k.u * 0.7 };
    const x = 95 + k.u * 2.45 + k.v * 0.45;
    return { x: k.side === "L" ? x : 1044 - x, y: 470 - k.u * 1.15 - k.v * 3.1 };
  },
};
type View = keyof typeof views;
const caps: Record<View, number> = { "2D": 50, "3D": 50, small: 36, tiny: 30 };
const square = (x: number, y: number, side: number) => new Map(Array.from({ length: side }, (_, i) => [y - side / 2 + i, [x - side / 2, x + side / 2] as const]));
const sizes: Record<string, number> = {};
function drawing(view: View, joints: readonly Joint[], down: readonly number[] = []): Spots {
  const spots = { keys: new Map<number, Box>(), names: new Map<number, Box>(), sizes: new Map<string, Box>(), room: new Map<number, Room>(), pane: { from: 0, to: 1044 } };
  const cap = caps[view];
  for (const { id } of keys) {
    const at = views[view](id);
    // A key that is chosen goes in a little, and its name with it
    const y = at.y + (down.includes(id) ? 4 : 0);
    spots.keys.set(id, { x: at.x, y, w: cap, h: cap });
    spots.names.set(id, cap < 50 ? { x: at.x, y, w: 9, h: 13 } : { x: at.x, y, w: 13, h: 21 });
    spots.room.set(id, roomIn(square(at.x, at.y, cap)));
  }
  for (const j of joints) spots.sizes.set(j.id, { x: 0, y: 0, w: sizes[j.id] ?? 30, h: 17 });
  return spots;
}
const [Q, W, E, R, A, S, D, F, J, K, Z, SPACE, ENTER] = [0, 1, 2, 3, 10, 11, 12, 13, 16, 17, 20, 34, 38];
const joint = (...ids: number[]): Joint => ({ id: ids.join("+"), ids });
const place = (view: View, joints: readonly Joint[], down: readonly number[] = []) => bridges(joints, drawing(view, joints, down), { pressed: down });
// Points along a line, its curves by their corners
function along(d: string) {
  const at = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
  return at.slice(1).flatMap((b, i) => Array.from({ length: 41 }, (_, n) => ({ x: at[i].x + ((b.x - at[i].x) * n) / 40, y: at[i].y + ((b.y - at[i].y) * n) / 40 })));
}
const inside = (p: { x: number; y: number }, b: Box) => Math.abs(p.x - b.x) < b.w / 2 && Math.abs(p.y - b.y) < b.h / 2;
// The key a dot is on
const keyAt = (p: { x: number; y: number }, spots: Spots) => [...spots.keys].reduce((a, b) => (Math.hypot(a[1].x - p.x, a[1].y - p.y) < Math.hypot(b[1].x - p.x, b[1].y - p.y) ? a : b))[0];
const apart = (a: Box, b: Box) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;

const owners = [joint(A, S), joint(Q, W), joint(D, F), joint(F, J)];

describe("combos on the drawing", () => {
  it("know which keys are next to each other", () => {
    for (const ids of [[Q, W], [A, S], [D, F], [Q, A], [W, S], [Q, W, E]]) expect(close(ids)).toBe(true);
    for (const ids of [[F, J], [Q, E], [Q, Z], [A, S, F], [SPACE, ENTER], [R, 30]]) expect(close(ids)).toBe(false);
  });
  for (const view of ["2D", "3D"] as const) {
    it(`put the name of neighbours between them, on a line from one to the other (${view})`, () => {
      const spots = drawing(view, owners);
      const on = place(view, owners);
      for (const j of owners.slice(0, 3)) {
        const b = on.get(j.id)!;
        const [a, c] = j.ids.map((id) => spots.keys.get(id)!);
        expect(b.far).toBe(false);
        expect(Math.hypot(b.badge.x - (a.x + c.x) / 2, b.badge.y - (a.y + c.y) / 2)).toBeLessThan(28);
        // One dot on each key
        expect(b.dots.map((p) => keyAt(p, spots)).sort()).toEqual([...j.ids].sort());
      }
    });
    it(`take the name of keys on both hands to the space between them, past every other key's name (${view})`, () => {
      const spots = drawing(view, owners);
      const b = place(view, owners).get(joint(F, J).id)!;
      expect(b.far).toBe(true);
      const [f, j] = [spots.keys.get(F)!, spots.keys.get(J)!];
      expect(b.badge.x).toBeGreaterThan(f.x + 60);
      expect(b.badge.x).toBeLessThan(j.x - 60);
      expect(b.dots.map((p) => keyAt(p, spots))).toEqual([F, J]);
      for (const line of b.lines) for (const p of along(line)) for (const { id } of keys) expect(inside(p, spots.names.get(id)!)).toBe(false);
    });
    it(`cover no name with another one, however many there are (${view})`, () => {
      const joints = [...owners, joint(R, E), joint(J, K), joint(E, 7), joint(Z, 29), joint(SPACE, ENTER)];
      const on = place(view, joints);
      expect(on.size).toBe(joints.length);
      const boxes = joints.map((j) => ({ w: 30, h: 17, ...on.get(j.id)!.badge }));
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
    });
    it(`stay where they are when keys are chosen (${view})`, () => {
      const at = (down: number[]) => [...place(view, owners, down)].map(([id, b]) => [id, b.badge, b.far]);
      const rest = at([]);
      for (const down of [[F], [F, J], [A, S], [Q]]) expect(at(down)).toEqual(rest);
    });
  }
  // Every pair side by side on one hand
  const pairs = [0, 10, 20].flatMap((row) => [0, 1, 2, 3, 5, 6, 7, 8].map((col) => [row + col, row + col + 1]));
  it("leave the dots of a line to be seen, and its letters to be read, for every two neighbours", () => {
    for (const view of ["2D", "3D"] as const)
      for (const ids of pairs) {
        const j = joint(...ids);
        const spots = drawing(view, [j]);
        const { badge, dots, lines } = place(view, [j]).get(j.id)!;
        const name = { w: 30, h: 17, ...badge };
        for (const p of dots) expect(inside(p, { ...name, w: name.w + 2, h: name.h + 2 }), `${view}, ${j.id}`).toBe(false);
        // The name is on its line
        expect(along(lines[0]).some((p) => inside(p, { ...name, w: name.w + 4, h: name.h + 4 }))).toBe(true);
        for (const p of along(lines[0])) for (const n of letters(spots)) expect(inside(p, { ...n, w: n.w + 6, h: n.h + 6 }), `${view}, ${j.id}`).toBe(false);
      }
  });
  it("do not run side by side for rows one above the other", () => {
    for (const view of ["2D", "3D"] as const) {
      const on = place(view, owners);
      const [upper, lower] = [joint(Q, W), joint(A, S)].map((j) => along(on.get(j.id)!.lines[0]));
      expect(Math.min(...upper.flatMap((p) => lower.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))), view).toBeGreaterThan(12);
    }
  });
  const letters = (spots: Spots) => [...spots.names.values()].map((n) => ({ ...n, h: n.h * 0.7 }));
  it("cover no letter and leave every key a square of 24 px, on a small drawing too", () => {
    for (const view of ["2D", "3D", "small"] as const) {
      const spots = drawing(view, owners);
      const on = place(view, owners);
      const boxes = owners.map((j) => ({ w: 30, h: 17, ...on.get(j.id)!.badge }));
      expect(owners.map((j) => on.get(j.id)!.label)).toEqual([false, false, false, false]);
      for (const b of boxes) for (const n of letters(spots)) expect(apart(b, n)).toBe(true);
      for (const { id } of keys) {
        const [k, half] = [views[view](id), caps[view] / 2];
        const corners = Array.from({ length: caps[view] - TARGET + 1 }, (_, i) => i - half);
        const free = corners.some((dx) => corners.some((dy) => boxes.every((b) => apart(b, { x: k.x + dx + TARGET / 2, y: k.y + dy + TARGET / 2, w: TARGET, h: TARGET }))));
        expect(free, `${view}, key ${id}`).toBe(true);
      }
    }
  });
  it("are only written where the keys leave no room for a button", () => {
    const spots = drawing("tiny", owners);
    const on = place("tiny", owners);
    // Over the top row and between the hands there is room for one all the same
    expect(owners.map((j) => on.get(j.id)!.label)).toEqual([true, false, true, false]);
    for (const j of owners) for (const n of letters(spots)) expect(apart({ w: 30, h: 17, ...on.get(j.id)!.badge }, n)).toBe(true);
  });
  // One key of every row and column with one that has a long name (Major 6 of
  // the review of PR #26)
  it("go around what is printed on a key, however wide it is, for every key of a hand with Space or Enter", () => {
    for (const view of ["2D", "3D", "small", "tiny"] as const)
      for (const [far, thumb] of [...Array.from({ length: 15 }, (_, i) => [10 * Math.floor(i / 5) + (i % 5), SPACE]), ...Array.from({ length: 15 }, (_, i) => [10 * Math.floor(i / 5) + (i % 5) + 5, ENTER])]) {
        const j = joint(far, thumb);
        const spots = drawing(view, [j]);
        const wide = { ...spots.names.get(thumb)!, w: caps[view] * 0.66 };
        (spots.names as Map<number, Box>).set(thumb, wide);
        const { dots, lines, badge, label } = bridges([j], spots).get(j.id)!;
        expect(dots.map((p) => keyAt(p, spots)).sort(), `${view}, ${j.id}`).toEqual([...j.ids].sort());
        const over = (p: { x: number; y: number }, room: number) => letters(spots).some((n) => inside(p, { ...n, w: n.w + room, h: n.h + room }));
        expect(lines.some((line) => along(line).some((p) => over(p, 2))), `line, ${view}, ${j.id}`).toBe(false);
        expect(dots.some((p) => over(p, 4)), `dot, ${view}, ${j.id}`).toBe(false);
        expect(letters(spots).every((n) => apart({ w: 30, h: label ? SEEN : 17, ...badge }, n)), `name, ${view}, ${j.id}`).toBe(true);
      }
  });
  // Eight from one hand to the other, in a window that shows a part of the
  // drawing (Major 5 of the review of PR #26)
  const across = [[0, 9], [1, 8], [2, 7], [3, 6], [4, 5], [10, 19], [11, 18], [12, 17]].map((ids) => joint(...ids));
  it.each([4, 5, 6, 7, 8])("lie on no other name and no letter when %i of them lead to the other hand, however little is in view", (count) => {
    for (const view of ["2D", "3D", "small", "tiny"] as const)
      for (const pane of [{ from: 0, to: 1044 }, { from: 0, to: 390 }, { from: 250, to: 640 }, { from: 60, to: 380 }])
        for (const w of [30, 64]) {
          const joints = across.slice(0, count);
          const spots = { ...drawing(view, joints), pane };
          for (const j of joints) (spots.sizes as Map<string, Box>).set(j.id, { x: 0, y: 0, w, h: 24 });
          const on = bridges(joints, spots);
          const boxes = joints.map((j) => ({ w, h: on.get(j.id)!.label ? SEEN : 24, ...on.get(j.id)!.badge }));
          const at = `${view}, ${pane.from} to ${pane.to}, ${w} px`;
          boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(apart(a, b), at).toBe(true)));
          for (const b of boxes) {
            expect(letters(spots).every((n) => apart(b, n)), at).toBe(true);
            expect(b.x - w / 2, at).toBeGreaterThanOrEqual(pane.from);
            expect(b.x + w / 2, at).toBeLessThanOrEqual(pane.to);
          }
        }
  });
  it("are left out until the keys and the size of the name are known", () => {
    const joints = [joint(F, J)];
    const spots = drawing("2D", joints);
    expect(bridges(joints, { ...spots, sizes: new Map() }).size).toBe(0);
    expect(bridges(joints, { ...spots, keys: new Map() }).size).toBe(0);
  });
});

describe("what can be pressed of a key", () => {
  const wide = (runs: ReturnType<typeof shape>) => Math.max(...[...runs.values()].map(([from, to]) => to - from));
  it("is read from the outline the model gives, row by row", () => {
    // 30 rows of 40 px at a slant, one of them in two parts
    const rows = Array.from({ length: 30 }, (_, y) => (y === 3 ? "M1 3h4v1h-4ZM12 3h29v1h-29Z" : `M${y >> 1} ${y}h40v1h-40Z`));
    const runs = shape(`path("${rows.join("")}")`, 70, 30, 0);
    expect(runs.size).toBe(30);
    expect(runs.get(-15)).toEqual([-35, 5]);
    // The wider part of a row that is in two
    expect(runs.get(-12)).toEqual([-23, 6]);
    // As a browser writes it
    expect(shape('path("M 1 0 h 40 v 1 h -40 Z")', 70, 30, 0).get(-15)).toEqual([-34, 6]);
    const room = roomIn(runs);
    expect(room.map((r) => r.y)).toEqual([-15, -14, -13, -12, -11, -10, -9]);
    for (const r of room) expect(r.to - r.from).toBeGreaterThanOrEqual(TARGET);
  });
  it("is a turned rectangle, or the polygon a corner key is cut to, on the flat drawing", () => {
    expect(wide(shape("none", 36, 36, 0))).toBe(36);
    expect(wide(shape("none", 36, 36, 11))).toBeGreaterThan(36);
    expect(roomIn(shape("none", 36, 36, 11)).length).toBeLessThan(roomIn(shape("none", 36, 36, 0)).length);
    // The voice bar: narrow at the top
    const bar = shape("polygon(0px 45.48%, 25.66% 0px, 74.34% 0px, 100% 45.48%, 100% 100%, 0px 100%)", 66, 37, 0);
    const rows = [...bar.values()].map(([from, to]) => to - from);
    expect(rows[0]).toBeLessThan(36);
    expect(rows.at(-1)).toBeCloseTo(66);
    expect(roomIn(shape("none", 20, 36, 0))).toEqual([]);
  });
});
