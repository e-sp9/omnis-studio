import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { actions, defaults, keys, project } from "@omnis/core";
import { Board, groups, legend, paletteLabel, describe as describeAction, activators, ballAngle, layerKind, where } from "./index";

const s = defaults();
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const attr = (markup: string, re: RegExp) => [...markup.matchAll(re)].map((m) => m.slice(1));

describe("PROOF board", () => {
  const markup = html(<Board settings={s} layer={0} caseColor="offwhite" onSelect={() => {}} />);
  it("draws 40 keys where core places them", () => {
    const placed = attr(markup, /data-key="(\d+)"[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)"/g);
    expect(placed).toHaveLength(40);
    for (const [id, x, y, a] of placed) {
      const p = project(keys[+id]);
      expect([+x, +y, +a]).toEqual([p.x, p.y, p.angle + 0]);
    }
  });
  it("shows Macro only until the tap or hold is assigned", () => {
    const edited = defaults();
    const macro = () => html(<Board settings={edited} layer={0} caseColor="charcoal" />)
      .split('data-key="39"')[1].split("</g>")[0];
    expect(macro()).toContain(">Macro</text>");
    edited.layers[0][39].hold = "Nav";
    expect(macro()).not.toContain(">Macro</text>");
    expect(macro()).toContain(">04 Nav</text>");
    expect(layerKind(edited, 3)).toContain("Macro");
    edited.layers[0][39].tap = "Esc";
    expect(macro()).toContain(">Esc</text>");
  });
  it("marks the homing keys, the lights, the dial and the trackball", () => {
    expect(attr(markup, /data-key="(\d+)"[^]*?<\/g>/g).length).toBe(40);
    const keyBlocks = markup.split('<g class="key').slice(1);
    const homing = keyBlocks.filter((b) => b.includes("data-homing")).map((b) => +/data-key="(\d+)"/.exec(b)![1]);
    expect(homing).toEqual([13, 16]);
    const lamps = keyBlocks.filter((b) => b.includes('class="lamp')).map((b) => +/data-key="(\d+)"/.exec(b)![1]).sort((a, b) => a - b);
    expect(lamps).toEqual([34, 38]);
    expect(markup).toContain('data-part="dial"');
    expect(markup).toContain('data-part="ball"');
  });
  it("lets one part take the tab stop and reports the selection", () => {
    const sel = html(<Board settings={s} layer={0} caseColor="offwhite" selected={5} onSelect={() => {}} />);
    expect(sel.match(/tabindex="0"/g)).toHaveLength(1);
    expect(sel).toMatch(/data-key="5"[^>]*tabindex="0"[^>]*aria-pressed="true"/);
    expect(sel.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
  it("marks unwritten keys against what the keyboard holds", () => {
    const draft = structuredClone(s);
    draft.layers[0][0].tap = "Esc";
    const m = html(<Board settings={draft} device={s} layer={0} caseColor="charcoal" />);
    expect(m).toContain("case-charcoal");
    expect(m.match(/is-changed/g)).toHaveLength(1);
    expect(m).not.toContain('role="button"');
  });
  it("fills keys from the left as the update runs", () => {
    const m = html(
      <Board settings={s} layer={0} caseColor="offwhite" firmware={{ stage: "left", progress: 50, version: "0.9.0", target: "0.9.1", usb: true }} />,
    );
    expect(m.match(/is-new/g)).toHaveLength(Math.floor(22 * 0.5));
    expect(m).toContain("書き込み中 50%");
  });
  it("outlines J K L only when asked (auto click)", () => {
    const m = html(<Board settings={s} layer={0} caseColor="offwhite" auto={[16, 17, 18]} />);
    expect(m.match(/class="auto"/g)).toHaveLength(3);
  });
});

describe("PROOF words", () => {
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
  it("finds the thumb keys that bring up each layer", () => {
    expect([1, 2, 3].map((l) => activators(s, l))).toEqual([[34], [38], [37]]);
  });
});

describe("shared with the desktop HUD", () => {
  it("words a layer the same way on both", () => {
    expect([0, 1, 2, 3].map((l) => layerKind(s, l))).toEqual(["いつも有効なレイヤー", "Space を押している間", "Enter を押している間", "親指キーを押している間"]);
    const none = structuredClone(s);
    none.layers[0][37].hold = "None";
    expect(layerKind(none, 3)).toBe("このレイヤーに切り替えるキーがありません");
    // Two keys: a space only between Latin and Japanese
    const two = structuredClone(s);
    two.layers[0][0] = { tap: "Esc", hold: "Nav" };
    expect(layerKind(two, 3)).toBe("Esc か親指キーを押している間");
    two.layers[0][38].hold = "Numbers";
    expect(layerKind(two, 1)).toBe("Space か Enter を押している間");
    expect(ballAngle(s.pointer)).toBe(35);
    expect(ballAngle({ ...s.pointer, cos: 0, sin: -10000 })).toBe(-90);
  });
});
