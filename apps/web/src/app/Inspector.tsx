import { useEffect, useRef, useState } from "react";
import { actions, defaults, dialActions, drumDirections, keys, type Settings } from "@omnis/core";
import { ballAngle, describe, groups, layerNames, paletteLabel, where } from "@omnis/ui/proof";
import type { Studio } from "./useStudio";
import { Icon } from "./Marks";
import { short } from "./Stage";

const primary = defaults().layers[0];
const categories = [
  [
    "基本",
    ["Esc", "Tab", "Enter", "Bksp", "Del", "Space", "Shift", "Ctrl", "Alt", "GUI", "↑", "None", "←", "↓", "→"],
  ],
  ["英数", [...groups[0][1], ...groups[1][1]]],
  ["記号", groups.find((g) => g[0] === "記号")![1]],
  [
    "操作",
    [
      "Home",
      "End",
      "PgUp",
      "PgDn",
      "Primary",
      "Numbers",
      "Symbols",
      "Nav",
      "Left",
      "Middle",
      "Right",
      "Toggle",
      "PTT",
      "Profile",
      "Link",
      "Mac",
      "Windows",
    ],
  ],
  ["F1–12", groups.find((g) => g[0] === "F")![1]],
] as const;
const labels: Record<string, string> = {
  None: "なし",
  Bksp: "Backspace",
  Del: "Delete",
  Numbers: "Numbers",
  Symbols: "Symbols",
  Nav: "Nav",
  Toggle: "音声切替",
  PTT: "音声入力",
};
const name = (a: string, mode: Settings["mode"]) => labels[a] ?? paletteLabel(a, mode);
export function Toggle({ text, on, set }: { text: string; on: boolean; set: (value: boolean) => void }) {
  return (
    <button role="switch" className="toggle" aria-checked={on} onClick={() => set(!on)}>
      {text}
      <i />
    </button>
  );
}
function Palette({ st, id }: { st: Studio; id: number }) {
  const { s, ui, act } = st;
  const { mode, layers } = s.draft,
    binding = layers[ui.layer][id];
  const [category, setCategory] = useState(0),
    [query, setQuery] = useState(""),
    [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const clean = query.trim().toLowerCase();
  const results = clean
    ? actions
        .filter((a) => [a, describe(a, mode), name(a, mode)].some((v) => v.toLowerCase().includes(clean)))
        .sort((a, b) => Number(b.toLowerCase().startsWith(clean)) - Number(a.toLowerCase().startsWith(clean)))
    : categories[category][1];
  const values = results.map((a) => name(a, mode));
  const focusKey = () => document.querySelector<HTMLButtonElement>('.board-area [tabindex="0"]')?.focus();
  const assign = (a: string) => {
    act.assign(a);
    if (query || document.activeElement === search.current) {
      setQuery("");
      setIndex(0);
      if (ui.advance) search.current?.focus();
      else focusKey();
    }
  };
  useEffect(() => {
    if (query) setQuery("");
    const option = document.activeElement?.getAttribute("data-option");
    const next = option ? Number(option) : 0;
    if (index !== next) setIndex(next);
  }, [id, ui.layer, ui.slot]);
  const pick = primary[id].tap;
  return (
    <>
      <div className="identity">
        <div className={pick.length > 1 ? "letter word" : "letter"}>
          {keys[id].name === "macro" ? "Macro" : short(pick === "None" ? primary[id].hold : pick, "Mac")}
        </div>
        <div>
          <div className="eyebrow">
            {layerNames[ui.layer]} &nbsp; / &nbsp; {keys[id].side === "L" ? "LEFT" : "RIGHT"}
          </div>
          <h2>
            {where(keys[id])
              .split(" · ")
              .slice(1, 3)
              .join("・")
              .replace(/（.*?）| 1.*u/g, "")}
          </h2>
        </div>
        <button className="bare" aria-label="選択を解除" onClick={() => act.set({ sel: null, capture: false })}>
          <Icon name="close" />
        </button>
      </div>
      <div className="slots">
        {(["tap", "hold"] as const).map((slot) => (
          <button key={slot} aria-pressed={slot === ui.slot} onClick={() => act.set({ slot, capture: false })}>
            <small>{slot === "tap" ? "短押し" : "長押し"}</small>
            <b>{name(binding[slot], mode)}</b>
          </button>
        ))}
      </div>
      <button
        className="capture"
        aria-pressed={ui.capture}
        onClick={() => act.set({ capture: !ui.capture, hint: "" })}
      >
        <Icon name="keyboard" size={20} />
        {ui.capture ? "キーを押してください" : "キーを押して割り当てる"}
        {ui.capture && <kbd>Esc</kbd>}
      </button>
      <div className="find">
        <Icon name="search" size={19} />
        <input
          id="search"
          ref={search}
          value={query}
          autoComplete="off"
          aria-label="割り当てを検索"
          placeholder="キー名や機能を検索"
          onFocus={() => act.set({ capture: false })}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              setQuery("");
              setIndex(0);
              focusKey();
            } else if (e.key === "Enter" && results[index]) {
              e.preventDefault();
              assign(results[index]);
            } else if (["ArrowDown", "ArrowUp"].includes(e.key) && results.length) {
              e.preventDefault();
              const i = (index + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
              setIndex(i);
              document.querySelector(`[data-option="${i}"]`)?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
        {query ? (
          <button
            onClick={() => {
              setQuery("");
              setIndex(0);
              search.current?.focus();
            }}
            aria-label="検索をクリア"
          >
            <Icon name="close" size={16} />
          </button>
        ) : (
          <kbd>/</kbd>
        )}
      </div>
      {!clean && (
        <div className="categories">
          {categories.map(([label], i) => (
            <button
              key={i}
              aria-pressed={category === i}
              onClick={() => {
                setCategory(i);
                setIndex(0);
                act.set({ capture: false });
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        className={`palette ${clean ? "searching" : category === 1 || category === 2 ? "dense" : category === 3 ? "wide" : ""}`}
        key={clean || category}
        role="group"
        aria-label="割り当て候補"
        onKeyDown={(e) => {
          if (ui.capture || !e.key.startsWith("Arrow")) return;
          e.preventDefault();
          const columns = getComputedStyle(e.currentTarget).gridTemplateColumns.split(" ").length;
          const step = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (step) e.currentTarget.querySelector<HTMLButtonElement>(`[data-option="${index + step}"]`)?.focus();
        }}
      >
        {results.map((a, i) => (
          <button
            key={a}
            title={describe(a, mode)}
            aria-pressed={binding[ui.slot] === a}
            data-option={i}
            tabIndex={i === index ? 0 : -1}
            onFocus={() => setIndex(i)}
            className={clean && i === index ? "cursor" : ""}
            onClick={() => assign(a)}
          >
            {values[i]}
            {clean && <small>{a}</small>}
          </button>
        ))}
        {!results.length && <p>一致するキーがありません。</p>}
      </div>
      <div className="advance">
        <Toggle text="割り当てたら次のキーへ" on={ui.advance} set={(advance) => act.set({ advance })} />
      </div>
    </>
  );
}
function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  edit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  edit: (v: number, group: string) => void;
}) {
  const group = useRef("");
  const begin = () => (group.current = label + performance.now());
  return (
    <label className="slide">
      {label}
      <output>
        {unit === "×" ? (value / 1000).toFixed(2) : value}
        {unit}
      </output>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onPointerDown={begin}
        onFocus={begin}
        onKeyDown={(e) => {
          if (!e.repeat) begin();
        }}
        onChange={(e) => edit(+e.target.value, group.current)}
      />
    </label>
  );
}
function Accessory({ st }: { st: Studio }) {
  const { act, s, ui } = st,
    p = s.draft.pointer,
    isBall = ui.sel === "ball";
  return (
    <>
      <button className="back" onClick={() => act.set({ sel: ui.lastKey, slot: "tap" })}>
        <Icon name="back" />
        キーの編集に戻る
      </button>
      <div className="device-name">
        <div className="eyebrow">{isBall ? "RIGHT  /  Ø55 MM" : "LEFT  /  35°  /  Ø30.40 × 8.40 MM"}</div>
        <h2>{isBall ? "トラックボール" : "スクロールドラム"}</h2>
      </div>
      {isBall ? (
        <>
          <Slider
            label="軸の回転角度"
            min={-180}
            max={180}
            value={ballAngle(p)}
            unit="°"
            edit={(v, g) =>
              act.edit((d) => {
                const theta = (Math.PI * v) / 180;
                d.pointer.cos = Math.round(Math.cos(theta) * 1e4);
                d.pointer.sin = Math.round(Math.sin(theta) * 1e4);
              }, g)
            }
          />
          <Slider
            label="感度"
            min={100}
            max={3000}
            step={50}
            value={p.gain}
            unit="×"
            edit={(v, g) => act.edit((d) => (d.pointer.gain = v), g)}
          />
          <div className="switches">
            {(["swap", "invert_x", "invert_y"] as const).map((k, i) => (
              <Toggle
                key={k}
                text={["縦横を入れ替える", "左右を反転", "上下を反転"][i]}
                on={p[k]}
                set={(v) => act.edit((d) => (d.pointer[k] = v))}
              />
            ))}
          </div>
          <Slider
            label="クリックが有効な時間"
            min={0}
            max={2000}
            step={50}
            value={p.autoClickMs}
            unit=" ms"
            edit={(v, g) => act.edit((d) => (d.pointer.autoClickMs = v), g)}
          />
          <p>ボールを動かすと、J・K・L の位置のキーが一時的に左・中・右クリックに切り替わります。</p>
        </>
      ) : (
        <>
          <p>手前の 2 キーは 16.50 mm 角で、既定では上が左クリック、下が右クリックです。上段は音声入力バー（29.25 × 16.50 mm）、奥はマクロバー（16.50 × 34.66 mm）です。</p>
          {(["normal", "shift", "nav"] as const).map((slot, i) => (
            <div className="wheel-setting" key={slot}>
              <h3>
                {["そのまま回す", "Shift（左手の中央の親指キー）と併用", "Nav（右手の中央の親指キー）と併用"][i]}
              </h3>
              {dialActions.map((v) => (
                <button
                  key={v}
                  aria-pressed={s.draft.dial[slot] === v}
                  onClick={() => act.edit((d) => (d.dial[slot] = v))}
                >
                  {v.replace("スクロール", "")}
                </button>
              ))}
              <p>
                手前に引くと{drumDirections[s.draft.dial[slot]].pull}、奥に押すと
                {drumDirections[s.draft.dial[slot]].push}
              </p>
            </div>
          ))}
        </>
      )}
      <button className="revert" onClick={isBall ? act.revertBall : act.revertDial}>
        <Icon name="rotate" size={15} />
        変更前に戻す
      </button>
    </>
  );
}
export function Inspector({ st }: { st: Studio }) {
  const { sel } = st.ui;
  return (
    <aside className="inspector" aria-label="割り当て">
      {typeof sel === "number" ? (
        <Palette st={st} id={sel} />
      ) : sel !== null ? (
        <Accessory st={st} />
      ) : (
        <div className="empty">
          <Icon name="keyboard" size={34} />
          <h2>キーを選んでください</h2>
          <p>図のキーを選ぶか、手元のキーボードで変更したいキーを押します。</p>
          <button className="capture" onClick={() => st.act.select(13)}>
            F から始める
          </button>
        </div>
      )}
    </aside>
  );
}
