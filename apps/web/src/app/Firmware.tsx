import { faults, sampleRelease, updateBlock, type Device } from "@omnis/core";
import { demo } from "../sources";
import type { Studio } from "./useStudio";
import { blockText, rollbackText } from "./text";
import { Icon } from "./Marks";
const scenarios = [
  "正常",
  "充電専用のケーブル",
  "電池残量が不足",
  "センサーの停止待ち",
  "右手との通信が途切れる",
  "手動で復旧",
  "書き込みの検証に失敗",
];
const steps = ["接続を確認", "左手に書き込み", "左手を照合", "右手へ無線で転送", "完了"];

// The update as one road of five steps. Nothing is chosen on the way: one
// press starts it, and every way it can stop leaves the old version running.
export function Firmware({ st }: { st: Studio }) {
  const { ui, s, act, snap, linked, real } = st,
    { device, update: u } = snap;
  const code = updateBlock(device, u);
  const manual = u.stage === "manual",
    rollback = u.stage === "rollback",
    latest = u.version === u.target,
    done = linked && latest,
    // Both hands have the new version and are starting from it
    restarting = ui.fwGo && u.stage === "right" && u.progress === 100,
    // Nothing was updated, and there is nothing to update to
    quiet = real && latest && !u.previous;
  const step = done
    ? 5
    : u.stage === "right" || (rollback && u.interrupted === "right")
      ? 3
      : u.stage === "leftVerified"
        ? 2
        : u.stage === "left" || manual || rollback
          ? 1
          : 0;
  const pct = done ? 100 : Math.round((step >= 2 ? 50 : 0) + (u.stage === "leftVerified" ? 0 : u.progress / 2));
  const running = ui.fwGo && !manual && !rollback && !done;
  const failure = rollbackText(u.cause);
  const ready = linked && !code;
  // Settings go over the air. The firmware itself needs the cable.
  const air = linked && device.link === "BLE" && !running;
  const message = restarting
    ? "再起動しています"
    : quiet && linked
    ? "公開中の更新はありません"
    : done
    ? "左右とも最新です"
    : rollback
      ? "元のバージョンのまま使えます"
      : manual
        ? "左手をつなぎ直してください"
        : !linked
          ? "左手を USB でつないでください"
          : air
            ? "更新には USB ケーブルを使います"
          : running
            ? step >= 2
              ? "右手へ無線で転送しています"
              : step === 1
                ? "左手に書き込んでいます"
                : "接続を確認しています"
            : ready || !code
              ? "新しいバージョンがあります"
              : "接続を確認してください";
  // Each hand has two places for firmware and starts from the one in use
  const next = u.slot === "A" ? "B" : "A";
  const place = (slot: "A" | "B") =>
    slot === u.slot
      ? { text: `v${u.version}`, state: "使用中" }
      : done || (!running && !rollback)
        ? { text: done && u.previous ? `v${u.previous}` : "空き", state: done ? "控え" : "書き込み先" }
        : { text: `v${u.target}`, state: rollback ? "書き込み中断" : "書き込み中" };
  return (
    <section className="firmware" aria-label="ファームウェアの更新">
      <h3 aria-live="polite" tabIndex={-1}>
        {message}
      </h3>
      <div className="versions">
        <span>v{u.version}</span>
        {!latest && (
          <>
            <Icon name="arrow" size={15} />
            <b>v{u.target}</b>
          </>
        )}
        {running && <output>{pct}%</output>}
      </div>
      {!real && !latest && !running && !rollback && (
        <ul className="notes">
          {sampleRelease.highlights.map((h) => (
            <li key={h.title}>{h.title}</li>
          ))}
        </ul>
      )}
      {!quiet && <ol data-step={step}>
        {steps.map((text, i) => (
          <li key={text} aria-current={step === i && !done ? "step" : undefined} className={i < step ? "past" : step === i ? (rollback ? "now broken" : "now") : ""}>
            <i>{i < step ? <Icon name="check" size={12} /> : i + 1}</i>
            <span>{text}</span>
          </li>
        ))}
      </ol>}
      {(running || rollback || done) && !quiet && (
        <>
          {!done && <progress aria-label="全体の進捗" max={100} value={pct} />}
          <div className="places" role="group" aria-label="ファームウェアの保存先">
            {(["A", "B"] as const).map((slot) => (
              <div key={slot} data-now={slot === u.slot}>
                <small>{slot} 面</small>
                <b>{place(slot).text}</b>
                <span>{place(slot).state}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {rollback && (
        <p role="alert">
          {failure.reason}
          {failure.advice} {u.slot} 面の v{u.version} で起動しています。
        </p>
      )}
      {done && u.restored && <p>キー配列などの設定は、更新前に読み出して書き戻しました。</p>}
      {u.restored === false && !ui.fwGo && <p role="alert">更新前の設定を書き戻せませんでした。画面には残っています。「変更を反映」を押すと、もう一度書き込みます。</p>}
      {manual && <p>左手の USB ケーブルを抜き、もう一度つないでください。デモでは、下のボタンで同じ操作を再現できます。</p>}
      {restarting ? (
        <p>左右とも、新しいバージョンで起動しています。終わると自動でつながります。USB ケーブルはそのままにしてください。</p>
      ) : !linked ? (
        <button className="primary" disabled={st.joining} onClick={act.connect}>
          {real ? "Omnis をつなぐ" : "デモ機を接続"}
        </button>
      ) : air ? (
        <>
          <p>キー配置や感度の変更は無線のまま反映されます。ファームウェア本体の更新を行うときだけ、左手を USB ケーブルでつないでください。</p>
          {!real ? (
            <button className="capture" onClick={() => demo.simulateWay("USB + BLE")}>
              USB ケーブルをつなぐ（デモ）
            </button>
          ) : (
            st.supported.hid && (
              <button className="capture" disabled={st.joining} onClick={() => act.connectReal("hid", true)}>
                USB でつなぐ
              </button>
            )
          )}
        </>
      ) : done ? null : code ? (
        <p role="alert">{blockText(code, device)}</p>
      ) : manual ? (
        <button className="primary" onClick={act.fwManual}>
          つなぎ直して続ける
        </button>
      ) : running ? (
        <>
          <p>終わるまで USB ケーブルを抜かないでください。途中で切れても、{u.slot} 面の v{u.version} で起動します。{next} 面には、照合が終わるまで切り替えません。</p>
          {real && (
            <button className="capture" onClick={act.fwCancel}>
              更新をやめる
            </button>
          )}
        </>
      ) : (
        <button className="primary" disabled={!!s.writing} onClick={act.fwStart}>
          {s.writing ? "設定を反映中" : rollback ? "もう一度更新する" : "左右をまとめて更新する"}
          <Icon name="arrow" />
        </button>
      )}
      {!real && <details className="sim">
        <summary>
          デモの状態を変える
          <Icon name="down" size={14} />
        </summary>
        <p>仮想キーボードで動きを試しています。実機のファームウェアは変わりません。</p>
        <label>
          更新中に起きること
          <select value={device.fault} onChange={(e) => demo.simulate({ fault: e.target.value as Device["fault"] })}>
            {faults.map((f, i) => (
              <option key={f} value={f}>
                {scenarios[i]}
              </option>
            ))}
          </select>
        </label>
        {ui.fwGo && <button onClick={act.fwCancel}>更新を中止する</button>}
        {latest && <button onClick={() => demo.restartDemo()}>更新前の状態に戻す</button>}
      </details>}
    </section>
  );
}
