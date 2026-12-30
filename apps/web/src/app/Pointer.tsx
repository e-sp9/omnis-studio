import { useEffect, useMemo, useRef, useState } from "react";
import { BASE_CPI, ballScroll, defaults, dialActions, drumDirections, flick, Flywheel, rotation, TICK, type Settings } from "@omnis/core";
import { ballAngle } from "@omnis/ui/proof";
import { Segments, Slider, Toggle } from "./Controls";
import { Icon } from "./Marks";
import type { Studio } from "./useStudio";

const SPIN = 18;
// Speed of the coast after one flick, and how far it runs
function Coast({ drum }: { drum: Settings["drum"] }) {
  const run = useMemo(() => flick(drum), [drum]);
  const [w, h] = [300, 74];
  // 1.6 s across, 3 steps per tick up
  const x = (i: number) => 14 + (i * TICK * (w - 24)) / 1600;
  const y = (v: number) => h - 12 - (v * (h - 26)) / 3;
  const line = run.speeds.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  return (
    <figure className="coast">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`1 回弾くと ${run.steps} 行、${(run.ms / 1000).toFixed(1)} 秒進みます`}>
        <path className="axis-line" d={`M14 ${h - 12}H${w - 8}`} />
        {[400, 800, 1200, 1600].map((ms) => (
          <path key={ms} className="axis-line" d={`M${x(ms / TICK)} ${h - 15}v3`} />
        ))}
        {line && <path className="area" d={`${line}L${x(run.speeds.length - 1)} ${h - 12}L14 ${h - 12}Z`} />}
        {line && <path className="curve" d={line} />}
      </svg>
      <figcaption>
        {run.speeds.length ? (
          <>
            1 回弾くと <b>{run.steps}</b> 行、<b>{(run.ms / 1000).toFixed(1)}</b> 秒進みます
          </>
        ) : drum.inertia ? (
          "この強さでは、弾いても慣性が付きません"
        ) : (
          "回した分だけ進みます"
        )}
      </figcaption>
    </figure>
  );
}

// Lines that scroll by whole steps, the way a page does
function DrumPad({ drum }: { drum: Settings["drum"] }) {
  const pad = useRef<HTMLDivElement>(null);
  const wheel = useRef(new Flywheel(drum));
  const rest = useRef(0);
  const frame = useRef(0);
  const [view, setView] = useState({ at: 0, coasting: false, speed: 0 });
  useEffect(() => {
    wheel.current = new Flywheel(drum);
    setView((v) => ({ ...v, coasting: false, speed: 0 }));
  }, [drum]);
  const turn = useRef((_: 1 | -1) => {});
  turn.current = (way) => {
    const step = wheel.current.notch(way, performance.now());
    setView((v) => ({ at: v.at + step, coasting: wheel.current.coasting, speed: wheel.current.speed / 65536 }));
    if (!frame.current) frame.current = requestAnimationFrame(roll);
  };
  function roll() {
    const steps = wheel.current.tick(performance.now());
    const coasting = wheel.current.coasting;
    setView((v) => ({ at: v.at + steps, coasting, speed: wheel.current.speed / 65536 }));
    frame.current = coasting ? requestAnimationFrame(roll) : 0;
  }
  useEffect(() => {
    const el = pad.current!;
    // A page must not scroll under the pad, so the listener is not passive
    const on = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      // One click of a mouse wheel, or 24 px of a trackpad, is one notch
      if (Math.abs(e.deltaY) >= 50 || e.deltaMode === 1) return turn.current(e.deltaY > 0 ? 1 : -1);
      rest.current += e.deltaY;
      if (Math.abs(rest.current) < 24) return;
      turn.current(rest.current > 0 ? 1 : -1);
      rest.current = 0;
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => {
      el.removeEventListener("wheel", on);
      cancelAnimationFrame(frame.current);
    };
  }, []);
  const snap = () => Array.from({ length: 6 }, (_, i) => setTimeout(() => turn.current(1), i * SPIN));
  return (
    <div className="try">
      <div className="pad drum-pad" ref={pad} aria-label="ドラムを試す場所。マウスのホイールを回すと動きます" role="img">
        {Array.from({ length: 5 }, (_, i) => view.at + i - 2).map((n) => (
          <span key={n} data-now={n === view.at}>
            {String(((n % 1000) + 1000) % 1000).padStart(3, "0")}
            <i style={{ width: `${38 + ((((n * 37) % 53) + 53) % 53)}%` }} />
          </span>
        ))}
        <b style={{ height: `${Math.min(1, view.speed / 3) * 100}%` }} />
      </div>
      <div className="pad-bar">
        <span>{view.coasting ? "慣性で回っています" : "ここでホイールを回すと試せます"}</span>
        <button onClick={snap}>
          <Icon name="play" size={13} />
          弾いてみる
        </button>
      </div>
    </div>
  );
}

const straight = defaults().pointer;
function BallPad({ pointer, scroll }: { pointer: Settings["pointer"]; scroll: Settings["scroll"] }) {
  const last = useRef({ x: 0, y: 0 });
  const [nav, setNav] = useState(false);
  const [dot, setDot] = useState({ x: 50, y: 50 });
  const [page, setPage] = useState({ x: 0, y: 0 });
  const [trail, setTrail] = useState<string[]>([]);
  // The mouse already points straight. Turning it back by the default angle
  // gives what the sensor would have seen, so the pad shows only what the
  // settings change.
  const move = useMemo(() => {
    const undo = rotation({ ...straight, sin: -straight.sin });
    const redo = rotation(pointer);
    const roll = ballScroll(scroll);
    return { point: (x: number, y: number) => redo(...(undo(x, y) as [number, number])), roll };
  }, [pointer, scroll]);
  return (
    <div className="try">
      <div
        className="pad ball-pad"
        role="img"
        aria-label="ボールを試す場所。この中でマウスを動かすと、設定した向きと速さで動きます"
        onPointerEnter={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          last.current = { x: e.clientX, y: e.clientY };
          setDot({ x: ((e.clientX - box.x) / box.width) * 100, y: ((e.clientY - box.y) / box.height) * 100 });
          setTrail([]);
        }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const [dx, dy] = [e.clientX - last.current.x, e.clientY - last.current.y];
          last.current = { x: e.clientX, y: e.clientY };
          if (nav) {
            const { wheel, pan } = move.roll(dx * 4, dy * 4);
            if (wheel || pan) setPage((p) => ({ x: p.x - pan * 12, y: p.y + wheel * 12 }));
            return;
          }
          const [x, y] = move.point(dx, dy);
          const bound = (v: number) => Math.max(2, Math.min(98, v));
          setDot((d) => {
            const next = { x: bound(d.x + (x / box.width) * 100), y: bound(d.y + (y / box.height) * 100) };
            setTrail((t) => [...t, `${next.x.toFixed(1)},${next.y.toFixed(1)}`].slice(-40));
            return next;
          });
        }}
        style={nav ? { backgroundPosition: `${page.x}px ${page.y}px` } : undefined}
        data-scroll={nav}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {!nav && trail.length > 1 && <polyline points={trail.join(" ")} />}
        </svg>
        {!nav && <i style={{ left: `${dot.x}%`, top: `${dot.y}%` }} />}
      </div>
      <div className="pad-bar">
        <span>{nav ? "動かすとスクロールします" : "この中でマウスを動かすと試せます"}</span>
        <button aria-pressed={nav} onClick={() => setNav(!nav)}>
          Nav を押した状態
        </button>
      </div>
    </div>
  );
}

function Compass({ p }: { p: Settings["pointer"] }) {
  const angle = ballAngle(p);
  const length = 26 + p.gain / 75;
  const [fx, fy] = [p.invert_x ? -1 : 1, p.invert_y ? -1 : 1];
  return (
    <svg className="compass" viewBox="-80 -80 160 160" role="img" aria-label={`軸の角度 ${angle} 度、感度 ${(p.gain / 1000).toFixed(2)} 倍`}>
      <circle r="72" />
      {Array.from({ length: 24 }, (_, i) => (
        <path key={i} d={`M0 ${i % 6 ? -68 : -64}V-72`} transform={`rotate(${i * 15})`} />
      ))}
      <path className="ref" d="M-60 0H60M0 -60V60" />
      <g transform={`rotate(${angle - 35}) scale(${fx} ${fy})`}>
        <path className="now" d={`M0 0H${length}l-6 -4m6 4l-6 4M0 0V${-length}l-4 6m4 -6l4 6`} />
      </g>
      <circle className="hub" r="4" />
    </svg>
  );
}

export function PointerPanel({ st }: { st: Studio }) {
  const { act, s, ui } = st;
  const { pointer: p, drum, scroll, dial } = s.draft;
  const isBall = ui.sel === "ball";
  return (
    <>
      <div className="identity">
        <Segments
          label="調整するもの"
          value={isBall ? "ball" : "dial"}
          options={[
            ["dial", "左ドラム"],
            ["ball", "右ボール"],
          ]}
          set={(v) => act.select(v)}
        />
        <button className="bare" aria-label="選択を解除" onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      {isBall ? (
        <>
          <BallPad pointer={p} scroll={scroll} />
          <div className="aim">
            <Compass p={p} />
            <div>
              <b>{Math.round((BASE_CPI * p.gain) / 1000)}</b>
              <small>CPI 相当</small>
              <b>{ballAngle(p)}°</b>
              <small>軸の角度（既定 35°）</small>
            </div>
          </div>
          <Slider
            label="ポインタの速さ"
            min={100}
            max={3000}
            step={50}
            value={p.gain}
            show={`${(p.gain / 1000).toFixed(2)} 倍`}
            ends={["ゆっくり", "速い"]}
            edit={(v, g) => act.edit((d) => (d.pointer.gain = v), g)}
          />
          <Slider
            label="軸の角度"
            min={-180}
            max={180}
            value={ballAngle(p)}
            show={`${ballAngle(p)}°`}
            edit={(v, g) =>
              act.edit((d) => {
                const theta = (Math.PI * v) / 180;
                d.pointer.cos = Math.round(Math.cos(theta) * 1e4);
                d.pointer.sin = Math.round(Math.sin(theta) * 1e4);
              }, g)
            }
          />
          <div className="switches">
            <h2>Nav を押している間のスクロール</h2>
            <Slider
              label="スクロールの速さ"
              min={16}
              max={256}
              step={8}
              // Fewer counts per step is faster, so the slider runs backwards
              value={272 - scroll.step}
              show={`${(64 / scroll.step).toFixed(2)} 倍`}
              ends={["ゆっくり", "速い"]}
              edit={(v, g) => act.edit((d) => (d.scroll.step = 272 - v), g)}
            />
            <Toggle text="上下を反対にする" on={scroll.invert_y} set={(v) => act.edit((d) => (d.scroll.invert_y = v))} />
            <Toggle text="左右を反対にする" on={scroll.invert_x} set={(v) => act.edit((d) => (d.scroll.invert_x = v))} />
          </div>
          <details className="more">
            <summary>
              ポインタの向きと自動クリック
              <Icon name="down" size={14} />
            </summary>
            {(["swap", "invert_x", "invert_y"] as const).map((k, i) => (
              <Toggle
                key={k}
                text={["縦と横を入れ替える", "左右を反転", "上下を反転"][i]}
                on={p[k]}
                set={(v) => act.edit((d) => (d.pointer[k] = v))}
              />
            ))}
            <Slider
              label="自動クリックが有効な時間"
              min={0}
              max={2000}
              step={50}
              value={p.autoClickMs}
              show={p.autoClickMs ? `${p.autoClickMs} ミリ秒` : "使わない"}
              edit={(v, g) => act.edit((d) => (d.pointer.autoClickMs = v), g)}
            />
            <p>ボールを動かした直後だけ、J・K・L の位置のキーが左・中・右クリックになります。</p>
          </details>
        </>
      ) : (
        <>
          <DrumPad drum={drum} />
          <Coast drum={drum} />
          <Toggle text="弾くと慣性で回り続ける" on={drum.inertia} set={(v) => act.edit((d) => (d.drum.inertia = v))} />
          {drum.inertia && (
            <>
              <Slider
                label="慣性の始まりやすさ"
                min={16}
                max={80}
                step={2}
                value={drum.flickMs}
                show={`${drum.flickMs} ミリ秒`}
                ends={["強く弾いたときだけ", "軽く弾いても"]}
                edit={(v, g) => act.edit((d) => (d.drum.flickMs = v), g)}
              />
              <Slider
                label="滑る長さ"
                min={96}
                max={1600}
                step={16}
                value={drum.glideMs}
                show={`${(drum.glideMs / 1000).toFixed(2)} 秒`}
                ends={["すぐ止まる", "長く滑る"]}
                edit={(v, g) => act.edit((d) => (d.drum.glideMs = v), g)}
              />
            </>
          )}
          <Toggle text="回す向きを反対にする" on={drum.reverse} set={(v) => act.edit((d) => (d.drum.reverse = v))} />
          <div className="switches wheel">
            <h2>回したときの動き</h2>
            {(["normal", "shift", "nav"] as const).map((slot, i) => {
              const way = drumDirections[dial[slot]];
              return (
                <div key={slot}>
                  <span>
                    {["そのまま", "Shift を押しながら", "Nav を押しながら"][i]}
                    <small>手前に引くと{drum.reverse ? way.push : way.pull}</small>
                  </span>
                  <Segments
                    label={["そのまま回す", "Shift を押しながら回す", "Nav を押しながら回す"][i]}
                    value={dial[slot]}
                    options={dialActions.map((v) => [v, v.replace("スクロール", "")] as const)}
                    set={(v) => act.edit((d) => (d.dial[slot] = v))}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
      <button className="revert" onClick={() => act.reset(isBall ? "ball" : "dial")}>
        <Icon name="rotate" size={15} />
        既定に戻す
      </button>
    </>
  );
}
