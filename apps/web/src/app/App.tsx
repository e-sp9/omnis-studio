import { useEffect, useLayoutEffect, useRef } from "react";
import { battery, onKeyboard, pending, sampleRelease, settingsSchema, unitKey, writesLive } from "@omnis/core";
import { Dots, layerKind, layerNames } from "@omnis/ui";
import { useStudio, type Studio } from "./useStudio";
import { changeText, noWay, unsupported, wayText, writeNotice } from "./text";
import { Stage } from "./Stage";
import { Icon } from "./Marks";
import { ComboPanel, CombosPanel } from "./Combos";
import { KeyPanel, Moving, Tri } from "./KeyPanel";
import { PointerPanel } from "./Pointer";
import { DevicePanel } from "./Device";
import { TesterPanel } from "./Tester";

// The keyboard as a whole, chosen the same way as a key: its state at a
// glance, and everything that is not about one key behind it
function DevicePill({ st }: { st: Studio }) {
  const { ui, s, snap, act, linked, real } = st,
    d = snap.device,
    u = snap.update;
  const type = s.draft.power.battery;
  const levels = [battery(d.left, type, true), battery(d.right, type, d.right === 0)];
  const pct = u.stage === "left" ? u.progress / 2 : u.stage === "done" ? 100 : u.stage === "check" || u.stage === "usb" ? 0 : 50 + (u.stage === "right" ? u.progress / 2 : 0);
  return (
    <button className="device" aria-pressed={ui.sel === "device"} disabled={ui.fwGo} onClick={() => act.open("device")}>
      <span>
        <i className={linked ? "connected" : "disconnected"} />
        {st.joining && !linked ? "接続しています" : !linked ? "未接続" : real ? "接続中" : "デモ接続中"}
        {linked && <b className="wire">{wayText(d.link)}</b>}
      </span>
      {linked && (
        <span className="levels">
          {levels.map(({ percent, state }, i) => (
            <span key={i} className={state === "正常" ? "level" : "level low"}>
              {i ? "R" : "L"}
              <i>
                <b style={{ width: (percent ?? 0) + "%" }} />
              </i>
              {percent === null ? "—" : percent + "%"}
            </span>
          ))}
        </span>
      )}
      <span className="mode">{s.draft.mode}</span>
      <span className="version">
        v{u.version}
        {ui.fwGo ? (
          <em>更新中 {Math.round(pct)}%</em>
        ) : (
          u.version !== u.target && (
            <em>
              <i className="dot" />
              更新あり
            </em>
          )
        )}
      </span>
    </button>
  );
}
function Header({ st }: { st: Studio }) {
  const { ui, act } = st;
  return (
    <header>
      <h1>
        <Dots value="OMNIS" />
        <span>Studio</span>
      </h1>
      <DevicePill st={st} />
      <div className="end">
        <button className="test" aria-pressed={ui.sel === "tester"} disabled={ui.fwGo} onClick={() => act.open("tester")}>
          <Icon name="keyboard" />
          <span>テスター</span>
        </button>
        <button className="theme" aria-label="ダークモード" aria-pressed={ui.theme === "dark"} onClick={act.theme}>
          <i />
        </button>
      </div>
    </header>
  );
}
function Layers({ st }: { st: Studio }) {
  const { ui, s, act, layer } = st;
  const d = s.draft;
  const testing = ui.sel === "tester";
  const changes = pending(s);
  return (
    <section className="layers" aria-label="レイヤー">
      <div className="tabs" role="group" aria-label="レイヤー">
        {layerNames.map((n, i) => (
          <button key={n} aria-pressed={layer === i} disabled={testing || ui.fwGo} onClick={() => act.layer(i)}>
            <span>0{i + 1}</span>
            {n}
            {changes.some((u) => u.kind === "key" && u.layer === i) && <i className="dot" />}
          </button>
        ))}
      </div>
      <button className="combos-open" aria-pressed={ui.sel === "combos" || ui.sel === "combo"} disabled={testing || ui.fwGo} onClick={() => act.open("combos")}>
        <Icon name="link" size={17} />
        同時押し
        <span>{d.combos.filter(Boolean).length}</span>
      </button>
      <div className="hands" role="group" aria-label="表示する側">
        {["左手", "右手"].map((side, i) => (
          <button
            key={side}
            aria-controls="board-scroll"
            onClick={() => {
              const viewport = document.getElementById("board-scroll")!;
              viewport.scrollLeft = i * viewport.scrollWidth;
            }}
          >
            {!i && <Icon name="back" size={14} />}
            {side}
            {!!i && <Icon name="next" size={14} />}
          </button>
        ))}
      </div>
      <p className="when">
        {layer === 0 ? (
          "親指の 02・03・04 を押している間、ほかのレイヤーが開きます"
        ) : (
          <>
            <b>{layerKind(d, layer)}</b>だけ開きます
          </>
        )}
      </p>
    </section>
  );
}
function Footer({ st }: { st: Studio }) {
  const { s, ui, act, linked, real } = st,
    changes = pending(s);
  // Written as it is made: nothing to press, nothing to count
  const flowing = writesLive(s) && (!!s.writing || s.queue.length > 0);
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  async function load(file: File) {
    const reject = (reason: string) => act.set({ ioMsg: "", ioError: "設定を読み込めません。" + reason });
    if (file.size > 1000000) return reject("1 MB 以下のファイルを選んでください。");
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return reject("JSON の形式を確認してください。");
    }
    const result = settingsSchema.safeParse(data);
    if (!result.success) {
      const issue = result.error.issues[0];
      const field = [...issue.path, ...(issue.code === "unrecognized_keys" ? issue.keys.slice(0, 1) : [])].join(
        ".",
      );
      return reject(field ? `「${field.slice(0, 48)}」が不正です。` : "設定の形式が合いません。");
    }
    act.arm({ guard: null, move: null, link: null, linking: false, sel: ui.sel === "combo" ? "combos" : ui.sel, slot: "tap", capture: false });
    act.dispatch({ type: "edit", draft: result.data, bulk: true });
    // The same keys on the same layer, twice: only the first can work
    const count = (list: unknown) => (Array.isArray(list) ? list.filter(Boolean).length : 0);
    const twice = count((data as { combos?: unknown }).combos) - count(result.data.combos);
    act.set({ ioMsg: `設定を読み込みました。${twice > 0 ? `同じキーの同時押しが重なっていたため、あとの ${twice} 件は除きました。` : ""}`, ioError: "" });
  }
  useEffect(() => {
    if (!ui.ioMsg && !ui.note && !ui.hint) return;
    const timer = setTimeout(() => act.set({ ioMsg: "", note: "", hint: "" }), 4000);
    return () => clearTimeout(timer);
  }, [ui.ioMsg, ui.note, ui.hint]);
  const status = writeNotice(s, ui.hint || ui.ioMsg || ui.note, ui.otherTab, ui.ioError);
  // An error stays until it is dealt with, so it does not hide the rest. After
  // a write that failed, there can be one more: the way back did not work.
  const more = s.failure ? ui.hint || ui.ioError : ui.ioError ? ui.hint : status;
  const notes = [status, more || (!st.supported.hid && !st.supported.bluetooth && (st.owed ? noWay : unsupported))].filter((n, i, all): n is string => !!n && all.indexOf(n) === i);
  return (
    <footer>
      <div className="history">
        {(["undo", "redo"] as const).map((a, i) => (
          <button
            key={a}
            // It keeps the focus when it runs out, so that one more Enter
            // does not go to the other button
            aria-disabled={!s[a].length || undefined}
            disabled={ui.fwGo}
            aria-label={i ? "やり直す" : "取り消す"}
            title={i ? "やり直す ⌘⇧Z" : "取り消す ⌘Z"}
            onClick={() => act.history(a)}
          >
            <Icon name={a} size={21} />
          </button>
        ))}
      </div>
      <div className="files">
        <button aria-label="JSON を読み込む" onClick={() => input.current?.click()}>
          <Icon name="in" />
          読み込む
        </button>
        <button aria-label="JSON を書き出す" onClick={act.exportFile}>
          <Icon name="out" />
          書き出す
        </button>
        <span>JSON</span>
        <input
          hidden
          type="file"
          ref={input}
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void load(f);
            e.target.value = "";
          }}
        />
      </div>
      <div className="notice" role="status">
        {notes.length > 0 && (
          <div>
            {notes.map((n) => (
              <span key={n}>{n}</span>
            ))}
          </div>
        )}
        {ui.ioError && (
          <button aria-label="エラーを閉じる" onClick={() => act.set({ ioError: "" })}>
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
      <div className="commit">
        {changes.length > 0 && !flowing ? (
          <details
            ref={menu}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.querySelector("summary")?.focus();
                e.currentTarget.open = false;
              }
            }}
          >
            <summary>
              <i className="dot" />
              未反映 {changes.length} 件<Icon name="down" size={14} />
            </summary>
            <div className="popover">
              {changes.map((u) => (
                <button
                  key={unitKey(u)}
                  onClick={() => {
                    act.show(u);
                    if (menu.current) menu.current.open = false;
                  }}
                >
                  {changeText(u, onKeyboard(s, u), s.draft)}
                </button>
              ))}
              <button className="revert" onClick={() => act.dispatch({ type: "discard" })}>
                すべて元に戻す
              </button>
            </div>
          </details>
        ) : (
          <span>
            {flowing ? (
              `反映しています${s.commit && s.commit.total > 3 ? ` ${s.commit.done}/${s.commit.total}` : ""}`
            ) : linked && !st.asking ? (
              <>
                <Icon name="check" />
                反映済み
              </>
            ) : (
              st.asking ? "未反映" : "未接続"
            )}
          </span>
        )}
        {st.asking ? (
          <button className="primary" disabled={ui.sel === "device"} onClick={() => act.open("device")}>
            Omnis を確認
            <Icon name="arrow" size={19} />
          </button>
        ) : (!linked || (changes.length > 0 && !flowing)) && (
          <button className="primary" disabled={st.joining || (linked && !!s.writing)} onClick={linked ? () => act.dispatch({ type: "commit" }) : act.connect}>
            {linked ? "変更を反映" : real || st.owed ? "Omnis をつなぐ" : "デモ機を接続"}
            <Icon name="arrow" size={19} />
          </button>
        )}
      </div>
    </footer>
  );
}
// Nothing is selected: what this is, what is new, and where to start
function Start({ st }: { st: Studio }) {
  const { ui, s, snap, act, linked } = st;
  const u = snap.update;
  const d = s.draft;
  if (ui.move)
    return (
      <div className="start">
        <Moving st={st} />
      </div>
    );
  if (ui.layer > 0) {
    const from = d.layers[0].findIndex((b) => b.hold === layerNames[ui.layer] || b.tap === layerNames[ui.layer]);
    return (
      <div className="start">
        <div className="eyebrow">0{ui.layer + 1}</div>
        <h2>{layerNames[ui.layer]}</h2>
        <p>{layerKind(d, ui.layer)}だけ開きます。指を離すと Base に戻ります。変えたいキーを図で選んでください。</p>
        {from >= 0 && (
          <button className="capture" onClick={() => act.arm({ move: { target: ui.layer, from, change: null } })}>
            開くキーを変える
          </button>
        )}
        {ui.layer === 3 && <Tri st={st} />}
      </div>
    );
  }
  return (
    <div className="start">
      <h2>変えたいところを、図で選んでください。</h2>
      <p>キーを選ぶと、次に打ったキーがそのまま割り当てになります。図の上の「同時押し」からは、一緒に押すキーを決められます。</p>
      {linked && u.version !== u.target && (
        <button className="news" onClick={() => act.open("device")}>
          <span>
            <i className="dot" />
            新しいファームウェア v{u.target}
          </span>
          {!st.real && <small>{sampleRelease.highlights[0].title}</small>}
          <Icon name="arrow" size={16} />
        </button>
      )}
      <ul className="entries">
        {(
          [
            ["音声入力のバー", 32],
            ["マクロバー", 39],
            ["ドラム", "dial"],
            ["トラックボール", "ball"],
          ] as const
        ).map(([name, id]) => (
          <li key={name}>
            <button onClick={() => act.select(id)}>
              {name}
              <Icon name="next" size={14} />
            </button>
          </li>
        ))}
      </ul>
      {!st.real && (st.supported.hid || st.supported.bluetooth) && (
        <button className="link own" onClick={() => act.open("device")}>
          お手元の Omnis をつなぐ
          <Icon name="next" size={14} />
        </button>
      )}
    </div>
  );
}
function Panel({ st }: { st: Studio }) {
  const { sel } = st.ui;
  const box = useRef<HTMLElement>(null);
  const subject = String(sel);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [subject]);
  return (
    <aside className="inspector" aria-label="設定" ref={box} data-of={typeof sel === "number" ? "key" : (sel ?? "start")}>
      {typeof sel === "number" ? (
        <KeyPanel key={sel} st={st} id={sel} />
      ) : sel === "combos" ? (
        <CombosPanel st={st} />
      ) : sel === "combo" ? (
        <ComboPanel st={st} />
      ) : sel === "device" ? (
        <DevicePanel st={st} />
      ) : sel === "tester" ? (
        <TesterPanel st={st} />
      ) : sel !== null ? (
        <PointerPanel st={st} />
      ) : (
        <Start st={st} />
      )}
    </aside>
  );
}
export function App() {
  const st = useStudio();
  // A removed button no longer has ancestors when React has finished
  // committing the new screen, so where it was is kept with it.
  const last = useRef<{ element: HTMLElement; region: string } | null>(null);
  useLayoutEffect(() => {
    const prev = last.current;
    if (!prev) return;
    const { element, region } = prev;
    if (element.isConnected && !element.matches(":disabled") && element.checkVisibility({ visibilityProperty: true })) return;
    const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    const lost = () => document.activeElement === document.body || document.activeElement === element;
    if (region === "firmware") focus(".firmware .primary:enabled");
    else if (region === "panel" && !st.ui.fwGo) {
      focus(".inspector .use[data-open=true] .record");
      if (lost()) focus(".inspector .identity .bare");
    }
    // The panel closed, or it was the drawing: back to the key
    if (lost() && region !== "firmware" && !st.ui.fwGo) focus('.board-area [tabindex="0"]');
    if (lost()) focus(st.ui.fwGo ? ".firmware h3" : ".device");
  });
  return (
    <div
      className="studio"
      onFocusCapture={(e) => {
        const at = (selector: string) => !!e.target.closest(selector);
        last.current = {
          element: e.target,
          region: at(".history") ? "history" : at(".firmware") ? "firmware" : at(".inspector") ? "panel" : "board",
        };
      }}
    >
      <Header st={st} />
      <main>
        <section className="workspace" aria-label="Omnis REV.0">
          <Layers st={st} />
          <Stage st={st} />
        </section>
        <Panel st={st} />
      </main>
      <Footer st={st} />
    </div>
  );
}
