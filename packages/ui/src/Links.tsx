import { useId } from "react";
import { anchors, keys, type Settings } from "@omnis/core";
import { keyName } from "./labels";

// A place in the area the keys are drawn in: its middle and its size, in px
export type Spot = { x: number; y: number; w: number; h: number };
export type Spots = Record<string, Spot>;
// Keys that do something together, and what
export type Link = { id: string; ids: readonly number[]; label: string; title?: string; on?: boolean; open?: () => void };

// Where the keys and the names in `links` stand now, read from the page, so
// lines follow the drawing whatever view it is in. `pane` is the part of it
// that can be seen: on phones, one hand of the two.
export function readSpots(area: HTMLElement, links: Element, pane: Element): Spots {
  const box = area.getBoundingClientRect();
  const spots: Spots = {};
  const add = (name: string, el: Element) => {
    const r = el.getBoundingClientRect();
    spots[name] = { x: Math.round(r.x - box.x + r.width / 2), y: Math.round(r.y - box.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
  };
  for (const el of area.querySelectorAll("[data-key]")) {
    const id = el.getAttribute("data-key")!;
    add(id, el);
    const name = el.querySelector(".legend, .t");
    if (name?.textContent) add(`name${id}`, name);
  }
  for (const el of links.querySelectorAll("[data-link]")) add(el.getAttribute("data-link")!, el);
  spots.view = { x: Math.round(pane.scrollLeft + pane.clientWidth / 2), y: 0, w: pane.clientWidth, h: 0 };
  return spots;
}

// Each name stands above the middle of its keys, clear of the others
export function arrange(links: readonly Link[], spots: Spots) {
  const view = spots.view;
  const placed: Spots = {};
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

// Numbers and Symbols together open Nav, when that is switched on
export function triLink(s: Settings, layer: number): Link | null {
  if (!s.tri || (layer !== 0 && layer !== 3)) return null;
  const ids = [1, 2].flatMap((l) => anchors(s, l)[0]?.ids ?? []);
  if (ids.length !== 2) return null;
  const names = ids.map((id) => keyName(s, id)).join(" ＋ ");
  return { id: "tri", ids, label: layer ? `${names} でも開く` : `${names}  04 Nav` };
}

// The lines from the keys to the names of what they do together. Lines stay
// for a few names. With more, only the one in question has them.
export function Links({ links, spots, places }: { links: readonly Link[]; spots: Spots; places: Spots }) {
  const mask = "names" + useId().replace(/\W/g, "");
  const lines = links.filter((l) => l.on || links.length < 4);
  const at = (id: string) => (places[id] ? { left: places[id].x, top: places[id].y } : { visibility: "hidden" as const });
  return (
    <>
      <svg aria-hidden="true">
        {/* A line stops short of the names it passes */}
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
          <rect width="100%" height="100%" fill="#fff" />
          {keys.map(({ id }) => {
            const n = spots[`name${id}`];
            return n && <rect key={id} x={n.x - n.w / 2 - 3} y={n.y - n.h / 2 - 1} width={n.w + 6} height={n.h + 2} rx="4" />;
          })}
        </mask>
        {lines.map((l) => {
          const chip = places[l.id];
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
                      <path mask={`url(#${mask})`} d={way ? `${from}Q${x} ${chip.y} ${x} ${y}` : `${from}L${x} ${y}`} />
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
    </>
  );
}
