import { faults, links, optical, writeOutcomes, type Device, type WriteOutcome } from "@omnis/core";
import { backend } from "../sources";
import type { Studio } from "./useStudio";

// Demo controls: reproduce conditions a virtual keyboard cannot have by
// itself. They stay in the production build on purpose; nothing here
// reaches a real keyboard.
export function DemoPanel({ st }: { st: Studio }) {
  const d = st.snap.device,
    m = backend.mock;
  const row = (label: string, body: React.ReactNode) => (
    <div className="pr">
      <span>{label}</span>
      <div className="choice">{body}</div>
    </div>
  );
  const btn = (k: string, v: string, on: boolean, text: string, run: () => void) => (
    <button key={v} type="button" aria-pressed={on} data-k={k} data-v={v} onClick={run}>
      {text}
    </button>
  );
  // A changed condition makes an earlier rollback notice out of date
  const sim = (p: Partial<Device>) => {
    m.simulate(p);
    if (m.snapshot().update.stage === "rollback") void m.reset();
  };
  const outcome = m.writeOutcome();
  return (
    <details className="proto" id="demo">
      <summary>Demo / デモ用の操作（障害の再現）</summary>
      <div className="pp">
        <p>
          いまの Studio は実機と通信しません。接続、書き込み、更新はすべて仮想キーボードでの再現です。ここでは、仮想キーボードに起きる出来事を切り替えられます。
        </p>
        {row(
          "ブラウザ",
          (["auto", "ok", "no"] as const).map((v) =>
            btn("browser", v, st.ui.browser === v, { auto: "実際の対応状況", ok: "対応", no: "非対応（Safari / Firefox）" }[v], () => st.act.set({ browser: v })),
          ),
        )}
        {row(
          "左手のケーブル",
          [
            btn("cable", "usb", d.link === links[0] && d.fault !== faults[1], "USB でデータ通信", () => sim({ link: links[0], fault: d.fault === faults[1] ? faults[0] : d.fault })),
            btn("cable", "ble", d.link === links[1], "なし（無線のみ）", () => sim({ link: links[1] })),
            btn("cable", "charge", d.link === links[0] && d.fault === faults[1], "充電専用ケーブル", () => sim({ link: links[0], fault: faults[1] })),
          ],
        )}
        {row(
          "右手の電池",
          [
            btn("rightLow", "false", d.right >= 1150, "十分", () => sim({ right: 1240 })),
            btn("rightLow", "true", d.right < 1150, "少ない", () => sim({ right: 1120 })),
          ],
        )}
        {row(
          "障害",
          faults.filter((f) => f !== faults[1]).map((f) => btn("fault", f, d.fault === f, f, () => sim({ fault: f }))),
        )}
        {row(
          "右手の光学部",
          optical.map((name, i) => btn("optical", String(i), d.optical === i, `${i} · ${name}`, () => sim({ optical: i }))),
        )}
        {row(
          "キー配列の書き込み",
          writeOutcomes.map((o: WriteOutcome) =>
            btn("write", o, outcome === o, { ok: "成功する", disconnect: "接続が切れる", timeout: "応答がない（時間切れ）" }[o], () => m.simulateWrite(o)),
          ),
        )}
        <div className="pr">
          <span>電池の電圧</span>
          <div className="volts">
            {(["left", "right"] as const).map((k) => (
              <label key={k}>
                {k === "left" ? "左手" : "右手"} {d[k]} mV
                <input type="range" min={900} max={1650} step={10} value={d[k]} data-k={`mv-${k}`} onChange={(e) => sim({ [k]: +e.target.value })} />
              </label>
            ))}
          </div>
        </div>
        <div className="pr">
          <span />
          <button type="button" className="link" data-act="resetall" onClick={st.act.resetAll}>
            最初の状態に戻す
          </button>
        </div>
      </div>
    </details>
  );
}
