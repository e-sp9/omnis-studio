import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { anchors, canOpen, keys, openers } from "@omnis/core";
import { arrange, comboLabel, comboText, keyName, layerNames, Links, readSpots, triLink, type Link, type Spots } from "@omnis/ui";
import { profileKeys } from "./Device";
import type { Studio } from "./useStudio";

// What joins keys together, drawn over the drawing: keys pressed at the same
// time, and the keys that open a layer. Positions are read from the keys
// themselves, so this follows every view.
export function Overlay({ st, area, follow }: { st: Studio; area: RefObject<HTMLDivElement | null>; follow: { current: () => void } }) {
  const { ui, s, act } = st;
  const d = s.draft;
  const root = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Spots>({});
  const last = useRef("");
  const read = useCallback(() => {
    if (!area.current || !root.current) return;
    const next = readSpots(area.current, root.current, area.current.parentElement!);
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
            label: comboLabel(d, c),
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
  const tri = triLink(d, layer);
  if (tri) links.push({ ...tri, on: layer === 3 || (typeof ui.sel === "number" && tri.ids.includes(ui.sel)) });
  if (ui.sel === "device") {
    const ids = profileKeys(st);
    if (ids.length) links.splice(0, links.length, { id: "profile", ids, label: "接続先の切り替え", title: "", on: true });
  }

  // On Base: which key opens which layer. On a layer: the key held for it.
  const ways = openers(d, 0).filter((o) => o.ids.length === 1);
  const tags = ui.move
    ? []
    : layer === 0
      ? ways.map((o) => ({ id: o.ids[0], text: `0${o.target + 1}`, target: o.target, now: false }))
      : anchors(d, layer)
          .filter((o) => o.ids.length === 1 && o.layer === 0)
          .map((o) => ({ id: o.ids[0], text: o.how === "held" ? "押している間" : "次の 1 打", target: 0, now: true }));
  return (
    <div className="overlay" ref={root}>
      <Links links={links} spots={spots} places={arrange(links, spots)} />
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
