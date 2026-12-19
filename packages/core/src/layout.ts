// Coordinates in mm. Each plane has its own origin, +u towards the split
// on the main planes, +v towards the back. IDs follow pins::position.
export interface Key {
  id: number;
  side: "L" | "R";
  plane: "main" | "corner";
  name: string;
  row: number;
  col: number;
  u: number;
  v: number;
  units: number;
  width: number;
  depth: number;
  rotation: number;
  turn: number;
}
export const dial = { u: 2.5, v: 22.5, diameter: 20.4 };
export const ball = { x: 76.5, y: -18, z: 43.5, diameter: 55 };
const stagger = [-14, -8, 0, -1.5, -0.5];
const extras = [
  ["click1", 7, 1.5, 180, 1.75],
  ["click2", 7, -16.4, 180, 1.75],
  ["voice", -16, 1.5, 180, 1],
  ["thumb2", 43.3, -24.5, -5.5, 1],
  ["space", 64, -25.5, -11, 1.25],
  ["thumb3", 24.3, -26.5, 0, 1],
  ["thumb3", 24.3, -26.5, 0, 1],
  ["thumb2", 43.3, -24.5, -5.5, 1],
  ["enter", 64, -25.5, -11, 1.25],
] as const;
export const keys = Array.from({ length: 39 }, (_, id): Key => {
  const alpha = id < 30;
  const right = alpha ? id % 10 >= 5 : id >= 36;
  const row = alpha ? 2 - Math.floor(id / 10) : 3;
  const col = alpha
    ? right
      ? 9 - (id % 10)
      : id % 10
    : id - (right ? 34 : 30);
  const [name, u, v, rotation, units] = alpha
    ? ([`c${col}r${row}`, 17 * col, stagger[col] + 17 * row, 0, 1] as const)
    : extras[id - 30];
  return {
    id,
    side: right ? "R" : "L",
    plane: id >= 30 && id <= 32 ? "corner" : "main",
    row,
    col,
    name,
    u,
    v,
    rotation,
    units,
    width: name === "voice" ? 14 : 17 * units - 0.5,
    depth: name === "voice" ? 14 : 16.5,
    turn: name.startsWith("click") ? -90 : 0,
  };
});
// The cup's positive u axis points left when viewed from outside.
export function projectCorner(k: Pick<Key, "u" | "v">) {
  return { x: 127 - k.u, y: 56 - k.v };
}

// Where the trackball sits on the unfolded drawing: between the corner face
// and the right-hand key plane. The drawing is not to scale across faces, so
// this is a drawing position, not the ball's place in the case (`ball`).
export const ballOnDrawing = { x: 190, y: 52, r: ball.diameter / 2 } as const;

// Unfold the corner faces between the two key planes for inspection.
export function project(k: Key) {
  const right = k.side === "R";
  return k.plane === "corner"
    ? { ...projectCorner(k), angle: 180 - k.rotation }
    : {
        x: right ? 304 - k.u : 12 + k.u,
        y: 47 - k.v,
        angle: right ? k.rotation : -k.rotation,
      };
}
