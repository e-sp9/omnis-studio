import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  defaults,
  initial,
  optical,
  chemistries,
  type Device,
} from "@omnis/core";
import { Brand, Board, Cells, Guide, Layers, Tabs } from "@omnis/ui";
import "./style.css";
const native = isTauri();
const preview = {
  ...initial,
  shortcut: "CommandOrControl+Shift+K",
  autostart: false,
};
type Status = Device & { shortcut: string; autostart: boolean };
function Hud({ close }: { close: () => void }) {
  const [s, save] = useState(defaults),
    [layer, setLayer] = useState(0);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close]);
  return (
    <main className="hud">
      <div className="line">
        <Brand />
        <Layers
          settings={s}
          layer={layer}
          setLayer={setLayer}
          mode={(mode) => save({ ...s, mode })}
        />
        <button onClick={close}>Esc　×</button>
      </div>
      <Board settings={s} layer={layer} />
      <Guide settings={s} />
    </main>
  );
}
function Tray({ show }: { show: () => void }) {
  const [d, set] = useState<Status>(preview),
    [key, edit] = useState(""),
    [error, warn] = useState("");
  async function change(patch: Partial<Status> = {}) {
    try {
      set(
        native ? await invoke<Status>("status", { patch }) : { ...d, ...patch },
      );
      warn("");
    } catch (e) {
      warn(String(e));
    }
  }
  useEffect(() => {
    if (!native) return;
    void change();
    const refresh = () => void change();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  return (
    <main className="tray">
      <div className="line">
        <Brand />
        <small>MOCK　·　{d.link}</small>
      </div>
      <Cells device={d} />
      <div className="line">
        右手の光学部（モック）
        <b>
          {d.optical} · {optical[d.optical]}
        </b>
      </div>
      <Tabs
        items={chemistries}
        current={d.type}
        change={(type) => void change({ type })}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (key) void change({ shortcut: key }).then(() => edit(""));
        }}
      >
        <label>
          HUD ショートカット
          <input
            value={key}
            placeholder={d.shortcut}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <button disabled={!key}>変更</button>
      </form>
      {error && (
        <small className="low" role="alert">
          {error}
        </small>
      )}
      <label>
        <input
          type="checkbox"
          checked={d.autostart}
          onChange={() => void change({ autostart: !d.autostart })}
        />{" "}
        ログイン時に起動
      </label>
      <div className="line">
        <button
          onClick={() =>
            native
              ? void invoke("studio")
              : location.assign("http://localhost:5173")
          }
        >
          Web Studio ↗
        </button>
        <button className="primary" onClick={show}>
          HUD を表示
        </button>
      </div>
    </main>
  );
}
function App() {
  const [hud, toggle] = useState(location.search === "?hud");
  return hud ? (
    <Hud close={() => (native ? void invoke("toggle") : toggle(false))} />
  ) : (
    <Tray show={() => (native ? void invoke("toggle") : toggle(true))} />
  );
}
createRoot(document.getElementById("root")!).render(<App />);
