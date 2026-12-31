import { Fragment } from "react";
import { limits, type Settings } from "@omnis/core";
import { comboText, keyNames, layerNames } from "@omnis/ui";
import type { Studio } from "./useStudio";
import { Badges, badgeText, Slider } from "./Controls";
import { comboPresets, Guard, Moving, Presets } from "./KeyPanel";
import { Recorder } from "./Recorder";
import { Icon } from "./Marks";

// The keys of a combo as keycaps, each with a name of its own
function Caps({ d, layer, ids, more }: { d: Settings; layer: number; ids: readonly number[]; more?: boolean }) {
  return (
    <span className="pair">
      {keyNames(d, layer, ids).map((name, i) => (
        <Fragment key={ids[i]}>
          {i > 0 && <i>＋</i>}
          <kbd>{name}</kbd>
        </Fragment>
      ))}
      {more && (
        <>
          {ids.length > 0 && <i>＋</i>}
          <kbd className="blank">？</kbd>
        </>
      )}
    </span>
  );
}

function LayerSelect({ value, set, label }: { value: number; set: (layer: number) => void; label: string }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => set(+e.target.value)}>
      {layerNames.map((n, i) => (
        <option key={n} value={i}>
          {n}
        </option>
      ))}
    </select>
  );
}

function Together({ st }: { st: Studio }) {
  const { s, act } = st;
  const { comboMs } = s.draft.feel;
  return (
    <>
      <Slider
        label="同時とみなす時間の差"
        min={20}
        max={120}
        step={5}
        value={comboMs}
        show={`${comboMs} ミリ秒`}
        ends={["厳しい", "ゆるい"]}
        edit={(v, g) => act.edit((n) => (n.feel.comboMs = v), g)}
      />
      <p>すべての同時押しに共通です。速く打って誤って反応するときは、短くしてください。</p>
    </>
  );
}

function Outcome({ st, open }: { st: Studio; open?: boolean }) {
  const { s, ui, act } = st;
  const at = ui.link?.at ?? null;
  return (
    <>
      <Recorder st={st} label="同時に押したとき" />
      <Presets list={comboPresets} mode={s.draft.mode} open={open} chosen={(p) => at !== null && s.draft.combos[at]?.out === p.tap} pick={(p) => act.assign(p.tap)} />
    </>
  );
}

// Every combo there is. What one does, where it works and whether it stays
// is changed here; pointing at one shows its keys on the drawing.
export function CombosPanel({ st }: { st: Studio }) {
  const { s, ui, act } = st;
  const d = s.draft;
  const list = d.combos.flatMap((c, at) => (c ? [{ c, at }] : [])).sort((a, b) => a.c.layer - b.c.layer || a.at - b.at);
  const full = list.length >= limits.combos;
  return (
    <>
      <div className="identity">
        <div>
          <div className="eyebrow">
            {list.length} / {limits.combos}
          </div>
          <h2>同時押し</h2>
        </div>
        <button className="bare" aria-label="同時押しの一覧を閉じる" onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      {ui.guard ? (
        <Guard st={st} />
      ) : ui.move ? (
        <Moving st={st} />
      ) : (
        <>
          <button className="capture new" disabled={full} onClick={() => act.linkFrom()}>
            ＋ 同時押しを追加
          </button>
          <p className="aside">
            {full
              ? `同時押しは ${limits.combos} 個までです。追加するには、使わないものを消してください。`
              : list.length
                ? "2〜3 個のキーを一緒に押すと、別のキーとして働きます。"
                : "まだありません。2〜3 個のキーを一緒に押したときに、別のキーとして働かせることができます。"}
          </p>
          <ul className="combos" aria-label="登録済みの同時押し">
            {list.map(({ c, at }) => {
              const name = comboText(d, c.keys, c.layer);
              const open = ui.link?.at === at;
              const show = () => act.set({ mark: c.keys, peek: c.layer === ui.layer ? null : c.layer });
              const hide = () => act.set({ mark: [], peek: null });
              return (
                <li key={at} data-open={open} onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide}>
                  <div>
                    <button className="keys" aria-label={`${name} の同時押しを編集`} title="キーを選び直す、ほかの設定を開く" onClick={() => act.combo(at)}>
                      <Caps d={d} layer={c.layer} ids={c.keys} />
                    </button>
                    <Icon name="arrow" size={15} />
                    <button className="out" aria-expanded={open} aria-label={`${name} で出すキー ${badgeText(c.out, d.mode)} を変える`} title="出すキーを変える" onClick={() => act.comboOut(at)}>
                      <Badges action={c.out} mode={d.mode} />
                    </button>
                    <span className="end">
                      <LayerSelect value={c.layer} label={`${name} が働くレイヤー`} set={(layer) => act.comboLayer(at, layer)} />
                      <button className="bare" aria-label={`${name} の同時押しを消す`} title="消す" onClick={() => act.removeCombo(at)}>
                        <Icon name="close" size={14} />
                      </button>
                    </span>
                  </div>
                  {open && <Outcome st={st} />}
                </li>
              );
            })}
          </ul>
          <Together st={st} />
        </>
      )}
    </>
  );
}

// One of them, or a new one in two steps: the keys, then what they do
export function ComboPanel({ st }: { st: Studio }) {
  const { s, ui, act } = st;
  const d = s.draft;
  const { keys: ids, at } = ui.link ?? { keys: [], at: null };
  const adding = at === null;
  const ready = ids.length > 1;
  // One that is there, down to a single key for the moment
  const short = !adding && ui.linking && !ready;
  return (
    <>
      <div className="identity">
        <div>
          <button className="link back" onClick={() => act.open("combos")}>
            <Icon name="back" size={13} />
            一覧
          </button>
          <h2>{adding ? "同時押しを追加" : "同時押し"}</h2>
        </div>
        <button className="bare" aria-label={adding ? "追加をやめる" : "選択を解除"} onClick={adding ? act.unlink : act.clear}>
          <Icon name="close" />
        </button>
      </div>
      {ui.guard ? (
        <Guard st={st} />
      ) : ui.move ? (
        <Moving st={st} />
      ) : (
        <>
          <section className="step" data-now={ui.linking}>
            <h3>
              {adding && <b>1</b>}
              同時に押すキー
            </h3>
            <div aria-label={ready ? `${comboText(d, ids, ui.layer)} を同時に押す` : undefined}>
              <Caps d={d} layer={ui.layer} ids={ids} more={ui.linking && ids.length < 3} />
            </div>
            {ui.linking && (
              <p>
                {ready
                  ? "図のキーを押すと、加えたり外したりできます。"
                  : ids.length
                    ? "図で、一緒に押すキーをもう 1 つ選んでください。"
                    : `図で、一緒に押すキーを選んでください。${st.real ? "Omnis" : "手元のキーボードの同じ位置"}で同時に押しても選べます。`}
              </p>
            )}
            <div className="adds">
              {(ready || short) && (
                <button aria-pressed={ui.linking} disabled={short} onClick={() => (ui.linking ? act.linkDone() : act.arm({ linking: true, capture: false }))}>
                  {ui.linking ? "選び終わる" : ids.length < 3 ? "＋ 3 つ目のキー、選び直し" : "キーを選び直す"}
                </button>
              )}
              {short && <button onClick={act.linkDone}>やめる</button>}
              <LayerSelect value={ui.layer} label="働くレイヤー" set={(layer) => (at === null ? act.layer(layer) : act.comboLayer(at, layer))} />
            </div>
          </section>
          <section className="step" data-now={ready && !ui.linking}>
            <h3>
              {adding && <b>2</b>}
              出すキー
            </h3>
            {ready && !ui.linking ? <Outcome st={st} open={adding} /> : <p>同時に押すキーを選ぶと、ここで決められます。</p>}
          </section>
          {!adding && (
            <>
              <Together st={st} />
              <button className="revert" onClick={() => act.removeCombo(at)}>
                この同時押しを消す
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
