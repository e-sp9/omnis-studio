import {
  ball,
  battery,
  dial,
  keys,
  label,
  layers,
  modes,
  project,
  projectCorner,
  rotation,
  shortcuts,
  type Settings,
  type Device,
} from "@omnis/core";
import "./ui.css";
export function Brand() {
  return (
    <strong className="brand">
      <i />
      Omnis <span>Studio</span>
    </strong>
  );
}
export function Tabs<T extends string>({
  items,
  current,
  change,
}: {
  items: readonly T[];
  current: T;
  change: (v: T) => void;
}) {
  return (
    <div className="tabs">
      {items.map((item) => (
        <button
          key={item}
          aria-pressed={current === item}
          onClick={() => change(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}
export function Layers({
  settings,
  layer,
  setLayer,
  mode,
}: {
  settings: Settings;
  layer: number;
  setLayer: (i: number) => void;
  mode: (m: Settings["mode"]) => void;
}) {
  return (
    <div className="line">
      <Tabs
        items={layers}
        current={layers[layer]}
        change={(v) => setLayer(layers.indexOf(v))}
      />
      <Tabs items={modes} current={settings.mode} change={mode} />
    </div>
  );
}
export function Cells({ device: d }: { device: Device }) {
  return (
    <div className="cells">
      {(["left", "right"] as const).map((side, i) => {
        const { percent, state } = battery(
          d[side],
          d.type,
          i === 0 && d.link === "USB + BLE",
        );
        return (
          <div key={side} className={state === "正常" ? "" : "low"}>
            <b>{i ? "R" : "L"}</b>
            <meter
              min="0"
              max="100"
              value={d.link === "未接続" ? 0 : (percent ?? 0)}
            />
            {d.link === "未接続"
              ? "—"
              : percent === null
                ? state
                : percent + "%"}
            <small>
              {d[side]} mV
              {state !== "正常" && percent !== null ? " · " + state : ""}
            </small>
          </div>
        );
      })}
    </div>
  );
}
export type Selection = number | "dial" | "ball";
export function Board({
  settings: s,
  layer,
  selected,
  select,
}: {
  settings: Settings;
  layer: number;
  selected?: Selection;
  select?: (id: Selection) => void;
}) {
  const wheel = projectCorner(dial);
  const [dx, dy] = rotation(s.pointer)(100, 0);
  function interaction(id: Selection, name: string) {
    return !select
      ? {}
      : {
          role: "button",
          tabIndex: 0,
          "aria-label": name,
          "aria-pressed": id === selected,
          onClick: () => select(id),
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              select(id);
            }
          },
        };
  }
  return (
    <svg
      className="board"
      viewBox="0 0 316 90"
      aria-label="Omnis 39 キー展開図"
    >
      <defs>
        <radialGradient id="sphere" cx=".34" cy=".26" r=".74">
          <stop stopColor="#696e71" />
          <stop offset=".58" stopColor="#303438" />
          <stop offset="1" stopColor="#14171a" />
        </radialGradient>
        <linearGradient id="metal" x2=".3" y2="1">
          <stop stopColor="#fdfdfc" />
          <stop offset=".65" stopColor="#d6d8d9" />
          <stop offset="1" stopColor="#b4b9bc" />
        </linearGradient>
      </defs>
      <g fill="url(#metal)" stroke="#9fa5a9" strokeWidth=".35">
        {[false, true].map((right) => (
          <path
            key={String(right)}
            transform={right ? "translate(316) scale(-1 1)" : ""}
            d="M1 22 Q1 18 4 17 L34 3 Q39 1 43 1 H84 Q90 1 90 7 V82 Q90 88 84 88 H26 Q18 88 13 82 L3 71 Q1 69 1 65 Z"
          />
        ))}
        <rect x="100" y="17" width="54" height="70" rx="7" />
        <circle cx="190" cy="52" r="31.5" />
      </g>
      <g
        transform={`translate(${wheel.x} ${wheel.y})`}
        {...interaction("dial", "ダイヤル")}
      >
        <circle className="rim" r={dial.diameter / 2} fill="#1d2022" />
        <circle
          r="9.5"
          fill="#35393d"
          stroke="#a8adb1"
          strokeDasharray=".24 .65"
          strokeWidth="1.25"
        />
        <path stroke="#fafafa" strokeWidth=".8" d="M0 -8v3" />
      </g>
      <g
        transform="translate(190 52)"
        {...interaction("ball", "トラックボール")}
      >
        <circle className="rim" r="29" fill="#090c0e" />
        <circle r={ball.diameter / 2} fill="url(#sphere)" />
        <g
          transform={`rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`}
          stroke="#eff0f0"
          fill="none"
          strokeWidth=".55"
        >
          <path d="M-6 0H6m-3 -3 3 3-3 3" />
        </g>
      </g>
      {keys.map((k) => {
        const { x, y, angle } = project(k),
          b = s.layers[layer][k.id],
          w = k.width,
          h = k.depth;
        const name =
          b.tap === "None"
            ? b.hold === "None"
              ? "—"
              : b.hold
            : b.tap === "Toggle"
              ? "Voice"
              : label(b.tap, s.mode);
        const size = Math.min(
          name.length === 1 ? 5.4 : 3.9,
          (w - 2) / (0.58 * name.length),
        );
        return (
          <g
            key={k.id}
            data-key={k.id}
            transform={`translate(${x} ${y}) rotate(${angle})`}
            {...interaction(k.id, `${k.side} ${k.name} · ${name}`)}
          >
            <rect
              className="rim"
              x={-w / 2 + 0.12}
              y={-h / 2 + 0.12}
              width={w - 0.24}
              height={h - 0.24}
              rx="2"
              fill={k.id === 32 ? "#844222" : "#121518"}
            />
            <rect
              x={-w / 2 + 0.7}
              y={-h / 2 + 0.55}
              width={w - 1.4}
              height={h - 2}
              rx="1.7"
              fill={k.id === 32 ? "#a8542c" : "#303438"}
              stroke="#ffffff35"
              strokeWidth=".23"
            />
            <text
              textAnchor="middle"
              fill="white"
              fontWeight="550"
              fontSize={size}
              y={size * 0.34 - 0.45}
            >
              {name}
            </text>
            {k.id === selected && (
              <path stroke="#ffb581" strokeWidth="1" d="M-3 5h6" />
            )}
          </g>
        );
      })}
    </svg>
  );
}
export function Guide({ settings: s }: { settings: Settings }) {
  return (
    <div className="guide">
      <span>F + J　{shortcuts[s.mode].combo}（45 ms 未満）</span>
      <span>
        ダイヤル　{s.dial.normal}　/　Shift　{s.dial.shift}　/　Nav{"　"}
        {s.dial.nav}
      </span>
      <span>
        Voice　{label("Toggle", s.mode)}　/　PTT　{label("PTT", s.mode)}
      </span>
    </div>
  );
}
