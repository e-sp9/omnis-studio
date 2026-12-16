import { useState } from "react";
import {
  actions,
  keys,
  label,
  shortcuts,
  dialActions,
  layers,
  rotation,
  type Settings,
} from "@omnis/core";
import { Board, Layers, Guide, type Selection } from "@omnis/ui";
type Props = { s: Settings; save: (s: Settings) => void };
function Pointer({ s, save }: Props) {
  const p = s.pointer;
  function patch(values: Partial<typeof p>) {
    save({ ...s, pointer: { ...p, ...values } });
  }
  const angle = Math.round((Math.atan2(p.sin, p.cos) * 180) / Math.PI);
  return (
    <>
      <div>
        <small>RIGHT　/　Ø55 mm</small>
        <h2>トラックボール</h2>
        <small>入力 (100, 0) → ({rotation(p)(100, 0).join(", ")})</small>
      </div>
      <label>
        角度　{angle}°
        <input
          type="range"
          min="-180"
          max="180"
          value={angle}
          onChange={(e) => {
            const a = (Number(e.target.value) * Math.PI) / 180;
            patch({
              cos: Math.round(10000 * Math.cos(a)),
              sin: Math.round(10000 * Math.sin(a)),
            });
          }}
        />
      </label>
      <label>
        倍率　{p.gain / 1000}×
        <input
          type="range"
          min="100"
          max="3000"
          step="50"
          value={p.gain}
          onChange={(e) => patch({ gain: +e.target.value })}
        />
      </label>
      <div>
        {(["swap", "invert_x", "invert_y"] as const).map((k, i) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={p[k]}
              onChange={() => patch({ [k]: !p[k] })}
            />
            {["XY 入替", "X 反転", "Y 反転"][i]}
          </label>
        ))}
      </div>
      <label>
        J / K / L　左・中・右クリック
        <br />
        {p.autoClickMs ? "移動後 " + p.autoClickMs + " ms" : "無効"}
        <input
          type="range"
          value={p.autoClickMs}
          max="2000"
          step="50"
          onChange={(e) => patch({ autoClickMs: +e.target.value })}
        />
      </label>
    </>
  );
}
export function Editor({ s, save }: Props) {
  const [layer, setLayer] = useState(0),
    [id, select] = useState<Selection>(34);
  function inspector() {
    if (id === "ball") return <Pointer s={s} save={save} />;
    if (id === "dial")
      return (
        <>
          <div>
            <small>LEFT　/　Ø20.4 mm</small>
            <h2>ダイヤル</h2>
          </div>
          {(["normal", "shift", "nav"] as const).map((k, i) => (
            <label key={k}>
              {["通常", "Shift と併用", "Nav と併用"][i]}
              <select
                value={s.dial[k]}
                onChange={(e) =>
                  save({ ...s, dial: { ...s.dial, [k]: e.target.value } })
                }
              >
                {dialActions.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
          ))}
        </>
      );
    const key = keys[id],
      binding = s.layers[layer][id];
    return (
      <>
        <div>
          <small>
            {key.side === "L" ? "LEFT" : "RIGHT"}　/　R{key.row} C{key.col}　·{" "}
            {key.units}u
          </small>
          <h2>
            {key.name === "voice"
              ? "Voice"
              : label(
                  binding.tap === "None" ? binding.hold : binding.tap,
                  s.mode,
                )}
          </h2>
        </div>
        {(["tap", "hold"] as const).map((k) => (
          <label key={k}>
            {k === "tap" ? "タップ" : "ホールド"}
            <select
              aria-label={k}
              value={binding[k]}
              onChange={(e) => {
                const next = structuredClone(s);
                next.layers[layer][key.id][k] = e.target.value;
                save(next);
              }}
            >
              {actions.map((a) => (
                <option key={a} value={a}>
                  {a === "None"
                    ? "なし"
                    : a +
                      (label(a, s.mode) !== a ? " · " + label(a, s.mode) : "")}
                </option>
              ))}
            </select>
          </label>
        ))}
        <div className="explain">
          <b>{layers[layer]}</b>
          <p>
            {id === 32
              ? "既定では短押しで連続入力を切り替え、300 ms 以上で押している間だけ入力します。"
              : id === 34 || id === 38
                ? "既定では単独で 300 ms 未満ならタップ、他のキーと組み合わせるとレイヤーが切り替わります。"
                : "選択中のレイヤーにだけ変更を反映します。"}
          </p>
        </div>
      </>
    );
  }
  return (
    <>
      <section>
        <Layers
          settings={s}
          layer={layer}
          setLayer={setLayer}
          mode={(mode) => save({ ...s, mode })}
        />
        <div className="surface">
          <Board settings={s} layer={layer} selected={id} select={select} />
        </div>
        <div className="line foot">
          <small>39 KEYS　 /　17 mm PITCH</small>
          <div>
            <button onClick={() => select("dial")}>ダイヤル</button>
            <button onClick={() => select("ball")}>トラックボール</button>
          </div>
          <small>キーを選んで編集</small>
        </div>
      </section>
      <section className="inspector">{inspector()}</section>
      <details>
        <summary>既定のショートカットと安全操作</summary>
        <Guide settings={s} />
        <p>
          右手の電池動作中に {shortcuts.shutdown.join(" + ")} を 5
          秒押して離すと停止します。再通電禁止の原因を取り除き、組み付けを確かめてから、右手に
          USB をつないで {shortcuts.unlock.join(" + ")} を 5
          秒押すと解除できます。
        </p>
      </details>
    </>
  );
}
