import { useEffect, useReducer, useState, type ReactNode } from "react";
import { battery, packed, type Chemistry } from "@omnis/core";
import { Dot, type CaseColor } from "@omnis/ui/proof";
import { backend } from "./backend";
import { reasonOf } from "./failure";
import { applied, readSettingsFile, SETTINGS_LIMIT } from "./keymap";
import { messages, middle, noMsg, shortcutRefused, shownMessage, type Said } from "./message";
import { prettyShortcut, useStatus, useTheme, when } from "./state";
import type { Demo, Patch, Status, Theme } from "./types";

function Seg<T extends string>({ label, items, value, onPick, act }: { label: string; items: readonly (readonly [T, string, string?])[]; value: T; onPick: (v: T) => void; act: string }) {
  return (
    <div className="seg-d" role="group" aria-label={label}>
      {items.map(([v, text, long]) => (
        <button key={v} type="button" aria-pressed={value === v} aria-label={long} title={long} data-act={act} data-v={v} onClick={() => value !== v && onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Cell({ side, mv, type, usb }: { side: "LEFT" | "RIGHT"; mv: number; type: Chemistry; usb: boolean }) {
  const b = battery(mv, type, usb);
  const low = b.state === "低残量" || b.state === "停止";
  const absent = b.percent === null;
  const name = side === "LEFT" ? "左手" : "右手";
  const note = absent ? "未装着（USB で動作中）" : low ? (b.state === "停止" ? "停止 · 電池を交換" : "低残量 · 電池を交換") : "";
  return (
    <div className={`cell${low ? " is-low" : ""}${absent ? " is-absent" : ""}`} data-side={side} role="group" aria-label={`${name}の電池`}>
      <div className="cell-top">
        <span>
          {side} · {usb ? "USB" : "BLE"}
        </span>
        <span>{absent ? "— mV" : `${mv} mV`}</span>
      </div>
      <div className="cell-mid">
        <b className="pct">{absent ? "—" : `${b.percent}%`}</b>
        <span className="bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${absent ? 0 : (b.percent ?? 0) / 100})` }} />
        </span>
      </div>
      <div className="cell-note">{note}</div>
    </div>
  );
}

// The accessible name starts with the visible label, then says what it means
const chem: readonly (readonly [Chemistry, string, string])[] = [
  ["NiMH", "NiMH", "NiMH（ニッケル水素、充電式）"],
  ["アルカリ", "ALKALINE", "ALKALINE（アルカリ）"],
  ["直線", "UNKNOWN", "UNKNOWN（分からない。直線で換算）"],
];
const demos: readonly (readonly [Demo, string, string])[] = [
  ["normal", "通常", "通常（デモ）"],
  ["low", "低残量", "低残量（デモ。左右とも）"],
  ["absent", "未装着", "未装着（デモ。左手の電池を外して USB で動かす）"],
];
const cases: readonly (readonly [CaseColor, string])[] = [
  ["offwhite", "OFF-WHITE"],
  ["charcoal", "CHARCOAL"],
];
const themes: readonly (readonly [Theme, string, string])[] = [
  ["light", "LIGHT", "LIGHT（印画紙）"],
  ["dark", "DARK", "DARK（暗室）"],
  ["system", "SYSTEM", "SYSTEM（OS の設定に合わせる）"],
];

// The HUD button names the shortcut only while it works
export function HudButton({ status: s, onClick }: { status: Pick<Status, "shortcut" | "shortcutError">; onClick?: () => void }) {
  const key = prettyShortcut(s.shortcut);
  return (
    <button type="button" className="bbtn primary" data-act="hud" title={s.shortcutError ? `ショートカット ${key} は、いまは使えません` : undefined} onClick={onClick}>
      HUD を表示{" "}
      {s.shortcutError ? (
        <kbd className="is-off">
          <s>{key}</s>
        </kbd>
      ) : (
        <kbd>{key}</kbd>
      )}
    </button>
  );
}

// A file name in a message: shortened in the middle, in full in the title
const FileName = ({ name }: { name: string }) => <b title={name}>{middle(name)}</b>;

export function Tray() {
  const { status: s, take, error } = useStatus();
  const [{ msg }, dispatch] = useReducer(messages, noMsg);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  useTheme(s?.theme);
  // Closing the tray and opening it again starts without the old result
  useEffect(() => {
    const blur = () => dispatch({ type: "blur", at: performance.now() });
    const focus = () => dispatch({ type: "focus" });
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
    };
  }, []);
  if (!s) return error ? <p className="boot-error">{error}</p> : null;
  const k = applied(s.keymap);
  const host = new URL(s.studio).host;
  const say = (kind: Said["kind"], text: ReactNode) => dispatch({ type: "say", said: { kind, text }, at: performance.now() });
  const fail = (e: unknown) => say("error", reasonOf(e));

  async function change(patch: Patch, why = reasonOf) {
    try {
      take(await backend.change(patch));
      dispatch({ type: "done" });
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    }
  }
  // The keymap in use stays until a file passes the check and is saved
  async function importText(name: string, text: string, bytes?: number) {
    const r = readSettingsFile(text, bytes);
    if (!r.ok)
      return say(
        "error",
        <>
          <FileName name={name} /> は読み込めません。{r.reason}
        </>,
      );
    take(await backend.setKeymap({ name, settings: packed(r.settings) }));
    say(
      "ok",
      <>
        <FileName name={name} /> を読み込み、HUD の図に反映しました。
      </>,
    );
  }
  async function pickNative() {
    setBusy(true);
    try {
      const f = await backend.pick!();
      if (f) await importText(f.name, f.text);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    try {
      take(await backend.setKeymap(null));
      say("ok", "既定の配列に戻しました。ファイルをもう一度読み込むと元に戻せます。");
    } catch (e) {
      fail(e);
    }
  }
  const usb = s.link === "USB + BLE";
  const notice = k.problem ?? s.notice;
  const shown = shownMessage(msg, s, k.problem);

  return (
    <main className="tray">
      <header className="t-head">
        <div className="t-brand">
          <span className="name">OMNIS</span>
          <span className="type">STUDIO</span>
          <span className="demo-tag" title="実機と通信する前の仮想キーボードで動いています">
            DEMO
          </span>
          <span className="t-demo-note">実機とは未接続</span>
        </div>
        <div className="t-link">
          <span className="t-dev">
            <Dot state="on" />
            仮想キーボード
          </span>
          <Seg label="デモの電池の状態" items={demos} value={s.demo} act="demo" onPick={(demo) => void change({ demo })} />
        </div>
      </header>

      <section className="t-sec" aria-labelledby="h-batt">
        <h2 className="t-h" id="h-batt">
          <span>
            BATTERY <small>単3 × 左右 1 本</small>
          </span>
          <Seg label="電池の種類" items={chem} value={s.type} act="chem" onPick={(type) => void change({ type })} />
        </h2>
        <div className="cells">
          <Cell side="LEFT" mv={s.left} type={s.type} usb={usb} />
          <Cell side="RIGHT" mv={s.right} type={s.type} usb={false} />
        </div>
      </section>

      <section className="t-sec" aria-labelledby="h-keymap">
        <h2 className="t-h" id="h-keymap">
          <span>KEYMAP</span>
          <span className={`stag${k.name ? "" : " ghost"}`}>{k.name ? "IMPORTED" : "DEFAULT"}</span>
        </h2>
        <div className="t-state" data-keymap={k.name ?? "default"}>
          <b className="t-name">{k.name ? `${k.name} を適用中` : "既定の配列（Web Studio の初期値）"}</b>
          <span className="t-sub">{k.name ? `既定から ${k.changes} か所 · ${when(k.importedAt!)} に読み込み` : `${host} で保存した設定を読み込めます`}</span>
        </div>
        <div className="t-acts">
          {backend.pick ? (
            <button type="button" className="btn-d" data-act="import" disabled={busy} onClick={() => void pickNative()}>
              設定ファイルを読み込む
            </button>
          ) : (
            <label className="btn-d file">
              設定ファイルを読み込む
              <input
                type="file"
                accept="application/json,.json"
                className="sr"
                data-act="import"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  try {
                    await importText(file.name, file.size > SETTINGS_LIMIT ? "" : await file.text(), file.size);
                  } catch (err) {
                    fail(err);
                  }
                }}
              />
            </label>
          )}
          <button type="button" className="btn-d" data-act="reset" disabled={!k.name && !notice} onClick={() => void reset()}>
            既定に戻す
          </button>
        </div>
        <p className={`t-msg${shown?.kind === "error" ? " is-error" : ""}`} role={shown?.kind === "error" ? "alert" : "status"}>
          {shown ? shown.text : "Web Studio の「書き出す」で保存した JSON を読み込むと、配列、ドラム、トラックボールの設定が HUD の図に反映されます。"}
        </p>
      </section>

      <section className="t-sec t-settings" aria-labelledby="h-settings">
        <h2 className="t-h" id="h-settings">
          <span>SETTINGS</span>
        </h2>
        <div className="t-grid">
          <div className="t-row">
            <div className="t-field">
              <span className="t-lab">CASE</span>
              <Seg label="図の筐体の色" items={cases} value={s.case} act="case" onPick={(c) => void change({ case: c })} />
            </div>
            <div className="t-field">
              <span className="t-lab">THEME</span>
              <Seg label="表示の明るさ" items={themes} value={s.theme} act="theme" onPick={(theme) => void change({ theme })} />
            </div>
          </div>
          <div className="t-row">
            <form
              className="t-field t-key"
              onSubmit={(e) => {
                e.preventDefault();
                // A shortcut that cannot be registered leaves the one in use
                if (key)
                  void change({ shortcut: key }, (e) => shortcutRefused(key, s.shortcut, e)).then((ok) => {
                    if (!ok) return;
                    setKey("");
                    say("ok", `HUD のショートカットを ${prettyShortcut(key)} にしました。`);
                  });
              }}
            >
              <label className="t-lab" htmlFor="shortcut">
                HUD SHORTCUT
                {s.shortcutError && <span className="t-off"> · いまは使えません</span>}
              </label>
              <span className="t-keyrow">
                <input
                  id="shortcut"
                  value={key}
                  placeholder={s.shortcut.replace(/^CommandOrControl\+/i, "CmdOrCtrl+")}
                  title={s.shortcutError ? `${s.shortcut} は、いまは使えません。例: CmdOrCtrl+Shift+K` : `いまは ${s.shortcut}。例: CmdOrCtrl+Shift+K`}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setKey(e.target.value)}
                />
                <button type="submit" className="btn-d" disabled={!key} data-act="shortcut">
                  変更
                </button>
              </span>
            </form>
            <div className="t-field">
              <span className="t-lab">LOGIN</span>
              <button
                type="button"
                className="t-switch"
                role="switch"
                aria-checked={s.autostart}
                aria-label="ログイン時に自動で起動"
                data-act="autostart"
                onClick={() => void change({ autostart: !s.autostart })}
              >
                <i />
                自動で起動
              </button>
            </div>
          </div>
        </div>
      </section>

      <nav className="band t-band" aria-label="開く">
        <HudButton status={s} onClick={() => void backend.toggleHud().catch(fail)} />
        <button type="button" className="bbtn" data-act="studio" title={s.studio} onClick={() => void backend.openStudio().catch(fail)}>
          Web Studio を開く ↗
        </button>
      </nav>
    </main>
  );
}
