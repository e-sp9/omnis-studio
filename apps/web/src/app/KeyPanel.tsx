import type { ReactNode } from "react";
import {
  anchors, both, defaults, dropMacro, guards, hidUsage, keys, layerActions, layerOf, macroProblem, macroSlot, macroSteps, occupied, onceTarget, unshifted,
  type Mod, type Mode, type Step,
} from "@omnis/core";
import { comboText, describe, keyName, keyText, layerKind, layerNames, modLabel, short, where } from "@omnis/ui";
import type { Slot, Studio } from "./useStudio";
import { Badges, Segments, Slider, Toggle } from "./Controls";
import { Recorder, word } from "./Recorder";
import { Icon } from "./Marks";
import { modsFor } from "./text";

const primary = defaults().layers[0];
export const place = (id: number) =>
  where(keys[id])
    .split(" · ")
    .slice(1, 3)
    .join("・")
    .replace(/（.*?）| ?1(\.\d+)?u| [\d.]+ mm/g, "");

// Whole keys for a purpose: the short press, and the long one if it has any
const presets: readonly (readonly [string, string, (m: Mode) => { tap: string; hold?: string }])[] = [
  ["音声入力", "短く押すと切り替え、押し続けている間だけ話せます", () => ({ tap: "Toggle", hold: "PTT" })],
  ["画面の一部を撮影", "範囲を選んで撮影します", (m) => ({ tap: m === "Mac" ? "Primary+Shift+4" : "Shift+GUI+S" })],
  ["コピーと貼り付け", "短く押すとコピー、長押しで貼り付け", () => ({ tap: "Primary+C", hold: "Primary+V" })],
  ["取り消しとやり直し", "短く押すと取り消し、長押しでやり直し", () => ({ tap: "Primary+Z", hold: "Primary+Shift+Z" })],
  ["日本語と英字の切り替え", "入力の言語を切り替えます", () => ({ tap: "Lang" })],
];

function Use({ label, open, onOpen, value, onRemove, children }: { label: string; open: boolean; onOpen: () => void; value: ReactNode; onRemove?: () => void; children?: ReactNode }) {
  return (
    <section className="use" data-open={open}>
      <div className="use-head">
        <button aria-expanded={open} onClick={onOpen}>
          <span>{label}</span>
          {!open && value}
        </button>
        {onRemove && (
          <button className="bare" aria-label={`${label}を取り除く`} title="取り除く" onClick={onRemove}>
            <Icon name="close" size={15} />
          </button>
        )}
      </div>
      {open && children}
    </section>
  );
}

function Steps({ st, tap }: { st: Studio; tap: string }) {
  const { s, ui, act } = st;
  const { mode } = s.draft;
  const slot = macroSlot(tap);
  const steps = macroSteps(s.draft, tap);
  const change = (f: (list: typeof steps) => void, step = ui.step) => {
    if (slot === null) return;
    act.apply(
      (d) => {
        const list = d.macros[slot]!.steps;
        f(list);
        if (!list.some((x) => "press" in x)) dropMacro(d, slot);
      },
      { step: Math.max(0, step), capture: false },
    );
  };
  // Why one more step does not fit, by the same rule the edit goes through
  const full = (step: Step) =>
    macroProblem(s.draft, { ...s.draft, macros: s.draft.macros.map((m, i) => (i === slot ? { steps: [...steps, step] } : m)) }) ?? undefined;
  const wait: Step = { wait: 100 };
  const [noKey, noWait] = [full({ press: "A" }), full(wait)];
  return (
    <>
      <ol className="steps" aria-label="手順">
        {steps.map((step, i) => (
          <li key={i} data-active={ui.slot === "step" && ui.step === i}>
            <span>{i + 1}</span>
            {"press" in step ? (
              <button aria-label={`手順 ${i + 1}: ${describe(step.press, mode)} を変更`} aria-pressed={ui.slot === "step" && ui.step === i} onClick={() => act.slot("step", { step: i })}>
                <Badges action={step.press} mode={mode} />
              </button>
            ) : (
              <label>
                <select value={step.wait} aria-label={`手順 ${i + 1}: 待つ時間`} onChange={(e) => change((l) => (l[i] = { wait: +e.target.value }))}>
                  {[...new Set([50, 100, 200, 300, 500, 1000, 2000, step.wait])].sort((a, b) => a - b).map((n) => (
                    <option key={n} value={n}>
                      {n < 1000 ? `${n} ミリ秒` : `${n / 1000} 秒`}
                    </option>
                  ))}
                </select>
                待つ
              </label>
            )}
            <button className="bare" aria-label={`手順 ${i + 1} を消す`} onClick={() => change((l) => l.splice(i, 1), Math.min(ui.step, steps.length - 2))}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ol>
      <div className="adds">
        <button
          aria-pressed={ui.slot === "step" && ui.step >= steps.length}
          disabled={!!noKey}
          title={noKey}
          onClick={() => act.slot("step", { step: steps.length })}
        >
          ＋ 次のキー
        </button>
        <button
          disabled={!steps.length || "wait" in steps[steps.length - 1] || !!noWait}
          title={noWait}
          onClick={() => change((l) => l.push(wait), steps.length + 1)}
        >
          ＋ 待ち時間
        </button>
      </div>
      <Recorder st={st} label={ui.step >= steps.length ? `手順 ${steps.length + 1}` : `手順 ${ui.step + 1}`} />
    </>
  );
}

// The question asked before the last way into a layer goes
function Guard({ st }: { st: Studio }) {
  const { ui, s, act } = st;
  const g = ui.guard!;
  const target = g.lost[0];
  const name = `0${target + 1} ${layerNames[target]}`;
  return (
    <div className="guard" role="alertdialog" aria-labelledby="guard-title" aria-describedby="guard-text">
      <h3 id="guard-title">
        <i className="dot" />
        {name} を開くキーがなくなります
      </h3>
      <p id="guard-text">
        {`いまは ${layerKind(s.draft, target)}、${layerNames[target]} レイヤーが開きます。この変更をすると、開く方法がなくなります。`}
      </p>
      <button className="primary" autoFocus onClick={() => act.set({ guard: null })}>
        変更しない
      </button>
      {g.lost.length === 1 && (
        <button className="capture" onClick={() => act.arm({ guard: null, move: { target, from: g.from, change: g.change } })}>
          別のキーに移してから変更する
        </button>
      )}
      <button className="link" onClick={() => act.apply(g.change, {}, true)}>
        {layerNames[target]} を使わないので、このまま変更する
      </button>
    </div>
  );
}

function More({ st, id }: { st: Studio; id: number }) {
  const { s, ui, act } = st;
  const d = s.draft;
  const { mode } = d;
  const b = d.layers[ui.layer][id];
  const swappable = Object.hasOwn(hidUsage, b.tap) || Object.hasOwn(unshifted, b.tap);
  const swaps = d.swaps.flatMap((w, at) => (w && w.key === b.tap ? [{ ...w, at }] : []));
  const once = onceTarget(b.tap);
  const mods = modsFor(mode);
  return (
    <details className="more" open={ui.slot === "swap" || ui.slot === "double" || ui.slot === "again" || undefined}>
      <summary>
        ほかの使い方
        <Icon name="down" size={14} />
      </summary>
      <div className="way">
        <h3>次の 1 打だけに効かせる</h3>
        <p>押して離すと、次に打つキーだけに付きます。押し続ける必要はありません。</p>
        <div className="chips" role="group" aria-label="次の 1 打だけに効かせる">
          {([...mods, "Numbers", "Symbols", "Nav"] as const).map((m) => {
            const layer = layerOf(m);
            return (
              <button key={m} aria-pressed={once === m} onClick={() => (act.arm({ slot: "tap" }), act.apply((n) => (n.layers[ui.layer][id].tap = once === m ? "None" : `Once:${m}`)))}>
                {layer ? layerNames[layer] : modLabel(m as Mod, mode)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="way">
        <h3>修飾キーと一緒のときだけ、別のキーにする</h3>
        {!swappable ? (
          <p>文字や記号、Backspace などが割り当てられたキーで使えます。</p>
        ) : (
          <>
            <p>「{word(b.tap, mode)}」が割り当てられているすべてのキーで働きます。</p>
            {swaps.map((w) => (
              <div className="rule" key={w.at}>
                <button aria-pressed={ui.slot === "swap" && ui.swapMod === w.mod} onClick={() => act.slot("swap", { swapMod: w.mod })}>
                  <kbd>{modLabel(w.mod, mode)}</kbd>
                  <span>＋</span>
                  <kbd>{word(b.tap, mode)}</kbd>
                  <Icon name="arrow" size={15} />
                  <Badges action={w.out} mode={mode} />
                </button>
                <button className="bare" aria-label="この置き換えを消す" onClick={() => act.apply((n) => (n.swaps[w.at] = null), { slot: "tap" })}>
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
            <div className="chips" role="group" aria-label="一緒に押す修飾キー">
              {mods
                .filter((m) => !swaps.some((w) => w.mod === m))
                .map((m) => (
                  <button key={m} aria-pressed={ui.slot === "swap" && ui.swapMod === m} onClick={() => act.slot("swap", { swapMod: m })}>
                    ＋ {modLabel(m, mode)} と一緒のとき
                  </button>
                ))}
            </div>
            {ui.slot === "swap" && <Recorder st={st} label={`${modLabel(ui.swapMod, mode)} と一緒のとき`} />}
          </>
        )}
      </div>
      <div className="way">
        <h3>2 回押し、押してから長押し</h3>
        <p>
          2 回目を待つ間、1 回押しの反応が最大 {d.feel.holdMs} ミリ秒遅れます。文字を打たないマクロバーや音声バーに向いています。
        </p>
        {(["double", "again"] as const).map((slot) => (
          <Use
            key={slot}
            label={slot === "double" ? "2 回押し" : "押してから長押し"}
            open={ui.slot === slot}
            onOpen={() => act.slot(ui.slot === slot ? "tap" : slot, { capture: ui.slot !== slot })}
            value={b[slot] ? <Badges action={b[slot]!} mode={mode} /> : <span className="add">＋</span>}
            onRemove={b[slot] ? () => act.apply((n) => delete n.layers[ui.layer][id][slot], { slot: "tap" }) : undefined}
          >
            <Recorder st={st} label={slot === "double" ? "2 回押し" : "押してから長押し"} />
          </Use>
        ))}
      </div>
      <div className="way">
        <h3>便利なキー</h3>
        <div className="chips" role="group" aria-label="便利なキー">
          {(["CapsWord", "Repeat"] as const).map((a) => (
            <button key={a} title={describe(a, mode)} aria-pressed={b.tap === a} onClick={() => (act.arm({ slot: "tap" }), act.apply((n) => (n.layers[ui.layer][id].tap = a)))}>
              {a === "CapsWord" ? "次の 1 語だけ大文字" : "直前のキーをもう一度"}
            </button>
          ))}
        </div>
      </div>
      <Tri st={st} />
    </details>
  );
}

export function Tri({ st }: { st: Studio }) {
  const { s, act } = st;
  const names = [1, 2].map((l) => anchors(s.draft, l).filter((o) => o.how === "held")[0]?.ids.map((id) => keyName(s.draft, id)).join("＋"));
  return (
    <Toggle
      text={
        both(s.draft)
          ? `${names[0]} と ${names[1]} を同時に押している間も、04 Nav を開く`
          : "Numbers と Symbols を開くキーがそろうと、同時押しでも 04 Nav を開けます"
      }
      on={s.draft.tri}
      disabled={!both(s.draft) && !s.draft.tri}
      set={(on) => act.apply((d) => (d.tri = on))}
    />
  );
}

export function KeyPanel({ st, id }: { st: Studio; id: number }) {
  const { s, ui, act } = st;
  const d = s.draft;
  const { mode } = d;
  const b = d.layers[ui.layer][id];
  const pick = primary[id].tap;
  const slot = ui.slot;
  const open = (to: Slot) => act.slot(to);
  const steps = macroSlot(b.tap) !== null || slot === "step";
  const combos = d.combos.flatMap((c, at) => (c && c.layer === ui.layer && c.keys.includes(id) ? [{ c, at }] : []));
  const holdLayer = layerOf(b.hold) || layerOf(b.tap);
  const locked = ui.layer > 0 && occupied(d, ui.layer).includes(id);
  return (
    <>
      <div className="identity">
        <div className={pick.length > 1 ? "letter word" : "letter"}>
          {keys[id].name === "macro" ? "Macro" : short(pick === "None" ? primary[id].hold : pick, mode)}
        </div>
        <div>
          <div className="eyebrow">
            {layerNames[ui.layer]}・{keys[id].side === "L" ? "左手" : "右手"}
          </div>
          <h2>{place(id)}</h2>
        </div>
        <button className="bare" aria-label="選択を解除" onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      {ui.guard ? (
        <Guard st={st} />
      ) : ui.move ? (
        <Moving st={st} />
      ) : locked ? (
        <div className="locked">
          <p>
            このキーは {layerNames[ui.layer]} を開いている間、押したままになります。ここに割り当てても使われないため、変更できないようにしています。
          </p>
          <button className="capture" onClick={() => act.arm({ layer: 0, slot: "hold" })}>
            Base の割り当てを見る
          </button>
          <button className="capture" onClick={() => act.arm({ move: { target: ui.layer, from: id, change: null } })}>
            {layerNames[ui.layer]} を開くキーを変える
          </button>
        </div>
      ) : (
        <>
          {holdLayer > 0 && ui.layer === 0 && (
            <p className="keeps">
              <b>0{holdLayer + 1}</b>
              <span>{b.hold !== "None" ? "長押し" : "押している間"}で {layerNames[holdLayer]} を開きます</span>
              <button className="link" onClick={() => act.arm({ move: { target: holdLayer, from: id, change: null } })}>
                キーを移す
              </button>
            </p>
          )}
          {steps ? (
            <Use
              label="押したとき（順番に実行）"
              open={slot === "step"}
              onOpen={() => act.slot("step", { step: 0, capture: false })}
              value={<span className="count">{macroSteps(d, b.tap).length} 手順</span>}
              onRemove={() => {
                const first = macroSteps(d, b.tap).find((x) => "press" in x);
                act.apply((n) => (n.layers[ui.layer][id].tap = first && "press" in first ? first.press : "None"), { slot: "tap", step: 0 });
              }}
            >
              <Steps st={st} tap={b.tap} />
            </Use>
          ) : (
            <Use label="押したとき" open={slot === "tap"} onOpen={() => open("tap")} value={<Badges action={b.tap} mode={mode} />}>
              <Recorder st={st} label="押したとき" />
              <details className="presets">
                <summary>
                  用途から選ぶ
                  <Icon name="down" size={14} />
                </summary>
                {presets.map(([name, text, of]) => {
                  const p = of(mode);
                  return (
                    <button
                      key={name}
                      aria-pressed={b.tap === p.tap && (!p.hold || b.hold === p.hold)}
                      onClick={() => act.apply((n) => Object.assign(n.layers[ui.layer][id], p), { capture: false })}
                    >
                      <span>
                        {name}
                        <small>{text}</small>
                      </span>
                      <Badges action={p.tap} mode={mode} />
                    </button>
                  );
                })}
              </details>
            </Use>
          )}
          {(b.hold !== "None" || slot === "hold") && (
            <Use
              label="長押し"
              open={slot === "hold"}
              onOpen={() => open("hold")}
              value={<Badges action={b.hold} mode={mode} />}
              onRemove={() => (b.hold === "None" ? act.arm({ slot: "tap" }) : act.apply((n) => (n.layers[ui.layer][id].hold = "None"), { slot: "tap", capture: false }))}
            >
              <Recorder st={st} label="長押し" />
              <Feel st={st} />
            </Use>
          )}
          <div className="adds">
            {b.hold === "None" && slot !== "hold" && <button onClick={() => open("hold")}>＋ 長押し</button>}
            {!steps && (
              <button onClick={act.startSteps}>＋ 連続手順</button>
            )}
            <button onClick={() => act.linkFrom(id)}>＋ 同時押し</button>
          </div>
          {combos.map(({ c, at }) => (
            <button className="combo-row" key={at} onClick={() => act.combo(at)}>
              <Icon name="link" size={17} />
              <span>{comboText(d, c.keys, ui.layer)} の同時押し</span>
              <Badges action={c.out} mode={mode} />
            </button>
          ))}
          <More st={st} id={id} />
        </>
      )}
    </>
  );
}

export function Feel({ st }: { st: Studio }) {
  const { s, act } = st;
  const { feel } = s.draft;
  return (
    <div className="feel">
      <h3>誤って長押しになるのを防ぐ</h3>
      <Segments
        label="誤って長押しになるのを防ぐ"
        value={feel.guard}
        options={guards.map((g) => [g, g] as const)}
        set={(g) => act.apply((d) => (d.feel.guard = g))}
      />
      <p>
        {feel.guard === "標準"
          ? "長押しの途中で別のキーを押すと、すぐ長押しになります。親指のレイヤーキーに向いています。"
          : "速く打っている間と、同じ手で続けて打ったときは、長押しにしません。文字キーに長押しを付けたときに向いています。"}
      </p>
      <Slider
        label="長押しとみなすまでの時間"
        min={150}
        max={500}
        step={10}
        value={feel.holdMs}
        show={`${feel.holdMs} ミリ秒`}
        ends={["早く反応", "ゆっくり"]}
        edit={(v, g) => act.edit((d) => (d.feel.holdMs = v), g)}
      />
      <p>この 2 つの設定は、すべてのキーに共通です。</p>
    </div>
  );
}

export function Moving({ st }: { st: Studio }) {
  const { ui, act } = st;
  const { target, change } = ui.move!;
  return (
    <div className="guard" role="group" aria-label="開くキーを変える">
      <h3>
        <i className="dot" />
        {layerActions[target]} を開く新しいキーを、図で選んでください
      </h3>
      <p>
        長押しが空いているキーを選べます。{change ? "選ぶと、続けて先ほどの変更も反映します。" : "選んだキーを長押しすると、このレイヤーが開くようになります。"}
      </p>
      <button className="capture" onClick={() => act.arm({ move: null })}>
        やめる
      </button>
    </div>
  );
}

export function ComboPanel({ st }: { st: Studio }) {
  const { s, ui, act } = st;
  const d = s.draft;
  const { keys: ids, at } = ui.link ?? { keys: [], at: null };
  const ready = ids.length > 1;
  return (
    <>
      <div className="identity">
        <div>
          <div className="eyebrow">{layerNames[ui.layer]}</div>
          <h2>同時押し</h2>
        </div>
        <button className="bare" aria-label="選択を解除" onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      <div className="pair" aria-label={ready ? `${comboText(d, ids, ui.layer)} を同時に押す` : undefined}>
        {ids.map((id, i) => (
          <span key={id}>
            {i > 0 && <i>＋</i>}
            <kbd>{keyText(d, ui.layer, id)}</kbd>
          </span>
        ))}
        {ui.linking && ids.length < 3 && (
          <span>
            <i>＋</i>
            <kbd className="blank">？</kbd>
          </span>
        )}
      </div>
      {ui.guard ? (
        <Guard st={st} />
      ) : ui.move ? (
        <Moving st={st} />
      ) : !ready ? (
        <p>図で、一緒に押すキーをもう 1 つ選んでください。</p>
      ) : (
        <>
          <section className="use" data-open="true">
            <div className="use-head">
              <span>同時に押したとき</span>
            </div>
            <Recorder st={st} label="同時に押したとき" />
          </section>
          <div className="adds">
            <button aria-pressed={ui.linking} onClick={() => act.arm({ linking: !ui.linking })}>
              {ui.linking ? "選び終わる" : ids.length < 3 ? "＋ 3 つ目のキー、選び直し" : "キーを選び直す"}
            </button>
          </div>
          {ui.linking && <p>図のキーを押すと、加えたり外したりできます。</p>}
          <Slider
            label="同時とみなす時間の差"
            min={20}
            max={120}
            step={5}
            value={d.feel.comboMs}
            show={`${d.feel.comboMs} ミリ秒`}
            ends={["厳しい", "ゆるい"]}
            edit={(v, g) => act.edit((n) => (n.feel.comboMs = v), g)}
          />
          <p>すべての同時押しに共通です。速く打って誤って反応するときは、短くしてください。</p>
          {at !== null && (
            <button className="revert" onClick={() => act.removeCombo(at)}>
              この同時押しを消す
            </button>
          )}
        </>
      )}
    </>
  );
}
