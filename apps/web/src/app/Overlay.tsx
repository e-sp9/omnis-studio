import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { anchors, canOpen, keys, openers } from "@omnis/core";
import { keyName, layerNames, legend } from "@omnis/ui/proof";
import { profileKeys } from "./Device";
import { comboText } from "./text";
import type { Studio } from "./useStudio";

type Spot = { x: number; y: number; w: number; h: number };
type Link = { id: string; ids: readonly number[]; label: string; title: string; on: boolean; open?: () => void };

// Each name stands above the middle of its keys, clear of the others
function arrange(links: readonly Link[], spots: Record<string, Spot>) {
  const view = spots.view;
  const placed: Record<string, Spot> = {};
  const rows: { from: number; to: number }[][] = [];
  const middle = (l: Link) => l.ids.reduce((sum, id) => sum + (spots[id]?.x ?? 0), 0) / l.ids.length;
  for (const l of [...links].sort((a, b) => middle(a) - middle(b))) {
    const own = spots[l.id];
    if (!own || !view) continue;
    const half = own.w / 2,
      gap = 8;
    const low = view.x - view.w / 2 + half + 12,
      high = view.x + view.w / 2 - half - 12;
    for (let row = 0; ; row++) {
      const taken = (rows[row] ??= []);
      const free = (x: number) => taken.every((t) => x + half + gap <= t.from || x - half - gap >= t.to);
      const want = Math.max(low, Math.min(middle(l), high));
      // No room above the keys themselves: beside the last one if they are
      // close together, else below it, clear of the lines to both sides
      const at = l.ids.map((id) => spots[id]?.x ?? want);
      const wide = Math.max(...at) - Math.min(...at) > 2 * own.w;
      const beside = wide ? want : Math.max(want, ...taken.map((t) => t.to + gap + half));
      const x = [want, beside].find((x) => x <= high && free(x)) ?? (row > 3 ? want : null);
      if (x === null) continue;
      taken.push({ from: x - half, to: x + half });
      placed[l.id] = { ...own, x: Math.round(x), y: 19 + row * 30 };
      break;
    }
  }
  return placed;
}

// What joins keys together, drawn over the drawing: keys pressed at the same
// time, and the keys that open a layer. Positions are read from the keys
// themselves, so this follows every view.
export function Overlay({ st, area, follow }: { st: Studio; area: RefObject<HTMLDivElement | null>; follow: { current: () => void } }) {
  const { ui, s, act } = st;
  const d = s.draft;
  const root = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Record<string, Spot>>({});
  const last = useRef("");
  const read = useCallback(() => {
    if (!area.current || !root.current) return;
    const box = area.current.getBoundingClientRect();
    const next: Record<string, Spot> = {};
    const add = (name: string, el: Element) => {
      const r = el.getBoundingClientRect();
      next[name] = { x: Math.round(r.x - box.x + r.width / 2), y: Math.round(r.y - box.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
    };
    for (const el of area.current.querySelectorAll("[data-key]")) {
      const id = el.getAttribute("data-key")!;
      add(id, el);
      const name = el.querySelector(".legend");
      if (name?.textContent) add(`name${id}`, name);
    }
    for (const el of root.current.querySelectorAll("[data-link]")) add(el.getAttribute("data-link")!, el);
    // The part that can be seen: on phones, one hand of the two
    const pane = area.current.parentElement!;
    next.view = { x: Math.round(pane.scrollLeft + pane.clientWidth / 2), y: 0, w: pane.clientWidth, h: 0 };
    const text = JSON.stringify(next);
    if (text === last.current) return;
    last.current = text;
    setSpots(next);
  }, [area]);
  follow.current = read;
  useLayoutEffect(read);
  useEffect(() => {
    const pane = area.current!.parentElement!;
    pane.addEventListener("scroll", read, { passive: true });
    return () => pane.removeEventListener("scroll", read);
  }, [area, read]);

  const testing = ui.sel === "tester";
  const layer = testing ? st.tester.play.layer : ui.layer;
  const fired = testing ? st.tester.play.log[0] : undefined;
  const down = testing ? st.tester.play.down : [];
  const links: Link[] = d.combos.flatMap((c, at) =>
    c && c.layer === layer
      ? [
          {
            id: `combo${at}`,
            ids: c.keys,
            label: `${comboText(d, c.keys, layer)}  ${legend(c.out, d.mode).replace("Bksp", "⌫")}`,
            title: `${comboText(d, c.keys, layer)} の同時押しを選ぶ`,
            on: testing
              ? fired?.kind === "combo" && c.keys.every((id) => fired.ids.includes(id)) && c.keys.some((id) => down.includes(id))
              : ui.sel === "combo"
                ? ui.link?.at === at
                : typeof ui.sel === "number" && c.keys.includes(ui.sel),
            open: testing ? undefined : () => act.combo(at),
          },
        ]
      : [],
  );
  if (ui.sel === "combo" && ui.link && ui.link.at === null && ui.link.keys.length > 1)
    links.push({ id: "new", ids: ui.link.keys, label: `${comboText(d, ui.link.keys, layer)}  新しい同時押し`, title: "", on: true });
  // Numbers and Symbols together open Nav
  if (d.tri && (layer === 0 || layer === 3)) {
    const ids = [1, 2].flatMap((l) => anchors(d, l)[0]?.ids ?? []);
    const names = ids.map((id) => keyName(d, id)).join(" ＋ ");
    const on = layer === 3 || (typeof ui.sel === "number" && ids.includes(ui.sel));
    if (ids.length === 2) links.push({ id: "tri", ids, label: layer ? `${names} でも開く` : `${names}  04 Nav`, title: "", on });
  }
  if (ui.sel === "device") {
    const ids = profileKeys(st);
    if (ids.length) links.splice(0, links.length, { id: "profile", ids, label: "接続先の切り替え", title: "", on: true });
  }
  // Lines stay for a few combos. With more, only the one in question has them.
  const lines = links.filter((l) => l.on || links.length < 4);

  // On Base: which key opens which layer. On a layer: the key held for it.
  const ways = openers(d, 0).filter((o) => o.ids.length === 1);
  const tags = ui.move
    ? []
    : layer === 0
      ? ways.map((o) => ({ id: o.ids[0], text: `0${o.target + 1}`, target: o.target, now: false }))
      : anchors(d, layer)
          .filter((o) => o.ids.length === 1 && o.layer === 0)
          .map((o) => ({ id: o.ids[0], text: o.how === "held" ? "押している間" : "次の 1 打", target: 0, now: true }));
  const chips = arrange(links, spots);
  const at = (id: string) => (chips[id] ? { left: chips[id].x, top: chips[id].y } : { visibility: "hidden" as const });
  return (
    <div className="overlay" ref={root}>
      <svg aria-hidden="true">
        {/* A line stops short of the names it passes */}
        <mask id="names" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
          <rect width="100%" height="100%" fill="#fff" />
          {keys.map(({ id }) => {
            const n = spots[`name${id}`];
            return n && <rect key={id} x={n.x - n.w / 2 - 3} y={n.y - n.h / 2 - 1} width={n.w + 6} height={n.h + 2} rx="4" />;
          })}
        </mask>
        {lines.map((l) => {
          const chip = chips[l.id];
          return (
            <g key={l.id} className={l.on ? "on" : ""}>
              {chip &&
                l.ids.map((id) => {
                  const k = spots[id];
                  if (!k) return null;
                  // Out of the chip sideways, then down into the inner corner
                  // of the key, between the columns
                  const way = Math.abs(k.x - chip.x) < chip.w / 2 ? 0 : k.x < chip.x ? -1 : 1;
                  const x = way ? k.x - way * k.w * 0.4 : k.x,
                    y = k.y - k.h * 0.34;
                  const from = way ? `M${chip.x + (way * chip.w) / 2} ${chip.y}` : `M${x} ${chip.y + chip.h / 2}`;
                  return (
                    <g key={id}>
                      <path mask="url(#names)" d={way ? `${from}Q${x} ${chip.y} ${x} ${y}` : `${from}L${x} ${y}`} />
                      <circle cx={x} cy={y} r="3" />
                    </g>
                  );
                })}
            </g>
          );
        })}
      </svg>
      <div className="links">
        {links.map((l) =>
          l.open ? (
            <button key={l.id} data-link={l.id} style={at(l.id)} aria-pressed={l.on} title={l.title} onClick={l.open}>
              {l.label}
            </button>
          ) : (
            <span key={l.id} data-link={l.id} style={at(l.id)} data-on={l.on}>
              {l.label}
            </span>
          ),
        )}
      </div>
      {tags.map((t) => {
        const k = spots[t.id];
        if (!k) return null;
        const style = { left: k.x, top: k.y + k.h / 2 + 6 };
        return t.now || testing ? (
          <span key={`${t.id}:${t.text}`} className="tag now" style={style}>
            {t.text}
          </span>
        ) : (
          <button
            key={`${t.id}:${t.text}`}
            className="tag"
            data-risk={ui.guard?.lost.includes(t.target)}
            style={style}
            aria-label={`${t.text} ${layerNames[t.target]} を表示（「${keyName(d, t.id)}」を押している間に開く）`}
            title={layerNames[t.target]}
            onClick={() => act.layer(t.target)}
          >
            {t.text}
          </button>
        );
      })}
      {ui.move &&
        keys.map(({ id }) => {
          const k = spots[id];
          return k && canOpen(d, ui.move!.target, id) && id !== ui.move!.from ? <i key={id} className="free" style={{ left: k.x + k.w * 0.32, top: k.y - k.h * 0.3 }} /> : null;
        })}
    </div>
  );
}
