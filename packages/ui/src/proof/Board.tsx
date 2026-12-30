import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import {
  ballOnDrawing,
  dial,
  keys,
  project,
  projectCorner,
  rotation,
  type Key,
  type Settings,
} from "@omnis/core";
import { bindingText, describe, legend, where } from "./labels";

export type Selection = number | "dial" | "ball";
export type CaseColor = "offwhite" | "charcoal";
// Firmware progress as the board shows it: keys fill from the left
export type BoardFirmware = {
  stage: "idle" | "left" | "right" | "done";
  progress: number;
  version: string;
  target: string;
  usb: boolean;
};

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

// Smallest text the drawing aims for, in CSS px (the PROOF prototype at its
// smallest). When the drawing is scaled down, hold legends and notes grow
// in drawing units up to a limit that still fits the keycap.
const HOLD_PX = 9.6,
  NOTE_PX = 9.2,
  HOLD_MAX = 4.2,
  NOTE_MAX = 4.2;

const leftKeys = keys.filter((k) => k.side === "L").sort((a, b) => project(a).x - project(b).x);
const rightKeys = keys.filter((k) => k.side === "R").sort((a, b) => project(a).x - project(b).x);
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

const marks = (a: number, b: number, n = 3) => (
  <path
    className="marks"
    d={`M${-a} ${-b + n}V${-b}H${-a + n}M${a - n} ${-b}H${a}V${-b + n}M${a} ${b - n}V${b}H${a - n}M${-a + n} ${b}H${-a}V${b - n}`}
  />
);

type Props = {
  settings: Settings;
  // What the keyboard holds; keys that differ get a corner mark
  device?: Settings;
  layer: number;
  caseColor: CaseColor;
  selected?: Selection | null;
  onSelect?: (id: Selection) => void;
  firmware?: BoardFirmware | null;
  // Status light: pulse once on both sides, or blink for a low battery
  lamp?: { pulse?: boolean; lowLeft?: boolean; lowRight?: boolean; still?: boolean };
  // Keys held to show this layer, and keys that click after the ball moves
  held?: readonly number[];
  auto?: readonly number[];
  // A key just picked by pressing it on the keyboard in use
  flash?: number | null;
  // Keys that are down now
  down?: readonly number[];
};

export function Board({
  settings: s,
  device,
  layer,
  caseColor,
  selected = null,
  onSelect,
  firmware: fw = null,
  lamp = {},
  held = [],
  auto = [],
  flash = null,
  down = [],
}: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const refs = useRef(new Map<Selection, SVGGElement>());
  const [focus, setFocus] = useState<Selection | null>(null);
  // CSS px per drawing unit, measured before paint (and again on resize),
  // so switching to the taller firmware drawing never shows stale sizes
  const svg = useRef<SVGSVGElement>(null);
  const [ppm, setPpm] = useState(0);
  const vb = fw ? [320, 107] : [320, 100];
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setPpm(Math.min(r.width / vb[0], r.height / vb[1]));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [vb[0], vb[1]]);
  const holdMax = ppm ? Math.min(HOLD_MAX, Math.max(3.5, HOLD_PX / ppm)) : 3.5;
  const noteSize = ppm ? Math.min(NOTE_MAX, Math.max(3.5, NOTE_PX / ppm)) : 3.5;
  const L = fw ? 0 : layer;
  const live = !fw && !!onSelect;
  const tabbable = selected ?? focus ?? order[0];

  const doneOf = (side: "L" | "R") => {
    if (!fw) return 0;
    const n = side === "L" ? leftKeys.length : rightKeys.length;
    if (side === "L")
      return fw.stage === "left" ? Math.floor((n * fw.progress) / 100) : fw.stage === "right" || fw.stage === "done" ? n : 0;
    return fw.stage === "right" ? Math.floor((n * fw.progress) / 100) : fw.stage === "done" ? n : 0;
  };
  const doneL = doneOf("L"),
    doneR = doneOf("R");

  function interactive(id: Selection, label: string) {
    if (!live) return {};
    return {
      role: "button",
      tabIndex: id === tabbable ? 0 : -1,
      "aria-pressed": selected === id,
      "aria-label": label,
      "data-part": String(id),
      ref: (el: SVGGElement | null) => {
        if (el) refs.current.set(id, el);
        else refs.current.delete(id);
      },
      onClick: () => onSelect!(id),
      onFocus: () => setFocus(id),
    };
  }

  function onKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (!live || e.altKey || e.ctrlKey || e.metaKey) return;
    const from = focus ?? tabbable;
    let to: Selection | null = null;
    if (e.key === "Home") to = order[0];
    else if (e.key === "End") to = order[order.length - 1];
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect!(from);
      return;
    } else to = neighbour(from, e.key);
    if (to === null) return;
    e.preventDefault();
    setFocus(to);
    refs.current.get(to)?.focus();
  }

  function keyCap(k: Key, i: number, done: number): ReactElement {
    const { x, y, angle } = project(k);
    const b = s.layers[L][k.id],
      d = (device ?? s).layers[L][k.id];
    const w = k.width,
      h = k.depth;
    const sel = live && selected === k.id;
    const changed = !fw && (b.tap !== d.tap || b.hold !== d.hold || b.double !== d.double || b.again !== d.again);
    const macro = k.name === "macro";
    const tap = fw ? "" : macro && b.tap === "None" && b.hold === "None" ? "Macro" : legend(b.tap, s.mode);
    const hold = fw || b.hold === "None" ? "" : legend(b.hold, s.mode);
    const clipPath = k.plane === "corner" ? cornerClip(k) + " fill-box" : undefined;
    const markRight = k.name === "voice" ? 7.12 : macro ? w / 2 - 6.2 : w / 2 - 0.55;
    const ts = Math.min(tap.length === 1 ? 6.4 : 4.3, (w - 2.6) / (0.56 * Math.max(tap.length, 1)));
    const hs = Math.min(holdMax, (w - 2) / (0.56 * Math.max(hold.length, 1)));
    const hy = macro ? 6 : h / 2 - 2.45,
      ty = (hold ? -h * 0.14 : 0.2) + ts * 0.34;
    const isNew = !!fw && i < done;
    const lampKey = k.id === 34 || k.id === 38;
    const low = (k.id === 34 && lamp.lowLeft) || (k.id === 38 && lamp.lowRight);
    // Starts with what is printed on the cap, so speech input can use it
    const shown = [tap, hold].filter(Boolean).join(" ");
    const label = `${shown ? shown + "。" : ""}${where(k)}。短く押す: ${describe(b.tap, s.mode)}。押し続ける: ${describe(b.hold, s.mode)}${changed ? "。未書き込みの変更あり" : ""}`;
    const cls = ["key", sel && "is-sel", changed && "is-changed", isNew && "is-new", flash === k.id && "is-flash", down.includes(k.id) && "is-down"]
      .filter(Boolean)
      .join(" ");
    return (
      <g
        key={k.id}
        className={cls}
        data-key={k.id}
        data-label={bindingText(b, s.mode)}
        transform={`translate(${x} ${y}) rotate(${angle})`}
        {...interactive(k.id, label)}
      >
        {lampKey && (
          <ellipse
            className={["lamp", low && "is-low", lamp.still && (lamp.pulse || low) && "is-on"].filter(Boolean).join(" ")}
            data-lamp=""
            rx={w / 2 + 6}
            ry={h / 2 + 6}
            fill={`url(#${uid}lamp)`}
          />
        )}
        <rect className="rim" clipPath={clipPath} x={-w / 2} y={-h / 2} width={w} height={h} />
        <rect className="face" clipPath={clipPath} x={-w / 2 + 0.55} y={-h / 2 + 0.45} width={w - 1.1} height={h - 1.7} />
        {held.includes(k.id) && <rect className="heldbar" x={-w / 2} y={-h / 2 - 2.4} width={w} height={1.3} />}
        {auto.includes(k.id) && <rect className="auto" x={-w / 2 - 1.3} y={-h / 2 - 1.3} width={w + 2.6} height={h + 2.6} />}
        {tap && (
          <text className="t" fontSize={ts.toFixed(2)} y={ty.toFixed(2)}>
            {tap}
          </text>
        )}
        {hold ? (
          <>
            {/* Not drawn; separates the two legends in the element's text */}
            {" "}
            <path className="hl" d={`M${-w / 2 + 1.6} ${(hy - 3.6).toFixed(2)}H${w / 2 - 1.6}`} />
            <text className="h" fontSize={hs.toFixed(2)} y={hy.toFixed(2)}>
              {hold}
            </text>
          </>
        ) : (
          (k.id === 13 || k.id === 16) && <path className="bump" data-homing="" d="M-1.6 6h3.2" />
        )}
        {changed && <path className="pm" d={`M${markRight - 4.65} ${-h / 2 + 0.45}H${markRight}V${-h / 2 + 5.1}Z`} />}
        {sel && marks(w / 2 + 1.6, h / 2 + 1.6)}
      </g>
    );
  }

  // Rolled to the right, which the sensor sees along its other axis
  const [dx, dy] = rotation(s.pointer)(0, 100);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const dsel = live && selected === "dial",
    bsel = live && selected === "ball";
  const lv = doneL === leftKeys.length ? fw?.target : fw?.version,
    rv = doneR === rightKeys.length ? fw?.target : fw?.version;

  return (
    <svg
      ref={svg}
      style={{ ["--note" as string]: `${noteSize.toFixed(2)}px` }}
      className={["board", `case-${caseColor}`, fw && "is-fw", lamp.pulse && !lamp.still && "lamp-both"].filter(Boolean).join(" ")}
      viewBox={fw ? "-2 -8 320 107" : "-2 -1 320 100"}
      role="group"
      aria-label={live ? "Omnis の 40 キーを面ごとに広げた図。矢印キーで移動し、Enter で選びます" : "Omnis の 40 キーを面ごとに広げた図"}
      onKeyDown={onKeyDown}
    >
      <defs>
        <radialGradient id={`${uid}lamp`}>
          <stop offset=".35" stopColor="#ffc27a" stopOpacity=".95" />
          <stop offset=".7" stopColor="#ffc27a" stopOpacity=".45" />
          <stop offset="1" stopColor="#ffc27a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}sphere`} cx=".36" cy=".3" r=".75">
          <stop stopColor="#f4f4f4" />
          <stop offset=".55" stopColor="#b3b3b3" />
          <stop offset="1" stopColor="#6c6c6c" />
        </radialGradient>
      </defs>
      <g data-side="L">
        <g className="case">
          <path d="M1 17L36 1H91V88H20L1 70Z" />
          <path d={cornerPath} />
        </g>
        <path className="fold" d="M91 44H96.59M91 74H96.59" />
        <g
          className="part"
          data-dial=""
          transform={`translate(${dialAt.x} ${dialAt.y})`}
          {...interactive("dial", "スクロールドラム。回したときの動きを変える")}
        >
          <rect className="dial-body" x={-dialAt.width / 2} y={-dialAt.height / 2}
            width={dialAt.width} height={dialAt.height} rx="1" />
          <path className="dial-knurl" d="M0 -11V11" />
          <rect className="ring" x="-5.6" y="-14" width="11.2" height="28" />
          {dsel && marks(5.8, 14)}
        </g>
        {leftKeys.map((k, i) => keyCap(k, i, doneL))}
      </g>
      <g data-side="R">
        <g className="case">
          <circle cx={ballAt.x} cy={ballAt.y} r="31.5" />
          <path transform="translate(316) scale(-1 1)" d="M1 17L36 1H91V88H20L1 70Z" />
        </g>
        <path className="fold" d="M221.5 52H225" />
        <g
          className="part"
          data-ball=""
          transform={`translate(${ballAt.x} ${ballAt.y})`}
          {...interactive("ball", "トラックボール。向き、速さ、自動クリックを変える")}
        >
          <circle className="ball-cup" r="29" />
          <circle r={ballAt.r} fill={`url(#${uid}sphere)`} />
          {!fw && (
            <g transform={`rotate(${deg.toFixed(1)})`}>
              <path className="ball-arrow" d="M-8 0H8M4 -4l4 4-4 4" />
            </g>
          )}
          <rect className="ring" x="-33" y="-33" width="66" height="66" />
          {bsel && marks(33.5, 33.5, 4)}
        </g>
        {rightKeys.map((k, i) => keyCap(k, i, doneR))}
      </g>
      {fw ? (
        <>
          <text className="note" x="1" y="96.5">
            左手 {lv}
            {fw.stage === "left" ? `　書き込み中 ${fw.progress}%` : ""}
          </text>
          <text className="note" x="315" y="96.5" textAnchor="end">
            {fw.stage === "right" ? `受信中 ${fw.progress}%　` : ""}右手 {rv}
          </text>
          <path className={`cable${fw.usb ? "" : " off"}`} d="M46 1V-3.4" />
          <rect className="plug" x="43.6" y="-6.4" width="4.8" height="3.2" />
          <text className="note" x="51" y="-3.2">
            USB-C{fw.usb ? "" : "（未接続）"}
          </text>
          <g className={`waves${fw.stage === "right" ? " on" : fw.stage === "done" ? " done" : ""}`}>
            <path className="wave" d="M157 5q3 3.5 0 7" />
            <path className="wave" d="M160.5 3q5 5.5 0 11" />
            <path className="wave" d="M164 1q7 7.5 0 15" />
          </g>
          <text className="note" x="150" y="9.8" textAnchor="end">
            無線
          </text>
        </>
      ) : (
        <>
          <text className="note" x="1" y="96.5">
            左手 {leftKeys.length} キー
          </text>
          <text className="note" x="127" y="96.5" textAnchor="middle">
            コーナー面
          </text>
          <text className="note" x={ballAt.x} y="96.5" textAnchor="middle">
            Ø55 mm
          </text>
          <text className="note" x="315" y="96.5" textAnchor="end">
            右手 {rightKeys.length} キー
          </text>
        </>
      )}
    </svg>
  );
}
