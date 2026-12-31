import { useEffect, useRef, useState } from "react";
import { actions, type Settings } from "@omnis/core";
import { describe, groups, modLabel, paletteLabel } from "@omnis/ui";
import { slotValue, strokes, type Studio } from "./useStudio";
import { Badges, Toggle } from "./Controls";
import { Icon } from "./Marks";
import { modsFor } from "./text";

const group = (name: string) => groups.find((g) => g[0] === name)![1];
const categories = [
  ["基本", ["Esc", "Tab", "Enter", "Bksp", "Del", "Space", "Shift", "Ctrl", "Alt", "GUI", "↑", "None", "←", "↓", "→"]],
  ["文字", [...group("文字"), ...group("数字")]],
  ["記号", group("記号")],
  [
    "操作",
    ["Home", "End", "PgUp", "PgDn", ...group("入力"), "Primary", ...group("レイヤー"), ...group("マウス"), ...group("音声"), ...group("本体")],
  ],
  ["F1–12", group("F")],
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
  Profile: "接続先を替える",
  Link: "USB / 無線",
};
// What else someone may look for, as it is read or by what it is for
const also: Record<string, string> = {
  Eisu: "えいすう 英語 半角",
  Kana: "カナ ひらがな 日本語",
  Lang: "にゅうりょくきりかえ 英語 日本語",
  Henkan: "へんかん",
  Muhenkan: "むへんかん",
};
export const word = (a: string, mode: Settings["mode"]) => labels[a] ?? paletteLabel(a, mode);

// The one place an assignment is made: press it, or open the list
export function Recorder({ st, label }: { st: Studio; label: string }) {
  const { ui, s, act } = st;
  const { mode } = s.draft;
  const value = slotValue(s.draft, ui);
  const { kept, down } = ui.rec;
  const mods = modsFor(mode);
  const showing = [...new Set([...mods, ...kept, ...down])].filter((m) => kept.includes(m) || down.includes(m));
  return (
    <div className="recorder">
      <button
        className="record"
        aria-pressed={ui.capture}
        title={`${label}の割り当て: ${describe(value, mode)}`}
        onClick={() => act.arm({ capture: !ui.capture })}
      >
        {ui.capture && showing.length > 0 ? (
          <span className="badges">
            {showing.map((m) => (
              <kbd key={m}>{modLabel(m, mode)}</kbd>
            ))}
            <kbd className="blank">…</kbd>
          </span>
        ) : ui.capture && ui.slot === "out" && value === "None" ? (
          <span className="badges">
            <kbd className="blank">？</kbd>
          </span>
        ) : (
          <Badges action={value} mode={mode} />
        )}
        <small>
          {ui.capture ? (
            <>
              <i className="dot" />
              キーを押してください
            </>
          ) : (
            "押して変更"
          )}
        </small>
      </button>
      <div className="with">
        <div className="mods" role="group" aria-label="一緒に押す修飾キー">
          {mods.map((m) => (
            <button key={m} aria-pressed={kept.includes(m)} onClick={() => act.keepMod(m)} title={describe(m, mode).split(/[ （]/)[0]}>
              {modLabel(m, mode)}
            </button>
          ))}
        </div>
        <button className="link" aria-expanded={ui.list} onClick={() => act.set({ list: !ui.list, capture: false })}>
          一覧から選ぶ
          <Icon name="down" size={14} />
        </button>
      </div>
      {kept.length > 0 && (
        <p className="tip">
          {ui.capture ? "続けて、最後のキーを押してください。" : "一覧で、一緒に押すキーを選んでください。"}
          <button className="link" onClick={act.modsOnly}>
            修飾キーだけにする
          </button>
        </p>
      )}
      {ui.list && <List st={st} value={value} />}
    </div>
  );
}

function List({ st, value }: { st: Studio; value: string }) {
  const { s, ui, act } = st;
  const { mode } = s.draft;
  const [category, setCategory] = useState(0),
    [query, setQuery] = useState(""),
    [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const clean = query.trim().toLowerCase();
  const allowed = (a: string) => ui.slot !== "step" || strokes(a);
  const results = (
    clean
      ? actions
          .filter((a) => [a, describe(a, mode), word(a, mode), also[a] ?? ""].some((v) => v.toLowerCase().includes(clean)))
          .sort((a, b) => Number(b.toLowerCase().startsWith(clean)) - Number(a.toLowerCase().startsWith(clean)))
      : categories[category][1]
  ).filter(allowed);
  // An undo can leave a shorter list than the one the cursor was in
  const cursor = Math.min(index, results.length - 1);
  const focusKey = () => document.querySelector<HTMLButtonElement>('.board-area [tabindex="0"]')?.focus({ preventScroll: true });
  const assign = (a: string) => {
    act.pick(a);
    if (query || document.activeElement === search.current) {
      setQuery("");
      setIndex(0);
      if (ui.advance) search.current?.focus({ preventScroll: true });
      else focusKey();
    }
  };
  useEffect(() => {
    if (query) setQuery("");
    const option = document.activeElement?.getAttribute("data-option");
    const next = option ? Number(option) : 0;
    if (index !== next) setIndex(next);
  }, [ui.sel, ui.layer, ui.slot, ui.step]);
  return (
    <div className="choices">
      <div className="find">
        <Icon name="search" size={18} />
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
            } else if (e.key === "Enter" && results[cursor]) {
              e.preventDefault();
              assign(results[cursor]);
            } else if (["ArrowDown", "ArrowUp"].includes(e.key) && results.length) {
              e.preventDefault();
              const i = (cursor + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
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
              key={label}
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
          if (step) e.currentTarget.querySelector<HTMLButtonElement>(`[data-option="${cursor + step}"]`)?.focus();
        }}
      >
        {results.map((a, i) => (
          <button
            key={a}
            title={describe(a, mode)}
            aria-pressed={value === a}
            data-option={i}
            tabIndex={i === cursor ? 0 : -1}
            onFocus={() => setIndex(i)}
            className={clean && i === cursor ? "cursor" : ""}
            onClick={() => assign(a)}
          >
            {word(a, mode)}
            {clean && describe(a, mode) !== word(a, mode) && <small>{describe(a, mode).slice(0, 18)}</small>}
          </button>
        ))}
        {!results.length && <p>一致するキーがありません。</p>}
      </div>
      {ui.sel !== "combo" && ui.slot === "tap" && (
        <Toggle text="割り当てたら次のキーへ" on={ui.advance} set={(advance) => act.set({ advance })} />
      )}
    </div>
  );
}
