import { useEffect, useRef } from "react";
import { battery, modes, pending, type Stage } from "@omnis/core";
import { activators, Board, Dot, layerNames, legend, type BoardFirmware } from "@omnis/ui/proof";
import { backend } from "../sources";
import { Band } from "./Band";
import { DemoPanel } from "./Demo";
import { DemoChooser, DeviceDrawer } from "./Overlays";
import { SheetBall, SheetDial, SheetFirmware, SheetGuide, SheetKey, SheetZero } from "./sheets";
import { useStudio, type Studio } from "./useStudio";

function boardFirmware(st: Studio): BoardFirmware {
  const u = st.snap.update,
    d = st.snap.device;
  const map: Record<Stage, BoardFirmware["stage"]> = {
    check: "idle",
    usb: "idle",
    manual: "idle",
    left: "left",
    leftVerified: "right",
    right: "right",
    done: "done",
    rollback: "idle",
  };
  const stage = u.version === u.target && u.stage !== "done" ? "done" : map[u.stage];
  return {
    stage,
    progress: u.stage === "left" || u.stage === "right" ? u.progress : 0,
    version: u.stage === "done" ? u.target : u.version,
    target: u.target,
    usb: st.linked && d.link === "USB + BLE" && d.fault !== "充電専用ケーブル",
  };
}

function Header({ st }: { st: Studio }) {
  const { ui, snap, linked, act } = st,
    u = snap.update,
    d = snap.device;
  const update = linked && u.version !== u.target;
  let chip;
  if (ui.conn === "none")
    chip = (
      <button type="button" className="chip" data-act="chip" onClick={st.supported ? act.requestConnect : act.trial}>
        <Dot state="off" />
        未接続
      </button>
    );
  else if (ui.conn === "trial")
    chip = (
      <button type="button" className="chip" data-act="device" aria-haspopup="dialog" onClick={() => act.set({ overlay: "device", ioMsg: "" })}>
        <Dot state="half" />
        試用
      </button>
    );
  else {
    const usb = d.link === "USB + BLE";
    const l = battery(d.left, d.type, usb),
      r = battery(d.right, d.type);
    const low = (b: ReturnType<typeof battery>) => b.state === "低残量" || b.state === "停止";
    chip = (
      <button type="button" className="chip" data-act="device" aria-haspopup="dialog" onClick={() => act.set({ overlay: "device", ioMsg: "" })}>
        <Dot state={linked ? "on" : "off"} />
        {linked ? (backend.kind === "mock" ? "仮想" : "接続中") : "切断"}
        {linked && (
          <>
            <span className={low(l) ? "low" : "wide"}>L {l.percent === null ? "—" : `${l.percent}%`}{low(l) ? " 電池交換" : ""}</span>
            <span className={low(r) ? "low" : "wide"}>R {r.percent}%{low(r) ? " 電池交換" : ""}</span>
          </>
        )}
        <span className="sr">。本体の状態を開く</span>
      </button>
    );
  }
  return (
    <header className="hdr">
      <div className="brand">
        <a className="name" href="https://e-sp9.dev/">
          RYOTA KATADA
        </a>
        <span className="type">
          <a href="https://e-sp9.dev/omnis">OMNIS</a> STUDIO
        </span>
        {backend.kind === "mock" && (
          <>
            <a className="demo-tag" href="#demo-note" aria-describedby="demo-note">
              DEMO
            </a>
            <span className="demo-head" aria-hidden="true">
              {demoNote}
            </span>
          </>
        )}
      </div>
      <nav className="nav" aria-label="Main">
        <button type="button" className="nv" data-act="view" data-v="keymap" aria-current={ui.view === "keymap" ? "page" : undefined} onClick={() => act.view("keymap")}>
          KEYMAP
        </button>
        <button type="button" className="nv" data-act="view" data-v="firmware" aria-current={ui.view === "firmware" ? "page" : undefined} onClick={() => act.view("firmware")}>
          FIRMWARE
          {update && (
            <>
              <span className="new" />
              <span className="sr">更新あり</span>
            </>
          )}
        </button>
        {chip}
        <button type="button" className="tsw" role="switch" aria-checked={ui.theme === "dark"} aria-label="ダークモード" data-act="theme" onClick={act.theme}>
          <span />
        </button>
      </nav>
    </header>
  );
}

function Edge({ st }: { st: Studio }) {
  const { ui, s, act } = st;
  const caseSeg = (
    <div className="seg" role="group" aria-label="筐体の色">
      {(["offwhite", "charcoal"] as const).map((c) => (
        <button key={c} type="button" aria-pressed={ui.caseColor === c} data-act="case" data-v={c} onClick={() => act.caseColor(c)}>
          {c === "offwhite" ? "OFF-WHITE" : "CHARCOAL"}
        </button>
      ))}
    </div>
  );
  if (ui.view === "firmware")
    return (
      <div className="edge">
        <span className="edge-title">OMNIS &nbsp;/&nbsp; LEFT → RIGHT</span>
        {caseSeg}
        <span className="frame-code">FW</span>
      </div>
    );
  const changed = new Set(pending(s).flatMap((u) => (u.kind === "key" ? [u.layer] : [])));
  return (
    <div className="edge">
      <div className="tabs" role="tablist" aria-label="レイヤー">
        {layerNames.map((n, i) => (
          <button key={n} type="button" className="tab" role="tab" aria-selected={i === ui.layer} data-act="layer" data-v={i} onClick={() => act.layer(i)}>
            <span className="n">0{i + 1}</span>
            {n.toUpperCase()}
            {changed.has(i) && (
              <>
                <span className="pmk" />
                <span className="sr">未書き込みの変更あり</span>
              </>
            )}
          </button>
        ))}
      </div>
      <div className="seg" role="group" aria-label="パソコンの種類">
        {modes.map((m) => (
          <button key={m} type="button" aria-pressed={s.draft.mode === m} data-act="mode" data-v={m} onClick={() => act.mode(m)}>
            {m === "Mac" ? "MAC" : "WIN"}
          </button>
        ))}
      </div>
      {caseSeg}
      <span className="frame-code">0{ui.layer + 1}A</span>
    </div>
  );
}

function Caption({ st }: { st: Studio }) {
  const { ui, s, snap } = st,
    u = snap.update;
  let label: string, kind: string;
  let hint = "";
  if (ui.view === "firmware") {
    label = u.stage === "left" || u.stage === "manual" ? "LEFT" : u.stage === "right" || u.stage === "leftVerified" ? "RIGHT" : u.stage === "done" || u.version === u.target ? u.target : u.version;
    kind = u.stage === "left" ? "USB で左手に書き込み中" : u.stage === "right" ? "左手から右手へ無線で転送中" : u.version === u.target ? "左右とも最新" : "いまのバージョン";
  } else {
    const ids = activators(s.draft, ui.layer);
    label = layerNames[ui.layer].toUpperCase();
    kind =
      ui.layer === 0
        ? "いつも有効なレイヤー"
        : ids.length
          ? `${ids.map((i) => legend(s.draft.layers[0][i].tap, s.draft.mode) || "親指キー").join(" か ")} を押している間`
          : "このレイヤーに切り替えるキーがありません";
    hint = ui.sel === null ? "キー、ダイヤル、ボールを選ぶと下で変更できます" : "";
  }
  return (
    <div className="caption">
      <div className="cap-name">
        <span className="cap-label">{label}</span>
        <span className="cap-kind">{kind}</span>
      </div>
      <span className="cap-hint">{hint}</span>
      <span className="cap-note" role="status">
        {ui.view === "keymap" ? ui.hint : ""}
      </span>
    </div>
  );
}

function Sheet({ st }: { st: Studio }) {
  const { ui } = st;
  if (ui.view === "firmware") return <SheetFirmware st={st} />;
  if (ui.conn === "none") return <SheetZero st={st} />;
  if (ui.sel === null) return <SheetGuide st={st} />;
  if (ui.sel === "dial") return <SheetDial st={st} />;
  if (ui.sel === "ball") return <SheetBall st={st} />;
  return <SheetKey st={st} />;
}

// What DEMO means, in words on the page
const demoNote = "いまは実機と通信しません。接続、書き込み、更新はすべて仮想キーボードでの再現です。";

// When the focused control disappears (a dialog closed, the zero-state sheet
// replaced after connecting, the start button gone after an update), focus
// would fall to <body>. Move it to the next useful place instead: the band's
// main button, else the band's message, else the diagram.
function useFocusRecovery(deps: unknown[]) {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => (last.current = e.target as Element);
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  }, []);
  useEffect(() => {
    const lost = last.current && !last.current.isConnected;
    if (!lost || (document.activeElement && document.activeElement !== document.body)) return;
    if (document.querySelector("dialog[open]")) return;
    // A primary button invites the next step; otherwise the band's message
    // (it says what happened) rather than a button that could cancel
    const target =
      document.querySelector<HTMLElement>(".band .bbtn.primary") ??
      document.querySelector<HTMLElement>(".band .bmsg") ??
      document.querySelector<SVGGElement>('.board-area [data-part][tabindex="0"]');
    target?.focus();
  }, deps);
}

export function App() {
  const st = useStudio();
  const { ui, s, snap, linked, act, reduce, release } = st;
  useFocusRecovery([ui.overlay, ui.conn, ui.view, ui.sel, snap.update.stage, s.writing, s.failure, linked]);
  const fw = ui.view === "firmware";
  const d = snap.device;
  const pulse = Date.now() - ui.lampAt < 2600;
  const p = s.draft.pointer;
  const head = fw ? (
    <>
      <h1>FIRMWARE</h1>
      <div className="sub">
        <span>{snap.update.version === snap.update.target ? `${snap.update.version} · UP TO DATE` : `${snap.update.version} → ${snap.update.target}`}</span>
      </div>
    </>
  ) : (
    <>
      <h1>KEYMAP</h1>
      <div className="sub">
        <span>39 KEYS · 4 LAYERS</span>
        {linked && snap.update.version !== snap.update.target && (
          <button type="button" className="jump" data-act="jump" onClick={() => act.view("firmware")}>
            ファームウェア {snap.update.target}
            {release?.sample ? "（見本）" : ""}に更新できます
          </button>
        )}
      </div>
    </>
  );
  return (
    <>
      <div className="grain" aria-hidden="true" />
      <Header st={st} />
      <main className="page">
        <div className="head">{head}</div>
        <section className="plate" aria-label="キーボード">
          <Edge st={st} />
          <div className="photo">
            <div className="ground" aria-hidden="true" />
            <div className="board-area">
              <Board
                settings={s.draft}
                device={s.device}
                layer={ui.layer}
                caseColor={ui.caseColor}
                selected={fw ? null : ui.sel}
                onSelect={fw ? undefined : act.select}
                firmware={fw ? boardFirmware(st) : null}
                lamp={{
                  pulse,
                  still: reduce,
                  lowLeft: linked && battery(d.left, d.type, d.link === "USB + BLE").state === "低残量",
                  lowRight: linked && d.right < 1150,
                }}
                held={fw ? [] : activators(s.draft, ui.layer)}
                auto={!fw && ui.sel === "ball" && p.autoClickMs > 0 && ui.layer === 0 ? [16, 17, 18] : []}
                flash={ui.flash}
              />
            </div>
            <div className="crop" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
            <Caption st={st} />
          </div>
          <Band st={st} />
        </section>
        <section className="sheet" aria-live="off">
          <Sheet st={st} />
        </section>
      </main>
      <footer className="foot">
        {backend.kind === "mock" && <DemoPanel st={st} />}
        <span className="meta">
          {backend.kind === "mock" && (
            <span id="demo-note" className="demo-note">
              DEMO：{demoNote}
            </span>
          )}
          <span>
            FONTS: <a href="/licenses/jost-OFL.txt">JOST</a> / <a href="/licenses/share-tech-mono-OFL.txt">SHARE TECH MONO</a> (SIL OFL 1.1)
          </span>
          <span>&copy; 2026 RYOTA KATADA</span>
        </span>
      </footer>
      {ui.overlay === "chooser" && <DemoChooser st={st} />}
      {ui.overlay === "device" && <DeviceDrawer st={st} />}
    </>
  );
}
