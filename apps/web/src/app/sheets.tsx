import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { dialActions, keys, rotation, shortcuts, updateBlock, type Settings } from "@omnis/core";
import {
  bindingText,
  describe,
  groups,
  LampFigure,
  layerNames,
  paletteLabel,
  slotLabel,
  where,
} from "@omnis/ui/proof";
import { backend } from "../sources";
import type { Studio } from "./useStudio";
import { blockText, rollbackText } from "./text";

const angleOf = (p: Settings["pointer"]) => Math.round((Math.atan2(p.sin, p.cos) * 180) / Math.PI);
function setAngle(d: Settings, a: number) {
  const r = (a * Math.PI) / 180;
  d.pointer.cos = Math.round(1e4 * Math.cos(r));
  d.pointer.sin = Math.round(1e4 * Math.sin(r));
}

function PhysicalToggle({ st }: { st: Studio }) {
  const on = st.ui.physical;
  return (
    <button
      type="button"
      className="tool"
      role="switch"
      aria-checked={on}
      data-act="physical"
      title="手元のキーボードでキーを押すと、図のそのキーが選ばれます"
      onClick={() => st.act.physical(!on)}
    >
      手元のキーで選ぶ {on ? "ON" : "OFF"}
    </button>
  );
}

export function SheetZero({ st }: { st: Studio }) {
  const ok = st.supported;
  return (
    <>
      <h2 className="ph">
        CONNECT
        <span className="state">
          <span className="stag">{ok ? "NOT CONNECTED" : "BROWSER NOT SUPPORTED"}</span>
          <span className="sja">{ok ? "未接続" : "このブラウザは非対応"}</span>
        </span>
      </h2>
      <div className="zero">
        <div>
          {ok ? (
            <>
              <h3>Omnis をつなぐと、いま入っているキー配列を読み込みます。</h3>
              <div className="acts">
                <button type="button" className="btn primary" data-act="connect" onClick={st.act.requestConnect}>
                  キーボードをつなぐ
                </button>
                <button type="button" className="link" data-act="trial" onClick={st.act.trial}>
                  実機なしで試す
                </button>
              </div>
              <p className="aside">
                手元に Omnis がなくても、キー配列の変更を試せます。いまの Studio は実機とまだ通信しません。「キーボードをつなぐ」も、仮想キーボードにつなぎます。
              </p>
            </>
          ) : (
            <>
              <div className="warn" role="alert">
                <b>このブラウザからはキーボードにつなげません。</b>
                接続には、パソコン版の Chrome か Edge が必要です。下のアドレスをコピーして、そちらで開いてください。
              </div>
              <div className="acts">
                <button type="button" className="btn primary" data-act="copy" onClick={st.act.copy}>
                  {st.ui.copied ? "コピーしました" : "アドレスをコピー"}
                </button>
                <button type="button" className="link" data-act="trial" onClick={st.act.trial}>
                  このまま実機なしで試す
                </button>
              </div>
              <p className="aside">
                {location.host}　配列を見たり試したりするだけなら、このブラウザのままで使えます。
              </p>
            </>
          )}
        </div>
        <ol className="flow">
          <li>
            <span className="no">1</span>
            <div>
              <b>電源を入れる</b>
              <p>背面のスライダーを入れると、Space と Enter の下が暖かい白で光る設計です（実機では未確認）。</p>
              <LampFigure />
            </div>
          </li>
          <li>
            <span className="no">2</span>
            <div>
              <b>パソコンとつなぐ</b>
              <p>ダイヤルのある左手を USB-C でつなぎます。Bluetooth だけで書き込めるかは、実機で確かめてから案内します。</p>
            </div>
          </li>
          <li>
            <span className="no">3</span>
            <div>
              <b>一覧から Omnis を選ぶ</b>
              <p>
                {ok ? "" : "Chrome か Edge でこのページを開きます。"}
                「キーボードをつなぐ」を押すと、ブラウザが機器の一覧を出します。Omnis を選んで「接続」を押します。
              </p>
            </div>
          </li>
        </ol>
      </div>
    </>
  );
}

export function SheetGuide({ st }: { st: Studio }) {
  const trial = st.ui.conn === "trial",
    live = st.s.mode === "live" && st.linked;
  return (
    <>
      <h2 className="ph">
        EDIT
        <span className="state">
          <span className="stag">{trial ? "TRIAL" : "CONNECTED"}</span>
          <span className="sja">{trial ? "試用モード：キーボードには書き込みません" : `${st.kb}の配列を読み込みました`}</span>
          <PhysicalToggle st={st} />
        </span>
      </h2>
      <ol className="guide">
        <li>
          <span className="no">1</span>
          <div>
            <b>上の図でキーを選ぶ</b>
            <p>
              ダイヤルとトラックボールも、図から選んで設定できます。
              {st.ui.physical ? "手元のキーボードでキーを押しても選べます。" : ""}
            </p>
          </div>
        </li>
        <li>
          <span className="no">2</span>
          <div>
            <b>割り当てを選ぶ</b>
            <p>選んだ時点で図に反映されます。変えたキーには角に印が付きます。</p>
          </div>
        </li>
        <li>
          <span className="no">3</span>
          <div>
            <b>{live ? "すぐ書き込まれる" : trial ? "キーボードをつないで書き込む" : `${st.kb}に書き込む`}</b>
            <p>
              {live
                ? "即時反映がオンの間は、変えるたびに書き込みます。直前の変更は帯の「取り消す」で戻せます。"
                : trial
                  ? "試用中の変更は、つないだあとも未書き込みのまま残ります。"
                  : `書き込むまで、${st.kb}は変わりません。いつでも元に戻せます。`}
            </p>
          </div>
        </li>
      </ol>
    </>
  );
}

export function SheetKey({ st }: { st: Studio }) {
  const { ui, s, act } = st;
  const id = ui.sel as number;
  const k = keys[id],
    m = s.draft.mode;
  const b = s.draft.layers[ui.layer][id],
    d = s.device.layers[ui.layer][id];
  const changed = b.tap !== d.tap || b.hold !== d.hold;
  // The palette is one Tab stop; arrow keys move inside it
  const [palFocus, setPalFocus] = useState<string | null>(null);
  const all = groups.flatMap((g) => g[1]);
  const stop = palFocus && all.includes(palFocus) ? palFocus : all.includes(b[ui.slot]) ? b[ui.slot] : all[0];
  function onPaletteKey(e: RKeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".pk")];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let j = -1;
    if (e.key === "ArrowRight") j = Math.min(items.length - 1, i + 1);
    else if (e.key === "ArrowLeft") j = Math.max(0, i - 1);
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = items.length - 1;
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // The button in the next line up or down, closest in x
      const r = items[i].getBoundingClientRect(),
        cx = r.left + r.width / 2,
        down = e.key === "ArrowDown";
      let score = Infinity;
      items.forEach((it, k) => {
        const q = it.getBoundingClientRect(),
          dy = down ? q.top - r.bottom : r.top - q.bottom;
        if (dy < -1) return;
        const sc = dy * 1000 + Math.abs(q.left + q.width / 2 - cx);
        if (sc < score) [score, j] = [sc, k];
      });
    } else return;
    if (j < 0 || j === i) return;
    e.preventDefault();
    setPalFocus(items[j].dataset.v ?? null);
    items[j].focus();
  }
  const cur = b[ui.slot],
    was = d[ui.slot];
  let hint: string;
  if (id === 32)
    hint = `音声入力キーです。短く押すと切り替え（${shortcuts[m].Toggle}）、押し続ける間だけ入力（${shortcuts[m].PTT}）にもできます。`;
  else if (b.hold !== "None")
    hint = `${shortcuts.holdMs} ms より短く離すと「短く押す」、それより長く押すと「押し続ける」の動作になります。`;
  else if ((id === 13 || id === 16) && ui.layer === 0) hint = `F と J を同時に押すと ${shortcuts[m].combo}（入力の切り替え）を送ります。`;
  else hint = `変更は ${layerNames[ui.layer]} レイヤーのこのキーだけに反映されます。`;
  return (
    <>
      <h2 className="ph">
        KEY
        <span className="state">
          <span className="stag">
            LAYER 0{ui.layer + 1} · {layerNames[ui.layer].toUpperCase()}
          </span>
          <span className="sja">{changed ? "未書き込みの変更あり" : ui.conn === "trial" ? "既定のまま" : `${st.kb}と同じ`}</span>
          <PhysicalToggle st={st} />
        </span>
      </h2>
      <div className="cols keycols">
        <div className="kleft">
          <p className="where">{where(k)}</p>
          <div className="capbox" role="radiogroup" aria-label="どちらの押し方に割り当てるか">
            {(["tap", "hold"] as const).map((slot) => (
              <button
                key={slot}
                type="button"
                className={`slot${slot === "hold" ? " hold" : ""}`}
                role="radio"
                aria-checked={ui.slot === slot}
                data-act="slot"
                data-v={slot}
                onClick={() => act.set({ slot, capture: false })}
              >
                <span className="sl">
                  <b>{slot === "tap" ? "短く押す" : "押し続ける"}</b>
                  <i className={`press ${slot === "tap" ? "s" : "l"}`} />
                </span>
                <strong>{slotLabel(b[slot], m)}</strong>
              </button>
            ))}
          </div>
          {changed && (
            <p className="delta">
              書き込み前 <b>{bindingText(d, s.device.mode)}</b> → いま <b className="now">{bindingText(b, m)}</b>
              <button type="button" className="link" data-act="revert" onClick={act.revertKey}>
                このキーを戻す
              </button>
            </p>
          )}
          <p className="hint">{hint}</p>
        </div>
        <div className="palhead">
          <span>
            {/* While waiting, the prompt takes the label's place (no extra line) */}
            <b id="pal-h" role={ui.capture ? "status" : undefined}>
              {ui.capture
                ? "割り当てたいキーを、いまお使いのキーボードで押してください（Esc でやめる）"
                : `「${ui.slot === "tap" ? "短く押す" : "押し続ける"}」に割り当てる内容`}
            </b>
          </span>
          <div className="tools">
            <button
              type="button"
              className="tool"
              aria-pressed={ui.capture}
              data-act="capture"
              onClick={() => act.set({ capture: !ui.capture })}
            >
              キーを押して選ぶ
            </button>
            <button type="button" className="tool" aria-pressed={cur === "None"} data-act="assign" data-v="None" onClick={() => act.assign("None")}>
              なしにする
            </button>
          </div>
        </div>
        <div className="pal" role="toolbar" aria-labelledby="pal-h" onKeyDown={onPaletteKey}>
            {groups.map(([g, list]) => {
              const pk = (a: string) => (
                <button
                  key={a}
                  type="button"
                  className={`pk${a === was && changed && a !== cur ? " was" : ""}`}
                  aria-pressed={a === cur}
                  tabIndex={a === stop ? 0 : -1}
                  onFocus={() => setPalFocus(a)}
                  title={describe(a, m)}
                  data-act="assign"
                  data-v={a}
                  onClick={() => act.assign(a)}
                >
                  {paletteLabel(a, m)}
                </button>
              );
              // The label stays on the same line as the group's first button
              return (
                <div className="grp" key={g} role="group" aria-label={g}>
                  <span className="glh">
                    <span className="gl" aria-hidden="true">
                      {g}
                    </span>
                    {pk(list[0])}
                  </span>
                  {list.slice(1).map(pk)}
                </div>
              );
            })}
        </div>
      </div>
    </>
  );
}

export function SheetDial({ st }: { st: Studio }) {
  const { s, act } = st,
    m = s.draft.mode;
  const dirty = JSON.stringify(s.draft.dial) !== JSON.stringify(s.device.dial);
  const kl = (id: number) => bindingText(s.draft.layers[0][id], m);
  const rows = [
    ["normal", "そのまま回す", "どのキーも押していないとき"],
    ["shift", `${kl(33)} を押しながら回す`, "左手・親指の中央キー"],
    ["nav", `${kl(37)} を押しながら回す`, "右手・親指の中央キー"],
  ] as const;
  return (
    <>
      <h2 className="ph">
        DIAL
        <span className="state">
          <span className="stag">LEFT · Ø20.4 MM</span>
          <span className="sja">{dirty ? "未書き込みの変更あり" : `${st.kb}と同じ`}</span>
        </span>
      </h2>
      <div className="cols">
        <div>
          <p className="where">左手 · コーナー面 · 水平ダイヤル</p>
          <p className="hint flush">
            回したときの動きを、押しているキーごとに 3 通りまで決められます。レイヤーを切り替えても変わりません。
          </p>
          {dirty && (
            <p className="delta">
              <button type="button" className="link" data-act="revertdial" onClick={act.revertDial}>
                ダイヤルを書き込み前に戻す
              </button>
            </p>
          )}
        </div>
        <div className="rows">
          {rows.map(([key, title, sub]) => (
            <div className="row" key={key} data-row={key}>
              <span>
                <b>{title}</b>
                <small>{sub}</small>
              </span>
              <div className="choice" role="group" aria-label={title}>
                {dialActions.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={s.draft.dial[key] === v}
                    data-act="dial"
                    data-k={key}
                    data-v={v}
                    onClick={() =>
                      act.edit((d) => {
                        d.dial[key] = v;
                      })
                    }
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Compass({ angle, onAngle }: { angle: number; onAngle: (a: number, group: string) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<string | null>(null);
  const ticks = Array.from({ length: 24 }, (_, i) => {
    const r = i % 6 === 0 ? 8 : i % 3 === 0 ? 5 : 3;
    return <path key={i} className="tick" transform={`rotate(${i * 15})`} d={`M${52 - r} 0H52`} />;
  });
  function move(e: RPointerEvent<SVGSVGElement>) {
    const b = ref.current!.getBoundingClientRect();
    let a = Math.round((Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)) * 180) / Math.PI);
    if (!e.shiftKey) a = Math.round(a / 5) * 5;
    onAngle(a, drag.current!);
  }
  return (
    <svg
      ref={ref}
      className="cmp"
      id="cmp"
      viewBox="-75 -75 150 150"
      role="img"
      aria-label={`補正角度のダイヤル。いま ${angle}°。ドラッグで変更`}
      onPointerDown={(e) => {
        drag.current = `angle-${Date.now()}`;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => drag.current && move(e)}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {ticks}
      <circle className="rim" r="52" />
      <text x="0" y="-60">
        −90°
      </text>
      <text x="65" y="3">
        0°
      </text>
      <text x="0" y="67">
        90°
      </text>
      <text x="-63" y="3">
        180°
      </text>
      <path className="raw" d="M0 0H40M34 -5l6 5-6 5" />
      <g transform={`rotate(${angle})`}>
        <path className="out" d="M0 0H44M37 -6l7 6-7 6" />
        <rect className="knob" x="48" y="-5" width="8" height="10" />
      </g>
    </svg>
  );
}

// Drag on the pad as if rolling the ball; the dark line is where the pointer goes
function Pad({ pointer }: { pointer: Settings["pointer"] }) {
  const [lines, setLines] = useState<{ r: string[]; o: string[] }>({ r: [], o: [] });
  const state = useRef<{ rot: ReturnType<typeof rotation>; r: [number, number]; o: [number, number]; last: [number, number] } | null>(null);
  const key = JSON.stringify(pointer);
  useEffect(() => setLines({ r: [], o: [] }), [key]);
  const cl = (v: number, m: number) => Math.max(4, Math.min(m - 4, v)).toFixed(1);
  return (
    <svg
      className="pad"
      id="pad"
      viewBox="0 0 190 150"
      role="img"
      aria-label="試し書きの領域。ドラッグすると、ボールを転がした向きとポインタが動く向きを線で描きます"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        state.current = { rot: rotation(pointer), r: [95, 75], o: [95, 75], last: [e.clientX, e.clientY] };
        setLines({ r: ["95,75"], o: ["95,75"] });
      }}
      onPointerMove={(e) => {
        const p = state.current;
        if (!p) return;
        const dx = e.clientX - p.last[0],
          dy = e.clientY - p.last[1];
        p.last = [e.clientX, e.clientY];
        const [ox, oy] = p.rot(dx * 4, dy * 4);
        p.r = [p.r[0] + dx * 0.5, p.r[1] + dy * 0.5];
        p.o = [p.o[0] + ox / 8, p.o[1] + oy / 8];
        setLines((l) => ({ r: [...l.r, `${cl(p.r[0], 190)},${cl(p.r[1], 150)}`], o: [...l.o, `${cl(p.o[0], 190)},${cl(p.o[1], 150)}`] }));
      }}
      onPointerUp={() => (state.current = null)}
      onPointerCancel={() => (state.current = null)}
    >
      {lines.r.length === 0 && (
        <text x="95" y="78">
          ここでドラッグして確かめる
        </text>
      )}
      <polyline className="raw" points={lines.r.join(" ")} />
      <polyline className="out" points={lines.o.join(" ")} />
    </svg>
  );
}

export function SheetBall({ st }: { st: Studio }) {
  const { s, act } = st,
    p = s.draft.pointer,
    a = angleOf(p);
  const dirty = JSON.stringify(p) !== JSON.stringify(s.device.pointer);
  const session = useRef(0);
  const bump = () => session.current++;
  const toggles = [
    ["invert_x", "左右を逆にする"],
    ["invert_y", "上下を逆にする"],
    ["swap", "縦と横を入れ替える"],
  ] as const;
  return (
    <>
      <h2 className="ph">
        TRACKBALL
        <span className="state">
          <span className="stag">RIGHT · Ø55 MM</span>
          <span className="sja">{dirty ? "未書き込みの変更あり" : `${st.kb}と同じ`}</span>
        </span>
      </h2>
      <div className="ballgrid">
        <div>
          <Compass angle={a} onAngle={(v, g) => act.edit((d) => setAngle(d, v), g)} />
          <p className="padcap centred">
            矢印をドラッグして回す
          </p>
        </div>
        <div>
          <div className="field">
            <label htmlFor="ang">
              向きの補正<small>ボールを奥へ転がしてポインタが斜めに動くときに調整</small>
            </label>
            <input
              type="range"
              id="ang"
              min={-180}
              max={180}
              step={1}
              value={a}
              onPointerDown={bump}
              onKeyDown={bump}
              onChange={(e) => act.edit((d) => setAngle(d, +e.target.value), `ang-${session.current}`)}
            />
            <output htmlFor="ang">{a}°</output>
          </div>
          <div className="field">
            <label htmlFor="gain">ポインタの速さ</label>
            <input
              type="range"
              id="gain"
              min={100}
              max={3000}
              step={50}
              value={p.gain}
              onPointerDown={bump}
              onKeyDown={bump}
              onChange={(e) => act.edit((d) => void (d.pointer.gain = +e.target.value), `gain-${session.current}`)}
            />
            <output htmlFor="gain">×{(p.gain / 1000).toFixed(2)}</output>
          </div>
          <div className="field">
            <label htmlFor="auto">
              自動クリック<small>ボールを動かした直後だけ J K L が左・中・右クリックになる</small>
            </label>
            <input
              type="range"
              id="auto"
              min={0}
              max={2000}
              step={50}
              value={p.autoClickMs}
              onPointerDown={bump}
              onKeyDown={bump}
              onChange={(e) => act.edit((d) => void (d.pointer.autoClickMs = +e.target.value), `auto-${session.current}`)}
            />
            <output htmlFor="auto">{p.autoClickMs ? `${p.autoClickMs} ms` : "使わない"}</output>
          </div>
          <div className="field last">
            <span>動く向き</span>
            <div className="choice" role="group" aria-label="動く向き">
              {toggles.map(([k, t]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={p[k]}
                  data-act="ptog"
                  data-k={k}
                  onClick={() => act.edit((d) => void (d.pointer[k] = !d.pointer[k]))}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {dirty && (
            <p className="delta">
              <button type="button" className="link" data-act="revertball" onClick={act.revertBall}>
                トラックボールを書き込み前に戻す
              </button>
            </p>
          )}
        </div>
        <div>
          <Pad pointer={p} />
          <p className="padcap">
            <span>
              <i className="legend raw" />
              ボールを転がした向き
            </span>
            <span>
              <i className="legend out" />
              ポインタが動く向き
            </span>
          </p>
        </div>
      </div>
    </>
  );
}

export function SheetFirmware({ st }: { st: Studio }) {
  const { snap, ui, linked, act, release } = st,
    u = snap.update,
    d = snap.device;
  const live = ui.conn === "device" && linked;
  const fin = u.stage === "done" || u.version === u.target;
  const code = live ? updateBlock(d, u) : null;
  const blk = !live ? "更新するには、まずキーボードをつなぎます。" : code && code !== "same-version" ? blockText(code, d) : "";
  const running = u.stage === "left" || u.stage === "right" || u.stage === "leftVerified" || u.stage === "manual";
  const s1 = !live || blk ? "now" : "done";
  const s2 = fin || u.stage === "right" ? "done" : running ? "now" : s1 === "done" ? "now" : "wait";
  const s3 = fin ? "done" : u.stage === "right" ? "now" : "wait";
  const tag = { done: "済み", now: "いまここ", wait: "このあと" } as const;
  const back = u.stage === "rollback" ? rollbackText(u.cause) : null;
  const failedAt = u.interrupted === "right" ? 3 : 2;
  const adv = (n: number) =>
    back && back.advice && failedAt === n ? (
      <p className="alert" role="alert">
        {back.reason}
        {back.advice}
      </p>
    ) : null;
  const step = (n: number, cls: keyof typeof tag, title: string, body: string, extra: ReactNode, label?: string) => (
    <li className={`st is-${cls}`} data-step={n}>
      <span className="no">{n}</span>
      <div>
        <h3>
          {title}
          <span className="ss" id={n > 1 ? `fwss${n}` : undefined}>
            {label ?? tag[cls]}
          </span>
        </h3>
        <p>{body}</p>
        {extra}
      </div>
    </li>
  );
  const log = [
    "予定している更新の仕組みです。いまのファームウェアにはまだなく、実機では確かめていません。",
    "",
    `現在 ${u.version} / 更新ファイル ${u.target}${release?.sample ? "（見本）" : ""} / スロット ${u.slot}`,
    ...(release?.technical ?? []),
    "",
    `いまの段階: ${u.stage}${u.reason ? ` / ${u.reason}` : ""}`,
  ].join("\n");
  return (
    <>
      <h2 className="ph">
        UPDATE
        <span className="state">
          <span className="stag">{fin ? `${u.target} · UP TO DATE` : `${u.version} → ${u.target}`}</span>
          <span className="sja">{fin ? "左右とも最新です" : "左右のキーボードを順に更新します"}</span>
        </span>
      </h2>
      {backend.kind === "mock" && (
        <p className="demo-line" data-demo-note="">
          <span className="stag ghost">DEMO</span>
          更新するのは仮想キーボードです。実機のファームウェアは変わりません。
        </p>
      )}
      {release && !fin && (
        <section className="notes" aria-labelledby="notes-h">
          <div>
            <h3 id="notes-h">
              今回の更新内容
              {release.sample && <span className="stag ghost">見本</span>}
            </h3>
            <p className="meta">
              {release.version}　{release.date ?? "未公開"}
            </p>
          </div>
          <ul>
            {release.highlights.map((h) => (
              <li key={h.title}>
                {h.title}
                {h.detail && <small>{h.detail}</small>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {st.releaseError && (
        <p className="alert" role="alert">
          更新内容を読み込めませんでした。{st.releaseError}
        </p>
      )}
      <ol className="steps">
        {step(
          1,
          s1,
          "左手を USB でつなぐ",
          "ダイヤルのある左手に、データ通信できる USB-C ケーブルをつなぎます。右手は電源を入れて、そばに置いておきます。",
          blk && !running ? (
            <p className="alert" role="alert">
              {blk}
            </p>
          ) : null,
          s1 === "done" ? "済み" : "いまここ",
        )}
        {step(
          2,
          s2,
          "左手を更新",
          "「更新を始める」を押すと、左手に新しいファームウェアを書き込みます。終わるまでケーブルは抜きません。",
          u.stage === "manual" ? (
            <div className="alert" role="alert">
              左手が更新用のモードに自動で切り替わりませんでした。
              <ol>
                <li>左手の USB ケーブルを抜きます。</li>
                <li>復旧の操作をしてから、もう一度つなぎます。</li>
                <li>下のボタンを押すと、書き込みを続けます。</li>
              </ol>
              この手順はデモ用です。実機での切り替え方は、まだ決まっていません。
              <div className="acts">
                <button type="button" className="tool" data-act="fwmanual" onClick={act.fwManual}>
                  つなぎ直したので続ける
                </button>
              </div>
            </div>
          ) : (
            adv(2)
          ),
          u.stage === "left" ? `${u.progress}%` : u.stage === "leftVerified" ? "100%" : undefined,
        )}
        {step(
          3,
          s3,
          "右手へ自動で無線転送",
          "左手が終わると、続けて右手へ無線で送ります。操作はありません。触らずに待つだけです。",
          adv(3),
          u.stage === "right" ? `${u.progress}%` : undefined,
        )}
      </ol>
      <p className="safe">
        途中でケーブルが抜けたり電池が切れたりしても、左右とも自動で元のバージョンに戻り、そのまま使える設計です。キー配列とトラックボールの設定も、更新しても残す予定です（どちらも実機では未確認）。
      </p>
      <details className="tech" open={ui.techOpen} onToggle={(e) => act.set({ techOpen: e.currentTarget.open })}>
        <summary>技術的な詳細</summary>
        <pre id="fwlog">{log}</pre>
      </details>
    </>
  );
}
