import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { anchors, ballOnDrawing, canOpen, facing, keys, occupied, pending, project } from "@omnis/core";
import { cornerClip, cornerPath, dialAt, legend, neighbour, where } from "@omnis/ui/proof";
import { detail, handOverview, handProfile, overview, profile, type Pose } from "../model/camera";
import type { Params, Target } from "../model/renderer";
import type { Studio } from "./useStudio";
import { Icon } from "./Marks";
import { Overlay } from "./Overlay";
import { Hud } from "./Tester";
import { short } from "./text";
type Camera = "near" | "top" | "profile" | "flat";
const cameras = {
  near: ["near", "部位拡大"],
  top: ["top", "俯瞰"],
  profile: ["cube", "立体"],
  flat: ["grid", "2D"],
} as const satisfies Record<Camera, readonly [string, string]>;
const targets: Target[] = [...keys.map((k) => k.id), "dial", "ball"];
// How far a selected key goes in, in mm. A full press hides part of it
// behind the next column on phones.
const PRESS = { hand: 0.5, both: 1.65 };
// Direction and speed, on the drum or the ball itself
function Axis({ st, dial }: { st: Studio; dial: boolean }) {
  const p = st.s.draft.pointer;
  const { angle, swap, invert_x, invert_y } = facing(p);
  const length = 46 + Math.round(p.gain / 120);
  const horizontal = invert_x ? -1 : 1,
    vertical = invert_y ? -1 : 1;
  return (
    <svg
      className="axis"
      viewBox="-100 -100 200 200"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
    >
      {dial ? (
        <g strokeWidth="6">
          <path d="M0 -22V-85m-24 24 24-24 24 24M0 22V85m-24-24 24 24 24-24" />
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
              <path
                key={i}
                transform={`translate(${x} ${y}) scale(${horizontal} ${vertical}) rotate(${-angle})`}
                d={swap !== !!i ? "M-3 -4L0 0 3 -4M0 0V4" : "M-3 -4 3 4M3 -4-3 4"}
                strokeWidth="1.5"
              />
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
  const angle = key ? project(key).angle : 0;
  const gap = key?.plane === "main" ? 1 : 0;
  const width = key ? key.width - gap : target === "ball" ? 51 : dialAt.width;
  const height = key ? key.depth - gap : target === "ball" ? 51 : dialAt.height;
  return {
    transform: `translate(-50%, -50%) rotate(${angle}deg)`,
    clipPath: key?.plane === "corner" ? cornerClip(key) : "none",
    left: (x / 316) * 100 + "%",
    top: (y / 101) * 100 + "%",
    width: (width / 316) * 100 + "%",
    height: (height / 101) * 100 + "%",
  };
}
export function Stage({ st }: { st: Studio }) {
  const { ui, s, act, snap, reduce, tester } = st;
  const d = s.draft;
  const updating = ui.fwGo;
  const testing = ui.sel === "tester";
  const active =
    snap.update.stage === "right" || snap.update.stage === "leftVerified"
      ? "right"
      : snap.update.stage === "left"
        ? "left"
        : null;
  const layer = testing ? tester.play.layer : ui.layer;
  // Parts in red. While testing, those are the keys that are down.
  const sel: Target | null = typeof ui.sel === "number" || ui.sel === "dial" || ui.sel === "ball" ? ui.sel : null;
  const chosen: readonly Target[] = testing ? tester.play.down : ui.sel === "combo" ? (ui.link?.keys ?? []) : sel === null ? [] : [sel];
  // Keys that are down for this layer to be open
  const held = layer === 0 || testing ? [] : anchors(d, layer).filter((o) => o.how === "held" && o.layer === 0).flatMap((o) => o.ids);
  const locked = layer === 0 ? [] : occupied(d, layer);
  const [oneHand, setOneHand] = useState(false);
  const [camera, setCamera] = useState<Exclude<Camera, "near">>("top");
  const [failed, setFailed] = useState(false),
    [ready, setReady] = useState(false);
  const [hover, setHover] = useState<Target | null>(null);
  const [angle, setAngle] = useState<Pose | null>(null);
  // Where the arrow keys are while they do not choose anything
  const [cursor, setCursor] = useState<Target>(13);
  const roving = ui.linking || ui.move !== null || testing || sel === null;
  const at = roving ? cursor : sel;
  const area = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<Awaited<ReturnType<typeof import("../model/renderer").renderer>> | null>(null);
  const drag = useRef<{ x: number; y: number; base: Pose; moved: boolean } | null>(null);
  const flat = !ready || failed || camera === "flat" || reduce;
  // The corner of each hand has controls that are tuned rather than assigned.
  // Choosing one brings it close at once; the keys around it stay where the
  // hand expects them. Whoever steps back stays back until another corner is
  // chosen, and 2D stays 2D.
  const corner =
    updating || testing || ui.linking || ui.move ? null : sel === "ball" ? "right" : sel === "dial" || (typeof sel === "number" && keys[sel].plane === "corner") ? "left" : null;
  const [back, setBack] = useState<"left" | "right" | null>(null);
  if (back && back !== corner) setBack(null);
  const near = !flat && corner !== null && back !== corner;
  const pose = angle ?? (near ? detail(corner === "right") : camera === "profile" ? (oneHand ? handProfile : profile) : oneHand ? handOverview : overview);
  const shown: Camera = near ? "near" : camera;
  const lampOn = snap.update.stage === "done" || Date.now() - ui.lampAt < 2600;
  const params = useRef<Params>(null!);
  params.current = {
    pose,
    white: ui.caseColor === "offwhite",
    selected: chosen,
    held,
    lit: lampOn,
    press: oneHand ? PRESS.hand : PRESS.both,
    active: updating ? active : null,
    hover,
  };
  const follow = useRef(() => {});
  const redraw = () => {
    if (area.current && !area.current.classList.contains("flat")) view.current?.draw(params.current, area.current);
    follow.current();
  };
  useEffect(() => {
    if (reduce) {
      setReady(false);
      return;
    }
    let live = true;
    const surface = canvas.current!;
    const lost = () => setFailed(true);
    surface.addEventListener("webglcontextlost", lost);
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
      surface.removeEventListener("webglcontextlost", lost);
      view.current?.dispose();
      view.current = null;
    };
  }, [reduce]);
  useEffect(() => {
    const root = area.current!;
    const observer = new ResizeObserver(() => {
      setOneHand(root.clientWidth > root.parentElement!.clientWidth);
      redraw();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // A held arrow can change selection faster than passive updates drain.
    if (angle) setAngle(null);
  }, [ui.sel, updating, ui.layer, ui.slot, d]);
  const look = JSON.stringify(params.current);
  // The keys cannot be picked during an update: afterwards, find them again
  useLayoutEffect(redraw, [flat, ready, look, updating]);
  const changes = pending(s);
  const select = (id: Target, options?: Parameters<typeof act.select>[1]) => {
    if (angle) setAngle(null);
    setCursor(id);
    act.select(id, options);
  };
  const inspect = !flat && (near || !!angle);
  useEffect(() => {
    // Only when it moves: a held arrow outruns updates that change nothing
    if (sel !== null && sel !== cursor) setCursor(sel);
  }, [sel]);
  useLayoutEffect(() => {
    const board = area.current!;
    const viewport = board.parentElement!;
    const part = board.querySelector<HTMLButtonElement>('[tabindex="0"]');
    if (document.activeElement?.matches(".part")) part?.focus({ preventScroll: true });
    if (viewport.scrollWidth > viewport.clientWidth && at !== null && !testing) {
      const right = at === "ball" || (typeof at === "number" && keys[at].side === "R");
      viewport.scrollLeft = right ? viewport.scrollWidth : 0;
    }
  }, [at, flat, inspect, testing]);
  const choose = (c: Camera) => {
    setBack(c === "near" ? null : corner);
    if (c !== "near") setCamera(c);
    else if (camera === "flat") setCamera("top");
    setAngle(null);
  };
  const views = useRef<HTMLDivElement>(null);
  // The button goes away with the turned view: the keyboard goes on from the
  // view it came back to
  const straighten = () => {
    flushSync(() => setAngle(null));
    views.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  return (
    <>
      <div className="board-scroll" id="board-scroll">
        <div
          ref={area}
          className={`board-area ${flat ? "flat" : ""} ${inspect ? "inspect" : ""} ${updating ? "updating" : ""} ${ui.caseColor}`}
          data-detail={near ? (corner === "left" ? "dial" : "ball") : undefined}
          data-mode={testing ? "test" : ui.move ? "move" : ui.linking ? "link" : undefined}
          data-ready={flat ? "2d" : "3d"}
          data-loading={!ready && !failed && !reduce}
          onDoubleClick={() => {
            if (angle) setAngle(null);
          }}
          onPointerDown={(e) => {
            if (
              updating ||
              flat ||
              testing ||
              e.button !== 0 ||
              (e.pointerType === "touch" &&
                e.currentTarget.parentElement!.scrollWidth > e.currentTarget.parentElement!.clientWidth)
            )
              return;
            drag.current = { x: e.clientX, y: e.clientY, base: pose, moved: false };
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
              pitch: bound(g.base.pitch + dy * 0.21, near ? 48 : 5, near ? 88 : 72),
              yaw: bound(g.base.yaw + dx * 0.15, -24, 24),
            });
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          <canvas ref={canvas} aria-hidden="true" />
          <div className="legends" role="group" aria-label="キーとポインティングデバイス">
            {flat && (
              <svg viewBox="0 0 316 101" className="corner-frame" aria-hidden="true">
                <path d={cornerPath} />
              </svg>
            )}
            {targets.map((id) => {
              const key = typeof id === "number" ? keys[id] : null;
              const binding = key ? d.layers[layer][key.id] : null;
              const title =
                key && binding
                  ? where(key) +
                    " · " +
                    (legend(binding.tap, s.draft.mode) || "なし") +
                    (binding.hold !== "None" ? " / " + legend(binding.hold, s.draft.mode) : "")
                  : id === "ball"
                    ? "トラックボール"
                    : "スクロールドラム";
              const hold = ui.slot === "hold" && typeof sel === "number";
              const kept = key !== null && locked.includes(key.id);
              const free = key !== null && ui.move !== null && canOpen(d, ui.move.target, key.id) && key.id !== ui.move.from;
              const action =
                binding &&
                (hold && binding.hold !== "None"
                  ? binding.hold
                  : binding.tap === "None" && binding.hold !== "None"
                    ? binding.hold
                    : binding.tap);
              const unassignedMacro = key?.name === "macro" && binding?.tap === "None" && binding.hold === "None";
              const text = kept ? `0${layer + 1}` : unassignedMacro ? "Macro" : action === "Space" && id !== 34 ? "␣" : action ? short(action, s.draft.mode) : "";
              // Setting a long press: names without one step back
              const quiet = hold && binding?.hold === "None" && id !== sel;
              const dirty = changes.some((u) =>
                u.kind === "key"
                  ? u.layer === layer && u.id === id
                  : u.kind === "pointer" || u.kind === "scroll"
                    ? id === "ball"
                    : (u.kind === "dial" || u.kind === "drum") && id === "dial",
              );
              return (
                <button
                  key={id}
                  className={`part ${key ? "cap" : id} ${dirty ? "dirty" : ""} ${text.length > 2 && !/^F1\d$/.test(text) ? "long" : ""} ${quiet ? "quiet" : ""} ${kept ? "kept" : ""} ${ui.move && !free ? "taken" : ""}`}
                  data-part={id}
                  data-key={key?.id}
                  data-plane={key?.plane}
                  style={flat ? flatStyle(id) : undefined}
                  aria-label={
                    kept
                      ? `${title} · 押している間 0${layer + 1} が開くキー`
                      : text && !title.split(" ").includes(text)
                        ? text + " · " + title
                        : title
                  }
                  title={title}
                  aria-pressed={chosen.includes(id)}
                  aria-disabled={(key !== null && ui.move !== null && !free) || undefined}
                  tabIndex={!updating && at === id ? 0 : -1}
                  disabled={updating}
                  onPointerEnter={() => {
                    if (!drag.current) setHover(id);
                  }}
                  onPointerDown={(e) => {
                    if (!testing || !key) return;
                    // Keep the press with this key even if the pointer slides off
                    e.currentTarget.setPointerCapture(e.pointerId);
                    tester.press(key.id);
                  }}
                  onPointerUp={() => key && testing && tester.release(key.id)}
                  onPointerCancel={() => key && testing && tester.release(key.id)}
                  onPointerLeave={() => setHover(null)}
                  onClick={(e) => {
                    if (!testing) select(id, { ready: true, together: e.shiftKey });
                  }}
                  onKeyDown={(e) => {
                    if (ui.capture || !e.key.startsWith("Arrow")) return;
                    e.preventDefault();
                    const next = neighbour(id, e.key);
                    if (next === null) return;
                    if (roving) setCursor(next);
                    else select(next);
                  }}
                >
                  {key ? (
                    <span className="legend" style={flat ? { rotate: `${-project(key).angle}deg` } : undefined}>
                      {text}
                    </span>
                  ) : null}
                  {!key && (sel === "dial" || sel === "ball" || flat) && <Axis st={st} dial={id === "dial"} />}
                </button>
              );
            })}
          </div>
          {!inspect && !updating && <Overlay st={st} area={area} follow={follow} />}
          {updating && (
            <div className="units">
              {(["left", "right"] as const).map((side, i) => (
                <div key={side} className={active === side ? "current" : ""}>
                  <span>{i ? "R" : "L"}</span>
                  {active === side ? (
                    <>
                      <i className="dot" />
                      {i ? "転送中" : "書き込み中"}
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
      {testing && ui.hud && <Hud st={st} />}
      <div className="viewbar">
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
          <div className="camera" role="group" aria-label="キーボードの見せ方" ref={views}>
            {(corner ? (["near", "top", "profile", "flat"] as const) : (["top", "profile", "flat"] as const)).map((c) => (
              <button key={c} aria-pressed={shown === c} onClick={() => choose(c)}>
                <Icon name={cameras[c][0]} size={16} />
                {cameras[c][1]}
              </button>
            ))}
          </div>
        )}
        <div className="accessories">
          {angle ? (
            <button onClick={straighten}>
              <Icon name="rotate" />
              視点を戻す
            </button>
          ) : (
            (["dial", "ball"] as const).map((id) => (
              <button key={id} aria-pressed={sel === id} disabled={updating} onClick={() => select(id)}>
                <Icon name={id} />
                {id === "dial" ? "ドラム" : "ボール"}
              </button>
            ))
          )}
        </div>
      </div>
    </>
  );
}
