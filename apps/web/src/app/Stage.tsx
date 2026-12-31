import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { anchors, ballOnDrawing, canOpen, keys, layerOf, occupied, pending, project } from "@omnis/core";
import { capLines, cornerClip, cornerPath, dialAt, ems, legend, neighbour, Reticle, where } from "@omnis/ui";
import { detail, TIGHT, tightWhole, whole } from "../model/camera";
import type { Params, Target } from "../model/renderer";
import type { Studio } from "./useStudio";
import { Icon } from "./Marks";
import { SEEN } from "./bridges";
import { Overlay } from "./Overlay";
import { Hud } from "./Tester";
const views = [
  ["solid", "cube", "立体"],
  ["flat", "grid", "2D"],
] as const;
const targets: Target[] = [...keys.map((k) => k.id), "dial", "ball"];
// How far a selected key goes in, in mm. A full press hides part of it
// behind the next column on phones.
const PRESS = { tight: 0.5, wide: 1.65 };
// Direction and speed, on the drum or the ball itself
function Axis({ st, dial }: { st: Studio; dial: boolean }) {
  return (
    <svg className="axis" viewBox="-100 -100 200 200" aria-hidden="true" fill="none" stroke="currentColor">
      {dial ? (
        <path strokeWidth="6" d="M0 -22V-85m-24 24 24-24 24 24M0 22V85m-24-24 24 24 24-24" />
      ) : (
        <Reticle pointer={st.s.draft.pointer} />
      )}
    </svg>
  );
}
function centre(target: Target) {
  return typeof target === "number" ? project(keys[target]) : target === "ball" ? ballOnDrawing : dialAt;
}
// The flat drawing, in mm. Without much room the hands, the corner and the ball
// move together, and the gaps between the keys get smaller, so that the keys
// are as large as they can be.
const HEIGHT = 101;
const spread = {
  wide: { from: 0, width: 316, gap: 1, corner: 0, ball: 0, right: 0 },
  tight: { from: 2.5, width: 296, gap: 0.4, corner: -4, ball: -8, right: -16 },
};
type Spread = (typeof spread)["wide"];
function flatStyle(target: Target, fold: Spread) {
  const key = typeof target === "number" ? keys[target] : null;
  const angle = key ? project(key).angle : 0;
  const gap = key?.plane === "main" ? fold.gap : 0;
  const y = centre(target).y;
  const x = centre(target).x - fold.from + (target === "ball" ? fold.ball : !key || key.plane === "corner" ? fold.corner : key.side === "R" ? fold.right : 0);
  const width = key ? key.width - gap : target === "ball" ? 51 : dialAt.width;
  const height = key ? key.depth - gap : target === "ball" ? 51 : dialAt.height;
  return {
    transform: `translate(-50%, -50%) rotate(${angle}deg)`,
    clipPath: key?.plane === "corner" ? cornerClip(key) : "none",
    left: (x / fold.width) * 100 + "%",
    top: (y / HEIGHT) * 100 + "%",
    width: (width / fold.width) * 100 + "%",
    height: (height / HEIGHT) * 100 + "%",
  };
}
export function Stage({ st }: { st: Studio }) {
  const { ui, s, act, snap, reduce, tester, layer } = st;
  const d = s.draft;
  const updating = ui.fwGo;
  const testing = ui.sel === "tester";
  const active =
    snap.update.stage === "right" || snap.update.stage === "leftVerified"
      ? "right"
      : snap.update.stage === "left"
        ? "left"
        : null;
  // Parts in red. While testing, those are the keys that are down.
  const sel: Target | null = typeof ui.sel === "number" || ui.sel === "dial" || ui.sel === "ball" ? ui.sel : null;
  const chosen: readonly Target[] = testing ? tester.play.down : ui.sel === "combo" || ui.sel === "combos" ? (ui.link?.keys ?? []) : sel === null ? [] : [sel];
  // Keys that are down for this layer to be open
  const held = testing ? [] : [...new Set([...(layer === 0 ? [] : anchors(d, layer).filter((o) => o.how === "held" && o.layer === 0).flatMap((o) => o.ids)), ...st.held])];
  // Pointed at in a list, or under a finger right now
  const marked = [...ui.mark, ...st.held];
  const locked = layer === 0 ? [] : occupied(d, layer);
  const [tight, setTight] = useState(false);
  const [view, setView] = useState<(typeof views)[number][0]>("solid");
  const [failed, setFailed] = useState(false),
    [ready, setReady] = useState(false);
  const [hover, setHover] = useState<Target | null>(null);
  // Where the arrow keys are while they do not choose anything
  const [cursor, setCursor] = useState<Target>(13);
  const roving = ui.linking || ui.move !== null || testing || sel === null;
  const at = roving ? cursor : sel;
  const area = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Awaited<ReturnType<typeof import("../model/renderer").renderer>> | null>(null);
  const flat = !ready || failed || view === "flat" || reduce;
  const fold = tight ? spread.tight : spread.wide;
  // The corner of each hand has controls that are tuned rather than assigned.
  // Choosing one brings it close at once, choosing any other key goes back to
  // the whole keyboard. Whoever steps back stays back until something in a
  // corner is chosen again, and 2D stays 2D.
  const corner =
    updating || testing || ui.linking || ui.move ? null : sel === "ball" ? "right" : sel === "dial" || (typeof sel === "number" && keys[sel].plane === "corner") ? "left" : null;
  const [back, setBack] = useState<"left" | "right" | null>(null);
  if (back && back !== corner) setBack(null);
  const near = !flat && corner !== null && back !== corner;
  const pose = near ? detail(corner === "right") : tight ? tightWhole : whole;
  const lampOn = snap.update.stage === "done" || Date.now() - ui.lampAt < 2600;
  const params = useRef<Params>(null!);
  params.current = {
    pose,
    white: ui.caseColor === "offwhite",
    selected: chosen,
    marked,
    held,
    lit: lampOn,
    press: tight ? PRESS.tight : PRESS.wide,
    active: updating ? active : null,
    hover,
  };
  const follow = useRef(() => {});
  const redraw = () => {
    if (area.current && !area.current.classList.contains("flat")) drawing.current?.draw(params.current, area.current);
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
        drawing.current = r;
        setReady(true);
      })
      .catch(() => {
        if (live) lost();
      });
    return () => {
      live = false;
      surface.removeEventListener("webglcontextlost", lost);
      drawing.current?.dispose();
      drawing.current = null;
    };
  }, [reduce]);
  useLayoutEffect(() => {
    const root = area.current!;
    const measure = () => setTight(root.clientWidth < TIGHT);
    measure();
    const observer = new ResizeObserver(() => {
      measure();
      redraw();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const look = JSON.stringify(params.current);
  // The keys cannot be picked during an update: afterwards, find them again
  useLayoutEffect(redraw, [flat, ready, look, updating]);
  const changes = pending(s);
  const select = (id: Target, options?: Parameters<typeof act.select>[1]) => {
    setCursor(id);
    act.select(id, options);
  };
  const enter = (id: Target, options?: Parameters<typeof act.select>[1]) => {
    setBack(null);
    select(id, options);
  };
  // Keys that open a layer, held down here as they would be on the keyboard,
  // each by the pointer that holds it
  const presses = useRef(new Map<number, { timer: ReturnType<typeof setTimeout>; target: number; open: boolean }>());
  // The last one was held: then the click that follows chooses nothing
  const long = useRef(false);
  // The layer on screen is the one something is being chosen for
  const stays = updating || testing || ui.capture || ui.linking || ui.move !== null || ui.guard !== null;
  const staying = useRef(stays);
  staying.current = stays;
  const holdKey = (id: number, pointer: number) => {
    const b = d.layers[0][id];
    const target = layerOf(b.hold) || layerOf(b.tap);
    letGo(pointer);
    if (!target || layer !== 0 || stays) return;
    const open = () => {
      if (staying.current) return;
      press.open = true;
      act.set({ peek: target });
    };
    const press = { timer: setTimeout(open, d.feel.holdMs), target, open: false };
    presses.current.set(pointer, press);
  };
  const letGo = (pointer: number) => {
    const press = presses.current.get(pointer);
    if (!press) return;
    clearTimeout(press.timer);
    presses.current.delete(pointer);
    if (!press.open) return;
    long.current = true;
    act.set({ peek: [...presses.current.values()].find((p) => p.open)?.target ?? null });
  };
  // Its end is not always told: not when the window loses the focus or is
  // hidden, and not to a drawing that is gone
  const letGoAll = () => [...presses.current.keys()].forEach(letGo);
  useEffect(() => {
    const hidden = () => document.hidden && letGoAll();
    window.addEventListener("blur", letGoAll);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", letGoAll);
      document.removeEventListener("visibilitychange", hidden);
      letGoAll();
    };
  }, []);
  useEffect(() => {
    if (stays) letGoAll();
  }, [stays]);
  // The name of a combo that lies on the keys without a button of its own:
  // where it is seen, it answers all the same
  const nameAt = (e: { clientX: number; clientY: number }) =>
    ui.linking || ui.move || testing
      ? null
      : ([...area.current!.querySelectorAll<HTMLButtonElement>('.links > button[data-label="true"]')].find((el) => {
          const r = el.getBoundingClientRect();
          return Math.abs(e.clientX - r.x - r.width / 2) < r.width / 2 && Math.abs(e.clientY - r.y - r.height / 2) < SEEN / 2;
        }) ?? null);
  const over = useRef<HTMLButtonElement | null>(null);
  const point = (name: HTMLButtonElement | null) => {
    if (name === over.current) return;
    over.current = name;
    act.set({ mark: name ? name.dataset.keys!.split(" ").map(Number) : [] });
  };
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
  }, [at, flat, near, testing]);
  const chooses = ui.linking && ui.link ? ui.link : null;
  const adding = ui.sel === "combo" && ui.link?.at === null;
  return (
    <>
      <div className="canvas">
      <div className="board-scroll" id="board-scroll">
        <div
          ref={area}
          className={`board-area ${flat ? "flat" : ""} ${tight ? "tight" : ""} ${near ? "inspect" : ""} ${updating ? "updating" : ""} ${ui.caseColor}`}
          data-detail={near ? (corner === "left" ? "dial" : "ball") : undefined}
          data-mode={testing ? "test" : ui.move ? "move" : ui.linking ? "link" : undefined}
          data-ready={flat ? "2d" : "3d"}
          data-loading={!ready && !failed && !reduce}
          onPointerMove={(e) => point(nameAt(e))}
          onPointerLeave={() => point(null)}
          onPointerDownCapture={() => (long.current = false)}
          onClickCapture={(e) => {
            const name = e.detail > 0 && !long.current ? nameAt(e) : null;
            if (!name) return;
            e.stopPropagation();
            name.focus({ preventScroll: true });
            name.click();
          }}
        >
          <canvas ref={canvas} aria-hidden="true" />
          <div className="legends" role="group" aria-label="キーとポインティングデバイス" style={flat ? { aspectRatio: `${fold.width}/${HEIGHT}` } : undefined}>
            {flat && (
              <svg viewBox={`${fold.from - fold.corner} 0 ${fold.width} ${HEIGHT}`} className="corner-frame" aria-hidden="true">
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
              const lines = kept ? [`0${layer + 1}`] : unassignedMacro ? ["Macro"] : action === "Space" && id !== 34 ? ["␣"] : action ? capLines(action, s.draft.mode) : [];
              const text = lines.join("");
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
                  className={`part ${key ? "cap" : id} ${dirty ? "dirty" : ""} ${(text.length > 2 && !/^F1\d$/.test(text)) || ems(text) > 1.85 ? "long" : ""} ${lines.length > 1 ? "two" : ""} ${quiet ? "quiet" : ""} ${kept ? "kept" : ""} ${ui.move && !free ? "taken" : ""} ${key && marked.includes(key.id) ? "marked" : ""}`}
                  data-part={id}
                  data-key={key?.id}
                  data-plane={key?.plane}
                  style={flat ? flatStyle(id, fold) : undefined}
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
                  onPointerEnter={() => setHover(id)}
                  onPointerDown={(e) => {
                    if (!key || e.button !== 0) return;
                    if (!testing) return holdKey(key.id, e.pointerId);
                    // Keep the press with this key even if the pointer slides off
                    e.currentTarget.setPointerCapture(e.pointerId);
                    tester.press(key.id, e.timeStamp);
                  }}
                  onPointerUp={(e) => (key && testing ? tester.release(key.id, e.timeStamp) : letGo(e.pointerId))}
                  onPointerCancel={(e) => (key && testing ? tester.release(key.id, e.timeStamp) : letGo(e.pointerId))}
                  onLostPointerCapture={(e) => letGo(e.pointerId)}
                  onPointerLeave={(e) => {
                    setHover(null);
                    letGo(e.pointerId);
                  }}
                  onClick={(e) => {
                    const held = long.current && e.detail > 0;
                    long.current = false;
                    if (!testing && !held) enter(id, { ready: true, together: e.shiftKey });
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
                      {lines.map((line, i) => (
                        <b key={i}>{line}</b>
                      ))}
                    </span>
                  ) : null}
                  {!key && (sel === "dial" || sel === "ball" || flat) && <Axis st={st} dial={id === "dial"} />}
                </button>
              );
            })}
          </div>
          {!near && !updating && <Overlay st={st} area={area} follow={follow} pressed={[...chosen, ...held]} />}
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
      {near && (
        <button className="whole" onClick={() => setBack(corner)}>
          <Icon name="back" size={15} />
          全体を表示
        </button>
      )}
      {(adding || chooses) && (
        <div className="guide" role="status">
          {adding && <b>{chooses ? 1 : 2}</b>}
          <span>
            {!chooses
              ? "出すキーを押してください"
              : chooses.keys.length > 1
                ? "図のキーを押すと、加えたり外したりできます"
                : chooses.keys.length
                  ? "一緒に押すもう 1 つのキーを図から選んでください"
                  : "同時に押すキーを図から 2〜3 個選んでください"}
            {chooses && chooses.keys.length < 2 && <small>{st.real ? "Omnis" : "手元のキーボード"}で同時に押しても選べます</small>}
          </span>
          {adding || (chooses && chooses.keys.length < 2) ? <button onClick={adding ? act.unlink : act.linkDone}>やめる</button> : <button onClick={act.linkDone}>選び終わる</button>}
        </div>
      )}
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
          <div className="camera" role="group" aria-label="キーボードの見せ方">
            {views.map(([name, icon, text]) => (
              <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>
                <Icon name={icon} size={16} />
                {text}
              </button>
            ))}
          </div>
        )}
        <div className="accessories">
          {(["dial", "ball"] as const).map((id) => (
            <button key={id} aria-pressed={sel === id} disabled={updating} onClick={() => enter(id)}>
              <Icon name={id} />
              {id === "dial" ? "ドラム" : "ボール"}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
