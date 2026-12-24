import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ballOnDrawing, keys, pending, project } from "@omnis/core";
import { ballAngle, dialAt, legend, where } from "@omnis/ui/proof";
import { detail, overview, profile, type Pose } from "../model/camera";
import type { Params, Target } from "../model/renderer";
import type { Studio } from "./useStudio";
import { Icon } from "./Marks";
type Camera = "top" | "profile" | "flat";
const targets: Target[] = [...keys.map((k) => k.id), "dial", "ball"];
const compact: Record<string, string> = {
  Profile: "Prof",
  Numbers: "Num",
  Symbols: "Sym",
  Nav: "Nav",
  Left: "L",
  Right: "R",
  Middle: "M",
  Toggle: "Mic",
  Windows: "Win",
  None: "–",
  Bksp: "⌫",
  Enter: "↵",
  Shift: "⇧",
  Alt: "⌥",
  Primary: "⌘",
  GUI: "⌘",
  Space: "Space",
  "Ctrl+Option": "⌃⌥",
  "Ctrl+Shift": "⌃⇧",
  "Ctrl+Option+Space": "⌃⌥␣",
  "Ctrl+Shift+Space": "⌃⇧␣",
};
export function short(action: string, mode: "Mac" | "Windows") {
  if (mode === "Windows" && ["Alt", "Primary", "GUI"].includes(action)) return legend(action, mode);
  return compact[action] ?? legend(action, mode);
}
function Axis({ st }: { st: Studio }) {
  const p = st.s.draft.pointer,
    angle = ballAngle(p),
    dial = st.ui.sel === "dial";
  const length = 46 + Math.round(p.gain / 120);
  const horizontal = p.invert_x ? -1 : 1,
    vertical = p.invert_y ? -1 : 1;
  return (
    <svg
      className="axis"
      viewBox="-100 -100 200 200"
      aria-hidden="true"
      fill="none"
      stroke="white"
      strokeWidth="1"
    >
      {dial ? (
        <g strokeWidth="3">
          <path d="M-55 -32Q0 -59 55 -32l-9 -16M55 -32l-18 3M55 32Q0 59 -55 32l9 16M-55 32l18 -3" />
        </g>
      ) : (
        <>
          {Array.from({ length: 72 }, (_, i) => (
            <path
              key={i}
              d={i % 3 ? "M0 -87v3" : "M0 -87v7"}
              strokeOpacity={i % 3 ? 0.5 : 0.95}
              transform={`rotate(${i * 5})`}
            />
          ))}
          <path d="M-77 0H77M0 -77V77" strokeDasharray="2 4" strokeOpacity=".55" />
          <g transform={`rotate(${angle}) scale(${horizontal} ${vertical})`}>
            <path
              d={`M-66 0H${length}l-6 -4M${length} 0l-6 4M0 66V${-length}l-4 6M0 ${-length}l4 6`}
              strokeWidth="1.6"
            />
            <circle r="4.2" fill="#fa2c33" stroke="none" />
            {[
              [length + 10, 0],
              [0, -length - 10],
            ].map(([x, y], i) => (
              <text
                key={i}
                transform={`translate(${x} ${y}) scale(${horizontal} ${vertical}) rotate(${-angle})`}
                y="3.4"
                textAnchor="middle"
                stroke="none"
                fill="white"
                fontSize="10"
                fontWeight="550"
              >
                {p.swap !== !!i ? "Y" : "X"}
              </text>
            ))}
          </g>
        </>
      )}
    </svg>
  );
}
function centre(target: Target) {
  return typeof target === "number" ? project(keys[target]) : target === "ball" ? ballOnDrawing : dialAt;
}
function flatStyle(target: Target) {
  const key = typeof target === "number" ? keys[target] : null;
  const { x, y } = centre(target);
  const size = target === "ball" ? 51 : 18;
  return {
    transform: "translate(-50%, -50%)",
    clipPath: "none",
    left: (x / 316) * 100 + "%",
    top: (y / 101) * 100 + "%",
    width: ((key ? key.width - 1 : size) / 316) * 100 + "%",
    height: ((key ? key.depth - 1 : size) / 101) * 100 + "%",
  };
}
function navigate(
  e: KeyboardEvent<HTMLButtonElement>,
  from: Target,
  inspect: boolean,
  select: (id: Target) => void,
) {
  const dir = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].indexOf(e.key);
  if (dir < 0) return;
  e.preventDefault();
  const offset = dir % 2 ? 1 : -1;
  // Detail and profile hide the other controls. Use the unfolded layout
  // for the whole move, never a mix of projected and hidden DOM bounds.
  const root = e.currentTarget.parentElement!;
  function point(id: Target) {
    if (inspect) return centre(id);
    const b = root.querySelector<HTMLElement>(`[data-part="${id}"]`)!.getBoundingClientRect();
    return b.width && b.height ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null;
  }
  const a = point(from);
  if (!a) return;
  let best = Infinity,
    nearest: Target | null = null;
  for (const id of targets) {
    const b = point(id);
    if (!b || id === from) continue;
    const along = (dir < 2 ? b.x - a.x : b.y - a.y) * offset;
    const across = Math.abs(dir < 2 ? b.y - a.y : b.x - a.x);
    const score = Math.hypot(along, across) + across * 1.5;
    if (along > (inspect ? 1 : 4) && score < best) [best, nearest] = [score, id];
  }
  if (nearest !== null) select(nearest);
}
export function Stage({ st }: { st: Studio }) {
  const { ui, s, act, snap, reduce } = st;
  const fw = ui.view === "firmware",
    sel = fw ? null : ui.sel;
  const active =
    snap.update.stage === "right" || snap.update.stage === "leftVerified"
      ? "right"
      : snap.update.stage === "left"
        ? "left"
        : null;
  const [camera, setCamera] = useState<Camera>("top");
  const [failed, setFailed] = useState(false),
    [ready, setReady] = useState(false);
  const [hover, setHover] = useState<Target | null>(null);
  const [angle, setAngle] = useState<Pose | null>(null);
  const area = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<Awaited<ReturnType<typeof import("../model/renderer").renderer>> | null>(null);
  const current = useRef<Pose>(fw ? profile : overview),
    pressed = useRef(0);
  const drag = useRef<{ x: number; y: number; base: Pose; moved: boolean } | null>(null);
  const flat = !ready || failed || (!fw && camera === "flat") || reduce;
  const focused = sel === "dial" || sel === "ball";
  const requested = fw
    ? profile
    : (angle ?? (camera === "profile" ? profile : focused ? detail(sel === "ball") : overview));
  const target = useRef<Params>({
    pose: requested,
    white: false,
    selected: null,
    lit: false,
    press: 0,
    active: null,
    hover: null,
  });
  const redraw = () => {
    if (area.current && !area.current.classList.contains("flat")) view.current?.draw(target.current, area.current);
  };
  useEffect(() => {
    if (reduce) {
      setReady(false);
      return;
    }
    let live = true;
    const root = area.current!,
      surface = canvas.current!;
    const lost = () => setFailed(true);
    surface.addEventListener("webglcontextlost", lost);
    const observer = new ResizeObserver(redraw);
    observer.observe(root);
    void import("../model/renderer")
      .then((m) => (live ? m.renderer(surface) : null))
      .then((r) => {
        if (!r) return;
        if (!live) {
          r.dispose();
          return;
        }
        view.current = r;
        setReady(true);
      })
      .catch(() => {
        if (live) lost();
      });
    return () => {
      live = false;
      observer.disconnect();
      surface.removeEventListener("webglcontextlost", lost);
      view.current?.dispose();
      view.current = null;
    };
  }, [reduce]);
  useEffect(() => {
    setAngle(null);
    setCamera((c) => (c === "flat" ? c : "top"));
  }, [sel, fw, ui.layer, ui.slot, s.draft]);
  const previous = useRef(sel);
  const lampOn = fw ? snap.update.stage === "done" : Date.now() - ui.lampAt < 2600;
  const dest = typeof sel === "number" ? 1.65 : 0;
  useLayoutEffect(() => {
    if (flat) return;
    let raf = 0;
    const start = performance.now(),
      from = current.current,
      depth = previous.current === sel ? pressed.current : 0;
    previous.current = sel;
    const moving = !angle && Object.keys(from).some((k) => from[k as keyof Pose] !== requested[k as keyof Pose]);
    const duration = moving ? 330 : depth !== dest ? 115 : 0;
    function frame(now: number) {
      const t = duration ? 1 - Math.pow(1 - Math.min(1, (now - start) / duration), 3) : 1;
      const pose = { ...requested };
      for (const k of Object.keys(from) as (keyof Pose)[])
        pose[k] = t === 1 ? requested[k] : from[k] + t * (requested[k] - from[k]);
      current.current = pose;
      pressed.current = depth + (dest - depth) * t;
      target.current = {
        pose,
        white: ui.caseColor === "offwhite",
        selected: sel,
        lit: lampOn,
        press: pressed.current,
        active: fw ? active : null,
        hover,
      };
      redraw();
      if (t < 1) raf = requestAnimationFrame(frame);
    }
    frame(start);
    return () => cancelAnimationFrame(raf);
  }, [
    flat,
    ready,
    requested.pitch,
    requested.yaw,
    requested.pan,
    requested.spread,
    requested.zoom,
    sel,
    ui.caseColor,
    lampOn,
    active,
    fw,
    hover,
  ]);
  const changes = pending(s);
  const select = (id: Target) => {
    setAngle(null);
    setCamera((c) => (c === "flat" ? c : "top"));
    act.select(id);
  };
  const inspect = !flat && (!!angle || camera === "profile" || focused);
  useLayoutEffect(() => {
    const board = area.current!;
    const viewport = board.parentElement!;
    if (fw) return;
    const part = board.querySelector<HTMLButtonElement>('[tabindex="0"]')!;
    if (document.activeElement?.matches(".part")) part.focus({ preventScroll: true });
    if (viewport.scrollWidth > viewport.clientWidth) {
      const right = sel === "ball" || (typeof sel === "number" && keys[sel].side === "R");
      viewport.scrollLeft = right ? viewport.scrollWidth : 0;
    }
  }, [sel, flat, inspect, fw]);
  const choose = (c: Camera) => {
    setCamera(c);
    setAngle(null);
    if (focused && c !== "flat") act.set({ sel: null });
  };
  return (
    <>
      <div className="board-scroll" id="board-scroll">
        <div
          ref={area}
          className={`board-area ${flat ? "flat" : ""} ${inspect ? "inspect" : ""} ${fw ? "updating" : ""} ${ui.caseColor}`}
          data-ready={flat ? "2d" : "3d"}
          data-loading={!ready && !failed && !reduce}
          onDoubleClick={() => {
            if (angle) choose("top");
          }}
          onPointerDown={(e) => {
            if (
              fw ||
              flat ||
              focused ||
              e.button !== 0 ||
              (e.pointerType === "touch" &&
                e.currentTarget.parentElement!.scrollWidth > e.currentTarget.parentElement!.clientWidth)
            )
              return;
            drag.current = { x: e.clientX, y: e.clientY, base: current.current, moved: false };
          }}
          onPointerMove={(e) => {
            const g = drag.current;
            if (!g || !e.buttons) return;
            const dx = e.clientX - g.x,
              dy = e.clientY - g.y;
            if (!g.moved && Math.hypot(dx, dy) < 5) return;
            g.moved = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            const bound = (a: number, min: number, max: number) => Math.max(min, Math.min(a, max));
            setAngle({
              ...g.base,
              pitch: bound(g.base.pitch + dy * 0.21, 5, 72),
              yaw: bound(g.base.yaw + dx * 0.15, -24, 24),
            });
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          <canvas ref={canvas} aria-hidden="true" />
          <div className="legends" role="group" aria-label="キーとポインティングデバイス">
            {targets.map((id) => {
              const key = typeof id === "number" ? keys[id] : null;
              const binding = key ? s.draft.layers[ui.layer][key.id] : null;
              const title =
                key && binding
                  ? where(key) +
                    " · " +
                    (legend(binding.tap, s.draft.mode) || "なし") +
                    (binding.hold !== "None" ? " / " + legend(binding.hold, s.draft.mode) : "")
                  : id === "ball"
                    ? "トラックボール"
                    : "ホイール";
              const hold = ui.slot === "hold" && typeof sel === "number";
              const action =
                binding &&
                (hold
                  ? binding.hold
                  : binding.tap === "None" && binding.hold !== "None"
                    ? binding.hold
                    : binding.tap);
              const text = action === "Space" && id !== 34 ? "␣" : action ? short(action, s.draft.mode) : "";
              const dirty = changes.some((u) =>
                u.kind === "key"
                  ? u.layer === ui.layer && u.id === id
                  : u.kind === "pointer"
                    ? id === "ball"
                    : u.kind === id,
              );
              return (
                <button
                  key={id}
                  className={`part ${key ? "cap" : id} ${dirty ? "dirty" : ""} ${text.length > 2 ? "long" : ""}`}
                  data-part={id}
                  data-key={key?.id}
                  style={flat ? flatStyle(id) : undefined}
                  aria-label={
                    id === "ball" && id === sel
                      ? title + (s.draft.pointer.swap ? " · YX" : " · XY")
                      : text && !title.includes(text)
                        ? text + " · " + title
                        : title
                  }
                  title={title}
                  aria-pressed={id === sel}
                  tabIndex={!fw && (sel ?? 13) === id ? 0 : -1}
                  disabled={fw}
                  onPointerEnter={() => {
                    if (!drag.current) setHover(id);
                  }}
                  onPointerLeave={() => setHover(null)}
                  onClick={() => select(id)}
                  onKeyDown={(e) => {
                    const moving =
                      !flat && (current.current.pan !== 0 || current.current.pitch !== overview.pitch);
                    if (!ui.capture) navigate(e, id, inspect || moving, select);
                  }}
                >
                  {key ? (
                    <span className="legend">{text}</span>
                  ) : flat ? (
                    <Icon name={id === "ball" ? "ball" : "dial"} />
                  ) : null}
                  {id === sel && focused && <Axis st={st} />}
                </button>
              );
            })}
          </div>
          {fw && (
            <div className="units">
              {(["left", "right"] as const).map((side, i) => (
                <div key={side} className={active === side ? "current" : ""}>
                  <span>{i ? "R" : "L"}</span>
                  {active === side ? (
                    <>
                      <i className="dot" />
                      {i ? "同期中" : "書き込み中"}
                    </>
                  ) : snap.update.stage === "done" || (!i && active === "right") ? (
                    <>
                      <Icon name="check" />
                      完了
                    </>
                  ) : i ? (
                    "ワイヤレス"
                  ) : (
                    "USB"
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {!fw && (
        <div className="viewbar">
          {ui.slot === "hold" && typeof sel === "number" && !inspect && (
            <span className="hold-label">長押しの割り当て</span>
          )}
          <div className="cases" role="group" aria-label="筐体の色">
            {(["charcoal", "offwhite"] as const).map((c) => (
              <button
                key={c}
                title={c === "charcoal" ? "CHARCOAL" : "OFF-WHITE"}
                aria-label={c === "charcoal" ? "CHARCOAL" : "OFF-WHITE"}
                aria-pressed={c === ui.caseColor}
                onClick={() => act.caseColor(c)}
              >
                <i className={c} />
              </button>
            ))}
            <span>{ui.caseColor === "charcoal" ? "CHARCOAL" : "OFF-WHITE"}</span>
          </div>
          {!ready || failed || reduce ? (
            <span>2D</span>
          ) : (
            <div className="camera">
              {(["top", "profile", "flat"] as const).map((c) => (
                <button
                  key={c}
                  aria-pressed={!angle && camera === c && (!focused || flat)}
                  onClick={() => choose(c)}
                >
                  <Icon name={c === "top" ? "top" : c === "profile" ? "cube" : "grid"} size={16} />
                  {c === "top" ? (focused ? "全体" : "俯瞰") : c === "profile" ? "立体" : "2D"}
                </button>
              ))}
            </div>
          )}
          <div className="accessories">
            {angle ? (
              <button onClick={() => choose("top")}>
                <Icon name="rotate" />
                視点を戻す
              </button>
            ) : (
              <>
                {(["dial", "ball"] as const).map((id) => (
                  <button key={id} aria-pressed={sel === id} onClick={() => select(id)}>
                    <Icon name={id} />
                    {id === "dial" ? "ホイール" : "ボール"}
                  </button>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
