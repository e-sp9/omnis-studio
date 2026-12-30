import { battery, modes, sleepChoices } from "@omnis/core";
import { keyName } from "@omnis/ui/proof";
import { Segments, Toggle } from "./Controls";
import { Firmware } from "./Firmware";
import { Icon } from "./Marks";
import type { Studio } from "./useStudio";
import { batteryNames, sleepText, unsupported } from "./text";

// Keys that switch the Bluetooth destination: the way into Nav, then the key
export function profileKeys(st: Pick<Studio, "s">): number[] {
  const d = st.s.draft;
  const id = d.layers[3].findIndex((b) => b.tap === "Profile");
  const nav = d.layers[0].findIndex((b) => b.hold === "Nav" || b.tap === "Nav");
  return id < 0 || nav < 0 ? [] : [nav, id];
}

// From the demo to the keyboard on the desk
function Joining({ st }: { st: Studio }) {
  const { act, linked, real, joining, supported, ui } = st;
  if (real && linked) return null;
  return (
    <section className="joining" aria-label="Omnis をつなぐ">
      <h3>{real ? "接続が切れています" : "いまはデモです"}</h3>
      <p>
        {!supported
          ? unsupported
          : real
            ? "左手を USB-C ケーブルでつなぎ直すと、自動でつながります。変えた内容は画面に残っています。"
            : "画面の中のキーボードで動いていて、お手元の Omnis には何も書き込みません。つなぐときは、左手を USB-C ケーブルでパソコンにつなぎ、ブラウザが出す一覧から「Omnis」を選んでください。"}
      </p>
      {supported && !real && (
        <>
          <button className="capture" disabled={joining || ui.fwGo} onClick={act.connectReal}>
            {joining ? "設定を読み出しています" : "お手元の Omnis をつなぐ"}
          </button>
          <p>一覧に Omnis が出ないときは、キーボードのファームウェアが Studio にまだ対応していません。</p>
        </>
      )}
    </section>
  );
}

export function DevicePanel({ st }: { st: Studio }) {
  const { s, ui, act, snap, linked, real } = st;
  const d = s.draft;
  const { left, right, profiles, profile } = snap.device;
  const levels = [battery(left, d.power.battery, true), battery(right, d.power.battery, snap.device.link === "USB")];
  const via = profileKeys(st);
  return (
    <>
      <div className="identity">
        <div>
          <div className="eyebrow">Omnis REV.0{!real && "・仮想キーボード"}</div>
          <h2>本体と接続</h2>
        </div>
        <button className="bare" aria-label="選択を解除" disabled={ui.fwGo} onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      <Joining st={st} />
      {(linked || !real || ui.fwGo || snap.update.stage === "rollback") && <Firmware st={st} />}
      {/* Settings are read out and put back by the update, so they stay as they are */}
      <fieldset disabled={ui.fwGo}>
        <section className="part-of">
          <h3>使う OS</h3>
          <Segments label="使う OS" value={d.mode} options={modes.map((m) => [m, m] as const)} set={act.mode} />
          <p>
            {d.mode === "Mac"
              ? "⌘ を中心にした割り当てです。Windows に替えると、⌘ が Ctrl に、入力の切り替えが Win ＋ Space になります。"
              : "Ctrl を中心にした割り当てです。Mac に替えると、Ctrl が ⌘ に、入力の切り替えが ⌃ ＋ Space になります。"}
          </p>
        </section>
        <section className="part-of">
          <h3>Bluetooth の接続先</h3>
          <ul className="profiles">
            {profiles.map((p, i) => (
              <li key={i} data-now={i === profile}>
                <b>{i + 1}</b>
                <button
                  aria-pressed={i === profile}
                  disabled={!linked || ui.fwGo}
                  onClick={() => void act.profile(p.state === "空き" ? "pairProfile" : "selectProfile", i)}
                >
                  <span>{p.name || (p.state === "空き" ? "未登録" : "新しい接続先")}</span>
                  {linked && <small>
                    {p.state === "接続中" && <i className="dot" />}
                    {p.state === "空き" ? "押すとペアリング" : p.state === "ペアリング待ち" ? "相手の設定で「Omnis」を選択" : p.state}
                  </small>}
                </button>
                {p.state === "登録済み" || p.state === "接続中" ? (
                  <button className="bare" aria-label={`接続先 ${i + 1} の登録を消す`} disabled={!linked || ui.fwGo} onClick={() => void act.profile("clearProfile", i)}>
                    <Icon name="close" size={14} />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <p>
            {via.length
              ? `キーボードでは、右手の親指の Nav を押しながら「${keyName(d, via[1])}」の位置を押すと、次の接続先に切り替わります。図に示しています。`
              : "接続先を切り替えるキーがありません。一覧の「操作」にある「接続先を替える」を割り当ててください。"}
          </p>
        </section>
        <section className="part-of">
          <h3>電池とスリープ</h3>
          <Segments
            label="単3電池の種類"
            value={d.power.battery}
            options={(["NiMH", "アルカリ"] as const).map((b) => [b, batteryNames[b]] as const)}
            set={(v) => act.apply((n) => (n.power.battery = v))}
          />
          <div className="cells">
            {levels.map(({ percent, state }, i) => (
              <div key={i} className={state === "正常" ? "" : "low"}>
                <small>{i ? "右手" : "左手"}</small>
                <b>{linked && percent !== null ? percent + "%" : "—"}</b>
                <i>
                  <i style={{ width: `${linked ? (percent ?? 0) : 0}%` }} />
                </i>
              </div>
            ))}
          </div>
          <p>電圧の下がり方は電池の種類で違います。入れている電池に合わせると、残量が正しく出ます。</p>
          <label className="row">
            操作しないとスリープ
            <select value={d.power.sleepMin} onChange={(e) => act.apply((n) => (n.power.sleepMin = +e.target.value as (typeof sleepChoices)[number]))}>
              {sleepChoices.map((m) => (
                <option key={m} value={m}>
                  {sleepText(m)}
                </option>
              ))}
            </select>
          </label>
        </section>
        <details className="more">
          <summary>
            この画面の設定
            <Icon name="down" size={14} />
          </summary>
          <Toggle text="変更をすぐに反映する" on={s.mode === "live"} set={(on) => act.syncMode(on ? "live" : "batch")} />
          <Toggle text="打ったキーを図で選ぶ" on={ui.physical} set={act.physical} />
          {(linked || !real) && (
            <button className="capture" disabled={ui.fwGo || !!s.writing} onClick={linked ? () => void act.disconnect() : act.connect}>
              {!linked ? "デモ機を接続" : real ? "Omnis との接続を解除" : "デモ機の接続を解除"}
            </button>
          )}
          <a href="/licenses/omnis-rev0.txt" target="_blank" rel="noreferrer">
            3D model © e-sp9 · CC BY-NC-SA 4.0
          </a>
        </details>
      </fieldset>
    </>
  );
}
