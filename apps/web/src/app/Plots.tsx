import { useId, useMemo, useState } from "react";
import { BASE_CPI, flick, TICK, type Settings } from "@omnis/core";

// Response curves, read like an instrument: a matrix of dots lit up to the
// curve, the curve in the signal colour, and one reading in words. Pointing
// at the plot moves the reading. Every value comes from the code that the
// test pads run on.
const [W, H, PITCH] = [320, 72, 8];
type Point = readonly [x: number, y: number];

function Plot({
  title,
  points,
  max,
  top,
  at,
  read,
  scale,
  mark,
  usual,
  falling,
}: {
  title: string;
  points: readonly Point[];
  // Right and upper end of the scales, in the units of the points
  max: number;
  top: readonly [number, string];
  // The point that is read when nothing is pointed at
  at: number;
  read: (i: number) => { text: React.ReactNode; plain: string };
  // Under the plot: its left end, something to know about it, its right end
  scale: readonly [string, string, string];
  // Where one way of behaving ends and the next begins
  mark?: { x: number; before: string; after: string };
  // The same curve with the settings the keyboard comes with
  usual?: readonly Point[];
  falling?: boolean;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const x = (v: number) => (v / max) * W;
  const y = (v: number) => H - (Math.min(v, top[0] * 1.02) / top[0]) * (H - PITCH);
  const line = (list: readonly Point[]) => list.map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)} ${y(b).toFixed(1)}`).join("");
  const now = Math.min(hover ?? at, points.length - 1);
  const place = points[now];
  const step = Math.max(1, Math.round(points.length / 16));
  return (
    <figure className="plot">
      <figcaption>
        <span>{title}</span>
        <output>{read(now).text}</output>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H + 1}`}
        role="img"
        aria-label={`${title}。${read(Math.min(at, points.length - 1)).plain}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const v = ((e.clientX - box.x) / box.width) * max;
          setHover(points.reduce((best, [a], i) => (Math.abs(a - v) < Math.abs(points[best][0] - v) ? i : best), 0));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          {["off", "on"].map((name) => (
            <pattern key={name} id={id + name} width={PITCH} height={PITCH} patternUnits="userSpaceOnUse">
              <circle className={name} cx={PITCH / 2} cy={PITCH / 2} r="1.1" />
            </pattern>
          ))}
        </defs>
        <rect width={W} height={H} fill={`url(#${id}off)`} />
        {points.length > 1 && <path d={`${line(points)}V${H}H${x(points[0][0])}Z`} fill={`url(#${id}on)`} />}
        <path className="ground" d={`M0 ${H}H${W}`} />
        {mark && <path className="mark" d={`M${x(mark.x)} 0V${H}`} />}
        {usual && <path className="usual" d={line(usual)} />}
        <path className="curve" d={line(points)} />
        {points.map(([a, b], i) => i % step === 0 && <circle key={i} className="dot" cx={x(a)} cy={y(b)} r="2" />)}
        {place && (
          <g className="reading" transform={`translate(${x(place[0])} ${y(place[1])})`}>
            <circle r="5" />
          </g>
        )}
      </svg>
      <div className="scale" aria-hidden="true">
        {scale.map((text, i) => (
          <span key={i}>{text}</span>
        ))}
        {/* In the corner the curve does not reach */}
        <i data-falling={falling}>{top[1]}</i>
        {mark && mark.x > max / 5 && <em style={{ right: `${100 - (mark.x / max) * 100}%` }}>{mark.before}</em>}
        {mark && <em style={{ left: `${(mark.x / max) * 100}%` }}>{mark.after}</em>}
      </div>
    </figure>
  );
}
const ceiling = (v: number, steps: readonly number[]) => steps.find((s) => v <= s) ?? steps.at(-1)!;

// One flick is six notches. Turned slowly they are six lines; faster than the
// threshold the wheel goes on by itself.
const NOTCHES = 6;
const FASTEST = 100;
const USUAL = 72;
export function DrumPlots({ drum }: { drum: Settings["drum"] }) {
  const rates = useMemo(() => Array.from({ length: 49 }, (_, i) => 4 + 2 * i), []);
  const lines = useMemo(() => rates.map((r): Point => [r, flick(drum, 1000 / r, NOTCHES).steps]), [rates, drum]);
  const run = useMemo(() => flick(drum, 1000 / USUAL, NOTCHES), [drum]);
  const slows = run.speeds.map((v, i): Point => [(i * TICK) / 1000, (v * 1000) / TICK]);
  const most = ceiling(Math.max(...lines.map(([, n]) => n)), [12, 24, 48, 96, 192, 384]);
  const seconds = ceiling(run.ms / 1000, [0.5, 1, 2, 4, 8]);
  const limit = 1000 / drum.flickMs;
  return (
    <div className="plots">
      <Plot
        title="回す速さと、進む行数"
        points={lines}
        max={FASTEST}
        top={[most, `${most} 行`]}
        at={rates.indexOf(USUAL)}
        read={(i) => {
          const slow = !drum.inertia || rates[i] <= limit;
          return i === rates.indexOf(USUAL) && !slow && run.speeds.length
            ? {
                text: (
                  <>
                    1 回弾くと <b>{run.steps}</b> 行、<b>{(run.ms / 1000).toFixed(1)}</b> 秒進みます
                  </>
                ),
                plain: `1 回弾くと ${run.steps} 行、${(run.ms / 1000).toFixed(1)} 秒進みます`,
              }
            : {
                text: (
                  <>
                    {NOTCHES} 段回すと <b>{lines[i][1]}</b> 行{slow ? "（1 段 1 行）" : ""}
                  </>
                ),
                plain: drum.inertia ? "この強さでは、弾いても慣性が付きません" : "回した分だけ進みます",
              };
        }}
        scale={["ゆっくり回す", "", "速く弾く"]}
        mark={drum.inertia ? { x: limit, before: "1 段 1 行", after: "ここから慣性" } : undefined}
      />
      {drum.inertia && slows.length > 1 && (
        <Plot
          title="弾いたあとの減り方"
          points={slows}
          max={seconds}
          top={[200, "200 行/秒"]}
          at={Math.round(slows.length / 3)}
          read={(i) => {
            const [t, v] = slows[Math.min(i, slows.length - 1)];
            return {
              text: (
                <>
                  {t.toFixed(1)} 秒後に毎秒 <b>{Math.round(v)}</b> 行
                </>
              ),
              plain: `${t.toFixed(1)} 秒後に毎秒 ${Math.round(v)} 行`,
            };
          }}
          scale={["弾いた直後", "", `${seconds} 秒後`]}
          falling
        />
      )}
    </div>
  );
}

// Millimetres the surface of the ball moves, against what the screen does
const FAR = 20;
const counts = (mm: number) => (mm / 25.4) * BASE_CPI;
export function BallPlots({ pointer, scroll }: { pointer: Settings["pointer"]; scroll: Settings["scroll"] }) {
  const gain = pointer.gain / 1000;
  const travel = Array.from({ length: 41 }, (_, i) => i / 2);
  const middle = travel.length >> 1;
  const cursor = travel.map((mm): Point => [mm, Math.round(counts(mm) * gain)]);
  const page = travel.map((mm): Point => [mm, Math.floor((counts(mm) * gain) / scroll.step)]);
  const [far, long] = [ceiling(cursor.at(-1)![1], [1000, 2000, 3000]), ceiling(page.at(-1)![1], [15, 30, 60, 120, 180])];
  return (
    <div className="plots">
      <Plot
        title="カーソルの動き"
        points={cursor}
        max={FAR}
        top={[far, `${far.toLocaleString("en")} 点`]}
        at={middle}
        read={(i) => ({
          text: (
            <>
              {travel[i]} mm 転がすと <b>{cursor[i][1].toLocaleString("en")}</b> 点
            </>
          ),
          plain: `${travel[i]} mm 転がすと ${cursor[i][1]} 点進みます`,
        })}
        scale={["0 mm", `${Math.round(BASE_CPI * gain).toLocaleString("en")} CPI 相当`, `${FAR} mm`]}
        usual={gain === 1 ? undefined : [[0, 0], [FAR, counts(FAR)]]}
      />
      <Plot
        title="Nav ＋ ボールでスクロール"
        points={page}
        max={FAR}
        top={[long, `${long} 行`]}
        at={middle}
        read={(i) => ({
          text: (
            <>
              {travel[i]} mm 転がすと <b>{page[i][1]}</b> 行
            </>
          ),
          plain: `${travel[i]} mm 転がすと ${page[i][1]} 行進みます`,
        })}
        scale={["0 mm", `${(((scroll.step / gain) * 25.4) / BASE_CPI).toFixed(2)} mm で 1 行`, `${FAR} mm`]}
      />
    </div>
  );
}
