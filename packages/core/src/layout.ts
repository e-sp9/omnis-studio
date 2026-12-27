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
export const dial = {
  u: -6.2,
  v: -11,
  diameter: 30.4,
  width: 8.4,
  axisDepth: 6.8,
  frameHeight: 3.4,
};
export const ball = { x: 76.5, y: -18, z: 43.5, diameter: 55 };
// params.py: stagger offsets the home row. The pitch deltas apply
// symmetrically to the front and rear rows, never to the home position.
const stagger = [-12.6, -8, 0, -3.1, -3.75];
const rowPitch = [16.8, 17, 17, 16.85, 16.85];
const columnOffset = [0, 0, 0, 0, -0.15];
const extras = [
  // name, u, v, cap rotation, width in mm, switch turn. Astra-D
  // uses custom widths for all three upright corner caps.
  ["click1", 12.55, 2.15, 0, 21, 90],
  ["click2", 12.55, -16.05, 0, 21, 270],
  ["voice", 1.12, 20.45, 0, 32.2, 90],
  ["thumb2", 43.3, -24.5, -5.5, 16.5],
  ["space", 64, -25.5, -11, 20.66],
  ["thumb3", 24.3, -26.5, 0, 16.5],
  ["thumb3", 24.3, -26.5, 0, 16.5],
  ["thumb2", 43.3, -24.5, -5.5, 16.5],
  ["enter", 64, -25.5, -11, 20.66],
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
  const [name, u, v, rotation, width, turn = 0] = alpha
    ? ([
        `c${col}r${row}`,
        17 * col + columnOffset[col],
        17 + stagger[col] + rowPitch[col] * (row - 1),
        0,
        16.5,
      ] as const)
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
    units: name === "space" || name === "enter" ? 1.25 : (width + 0.5) / 17,
    width,
    depth: 16.5,
    turn,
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
    ? { ...projectCorner(k), angle: k.rotation }
    : {
        x: right ? 304 - k.u : 12 + k.u,
        y: 47 - k.v,
        angle: right ? k.rotation : -k.rotation,
      };
}
