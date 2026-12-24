import { faults, updateBlock, type Device } from "@omnis/core";
import { backend } from "../sources";
import type { Studio } from "./useStudio";
import { blockText, rollbackText, unsupported } from "./text";
import { Dots, Icon } from "./Marks";
const scenarios = [
  "正常",
  "充電専用のケーブル",
  "電池残量が不足",
  "センサーの停止待ち",
  "右手との通信が途切れる",
  "手動で復旧",
  "書き込みの検証に失敗",
];
function simulate(fault: Device["fault"]) {
  backend.mock.simulate({ fault });
}
export function Firmware({ st }: { st: Studio }) {
  const { ui, s, act, snap, linked } = st,
    { device, update: u } = snap;
  const code = updateBlock(device, u);
  const manual = u.stage === "manual",
    rollback = u.stage === "rollback",
    latest = u.version === u.target,
    done = linked && latest;
  const right = u.stage === "right" || u.stage === "leftVerified";
  const step = done
    ? 4
    : rollback
      ? u.interrupted === "right"
        ? 3
        : 2
      : right
        ? 3
        : u.stage === "left"
          ? 2
          : linked && !code
            ? 1
            : 0;
  const pct = done ? 100 : Math.round((step === 3 ? 50 : 0) + (u.stage === "leftVerified" ? 0 : u.progress / 2));
  const running = ui.fwGo && !manual && !rollback && !done;
  const failure = rollbackText(u.cause);
  const ready = linked && !code;
  const message = done
    ? "左右とも最新です"
    : rollback
      ? "元のバージョンに戻しました"
      : manual
        ? "手動で復旧してください"
        : !ready
          ? "接続を確認してください"
          : running
            ? step === 3
              ? "右手と同期しています"
              : step === 2
                ? "左手に書き込んでいます"
                : "接続を確認しています"
            : "更新できます";
  return (
    <aside className="inspector firmware" aria-label="ファームウェアの更新">
      <div className="eyebrow">FIRMWARE　/　仮想キーボード（デモ）</div>
      <h2 aria-live="polite" tabIndex={-1}>
        {message}
      </h2>
      {!st.supported && <p>{unsupported}</p>}
      <div className="versions">
        v{u.version}{" "}
        {!latest && (
          <>
            <Icon name="arrow" /> v{u.target}
          </>
        )}
      </div>
      {running && (
        <div className="progress">
          <Dots value={String(pct).padStart(2, "0")} />
          <span>%</span>
          <progress aria-label="全体の進捗" max={100} value={pct} />
        </div>
      )}
      <ol>
        {["接続を確認", "更新を開始", "左手に書き込む", "右手とワイヤレスで同期", "完了"].map((text, i) => (
          <li
            key={text}
            aria-current={step === i ? "step" : undefined}
            className={step === i ? "now" : i < step ? "past" : ""}
          >
            {i < step || done ? <Icon name="check" /> : <span>0{i + 1}</span>}
            {text}
          </li>
        ))}
      </ol>
      {rollback && (
        <p role="alert">
          {failure.reason} {failure.advice}
        </p>
      )}
      {manual && (
        <p>
          下のボタンで、左手の USB ケーブルをつなぎ直す操作を再現できます。実際にケーブルを抜く必要はありません。
        </p>
      )}
      {!linked ? (
        <button className="primary" onClick={act.connect}>
          デモ機を接続
        </button>
      ) : done ? (
        <button className="primary" onClick={() => act.view("keymap")}>
          キーマップに戻る
        </button>
      ) : code ? (
        <p role="alert">{blockText(code, device)}</p>
      ) : manual ? (
        <button className="primary" onClick={act.fwManual}>
          復旧して更新を続ける
        </button>
      ) : running ? (
        <p>完了するまで USB ケーブルを抜かず、この画面を開いたままにしてください。</p>
      ) : (
        <>
          <button className="primary" disabled={!!s.writing} onClick={act.fwStart}>
            {s.writing ? "設定を反映中" : rollback ? "もう一度更新する" : "更新を始める"}
            <Icon name="arrow" />
          </button>
          <p>デモ機で更新を試せます。実機のファームウェアは変わりません。</p>
        </>
      )}
      <details className="sim">
        <summary>デモの状態を変更</summary>
        <label>
          更新時の状態
          <select value={device.fault} onChange={(e) => simulate(e.target.value as Device["fault"])}>
            {faults.map((f, i) => (
              <option key={f} value={f}>
                {scenarios[i]}
              </option>
            ))}
          </select>
        </label>
        {ui.fwGo && <button onClick={act.fwCancel}>更新を中止する</button>}
        {latest && <button onClick={() => backend.mock.restartDemo()}>更新前の状態に戻す</button>}
      </details>
    </aside>
  );
}
