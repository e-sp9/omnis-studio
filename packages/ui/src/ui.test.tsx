import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { actions, chord, defaults, face, keys, project, type Mod } from "@omnis/core";
import { arrange, Board, capLines, chordParts, comboLabel, comboText, groups, keyNames, legend, paletteLabel, describe as describeAction, activators, ballAngle, Dots, ems, layerKind, Links, Reticle, triLink, where } from "./index";

const s = defaults();
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const attr = (markup: string, re: RegExp) => [...markup.matchAll(re)].map((m) => m.slice(1));

describe("the keyboard laid flat", () => {
  const markup = html(<Board settings={s} layer={0} caseColor="offwhite" />);
  const cap = (settings: typeof s, id: number, layer = 0) =>
    [...html(<Board settings={settings} layer={layer} caseColor="charcoal" />).split(`data-key="${id}"`)[1].split("data-key=")[0].matchAll(/<text[^>]*>([^<]*)/g)].map((m) => m[1]);
  it("draws 40 keys where core places them", () => {
    const placed = attr(markup, /data-key="(\d+)"[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)"/g);
    expect(placed).toHaveLength(40);
    for (const [id, x, y, a] of placed) {
      const p = project(keys[+id]);
      expect([+x, +y, +a]).toEqual([p.x, p.y, p.angle + 0]);
    }
  });
  it("prints on each key what the Web Studio's drawing does, and the long press under it", () => {
    expect([30, 31, 32, 33, 34, 37, 38].map((id) => cap(s, id))).toEqual([["L"], ["R"], ["Mic", "発話"], ["⇧"], ["Space", "02 Num"], ["Nav"], ["↵", "03 Sym"]]);
  });
  it("shows Macro only until the tap or hold is assigned", () => {
    const edited = defaults();
    expect(cap(edited, 39)).toEqual(["Macro"]);
    edited.layers[0][39].hold = "Nav";
    expect(cap(edited, 39)).toEqual(["Nav"]);
    expect(layerKind(edited, 3)).toContain("Macro");
    edited.layers[0][39] = { tap: "Esc", hold: "Nav", double: "Tab", again: "Shift" };
    expect(cap(edited, 39)).toEqual(["Esc", "04 Nav", "2回 Tab", "2回長 ⇧"]);
    // A square key has room for two lines
    edited.layers[0][10] = edited.layers[0][39];
    expect(cap(edited, 10)).toEqual(["Esc", "04 Nav", "2回 Tab…"]);
  });
  it("puts any shortcut on a key in two lines at most", () => {
    expect([capLines("Primary+Shift+4", "Mac"), capLines("Primary+Space", "Mac")]).toEqual([["⌘⇧4"], ["⌘␣"]]);
    expect(["Primary+C", "Primary+Shift+PgDn", "Primary+Alt+Shift+4", "Primary+Space", "Primary+Alt", "Once:Shift"].map((a) => capLines(a, "Windows").join("|"))).toEqual(
      ["Ctrl|C", "Ctrl⇧|PgDn", "Ctrl…|4", "Ctrl|Space", "Ctrl|Alt", "次⇧"],
    );
    const mods = ["Primary", "Ctrl", "Alt", "Shift", "GUI"] as const satisfies readonly Mod[];
    for (const mode of ["Mac", "Windows"] as const)
      for (let set = 1; set < 32; set++)
        for (const key of [null, "Space", "PgDn", "F12", "Bksp", ";"]) {
          const lines = capLines(chord(mods.filter((_, i) => set & (1 << i)), key), mode);
          expect(lines.length).toBeLessThanOrEqual(2);
          for (const line of lines) expect(ems(line)).toBeLessThanOrEqual(3.4);
        }
    const edited = defaults();
    edited.mode = "Windows";
    edited.layers[0][10] = { tap: "Primary+Shift+PgDn", hold: "Shift", double: "Tab" };
    expect(cap(edited, 10)).toEqual(["Ctrl⇧", "PgDn", "⇧…"]);
  });
  it("marks the homing keys, and the keys that are down or held for the layer", () => {
    const homing = markup.split("data-key=").slice(1).filter((b) => b.includes("data-homing"));
    expect(homing.map((b) => +/^"(\d+)"/.exec(b)![1])).toEqual([13, 16]);
    const m = html(<Board settings={s} layer={1} caseColor="charcoal" down={[13, 16]} held={[34]} />);
    expect([m.match(/is-down/g)?.length, m.match(/is-held/g)?.length]).toEqual([2, 1]);
  });
  it("lights Space for the left battery and Enter for the right one", () => {
    expect(markup).not.toContain("lamp");
    const m = html(<Board settings={s} layer={0} caseColor="offwhite" low={{ left: true, right: false }} />);
    expect(m.match(/class="lamp/g)).toHaveLength(2);
    expect(/data-key="34"[^]*?class="(lamp[^"]*)"/.exec(m)![1]).toBe("lamp is-low");
    expect(/data-key="38"[^]*?class="(lamp[^"]*)"/.exec(m)![1]).toBe("lamp");
  });
  it("turns the ball's arrows with the pointer settings", () => {
    const at = (angle: number, invert_x = false) => html(<Reticle pointer={{ ...s.pointer, ...face({ angle, swap: false, invert_x, invert_y: false }) }} />);
    expect(at(0)).toContain('transform="rotate(0) scale(1 1)"');
    expect(at(-30, true)).toMatch(/transform="rotate\(-30(\.\d+)?\) scale\(-1 1\)"/);
  });
});

describe("what keys do together", () => {
  it("names a combo by its keys and its result", () => {
    expect(comboLabel(s, s.combos[0]!)).toBe("F ＋ J  入力切替");
    expect(comboLabel(s, { layer: 3, keys: [7, 15], out: "Bksp" })).toBe("↑ ＋ F12  ⌫");
  });
  it("gives each key a name of its own when two types the same", () => {
    const d = defaults();
    const names = (...ids: number[]) => keyNames(d, 0, ids);
    expect(names(13, 16, 3, 18, 30, 31)).toEqual(["F", "J", "R", "L", "Click L", "Click R"]);
    // J types F as well: F + F in the owner's picture
    d.layers[0][16].tap = "F";
    expect(names(13, 16)).toEqual(["左 F", "右 F"]);
    expect(comboText(d, [13, 16], 0)).toBe("左 F ＋ 右 F");
    expect(comboLabel(d, { layer: 0, keys: [13, 16], out: "Lang" })).toBe("左 F ＋ 右 F  入力切替");
    // On one hand by the row, then by the finger
    d.layers[0][16].tap = "J";
    d.layers[0][3].tap = "F";
    expect(names(13, 3)).toEqual(["中段 F", "上段 F"]);
    d.layers[0][3].tap = "R";
    d.layers[0][12].tap = "F";
    expect(names(12, 13)).toEqual(["左中指 F", "左人差し指 F"]);
    // Whatever is on them, no two keys go by the same name
    for (const k of d.layers[0]) k.tap = "F";
    expect(new Set(names(...keys.map((k) => k.id))).size).toBe(40);
  });
  it("calls a key that does nothing on a layer by its name on Base", () => {
    const d = defaults();
    d.layers[3][1] = { tap: "None", hold: "None" };
    expect(keyNames(d, 3, [1])).toEqual(["W"]);
  });
  it("joins the two layer keys that open Nav, on Base and on Nav", () => {
    expect(triLink(s, 0)).toBeNull();
    const on = { ...s, tri: true };
    expect(triLink(on, 0)).toEqual({ id: "tri", ids: [34, 38], label: "Space ＋ Enter  04 Nav" });
    expect(triLink(on, 1)).toBeNull();
    expect(triLink(on, 3)!.label).toBe("Space ＋ Enter でも開く");
  });
  it("keeps names clear of each other and inside the part in view", () => {
    const spot = (x: number, w = 100) => ({ x, y: 0, w, h: 26 });
    const links = ["a", "b", "c"].map((id, i) => ({ id, ids: [i], label: id }));
    const at = arrange(links, { view: { x: 200, y: 0, w: 400, h: 0 }, a: spot(0), b: spot(0), c: spot(0), "0": spot(10), "1": spot(30), "2": spot(390) });
    expect(at.a.x).toBeGreaterThanOrEqual(50);
    expect(at.c.x).toBeLessThanOrEqual(350);
    expect(at.b.y > at.a.y || at.b.x - at.a.x >= 108).toBe(true);
    expect(html(<Links links={links} spots={{}} places={at} />).match(/data-link=/g)).toHaveLength(3);
  });
});

describe("words and numbers in dots", () => {
  it("ends the wordmark with a red period, and nothing else", () => {
    expect(html(<Dots value="OMNIS" />)).toMatch(/fill="#d71921"\/?>(<\/circle>)?<\/svg>$/);
    expect(html(<Dots value="83" />)).not.toContain("#d71921");
  });
});

describe("words", () => {
  it("offers only assignments the settings file accepts", () => {
    const all = groups.flatMap((g) => g[1]);
    expect(all.filter((a) => !actions.includes(a))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });
  it("names OS keys by mode", () => {
    expect([legend("Primary", "Mac"), legend("Primary", "Windows")]).toEqual(["Cmd", "Ctrl"]);
    expect(paletteLabel("Toggle", "Mac")).toBe("音声 切り替え");
    expect(describeAction("Toggle", "Windows")).toContain("Ctrl+Shift+Space");
    expect(where(keys[13])).toContain("ホーミング突起");
  });
  it("writes shortcuts, one-shots and macros in plain words", () => {
    expect(chordParts("Primary+Shift+4", "Mac")).toEqual(["⌘", "⇧", "4"]);
    expect(chordParts("Primary+Shift+4", "Windows")).toEqual(["Ctrl", "Shift", "4"]);
    expect(chordParts("Q", "Mac")).toBeNull();
    expect([legend("Primary+Shift+4", "Mac"), legend("Primary+Shift+4", "Windows")]).toEqual(["⌘⇧4", "Ctrl+Shift+4"]);
    expect(["Once:Shift", "Once:Symbols", "Macro:2", "Lang"].map((a) => legend(a, "Mac"))).toEqual(["次だけ ⇧", "次だけ 03", "手順 2", "入力切替"]);
    expect(describeAction("Once:Nav", "Mac")).toBe("次の 1 打だけ Nav レイヤーを開く");
    expect(describeAction("Primary+Shift+4", "Mac")).toBe("Cmd + Shift + 4");
    // None of the firmware's own words reaches the screen
    for (const mode of ["Mac", "Windows"] as const)
      for (const a of [...actions, "Once:Shift", "Macro:1", "Ctrl+Alt"])
        expect(`${legend(a, mode)} ${paletteLabel(a, mode)} ${describeAction(a, mode)}`).not.toMatch(/\b(MT|LT|MO|OSM|OSL|TD)\(|Fork|Morse|Once:|Macro:/);
  });
  it("finds the thumb keys that bring up each layer", () => {
    expect([1, 2, 3].map((l) => activators(s, l))).toEqual([[34], [38], [37]]);
  });
});

describe("words for layers and the ball", () => {
  it("says when a layer is open", () => {
    expect([0, 1, 2, 3].map((l) => layerKind(s, l))).toEqual(["いつも有効なレイヤー", "Space を押している間", "Enter を押している間", "親指キーを押している間"]);
    const next = structuredClone(s);
    next.layers[0][37] = { tap: "Once:Nav", hold: "None" };
    expect(layerKind(next, 3)).toBe("次だけ 04 を押したあとの 1 打だけ");
    next.layers[0][37].tap = "None";
    next.combos[1] = { layer: 0, keys: [0, 1], out: "Nav" };
    expect(layerKind(next, 3)).toBe("Q と W を押している間");
    next.combos[1] = null;
    next.tri = true;
    expect(layerKind(next, 3)).toBe("Numbers と Symbols を同時に開いている間");
    const none = structuredClone(s);
    none.layers[0][37].hold = "None";
    expect(layerKind(none, 3)).toBe("Space を押しながら親指キーを押している間");
    none.layers.forEach((l) => (l[37].hold = "None"));
    expect(layerKind(none, 3)).toBe("このレイヤーに切り替えるキーがありません");
    // Two keys: a space only between Latin and Japanese
    const two = structuredClone(s);
    two.layers[0][0] = { tap: "Esc", hold: "Nav" };
    expect(layerKind(two, 3)).toBe("Esc か親指キーを押している間");
    two.layers[0][38].hold = "Numbers";
    expect(layerKind(two, 1)).toBe("Space か Enter を押している間");
    expect(ballAngle(s.pointer)).toBe(0);
    expect(ballAngle({ ...s.pointer, ...face({ angle: -20, swap: false, invert_x: true, invert_y: false }) })).toBe(-20);
  });
});
