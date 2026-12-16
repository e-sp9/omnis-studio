import { useEffect } from "react";
import {
  blocked,
  optical,
  transferring,
  writing,
  type OmnisTransport,
  type Stage,
} from "@omnis/core";
import { Cells } from "@omnis/ui";
const steps = ["事前確認", "USB 接続", "左手の更新", "右手の更新", "完了"];
const index: Record<Stage, number> = {
  check: 0,
  usb: 1,
  left: 2,
  leftVerified: 2,
  right: 3,
  done: 4,
  rollback: 0,
  manual: 1,
};
export function UpdatePanel({ transport: t }: { transport: OmnisTransport }) {
  const { device: d, update: u } = t.snapshot(),
    stage = u.stage;
  const issue = blocked(d, u);
  useEffect(() => {
    if (!transferring(stage)) return;
    const timer = setTimeout(() => void t.advance(), 115);
    return () => clearTimeout(timer);
  }, [t, u, stage]);
  const next = (title: string) => (
    <button
      className="primary"
      disabled={!!issue}
      onClick={() => void t.advance()}
    >
      {title}　→
    </button>
  );
  function body() {
    switch (stage) {
      case "check":
        return (
          <>
            <h2>更新前の確認</h2>
            <p>
              実機では WebUSB と WebHID に対応した Chromium
              系ブラウザを使用します。このプレビューでは USB
              機器にアクセスしません。
            </p>
            <div className="line">
              左右の電池（{d.type}）<Cells device={d} />
            </div>
            <div className="line">
              右手の光学部（モック）
              <b>
                {d.optical} · {optical[d.optical]}
              </b>
            </div>
            <div className="line">
              書き込み対象外<code>0xED000..0x100000</code>
            </div>
            {next("接続を確認")}
          </>
        );
      case "usb":
        return (
          <>
            <h2>左手を USB で接続</h2>
            <p>
              通信対応のケーブルをつないだまま、左手を DFU
              ブートローダーに切り替えます。左右の検証が終わるまで電源を切らないでください。
            </p>
            {next("ブートローダーに移行して書き込む")}
          </>
        );
      case "manual":
        return (
          <>
            <h2>手動でブートローダーを復旧</h2>
            <ol>
              <li>左手の USB を抜き、復旧モードを選びます。</li>
              <li>左手を USB に再接続し、DFU デバイスを選びます。</li>
              <li>検出後に左手の書き込みを再開します。</li>
            </ol>
            <p>モック用の手順です。実機の起動操作は未確定です。</p>
            {next("DFU デバイスを検出")}
          </>
        );
      case "left":
      case "right":
        return (
          <>
            <h2>
              {stage === "left"
                ? "左手に書き込み中 · USB DFU"
                : "右手に転送中 · BLE dfu_split"}
            </h2>
            <progress max={100} value={u.progress} /> {u.progress}%
            <p>転送後に CRC32 を検証します。</p>
          </>
        );
      case "leftVerified":
        return (
          <>
            <h2>左手の CRC32 が一致しました</h2>
            <p>左手から右手へ BLE で転送し、右手でも CRC32 を検証します。</p>
            {next("右手に転送")}
          </>
        );
      case "rollback":
        return (
          <>
            <h2>自動ロールバックが完了しました</h2>
            <p>
              {u.reason}左右ともスロット {u.slot}（v{u.version}
              ）を維持しています。
            </p>
          </>
        );
      case "done":
        return (
          <>
            <h2>左右の更新が完了しました</h2>
            <p>USB DFU と BLE dfu_split の CRC32 はともに一致しました。</p>
            <h3>
              左手 v{u.version}　 /　右手 v{u.version}　 ·　スロット {u.slot}
            </h3>
          </>
        );
    }
  }
  return (
    <section className="wizard">
      <div className="line">
        {steps.map((v, i) => (
          <strong
            className={index[u.interrupted ?? stage] === i ? "current" : ""}
            key={v}
          >
            0{i + 1}　{v}
          </strong>
        ))}
      </div>
      <article>
        {body()}
        {issue && stage !== "done" && (
          <p className="low" role="alert">
            {issue}
          </p>
        )}
        {stage !== "check" && (
          <button onClick={() => void t.reset()}>
            {writing(stage) ? "更新を中止してロールバック" : "事前確認に戻る"}
          </button>
        )}
      </article>
      <small>
        MOCK　 /　現在 v{u.version}　 /　更新ファイル v{u.target}　 ·　A/B
        スロット
      </small>
    </section>
  );
}
