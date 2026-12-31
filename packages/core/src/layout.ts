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
  // Width in key units, to the quarter: caps are cut a little under 17 mm
  units: number;
  width: number;
  depth: number;
  rotation: number;
  turn: number;
}
export const dial = {
  u: 0,
  v: -11,
  diameter: 30.4,
  width: 8.4,
  axisDepth: 6.8,
  frameHeight: 1.6,
};
export const ball = { x: 76.5, y: -18, z: 43.5, diameter: 55 };
// params.py: stagger offsets the home row. The pitch deltas apply
// symmetrically to the front and rear rows, never to the home position.
const stagger = [-12.6, -8, 0, -3.1, -3.75];
const rowPitch = [16.8, 17, 17, 16.85, 16.85];
const columnOffset = [0, 0, 0, 0, -0.15];
// Array indices are stable settings IDs. Matrix positions can move independently.
const extras = [
  // name, side, row, col, u, v, rotation, unfolded width, depth, switch turn
  ["click1", "L", 3, 0, 16.06, 4.08, 0, 16.5, 16.5, 90],
  ["click2", "L", 3, 1, 16.06, -14.08, 0, 16.5, 16.5, 270],
  ["voice", "L", 3, 2, 0, 22.26, 0, 29.25, 16.5, 90],
  ["thumb2", "L", 3, 3, 43.3, -24.5, -5.5, 16.5],
  ["space", "L", 3, 4, 64, -25.5, -11, 20.66],
  ["thumb3", "L", 0, 5, 24.3, -26.5, 0, 16.5],
  ["thumb3", "R", 3, 2, 24.3, -26.5, 0, 16.5],
  ["thumb2", "R", 3, 3, 43.3, -24.5, -5.5, 16.5],
  ["enter", "R", 3, 4, 64, -25.5, -11, 20.66],
  ["macro", "L", 3, 5, -17.18, -5, 90, 16.5, 34.66],
] as const;
export const keys = Array.from({ length: 30 + extras.length }, (_, id): Key => {
  if (id >= 30) {
    const [name, side, row, col, u, v, rotation, width, depth = 16.5, turn = 0] = extras[id - 30];
    return {
      id, side, row, col, name, u, v, rotation, width, depth, turn,
      plane: side === "L" && row === 3 && (col < 3 || col === 5) ? "corner" : "main",
      units: Math.round((4 * (width + 0.5)) / 17) / 4,
    };
  }
  const right = id % 10 >= 5;
  const row = 2 - Math.floor(id / 10);
  const col = right ? 9 - (id % 10) : id % 10;
  return {
    id,
    side: right ? "R" : "L",
    plane: "main",
    row,
    col,
    name: `c${col}r${row}`,
    u: 17 * col + columnOffset[col],
    v: 17 + stagger[col] + rowPitch[col] * (row - 1),
    rotation: 0,
    units: 1,
    width: 16.5,
    depth: 16.5,
    turn: 0,
  };
});

// keycaps.macro_outline is offset from the switch along local -Y.
// After the 90° turn the cap centre is 0.76 mm closer to the drum.
export const macroOffset = 0.76;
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
  if (k.plane === "corner") {
    const { x, y } = projectCorner(k);
    return { x: k.name === "macro" ? x - macroOffset : x, y, angle: 0 };
  }
  return {
    x: right ? 304 - k.u : 12 + k.u,
    y: 47 - k.v,
    angle: right ? k.rotation : -k.rotation,
  };
}
