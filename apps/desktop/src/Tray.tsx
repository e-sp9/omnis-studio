import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { battery, packed, type Chemistry } from "@omnis/core";
import { batteryNames, Dots, type CaseColor } from "@omnis/ui";
import { backend } from "./backend";
import { reasonOf } from "./failure";
import { applied, readSettingsFile, SETTINGS_LIMIT } from "./keymap";
import { messages, middle, noMsg, shortcutRefused, shownMessage, type Said } from "./message";
import { isMac, prettyShortcut, useStatus, useTheme, when } from "./state";
import type { Demo, Patch, Status, Theme } from "./types";

type Choice<T extends string> = readonly (readonly [T, string])[];

// One of a few, side by side, with its name on the left
function Row<T extends string>({ label, items, value, onPick, act }: { label: string; items: Choice<T>; value: T; onPick: (v: T) => void; act: string }) {
  return (
    <div className="t-row">
      <span>{label}</span>
      <div className="segments" role="group" aria-label={label}>
        {items.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} data-act={act} data-v={v} onClick={() => value !== v && onPick(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Cell({ side, mv, type, usb }: { side: "左手" | "右手"; mv: number; type: Chemistry; usb: boolean }) {
  const { percent, state } = battery(mv, type, usb);
  const low = state === "低残量" || state === "停止";
  const note = percent === null ? "電池なし · USB で動作中" : low ? `${state === "停止" ? "停止" : "残りわずか"} · 電池を交換` : `${mv} mV`;
  return (
    <div className={`cell${low ? " is-low" : ""}${percent === null ? " is-absent" : ""}`} role="group" aria-label={`${side}の電池`}>
      <div className="cell-top">
        <span>{side}</span>
        <small>{usb ? "USB" : "無線"}</small>
      </div>
      <div className="pct">
        <span className="sr">{percent === null ? "—" : `${percent}%`}</span>
        <span aria-hidden="true">
          {percent === null ? (
            "—"
          ) : (
            <>
              <Dots value={String(percent)} />
              <small>%</small>
            </>
          )}
        </span>
      </div>
      <i className="bar">
        <i style={{ width: `${percent ?? 0}%` }} />
      </i>
      <div className="cell-note">{note}</div>
    </div>
  );
}

const chemistries = Object.entries(batteryNames) as unknown as Choice<Chemistry>;
const demos: Choice<Demo> = [
  ["normal", "十分"],
  ["low", "残りわずか"],
  ["absent", "左手なし"],
];
const cases: Choice<CaseColor> = [
  ["offwhite", "OFF-WHITE"],
  ["charcoal", "CHARCOAL"],
];
const themes: Choice<Theme> = [
  ["light", "ライト"],
  ["dark", "ダーク"],
  ["system", "OS に合わせる"],
];

// The button names the shortcut only while it works
export function HudButton({ status: s, onClick }: { status: Pick<Status, "shortcut" | "shortcutError">; onClick?: () => void }) {
  const key = prettyShortcut(s.shortcut);
  return (
    <button type="button" className="primary" data-act="hud" title={s.shortcutError ? `ショートカット ${key} は、いまは使えません` : undefined} onClick={onClick}>
      早見表を表示{" "}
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

// The keys of a shortcut, by their place on the keyboard, in the form the
// Rust side registers. null while only modifiers are down.
export function accelerator(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMac) {
  if (!e.code || /^(Meta|Control|Alt|Shift|OS|Fn|CapsLock)/.test(e.code)) return null;
  const primary = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey && "Control" : e.metaKey && "Super";
  return [primary && "CommandOrControl", other, e.altKey && "Alt", e.shiftKey && "Shift", e.code.replace(/^(Key|Digit)/, "")].filter(Boolean).join("+");
}

// Set like a key in the Web Studio: click it, then press the new shortcut
function ShortcutRow({ status: s, onSet }: { status: Status; onSet: (key: string) => void }) {
  const [waiting, setWaiting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = prettyShortcut(s.shortcut);
  return (
    <div className="t-row">
      <span id="shortcut">早見表のショートカット</span>
      <button
        ref={button}
        type="button"
        className={`t-key${s.shortcutError ? " is-off" : ""}`}
        data-act="shortcut"
        aria-labelledby="shortcut shortcut-now"
        aria-pressed={waiting}
        title={waiting ? "Esc でやめる" : "押して、新しいキーに変える"}
        onClick={() => setWaiting(true)}
        onBlur={() => setWaiting(false)}
        onKeyDown={(e) => {
          if (!waiting || e.key === "Tab") return;
          e.preventDefault();
          if (e.key === "Escape") return setWaiting(false);
          const key = accelerator(e);
          if (!key) return;
          setWaiting(false);
          onSet(key);
        }}
      >
        <span id="shortcut-now">{waiting ? "新しいキーを押す…" : s.shortcutError ? <s>{shown}</s> : shown}</span>
      </button>
    </div>
  );
}

// A file name in a message: shortened in the middle, in full in the title
const FileName = ({ name }: { name: string }) => <b title={name}>{middle(name)}</b>;

export function Tray() {
  const { status: s, take, error } = useStatus();
  const [{ msg }, dispatch] = useReducer(messages, noMsg);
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
        <FileName name={name} /> を読み込み、早見表に反映しました。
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
        <h1>
          <Dots value="OMNIS" /> Studio
        </h1>
        <p title="お手元のキーボードと通信する前の、仮想のキーボードで動いています">
          <b>デモ</b>実機とは未接続
        </p>
      </header>

      <section aria-label="電池">
        <div className="cells">
          <Cell side="左手" mv={s.left} type={s.type} usb={usb} />
          <Cell side="右手" mv={s.right} type={s.type} usb={false} />
        </div>
        <Row label="電池の種類" items={chemistries} value={s.type} act="chem" onPick={(type) => void change({ type })} />
        <Row label="デモの残量" items={demos} value={s.demo} act="demo" onPick={(demo) => void change({ demo })} />
      </section>

      <section aria-labelledby="h-keymap">
        <div className="t-state" data-keymap={k.name ?? "default"}>
          <h2 id="h-keymap">{k.name ? `${k.name} を表示中` : "既定の配列"}</h2>
          <small>{k.name ? `既定から ${k.changes} か所 · ${when(k.importedAt!)} に読み込み` : "Web Studio の初期値と同じです"}</small>
        </div>
        <div className="t-acts">
          {backend.pick ? (
            <button type="button" className="button" data-act="import" disabled={busy} onClick={() => void pickNative()}>
              設定ファイルを読み込む
            </button>
          ) : (
            <label className="button">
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
          <button type="button" className="button" data-act="reset" disabled={!k.name && !notice} onClick={() => void reset()}>
            既定に戻す
          </button>
        </div>
        <p className={`t-msg${shown?.kind === "error" ? " is-error" : ""}`} role={shown?.kind === "error" ? "alert" : "status"}>
          {shown ? shown.text : `Web Studio（${host}）の「書き出す」で保存した JSON を読み込むと、配列、同時押し、ドラム、ボールの設定が早見表に出ます。`}
        </p>
      </section>

      <section aria-label="この画面と早見表の設定">
        <Row label="図の色" items={cases} value={s.case} act="case" onPick={(c) => void change({ case: c })} />
        <Row label="画面の明るさ" items={themes} value={s.theme} act="theme" onPick={(theme) => void change({ theme })} />
        <ShortcutRow
          status={s}
          onSet={(key) =>
            // A shortcut that cannot be registered leaves the one in use
            void change({ shortcut: key }, (e) => shortcutRefused(prettyShortcut(key), s.shortcut, e)).then((ok) => {
              if (ok) say("ok", `早見表のショートカットを ${prettyShortcut(key)} にしました。`);
            })
          }
        />
        <button type="button" className="t-row t-switch" role="switch" aria-checked={s.autostart} data-act="autostart" onClick={() => void change({ autostart: !s.autostart })}>
          ログイン時に自動で起動
          <i />
        </button>
      </section>

      <footer>
        <HudButton status={s} onClick={() => void backend.toggleHud().catch(fail)} />
        <button type="button" className="button" data-act="studio" title={s.studio} onClick={() => void backend.openStudio().catch(fail)}>
          Web Studio を開く ↗
        </button>
      </footer>
    </main>
  );
}
