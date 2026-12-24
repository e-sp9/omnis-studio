import { useEffect, useRef } from "react";
import { battery, decode, modes, pending, unitKey } from "@omnis/core";
import { layerNames } from "@omnis/ui/proof";
import { useStudio, type Studio } from "./useStudio";
import { changeText, unsupported, writeNotice } from "./text";
import { Stage } from "./Stage";
import { Dots, Icon } from "./Marks";
import { Inspector, Toggle } from "./Inspector";
import { Firmware } from "./Firmware";
function Device({ st }: { st: Studio }) {
  const { ui, s, snap, act, linked } = st,
    d = snap.device;
  const levels = [battery(d.left, d.type, true), battery(d.right, d.type)];
  const open = ui.overlay === "device";
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(e: Event) {
      if (!wrap.current?.contains(e.target as Node)) act.set({ overlay: null });
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, [open, act]);
  return (
    <div className="device" ref={wrap}>
      <button aria-expanded={open} onClick={() => act.set({ overlay: open ? null : "device", capture: false })}>
        <i className={linked ? "connected" : "disconnected"} />
        {linked ? "デモ接続中" : "未接続"}
        {linked &&
          levels.map(({ percent, state }, i) => (
            <span key={i} className={state === "正常" ? "level" : "level low"}>
              {i ? "R" : "L"}{" "}
              <i>
                <b style={{ width: (percent ?? 0) + "%" }} />
              </i>{" "}
              {percent === null ? "—" : percent + "%"}
            </span>
          ))}
        <Icon name="down" size={14} />
      </button>
      {open && (
        <section className="popover">
          <h3>Omnis REV.0</h3>
          <p>仮想キーボードで操作を試せます。実機には反映されません。</p>
          {!st.supported && <p>{unsupported}</p>}
          {linked && (
            <>
              <label>
                電池の種類
                <select value={d.type} onChange={(e) => act.chem(e.target.value as typeof d.type)}>
                  <option>NiMH</option>
                  <option>アルカリ</option>
                </select>
              </label>
              <p>
                電池残量の目安　左 {levels[0].percent}%　右 {levels[1].percent}%
              </p>
            </>
          )}
          <Toggle text="打鍵でキーを選択" on={ui.physical} set={act.physical} />
          <Toggle
            text="変更をすぐに反映"
            on={s.mode === "live"}
            set={(on) => act.syncMode(on ? "live" : "batch")}
          />
          <button
            className="capture"
            disabled={ui.fwGo || !!s.writing}
            onClick={linked ? () => void act.disconnect() : act.connect}
          >
            {linked ? "デモ機の接続を解除" : "デモ機を接続"}
          </button>
          <a href="/licenses/omnis-rev0.txt" target="_blank" rel="noreferrer">
            3D model © e-sp9 · CC BY-NC-SA 4.0
          </a>
        </section>
      )}
    </div>
  );
}
function Header({ st }: { st: Studio }) {
  const { ui, act, snap } = st;
  return (
    <header>
      <h1>
        <Dots value="OMNIS" />
        <span>Studio</span>
      </h1>
      <nav aria-label="メイン">
        {(["keymap", "firmware"] as const).map((v, i) => (
          <button
            key={v}
            aria-current={ui.view === v ? "page" : undefined}
            disabled={i === 0 && ui.fwGo}
            onClick={() => act.view(v)}
          >
            {i ? "ファームウェア" : "キーマップ"}
            {i === 1 && snap.update.version !== snap.update.target && (
              <i className="dot" aria-label="更新あり" title="更新あり" />
            )}
          </button>
        ))}
      </nav>
      <div className="end">
        <Device st={st} />
        <button className="theme" aria-label="ダークモード" aria-pressed={ui.theme === "dark"} onClick={act.theme}>
          <i />
        </button>
      </div>
    </header>
  );
}
function Layers({ st }: { st: Studio }) {
  const { ui, s, act } = st;
  const changes = pending(s);
  return (
    <section className="layers" aria-label="レイヤーと OS">
      <div role="group" aria-label="レイヤー">
        {layerNames.map((n, i) => (
          <button
            key={n}
            aria-pressed={ui.layer === i}
            onClick={() => {
              act.layer(i);
              act.set({ capture: false });
            }}
          >
            <span>0{i + 1}</span>
            {n}
            {changes.some((u) => u.kind === "key" && u.layer === i) && <i className="dot" />}
          </button>
        ))}
      </div>
      <div className="os" role="group" aria-label="OS">
        {modes.map((m) => (
          <button key={m} aria-pressed={s.draft.mode === m} onClick={() => act.mode(m)}>
            {m}
          </button>
        ))}
      </div>
    </section>
  );
}
function Footer({ st }: { st: Studio }) {
  const { s, ui, act, linked } = st,
    changes = pending(s);
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  async function load(file: File) {
    try {
      if (file.size > 1000000) throw Error();
      const draft = decode(await file.text());
      act.dispatch({ type: "edit", draft, bulk: true });
      act.set({ ioMsg: "設定を読み込みました。" });
    } catch {
      act.set({ ioMsg: "設定を読み込めません。JSON の内容を確認してください。" });
    }
  }
  useEffect(() => {
    if (!ui.ioMsg && !ui.note && !ui.hint) return;
    const timer = setTimeout(() => act.set({ ioMsg: "", note: "", hint: "" }), 4000);
    return () => clearTimeout(timer);
  }, [ui.ioMsg, ui.note, ui.hint]);
  const status = ui.otherTab
    ? "別のタブで設定が変わりました。"
    : writeNotice(s, ui.ioMsg || ui.note || ui.hint) || (!st.supported && unsupported);
  return (
    <footer>
      <div className="history">
        {(["undo", "redo"] as const).map((a, i) => (
          <button
            key={a}
            disabled={!s[a].length}
            aria-label={i ? "やり直す" : "取り消す"}
            title={i ? "やり直す ⌘⇧Z" : "取り消す ⌘Z"}
            onClick={() => act.dispatch({ type: a })}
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
        {status}
      </div>
      <div className="commit">
        {changes.length ? (
          <details
            ref={menu}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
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
                    if (u.kind === "key") {
                      act.layer(u.layer);
                      act.select(u.id);
                    } else if (u.kind !== "mode") act.select(u.kind === "pointer" ? "ball" : "dial");
                    if (menu.current) menu.current.open = false;
                  }}
                >
                  {changeText(u, s.device, s.draft)}
                </button>
              ))}
              <button className="revert" onClick={() => act.dispatch({ type: "discard" })}>
                すべて元に戻す
              </button>
            </div>
          </details>
        ) : (
          <span>
            {linked ? (
              <>
                <Icon name="check" />
                反映済み
              </>
            ) : (
              "未接続"
            )}
          </span>
        )}
        <button
          className="primary"
          disabled={linked && (!changes.length || !!s.writing)}
          onClick={linked ? () => act.dispatch({ type: "commit" }) : act.connect}
        >
          {!linked ? "デモ機を接続" : s.writing ? "反映中" : "変更を反映"}
          <Icon name="arrow" size={19} />
        </button>
      </div>
    </footer>
  );
}
export function App() {
  const st = useStudio(),
    fw = st.ui.view === "firmware";
  return (
    <div className="studio">
      <Header st={st} />
      <main>
        <section className="workspace" aria-label="Omnis REV.0">
          {fw ? (
            <div className="fw-title">
              <h2>ファームウェア更新</h2>
              <span>Omnis &nbsp; REV.0</span>
            </div>
          ) : (
            <Layers st={st} />
          )}
          <Stage st={st} />
        </section>
        {fw ? <Firmware st={st} /> : <Inspector st={st} />}
      </main>
      {!fw && <Footer st={st} />}
    </div>
  );
}
