import { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import {
  MockOmnisTransport,
  links,
  optical,
  faults,
  chemistries,
  defaults,
  encode,
  decode,
  writing,
  type Settings,
} from "@omnis/core";
import { Brand, Cells } from "@omnis/ui";
import { Editor } from "./Editor";
import { UpdatePanel } from "./Update";
import "./style.css";
const transport = new MockOmnisTransport();
function App() {
  const {
    device: d,
    settings: s,
    update: u,
  } = useSyncExternalStore(transport.subscribe, transport.snapshot);
  const [update, page] = useState(false),
    [drawer, open] = useState(false),
    [message, note] = useState("");
  const busy = writing(u.stage) || u.stage === "leftVerified";
  async function save(next: Settings) {
    try {
      await transport.write(next);
      note("");
    } catch {
      note("接続と設定値を確認してください。");
    }
  }
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([encode(s)], { type: "application/json" }),
    );
    a.download = "omnis.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <header>
        <nav>
          <Brand />
          <button
            className={!update ? "active" : ""}
            disabled={busy}
            onClick={() => page(false)}
          >
            キー配列
          </button>
          <button className={update ? "active" : ""} onClick={() => page(true)}>
            ファームウェア更新
          </button>
          <div className="spacer" />
          <span>{d.link}</span>
          <button
            className="mock"
            aria-expanded={drawer}
            onClick={() => open(!drawer)}
          >
            モック設定　{drawer ? "×" : "＋"}
          </button>
        </nav>
      </header>
      {drawer && (
        <aside>
          <div className="line">
            <h2>モック設定</h2>
            <button onClick={() => open(false)}>閉じる</button>
          </div>
          <label>
            接続
            <select
              value={d.link}
              onChange={(e) =>
                void transport.connect(links[e.target.selectedIndex])
              }
            >
              {links.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            単三電池
            <select
              value={d.type}
              onChange={(e) =>
                transport.simulate({
                  type: chemistries[e.target.selectedIndex],
                })
              }
            >
              {chemistries.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          {(["left", "right"] as const).map((k, i) => (
            <label key={k}>
              {i ? "右手" : "左手"}　{d[k]} mV
              <input
                type="range"
                max="1650"
                value={d[k]}
                onChange={(e) => transport.simulate({ [k]: +e.target.value })}
              />
            </label>
          ))}
          <label>
            右手の光学部
            <select
              value={d.optical}
              onChange={(e) => transport.simulate({ optical: +e.target.value })}
            >
              {optical.map((v, i) => (
                <option key={i} value={i}>
                  {i} · {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            障害シナリオ
            <select
              value={d.fault}
              onChange={(e) =>
                transport.simulate({ fault: faults[e.target.selectedIndex] })
              }
            >
              {faults.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <small>障害は表示中の測定値とは別に注入します。</small>
        </aside>
      )}
      <main>
        <div className="line heading">
          <div>
            <small>OMNIS　 /　{update ? "FIRMWARE" : "KEYMAP"}</small>
            <h1>{update ? "ファームウェア更新" : "キー配列"}</h1>
          </div>
          {!update && (
            <div className="actions">
              <button
                onClick={() => {
                  if (confirm("すべての設定を既定に戻しますか？"))
                    void save(defaults());
                }}
              >
                既定に戻す
              </button>
              <label className="file">
                読み込み
                <input
                  aria-label="JSON 読み込み"
                  type="file"
                  accept=".json"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file)
                      try {
                        await save(decode(await file.text()));
                      } catch {
                        note(
                          "読み込めません。Omnis の設定 JSON を選んでください。",
                        );
                      }
                  }}
                />
              </label>
              <button className="primary" onClick={download}>
                JSON 書き出し　↓
              </button>
            </div>
          )}
        </div>
        {!update && message && (
          <p role="alert" className="low">
            {message}
          </p>
        )}
        {update ? (
          <UpdatePanel transport={transport} />
        ) : (
          <Editor s={s} save={save} />
        )}
        <footer className="line">
          <small>仮想デバイス　·　残量は推定値です</small>
          <Cells device={d} />
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
