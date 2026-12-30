import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { battery, facing, keys, type Settings } from "@omnis/core";
import { activators, ballAngle, Board, comboLabel, Dots, layerKind, layerNames, legend, Links, modLabel, readSpots, short, triLink, type CaseColor, type Link, type Spots } from "@omnis/ui";
import { backend } from "./backend";
import { applied } from "./keymap";
import { middle } from "./message";
import { prettyShortcut, useStatus, useTheme } from "./state";
import type { Status } from "./types";

// The keymap at a glance. In the app this window never takes focus: Esc is
// a global shortcut while it is shown, and the layer tabs take a click.
export function Hud() {
  const { status: s } = useStatus();
  const [layer, setLayer] = useState(0);
  const [hidden, setHidden] = useState(false);
  useTheme(s?.theme);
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
        {hidden ? "早見表を閉じました" : ""}
      </p>
    );
  return <HudView status={s} layer={layer} onLayer={setLayer} onClose={close} />;
}

// What keys do together on the layer shown: combos, keys that give another
// result with a modifier held, and the two layer keys that open Nav
export function joined(s: Settings, layer: number): Link[] {
  const tri = triLink(s, layer);
  return [
    ...s.combos.flatMap((c, i) => (c?.layer === layer ? [{ id: `combo${i}`, ids: c.keys, label: comboLabel(s, c) }] : [])),
    ...s.swaps.flatMap((w, i) => {
      const at = w && keys.find((k) => s.layers[layer][k.id].tap === w.key);
      return at ? [{ id: `swap${i}`, ids: [at.id], label: `${modLabel(w.mod, s.mode)} ＋ ${short(w.key, s.mode)}  ${legend(w.out, s.mode)}` }] : [];
    }),
    ...(tri ? [tri] : []),
  ];
}

// The names side by side over the drawing, each as near to its keys as the
// others allow; two rows when one is too short
export function sideBySide(links: readonly Link[], spots: Spots): Spots {
  const placed: Spots = {};
  const { view } = spots;
  const middle = (l: Link) => l.ids.reduce((sum, id) => sum + (spots[id]?.x ?? 0), 0) / l.ids.length;
  const list = links.filter((l) => spots[l.id]).sort((a, b) => middle(a) - middle(b));
  if (!view) return placed;
  const gap = 8;
  const width = (l: Link) => spots[l.id].w;
  const rows = list.reduce((sum, l) => sum + width(l) + gap, -gap) > view.w ? 2 : 1;
  for (let row = 0; row < rows; row++) {
    const own = list.filter((_, i) => i % rows === row);
    // From the right: how far each may go and leave room for those after it
    const limit: number[] = [];
    own.reduceRight((right, l, i) => (limit[i] = right - width(l) / 2) - width(l) / 2 - gap, view.x + view.w / 2);
    let left = view.x - view.w / 2;
    own.forEach((l, i) => {
      const x = Math.min(limit[i], Math.max(middle(l), left + width(l) / 2));
      left = x + width(l) / 2 + gap;
      placed[l.id] = { ...spots[l.id], x: Math.round(x), y: 14 + row * 30 };
    });
  }
  return placed;
}

function Drawing({ settings, layer, caseColor, low }: { settings: Settings; layer: number; caseColor: CaseColor; low: { left: boolean; right: boolean } }) {
  const area = useRef<HTMLDivElement>(null),
    names = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Spots>({});
  const read = () => {
    const next = readSpots(area.current!, names.current!, area.current!);
    setSpots((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  useLayoutEffect(read);
  // The names change width when their font arrives
  useEffect(() => void document.fonts.ready.then(() => area.current && read()), []);
  const links = joined(settings, layer);
  return (
    <div className="h-board" ref={area}>
      <Board settings={settings} layer={layer} caseColor={caseColor} low={low} held={activators(settings, layer)} />
      <div className="overlay" ref={names}>
        <Links links={links} spots={spots} places={sideBySide(links, spots)} />
      </div>
    </div>
  );
}

// What the HUD shows for a status, without the hooks (tests render this)
export function HudView({ status: s, layer, onLayer, onClose }: { status: Status; layer: number; onLayer: (l: number) => void; onClose: () => void }) {
  const k = applied(s.keymap);
  const st = k.settings;
  const p = st.pointer;
  const way = facing(p);
  const flips = [way.swap && "縦横入替", way.invert_x && "左右逆", way.invert_y && "上下逆"].filter(Boolean);
  const ball = [`${ballAngle(p)}°`, `×${(p.gain / 1000).toFixed(2)}`, p.autoClickMs ? `${p.autoClickMs} ms で自動クリック` : "自動クリックなし", ...(flips.length ? [flips.join("・")] : [])].join(" · ");
  const cells = [battery(s.left, s.type, s.link === "USB + BLE"), battery(s.right, s.type)] as const;
  const isLow = (b: (typeof cells)[number]) => b.state === "低残量" || b.state === "停止";
  return (
    <main className="hud" aria-label="Omnis のキー配列の早見表" data-layer={layer}>
      <header className="h-top">
        <Dots value="OMNIS" />
        <div className="tabs" role="tablist" aria-label="レイヤー">
          {layerNames.map((n, i) => (
            <button key={n} type="button" role="tab" aria-selected={i === layer} data-act="layer" data-v={i} onClick={() => onLayer(i)}>
              <small>0{i + 1}</small>
              {n}
            </button>
          ))}
        </div>
        <span className="h-kind">{layerKind(st, layer)}</span>
        <span className="h-batt" role="group" aria-label="電池残量">
          {cells.map((b, i) => (
            <span key={i} className={isLow(b) ? "low" : ""} data-batt={i ? "R" : "L"}>
              {i ? "R" : "L"} {b.percent === null ? "—" : `${b.percent}%`}
            </span>
          ))}
        </span>
        <span className="h-mode">{st.mode}</span>
        <button
          type="button"
          className="h-close"
          data-act="close"
          aria-label="Esc で閉じる"
          title={s.shortcutError ? "Esc で閉じる" : `Esc か ${prettyShortcut(s.shortcut)} で閉じる`}
          onClick={onClose}
        >
          Esc<span aria-hidden="true">✕</span>
        </button>
      </header>
      <Drawing settings={st} layer={layer} caseColor={s.case} low={{ left: isLow(cells[0]), right: isLow(cells[1]) }} />
      <footer className="h-foot">
        <span className="h-item" data-info="dial">
          <b>ドラム</b>
          <span data-now={layer !== 3}>{st.dial.normal}</span>
          <small>Shift</small>
          <span>{st.dial.shift}</span>
          <small>Nav</small>
          <span data-now={layer === 3}>{st.dial.nav}</span>
        </span>
        <span className="h-item" data-info="ball">
          <b>ボール</b>
          <span className="h-val">{ball}</span>
        </span>
        <span className="h-src" data-keymap={k.name ?? "default"} title={k.name ? `${k.name}（既定から ${k.changes} か所）` : "Web Studio の初期値"}>
          {k.name ? `${middle(k.name, 16)} · ${k.changes} か所` : "既定の配列"}
        </span>
      </footer>
    </main>
  );
}
