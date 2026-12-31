import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { anchors, canOpen, keys, openers } from "@omnis/core";
import { capLines, comboText, cut, keyName, layerNames, legend, triLink } from "@omnis/ui";
import { bridges, close, readDrawing, type Box, type Spots } from "./bridges";
import { profileKeys } from "./Device";
import type { Studio } from "./useStudio";

type Link = {
  id: string;
  ids: readonly number[];
  // In the drawing, and in full
  label: string;
  title: string;
  on: boolean;
  open?: () => void;
};
const PAUSE = 300;

// What joins keys together, drawn over the drawing: keys pressed at the same
// time, and the keys that open a layer. Positions are read from the keys
// themselves, so this follows every view.
export function Overlay({ st, area, follow, pressed }: { st: Studio; area: RefObject<HTMLDivElement | null>; follow: { current: () => void }; pressed: readonly unknown[] }) {
  const { ui, s, act, layer } = st;
  const d = s.draft;
  const root = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Spots | null>(null);
  const last = useRef("");
  const down = useRef(pressed);
  down.current = pressed;
  const up = useRef<{ of: string; room: Spots["room"] } | null>(null);
  const read = useCallback(() => {
    if (!area.current || !root.current) return;
    const next = readDrawing(area.current, root.current);
    // The names stay where they are while keys are pressed in: they go by the
    // shapes the keys had before
    const of = `${area.current.clientWidth} ${area.current.clientHeight} ${area.current.dataset.ready}`;
    if (!down.current.length || up.current?.of !== of) up.current = { of, room: next.room };
    next.room = up.current.room;
    // To a tenth of a pixel: less is not a move
    const text = JSON.stringify([[...next.keys], [...next.names], [...next.sizes], [...next.room], next.pane], (_, v) => (typeof v === "number" ? Math.round(v * 10) : v));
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
  const fired = testing ? st.tester.play.log[0] : undefined;
  const tested = testing ? st.tester.play.down : [];
  const marked = (ids: readonly number[]) => ui.mark.length > 0 && ids.length === ui.mark.length && ids.every((id) => ui.mark.includes(id));
  const chosen = ui.link && (ui.sel === "combo" || ui.sel === "combos") ? ui.link : null;
  const links: Link[] = d.combos.flatMap((c, at) =>
    c && c.layer === layer
      ? [
          {
            id: `combo${at}`,
            ids: c.keys,
            // Between two keys there is room for what a keycap shows
            label: close(c.keys) ? cut(capLines(c.out, d.mode).join(""), 4.6) : legend(c.out, d.mode).replace("Bksp", "⌫"),
            title: `${comboText(d, c.keys, layer)} の同時押し: ${legend(c.out, d.mode)}`,
            on:
              marked(c.keys) ||
              (testing
                ? fired?.kind === "combo" && c.keys.every((id) => fired.ids.includes(id)) && c.keys.some((id) => tested.includes(id))
                : chosen
                  ? chosen.at === at
                  : typeof ui.sel === "number" && c.keys.includes(ui.sel)),
            open: testing ? undefined : () => act.combo(at),
          },
        ]
      : [],
  );
  if (chosen && chosen.at === null && chosen.keys.length > 1 && !ui.linking) links.push({ id: "new", ids: chosen.keys, label: "？", title: `${comboText(d, chosen.keys, layer)} の新しい同時押し`, on: true });
  const tri = triLink(d, layer);
  if (tri) links.push({ id: "tri", ids: tri.ids, label: "04 Nav", title: tri.label, on: layer === 3 || (typeof ui.sel === "number" && tri.ids.includes(ui.sel)) });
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
  const boxes = tags.flatMap((t): Box[] => {
    const k = spots?.keys.get(t.id);
    return k ? [{ x: k.x, y: k.y + k.h / 2 + 18, w: t.now ? 92 : 30, h: 24 }] : [];
  });
  const placed = spots ? bridges(links, spots, { pressed, taken: boxes }) : null;
  const order = [...links].sort((a, b) => Number(a.on) - Number(b.on));

  // While the button of a layer is down that layer is shown. A short press
  // stays on it.
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const stays = ui.capture || ui.linking;
  const hold = (target: number, pointer: number, since: number) => {
    letGo.current?.();
    // While a key is recorded or chosen, the layer it is for stays
    if (!stays) act.set({ peek: target });
    const types = ["pointerup", "pointercancel", "blur", "visibilitychange"];
    const up = (e: Event) => {
      // Another finger
      if (e instanceof PointerEvent && e.pointerId !== pointer) return;
      off();
      if (e.type === "pointerup" && e.timeStamp - since < PAUSE) act.layer(target);
    };
    const off = () => {
      for (const type of types) window.removeEventListener(type, up);
      letGo.current = null;
      act.set({ peek: null });
    };
    for (const type of types) window.addEventListener(type, up);
    letGo.current = off;
  };
  return (
    <div className="overlay" ref={root}>
      <svg aria-hidden="true">
        {order.map((l) => {
          const b = placed?.get(l.id);
          return (
            b && (
              <g key={l.id} className={`bridge ${b.far ? "far" : ""} ${l.on ? "on" : ""}`}>
                {b.lines.map((line, i) => (
                  <path key={i} d={line} />
                ))}
                {b.dots.map((p, i) => (
                  <circle key={i} cx={p.x} cy={p.y} r={l.on ? 4 : 3} />
                ))}
              </g>
            )
          );
        })}
      </svg>
      <div className="links">
        {links.map((l) => {
          const b = placed?.get(l.id);
          const style = b ? { left: b.badge.x, top: b.badge.y } : { visibility: "hidden" as const };
          return l.open ? (
            <button
              key={l.id}
              data-link={l.id}
              data-keys={l.ids.join(" ")}
              data-label={b?.label}
              style={style}
              aria-label={`${l.title}を編集`}
              aria-pressed={l.on}
              title={l.title}
              onPointerEnter={() => act.set({ mark: l.ids })}
              onPointerLeave={() => act.set({ mark: [] })}
              onFocus={() => act.set({ mark: l.ids })}
              onBlur={() => act.set({ mark: [] })}
              onClick={l.open}
            >
              {l.label}
            </button>
          ) : (
            <span key={l.id} data-link={l.id} data-keys={l.ids.join(" ")} style={style} data-on={l.on} title={l.title || undefined}>
              {l.label}
            </span>
          );
        })}
      </div>
      {tags.map((t) => {
        const k = spots?.keys.get(t.id);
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
            title={`${layerNames[t.target]}。押している間だけ表示し、短く押すとそのまま開きます`}
            onPointerDown={(e) => {
              if (e.button === 0) hold(t.target, e.pointerId, e.timeStamp);
            }}
            onClick={(e) => {
              // The pointer is dealt with above: by now this may be gone
              if (e.detail === 0) act.layer(t.target);
            }}
          >
            {t.text}
          </button>
        );
      })}
      {ui.move &&
        keys.map(({ id }) => {
          const k = spots?.keys.get(id);
          return k && canOpen(d, ui.move!.target, id) && id !== ui.move!.from ? <i key={id} className="free" style={{ left: k.x + k.w * 0.32, top: k.y - k.h * 0.3 }} /> : null;
        })}
    </div>
  );
}
