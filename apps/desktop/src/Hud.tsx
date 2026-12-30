import { useEffect, useState } from "react";
import { battery, facing, shortcuts, type Settings } from "@omnis/core";
import { activators, ballAngle, Board, keyName, layerKind, layerNames, legend } from "@omnis/ui/proof";
import { backend } from "./backend";
import { applied } from "./keymap";
import { prettyShortcut, useStatus, useTheme } from "./state";
import type { Status } from "./types";

// The keymap at a glance. In the app this window never takes focus: Esc is
// a global shortcut while it is shown, and the layer tabs take a click.
export function Hud() {
  const { status: s } = useStatus();
  const [layer, setLayer] = useState(0);
  const [hidden, setHidden] = useState(false);
  useTheme(s?.theme);
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Hides, never toggles: a late Esc or click cannot bring the HUD back
  const close = () => (backend.native ? void backend.hideHud() : setHidden(true));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (/^[1-4]$/.test(e.key)) setLayer(+e.key - 1);
      else if (e.key === "ArrowRight") setLayer((l) => (l + 1) % 4);
      else if (e.key === "ArrowLeft") setLayer((l) => (l + 3) % 4);
    };
    // The browser preview has no window to hide; the page empties instead
    const onHide = () => setHidden(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("omnis:hide", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("omnis:hide", onHide);
    };
  }, []);
  if (!s || hidden)
    return (
      <p className="sr" role="status">
        {hidden ? "HUD を閉じました" : ""}
      </p>
    );
  return <HudView status={s} layer={layer} onLayer={setLayer} onClose={close} reduce={reduce} />;
}

// Keys pressed together on the layer shown, or on Base when it has none
function together(st: Settings, layer: number) {
  const on = (l: number) => st.combos.flatMap((c) => (c?.layer === l ? [c] : []));
  const list = on(layer).length ? on(layer) : on(0);
  const names = list.map((c) => ({
    keys: c.keys.map((id) => keyName(st, id, c.layer)).join("+"),
    out: c.out === "Lang" ? shortcuts[st.mode].Lang : legend(c.out, st.mode),
  }));
  return { first: names[0], more: names.length - 1, all: names.map((n) => `${n.keys}: ${n.out}`).join("、") };
}

// What the HUD shows for a status, without the hooks (tests render this)
export function HudView({ status: s, layer, onLayer, onClose, reduce = false }: { status: Status; layer: number; onLayer: (l: number) => void; onClose: () => void; reduce?: boolean }) {
  const k = applied(s.keymap);
  const st = k.settings;
  const usb = s.link === "USB + BLE";
  const p = st.pointer;
  const way = facing(p);
  const flips = [way.swap && "縦横入替", way.invert_x && "左右逆", way.invert_y && "上下逆"].filter(Boolean);
  const combo = together(st, layer);
  const ball = `${ballAngle(p)}° · ×${(p.gain / 1000).toFixed(2)} · 自動クリック ${p.autoClickMs ? `${p.autoClickMs} ms` : "なし"}${flips.length ? ` · ${flips.join("・")}` : ""}`;
  return (
    <main className="hud plate" aria-label="Omnis のキー配列の早見表" data-layer={layer}>
      <div className="edge">
        <div className="tabs" role="tablist" aria-label="レイヤー">
          {layerNames.map((n, i) => (
            <button key={n} type="button" className="tab" role="tab" aria-selected={i === layer} data-act="layer" data-v={i} onClick={() => onLayer(i)}>
              <span className="n">0{i + 1}</span>
              {n.toUpperCase()}
            </button>
          ))}
        </div>
        <span className="h-src" data-keymap={k.name ?? "default"} title={k.name ? `${k.name}（既定から ${k.changes} か所）` : "既定の配列"}>
          {k.name ? (
            <>
              <b>{k.name}</b> · {k.changes} か所
            </>
          ) : (
            "DEFAULT"
          )}
        </span>
        <span className="h-batt" role="group" aria-label="電池残量">
          {(
            [
              ["L", battery(s.left, s.type, usb)],
              ["R", battery(s.right, s.type)],
            ] as const
          ).map(([side, b]) => (
            <span key={side} className={b.state === "低残量" || b.state === "停止" ? "low" : ""} data-batt={side}>
              {side} {b.percent === null ? "—" : `${b.percent}%`}
            </span>
          ))}
        </span>
        <span className="h-mode">{st.mode === "Mac" ? "MAC" : "WIN"}</span>
        <span className="frame-code">0{layer + 1}A</span>
        <button type="button" className="h-close" data-act="close" aria-label="Esc で閉じる" title={s.shortcutError ? "Esc で閉じる" : `Esc か ${prettyShortcut(s.shortcut)} で閉じる`} onClick={onClose}>
          ESC <span aria-hidden="true">✕</span>
        </button>
      </div>
      <div className="photo">
        <div className="ground" aria-hidden="true" />
        <div className="board-area">
          <Board
            settings={st}
            layer={layer}
            caseColor={s.case}
            lamp={{
              still: reduce,
              lowLeft: battery(s.left, s.type, usb).state === "低残量",
              lowRight: s.right < 1150,
            }}
            held={activators(st, layer)}
          />
        </div>
        <div className="crop" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="caption">
          <div className="cap-name">
            <span className="cap-label">{layerNames[layer].toUpperCase()}</span>
            <span className="cap-kind">{layerKind(st, layer)}</span>
          </div>
        </div>
      </div>
      <div className="band h-band">
        <span className="h-item" data-info="dial">
          <span className="btag">DRUM</span>
          {st.dial.normal}
          <small>Shift</small>
          {st.dial.shift}
          <small>Nav</small>
          {st.dial.nav}
        </span>
        <span className="h-item" data-info="ball" title={ball}>
          <span className="btag">BALL</span>
          <span className="h-val">{ball}</span>
        </span>
        {combo.first && (
          <span className="h-item" data-info="combo" title={combo.all}>
            <span className="btag">{combo.first.keys}</span>
            {combo.first.out}
            {combo.more > 0 && <small>ほか {combo.more}</small>}
          </span>
        )}
      </div>
    </main>
  );
}
