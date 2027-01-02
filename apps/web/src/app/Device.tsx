import { battery, modes, pending, sleepChoices } from "@omnis/core";
import { batteryNames, keyName } from "@omnis/ui";
import { Segments, Toggle } from "./Controls";
import { Firmware } from "./Firmware";
import { Icon } from "./Marks";
import type { Studio } from "./useStudio";
import { noWay, sleepText, unsupported } from "./text";
import { demo, type Way } from "../sources";

// Keys that switch the Bluetooth destination: the way into Nav, then the key
export function profileKeys(st: Pick<Studio, "s">): number[] {
  const d = st.s.draft;
  const id = d.layers[3].findIndex((b) => b.tap === "Profile");
  const nav = d.layers[0].findIndex((b) => b.hold === "Nav" || b.tap === "Nav");
  return id < 0 || nav < 0 ? [] : [nav, id];
}

// A write did not end well, and the keyboard was not read since
const cutOff = (s: Studio["s"]) => !!s.tried || s.base !== s.device;
const missing = "書き込みが途中で切れた Omnis では、同時押しなどが抜けたままになることがあります。";

// How the keyboard is connected, and the ways to connect the one on the desk.
// Settings go over a cable and over the air alike.
function Joining({ st }: { st: Studio }) {
  const { act, linked, real, joining, supported, ui, snap } = st;
  const { hid, bluetooth } = supported;
  const air = snap.device.link === "BLE";
  const ask = (way: Way, text: string) => (
    <button className="capture" disabled={joining || ui.fwGo} onClick={() => act.connectReal(way)}>
      {joining ? "設定を読み出しています" : text}
    </button>
  );
  const choices = (
    <>
      {hid && (
        <>
          {ask("hid", "お手元の Omnis をつなぐ")}
          <p>ブラウザが出す一覧から「Omnis」を選んでください。USB ケーブルでつないだものと、Bluetooth でペアリング済みのものが出ます。</p>
        </>
      )}
      {bluetooth && (
        <>
          {ask("bluetooth", "無線（Bluetooth）で探してつなぐ")}
          <p>{hid ? "ペアリング済みなのに上の一覧に出ないときは、こちらを使ってください。" : "ブラウザが出す一覧から「Omnis」を選んでください。"}</p>
        </>
      )}
    </>
  );
  if (ui.other) {
    // Its number says that it is another one: then there is nothing to ask
    const { certain } = ui.other.chosen;
    const left = pending(st.s).length;
    return (
      <section className="joining" aria-label="別の Omnis">
        <h3>{certain ? "別の Omnis です" : "別の Omnis のようです"}</h3>
        <p role="alert">{certain ? "未反映の変更がある Omnis とは別のキーボードのため" : "未反映の変更がある Omnis と設定が違うため"}、つなぎませんでした。この Omnis には何も書き込んでいません。未反映の変更 {left} 件は、この画面に残しています。</p>
        <button className="capture" disabled={joining} onClick={() => act.set({ other: null })}>
          つながずに戻る
        </button>
        {!certain && (
          <>
            <p>同じ Omnis の設定をほかの画面や本体のキーで変えたときは、未反映の変更をこの Omnis に書き込めます。</p>
            <button className="capture" disabled={joining} onClick={() => void act.takeOther(true)}>
              同じ Omnis として続ける
            </button>
          </>
        )}
        <p>
          別の Omnis に替えるときは、未反映の変更をこの画面から消し、つないだ Omnis の設定をそのまま表示します。
          {cutOff(st.s) && missing}同じ設定を別の Omnis でも使うときは、先に画面の下の「書き出す」でファイルに保存し、つないだあとに「読み込む」で開いてください。
        </p>
        <button className="capture" disabled={joining} onClick={() => void act.takeOther(false)}>
          残りを消してつなぐ
        </button>
      </section>
    );
  }
  if (st.asking)
    return (
      <section className="joining" aria-label="更新した Omnis の確認">
        <h3>更新した Omnis か確かめてください</h3>
        <p role="alert">いまつながっている Omnis が、更新した Omnis と同じものか、自動では確かめられませんでした。この Omnis には何も書き込んでいません。更新前の設定は、この画面に残しています。</p>
        <button className="capture" disabled={joining} onClick={() => void act.putBack(true)}>
          同じ Omnis なので書き戻す
        </button>
        <p>別の Omnis のときは、この Omnis との接続を切って、更新した Omnis がつながるのを待ちます。</p>
        <button className="capture" disabled={joining} onClick={() => void act.putBack(false)}>
          書き戻さずに待つ
        </button>
      </section>
    );
  if (real)
    return (
      <section className="joining" aria-label="接続の状態">
        <h3>{!linked ? "接続が切れています" : air ? "無線でつながっています" : "USB でつながっています"}</h3>
        <p role={!linked && st.crowded ? "alert" : undefined}>
          {!linked
            ? st.crowded
              ? "Omnis が 2 台以上 USB でつながっていて、自動では見分けられません。つなぐ 1 台だけを USB に残すか、下のボタンを押して一覧から選んでください。変えた内容は画面に残っています。"
              : st.byHand
              ? "左手を Bluetooth の届く場所に戻してから、下のボタンでつないでください。変えた内容は画面に残っています。"
              : `${real === "hid" ? "左手を USB-C ケーブルでつなぎ直すか、Bluetooth の届く場所に戻すと" : "左手を Bluetooth の届く場所に戻すと"}、自動でつながります。変えた内容は画面に残っています。`
            : air
              ? `キー配置、同時押し、ドラムやボールの設定は、ケーブルをつながずにこのまま変えられます。${hid ? "別の Omnis に替えるときは、その左手を USB ケーブルでつないで、下の「USB でつなぐ」を押してください。" : ""}`
              : "キー配置、同時押し、ドラムやボールの設定は、Bluetooth の無線でつないだときも同じように変えられます。"}
        </p>
        {linked && st.crowded && (
          <p role="alert">Omnis が 2 台以上 USB でつながっていて見分けられないため、USB には切り替えていません。いま使っている Omnis の左手だけを USB に残すと、自動で切り替わります。</p>
        )}
        {!linked && choices}
      </section>
    );
  if (st.owed)
    return (
      <section className="joining" aria-label="Omnis をつなぐ">
        <h3>未反映の変更があります</h3>
        <p>
          {cutOff(st.s) ? "Omnis への書き込みが途中で切れています。" : "前につないだ Omnis に、まだ書き込んでいない変更があります。"}
          もう一度つなぐと、いまの設定を読み出してから、続きを書き込めます。
        </p>
        {hid || bluetooth ? choices : <p>{noWay}</p>}
        <details className="more">
          <summary>
            つながずにデモを使う
            <Icon name="down" size={14} />
          </summary>
          <p>未反映の変更 {pending(st.s).length} 件を、この画面から消します。{cutOff(st.s) && missing}</p>
          <button className="capture" disabled={joining} onClick={act.giveUp}>
            残りを消してデモを使う
          </button>
        </details>
      </section>
    );
  return (
    <section className="joining" aria-label="Omnis をつなぐ">
      <h3>いまはデモです</h3>
      <p>画面の中のキーボードで動いていて、お手元の Omnis には何も書き込みません。</p>
      {linked && (
        <div className="row">
          デモのつなぎ方
          <Segments
            label="デモのつなぎ方"
            value={air ? "BLE" : "USB + BLE"}
            options={[
              ["USB + BLE", "USB"],
              ["BLE", "無線"],
            ]}
            set={(link) => demo.simulateWay(link)}
          />
        </div>
      )}
      {!hid && !bluetooth ? (
        <p>{unsupported}</p>
      ) : (
        <>
          <p>お手元の Omnis は、USB ケーブルでも Bluetooth の無線でもつなげます。どちらでも、キー配置、同時押し、ドラムやボールの設定を変えられます。</p>
          {choices}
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
  const levels = [battery(left, d.power.battery, true), battery(right, d.power.battery, right === 0)];
  const via = profileKeys(st);
  return (
    <>
      <div className="identity">
        <div>
          <div className="eyebrow">Omnis REV.0{!real && !st.owed && "・仮想キーボード"}</div>
          <h2>本体と接続</h2>
        </div>
        <button className="bare" aria-label="選択を解除" disabled={ui.fwGo} onClick={act.clear}>
          <Icon name="close" />
        </button>
      </div>
      <Joining st={st} />
      {!st.asking && (linked || (!real && !st.owed) || ui.fwGo || snap.update.stage === "rollback") && <Firmware st={st} />}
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
          {!st.owed && (
            <button className="capture" disabled={ui.fwGo || !!s.writing} onClick={linked || real ? () => void act.disconnect() : act.connect}>
              {real ? "Omnis との接続を解除" : linked ? "デモ機の接続を解除" : "デモ機を接続"}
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
