import { useEffect, useRef, useState } from "react";
import { layerOf, type Settings } from "@omnis/core";
import { Board, layerKind, layerNames, legend } from "@omnis/ui/proof";
import { Badges, Toggle } from "./Controls";
import { Icon } from "./Marks";
import type { Studio } from "./useStudio";
import { type Entry } from "./useTester";
import { comboText, keyText } from "./text";

const kinds: Record<Entry["kind"], string> = {
  tap: "押した",
  hold: "長押し",
  double: "2 回押し",
  again: "押してから長押し",
  combo: "同時押し",
  swap: "置き換え",
  macro: "連続手順",
  once: "次の 1 打だけ",
  layer: "レイヤー",
  click: "自動クリック",
};

// Things worth trying with these settings, played on the drawing
function trials(d: Settings) {
  const list: { name: string; steps: { ids: readonly number[]; ms: number }[] }[] = [];
  const hold = d.feel.holdMs + 260;
  d.combos.forEach((c) => c && c.layer === 0 && list.push({ name: `${comboText(d, c.keys, 0)} を同時に`, steps: [{ ids: c.keys, ms: 180 }] }));
  d.layers[0].forEach((b, id) => {
    const name = keyText(d, 0, id);
    if (b.tap.startsWith("Macro:")) list.push({ name: `${name} の連続手順`, steps: [{ ids: [id], ms: 80 }] });
    if (b.double) list.push({ name: `${name} を 2 回`, steps: [{ ids: [id], ms: 60 }, { ids: [id], ms: 60 }] });
    if (b.hold !== "None") list.push({ name: `${name} を長押し`, steps: [{ ids: [id], ms: hold }] });
  });
  return list.slice(0, 6);
}

export function TesterPanel({ st }: { st: Studio }) {
  const { s, ui, act, tester } = st;
  const d = s.draft;
  const { play } = tester;
  const [running, setRunning] = useState(false);
  // Off the button that opened this: Space and Enter are keys to try here
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <div className="identity">
        <div>
          <div className="eyebrow">書き込みはしません</div>
          <h2 ref={title} tabIndex={-1}>
            入力テスター
          </h2>
        </div>
        <button className="bare" aria-label="テスターを閉じる" onClick={() => act.open("tester")}>
          <Icon name="close" />
        </button>
      </div>
      <p>手元のキーボードを、同じ位置の Omnis のキーとして使えます。つないでいなくても、いまの設定どおりに反応します。図のキーも押せます。</p>
      <dl className="state">
        <div>
          <dt>レイヤー</dt>
          <dd>
            0{play.layer + 1} {layerNames[play.layer]}
          </dd>
        </div>
        <div>
          <dt>押しているキー</dt>
          <dd>{play.down.length ? play.down.map((id) => keyText(d, 0, id)).join(" ") : "なし"}</dd>
        </div>
        <div>
          <dt>次の 1 打</dt>
          <dd>{play.once ? legend(`Once:${play.once}`, d.mode) : play.caps ? "大文字" : "そのまま"}</dd>
        </div>
      </dl>
      <ol className="log" aria-label="反応したキー" aria-live="polite">
        {play.log.map((f) => (
          <li key={f.n} data-kind={f.kind}>
            <span>
              {comboText(d, f.ids, 0)}
              <small>{kinds[f.kind]}</small>
            </span>
            <span className="sent">
              {f.sent.length ? (
                f.sent.map((a, i) => <Badges key={i} action={a} mode={d.mode} />)
              ) : (
                <em>{layerOf(f.action) ? `${layerNames[layerOf(f.action)]} を開く` : legend(f.action, d.mode)}</em>
              )}
            </span>
          </li>
        ))}
        {!play.log.length && <li className="waiting">キーを押すと、ここに結果が出ます。</li>}
      </ol>
      <section className="part-of">
        <h3>画面から試す</h3>
        <div className="chips">
          {trials(d).map((t) => (
            <button
              key={t.name}
              disabled={running}
              onClick={() => {
                setRunning(true);
                void tester.run(t.steps).finally(() => setRunning(false));
              }}
            >
              <Icon name="play" size={12} />
              {t.name}
            </button>
          ))}
        </div>
      </section>
      <Toggle text="デスクトップの早見表を重ねて表示" on={ui.hud} set={(hud) => act.set({ hud })} />
      <p className="aside">⌘ や Ctrl を使うショートカットは、ブラウザーが先に使います。図のキーで試してください。Esc で終わります。</p>
    </>
  );
}

// The desktop app's window, as it looks over other work
export function Hud({ st }: { st: Studio }) {
  const { s, ui, tester } = st;
  const { down, layer } = tester.play;
  return (
    <div className="hud" role="img" aria-label={`デスクトップの早見表の見本。${layerNames[layer]} レイヤー、${down.length} キーを押しています`}>
      <div className="hud-tabs">
        {layerNames.map((n, i) => (
          <span key={n} data-now={i === layer}>
            0{i + 1} {n}
          </span>
        ))}
        <em>{layerKind(s.draft, layer)}</em>
      </div>
      <Board settings={s.draft} layer={layer} caseColor={ui.caseColor} down={down} />
    </div>
  );
}
