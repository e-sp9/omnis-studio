import { ballOnDrawing, dial, keys, layerActions, project, projectCorner, type Key, type Settings } from "@omnis/core";
import { Reticle } from "./Reticle";
import { bindingText, legend, short } from "./labels";

export type Selection = number | "dial" | "ball";
export type CaseColor = "offwhite" | "charcoal";

// Where the parts sit on the unfolded drawing (mm, same frame as `project`)
export const dialAt = {
  ...projectCorner(dial),
  width: dial.width,
  // Length of the rim exposed above the corner frame.
  height: 2 * Math.sqrt((dial.diameter / 2) ** 2 - (dial.axisDepth + dial.frameHeight) ** 2),
};
export const ballAt = ballOnDrawing;

// control_frame.control_frame: the same aperture and lap as the ball bezel.
export const cornerPath = "M119.58 21.32H134.42L157.41 43.85V75.27L146.4 86.28H107.6L96.59 75.27V43.85Z";
// keycaps.voice_outline(0): each 45° shoulder removes 7.505 mm on both axes.
export const voiceClip = "polygon(0 45.48%, 25.66% 0, 74.34% 0, 100% 45.48%, 100% 100%, 0 100%)";
// In the unfolded view the two 6.20 mm cuts face the trackball.
const macroClip = "polygon(0 0, 62.42% 0, 100% 17.89%, 100% 82.11%, 62.42% 100%, 0 100%)";
const clickClip = "polygon(6.21% 0, 93.79% 0, 100% 6.21%, 100% 93.79%, 93.79% 100%, 6.21% 100%, 0 93.79%, 0 6.21%)";
export const cornerClip = (k: Key) => k.name === "voice" ? voiceClip : k.name === "macro" ? macroClip : clickClip;

const byColumn = (side: Key["side"]) => keys.filter((k) => k.side === side).sort((a, b) => project(a).x - project(b).x);
const leftKeys = byColumn("L"),
  rightKeys = byColumn("R");

// Focus order: dial, left keys, trackball, right keys
const order: Selection[] = ["dial", ...leftKeys.map((k) => k.id), "ball", ...rightKeys.map((k) => k.id)];
const centre = (id: Selection) =>
  id === "dial" ? dialAt : id === "ball" ? ballAt : project(keys[id]);

// Use the unfolded faces even during camera transitions.
export function neighbour(from: Selection, key: string): Selection | null {
  if (from === "ball" && key === "ArrowLeft") return 39;
  // Preserve the return path from the voice bar to the drum under it.
  if (from === 32 && key === "ArrowDown") return "dial";
  const a = centre(from);
  const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[key];
  if (!dir) return null;
  let best: Selection | null = null,
    score = Infinity;
  for (const id of order) {
    if (id === from) continue;
    const b = centre(id),
      dx = b.x - a.x,
      dy = b.y - a.y;
    const along = dx * dir[0] + dy * dir[1],
      across = Math.abs(dx * dir[1] - dy * dir[0]);
    if (along <= Math.max(1, across / 2)) continue;
    const s = Math.hypot(along, across) + across * 1.5;
    if (s < score) [best, score] = [id, s];
  }
  return best;
}

type Props = {
  settings: Settings;
  layer: number;
  caseColor: CaseColor;
  // Keys that are down now, and keys held for this layer to be open
  down?: readonly number[];
  held?: readonly number[];
  // The light under Space (left hand) and Enter (right hand)
  low?: { left: boolean; right: boolean };
};

// Rough width of a legend, in ems
const ems = (text: string) => [...text].reduce((sum, c) => sum + (c > "\u2e7f" || "⌘⇧⌥⌃⌫↵".includes(c) ? 1 : 0.6), 0);

// Small print stays large enough to read, and ends in … when it is too long
const SMALL = { most: 3.4, least: 3.13 };
function cut(text: string, room: number) {
  if (ems(text) <= room) return text;
  const c = [...text];
  while (c.length && ems(c.join("") + "…") > room) c.pop();
  return c.join("") + "…";
}

// What else a key does, in small print under its name
function extra(b: Settings["layers"][number][number], mode: Settings["mode"]) {
  const name = (a: string) => (layerActions.includes(a as "Nav") ? legend(a, mode) : short(a, mode));
  return [
    b.tap !== "None" && b.hold !== "None" && name(b.hold),
    b.double && b.double !== "None" && `2回 ${name(b.double)}`,
    b.again && b.again !== "None" && `2回長 ${name(b.again)}`,
  ].filter((t) => typeof t === "string");
}

// The keyboard laid flat, with everything a layer does printed on it: the
// desktop HUD, and its preview in the Web Studio's tester
export function Board({ settings: s, layer, caseColor, down = [], held = [], low }: Props) {
  function cap(k: Key) {
    const { x, y, angle } = project(k);
    const b = s.layers[layer][k.id];
    const corner = k.plane === "corner";
    // Neighbours touch at 17 mm; a gap is drawn between them
    const w = corner ? k.width : k.width - 1,
      h = corner ? k.depth : k.depth - 1;
    const clip = corner ? cornerClip(k) + " fill-box" : undefined;
    const main = b.tap === "None" ? b.hold : b.tap;
    const name = main !== "None" ? short(main, s.mode) : k.name === "macro" ? "Macro" : "";
    // Two lines fit under the name; a macro bar has room for three
    const all = extra(b, s.mode);
    const small = (all.length > 2 && h < 20 ? [all[0], all[1] + "…"] : all).map((t) => cut(t, (w - 1) / SMALL.least));
    const size = Math.min([...name].length === 1 && small.length < 2 ? 6.4 : 4.6, (w - 3) / Math.max(ems(name), 1));
    // The name and the lines under it, together in the middle of the key
    const line = 4;
    const top = -0.4 - (size + small.length * line) / 2;
    // The light sits under Space and Enter
    const light = k.id === 34 ? low?.left : k.id === 38 ? low?.right : undefined;
    return (
      <g
        key={k.id}
        className={["key", down.includes(k.id) && "is-down", held.includes(k.id) && "is-held"].filter(Boolean).join(" ")}
        data-key={k.id}
        data-label={bindingText(b, s.mode)}
        transform={`translate(${x} ${y}) rotate(${angle})`}
      >
        {light !== undefined && <rect className={`lamp${light ? " is-low" : ""}`} x={-w / 2 - 1.1} y={-h / 2 - 1.1} width={w + 2.2} height={h + 2.2} rx="2.4" />}
        <rect className="rim" clipPath={clip} x={-w / 2} y={-h / 2} width={w} height={h} rx={corner ? 0 : 1.5} />
        <rect className="face" clipPath={clip} x={-w / 2 + 0.3} y={-h / 2 + 0.3} width={w - 0.6} height={h - 1.3} rx={corner ? 0 : 1.3} />
        <g transform={angle ? `rotate(${-angle})` : undefined}>
          {name && (
            <text className="t" fontSize={size.toFixed(2)} y={(top + size * 0.86).toFixed(2)}>
              {name}
            </text>
          )}
          {small.map((t, i) => (
            <text key={t} className="h" fontSize={Math.min(SMALL.most, (w - 1) / ems(t)).toFixed(2)} y={(top + size + line * (i + 0.85)).toFixed(2)}>
              {t}
            </text>
          ))}
        </g>
        {(k.id === 13 || k.id === 16) && !small.length && <path className="bump" data-homing="" d="M-1.5 5.3h3" />}
      </g>
    );
  }
  return (
    <svg className={`board case-${caseColor}`} viewBox="2.5 3.5 311 84" role="img" aria-label={`Omnis の 40 キー、ドラム、トラックボールを面ごとに広げた図。レイヤー 0${layer + 1}`}>
      <g data-side="L">
        <path className="frame" d={cornerPath} />
        <g data-dial="" transform={`translate(${dialAt.x} ${dialAt.y})`}>
          <rect className="dial-rim" x={-dialAt.width / 2} y={-dialAt.height / 2} width={dialAt.width} height={dialAt.height} rx="1.5" />
          <rect className="dial-body" x={-dialAt.width / 2 + 0.3} y={-dialAt.height / 2 + 0.3} width={dialAt.width - 0.6} height={dialAt.height - 1.3} rx="1.3" />
          <path className="dial-ribs" d={`M0 ${-dialAt.height / 2 + 1.8}V${dialAt.height / 2 - 2.4}`} />
        </g>
        {leftKeys.map(cap)}
      </g>
      <g data-side="R">
        <g data-ball="" transform={`translate(${ballAt.x} ${ballAt.y})`}>
          <circle className="ball-rim" r={ballAt.r} />
          <circle className="ball-body" r={ballAt.r - 0.5} cy="-0.3" />
          <g className="reticle" transform="scale(0.265)">
            <Reticle pointer={s.pointer} />
          </g>
        </g>
        {rightKeys.map(cap)}
      </g>
    </svg>
  );
}
