import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { actions, defaults, diff, initial, initialSync, keys, notRecording, type Settings } from "@omnis/core";
import { everything } from "../../../../packages/core/src/everything";
import { ComboPanel, KeyPanel } from "./KeyPanel";
import { DevicePanel } from "./Device";
import { PointerPanel } from "./Pointer";
import { TesterPanel } from "./Tester";
import { position } from "./useTester";
import { comboText, keyText, short } from "@omnis/ui";
import { changeText } from "./text";
import type { Studio } from "./useStudio";

vi.hoisted(() => vi.stubGlobal("location", { search: "" }));
vi.mock("../sources", () => ({ demo: {}, keyboard: {}, supported: () => true }));

function studio(draft: Settings, ui: Partial<Studio["ui"]> = {}): Studio {
  return {
    ui: { sel: null, slot: "tap", layer: 0, step: 0, swapMod: "Shift", link: null, linking: false, move: null, guard: null, rec: notRecording, list: false, capture: false, advance: false, fwGo: false, physical: true, hud: true, ...ui },
    s: { ...initialSync(defaults()), draft },
    act: {},
    linked: true,
    supported: true,
    snap: {
      device: initial,
      update: { stage: "check", version: "0.9.0", target: "0.9.1", progress: 0, slot: "A" },
    },
    tester: { play: { down: [], layer: 0, once: null, caps: false, log: [] } },
  } as unknown as Studio;
}
// Everything a person can read or hear, without the markup
const words = (html: string) =>
  [...html.matchAll(/(?:aria-label|title|placeholder)="([^"]*)"/g)].map((m) => m[1].replace(/&\w+;/g, " ")).join(" ") + " " + html.replace(/<[^>]*>/g, " ").replace(/&\w+;/g, " ");
const inside = /\b(MT|LT|MO|OSM|OSL|TD|Fork|Morse|Combo|TriLayer|RMK|Vial|QMK|HID|CRC32|DFU|dfu_split|undefined|null|NaN)\b|\[object/i;

describe("the words on the panels", () => {
  it("never show what the firmware calls things, for any key, use or layer", () => {
    const s = everything();
    for (const layer of [0, 1, 2, 3])
      for (const { id } of keys)
        for (const slot of ["tap", "hold", "double", "again", "swap", "step"] as const) {
          const html = renderToStaticMarkup(<KeyPanel st={studio(s, { sel: id, layer, slot, list: slot === "tap" })} id={id} />);
          expect(words(html)).not.toMatch(inside);
        }
    for (const link of [{ keys: [1], at: null }, { keys: [13, 16], at: 0 }, { keys: [1, 2], at: null }])
      expect(words(renderToStaticMarkup(<ComboPanel st={studio(s, { sel: "combo", slot: "out", link })} />))).not.toMatch(inside);
    for (const sel of ["dial", "ball"] as const) expect(words(renderToStaticMarkup(<PointerPanel st={studio(s, { sel })} />))).not.toMatch(inside);
    expect(words(renderToStaticMarkup(<DevicePanel st={studio(s, { sel: "device" })} />))).not.toMatch(inside);
    expect(words(renderToStaticMarkup(<TesterPanel st={studio(s, { sel: "tester" })} />))).not.toMatch(inside);
  });
  it("say what every kind of change is", () => {
    const [before, after] = [defaults(), everything()];
    after.mode = "Windows";
    after.dial.nav = "縦スクロール";
    after.pointer.gain = 1500;
    const units = diff(before, after);
    expect(new Set(units.map((u) => u.kind)).size).toBe(12);
    for (const u of units) expect(changeText(u, before, after)).not.toMatch(inside);
    // Taking something away again is named too
    for (const u of units) expect(changeText(u, after, before)).not.toMatch(inside);
    expect(changeText({ kind: "combo", slot: 0 }, before, { ...before, combos: Array(8).fill(null) })).toBe("同時押し F ＋ J: 削除");
  });
  it("fit a keycap", () => {
    for (const mode of ["Mac", "Windows"] as const) for (const a of actions) expect(Array.from(short(a, mode)).length).toBeLessThanOrEqual(mode === "Mac" ? 9 : 16);
    expect(short("Primary+Shift+4", "Mac")).toBe("⌘⇧4");
    expect(short("Lang", "Mac")).toBe("あA");
  });
});

describe("the way to the keyboard on the desk", () => {
  const panel = (p: Partial<Studio>) => {
    const st = { ...studio(defaults(), { sel: "device" }), real: false, joining: false, ...p } as Studio;
    return renderToStaticMarkup(<DevicePanel st={st} />);
  };
  const latest = { settings: defaults(), device: { ...initial, link: "USB" as const }, update: { stage: "check" as const, version: "0.9.0", target: "0.9.0", progress: 0, reason: "", slot: "A" as const } };
  it("starts in the demo, which says so, and says what to choose", () => {
    const html = panel({});
    expect(html).toContain("いまはデモです");
    expect(html).toContain("「Omnis」を選んでください");
    expect(html).toContain(">お手元の Omnis をつなぐ</button>");
    expect(panel({ joining: true })).toMatch(/disabled="">設定を読み出しています/);
  });
  it("names a browser that can, instead of a button that cannot work", () => {
    const html = panel({ supported: false });
    expect(html).toContain("パソコンの Chrome か Edge で開いてください");
    expect(html).not.toContain("お手元の Omnis をつなぐ</button>");
  });
  it("says what to do when the cable is out, and that nothing is lost", () => {
    const html = panel({ real: true, linked: false, snap: { ...latest, device: { ...initial, link: "未接続" } } });
    expect(html).toContain("接続が切れています");
    expect(html).toContain("変えた内容は画面に残っています");
    expect(html).not.toContain("デモ");
    // No level, and no destination to switch to
    expect(html.match(/<b>—<\/b>/g)).toHaveLength(2);
  });
  it("shows nothing of the demo with a real keyboard, and makes up no level for a hand out of reach", () => {
    const html = panel({ real: true, snap: { ...latest, device: { ...latest.device, right: 0 } } });
    expect(html).not.toMatch(/デモ|仮想/);
    expect(html).toContain("公開中の更新はありません");
    expect(html.match(/<b>—<\/b>/g)).toHaveLength(1);
    expect(html).toContain("Omnis との接続を解除");
  });
});

describe("keys that open a layer", () => {
  it("cannot be given something else while they are held down for it", () => {
    const html = renderToStaticMarkup(<KeyPanel st={studio(defaults(), { sel: 34, layer: 1 })} id={34} />);
    expect(html).toContain("押したままになります");
    expect(html).not.toContain('class="record"');
    // The same key can be edited on Base, with a word about what it opens
    const base = renderToStaticMarkup(<KeyPanel st={studio(defaults(), { sel: 34 })} id={34} />);
    expect(base).toContain('class="record"');
    expect(base).toContain("長押しで Numbers を開きます");
  });
  it("ask before the last one goes", () => {
    const change = () => {};
    const html = renderToStaticMarkup(<KeyPanel st={studio(defaults(), { sel: 34, slot: "hold", guard: { lost: [1], from: 34, change } })} id={34} />);
    expect(html).toContain("02 Numbers を開くキーがなくなります");
    expect(html).toContain("いまは Space を押している間");
    expect(html).toContain("別のキーに移してから変更する");
  });
});

describe("the tester", () => {
  it("has a place on an ordinary keyboard for every key but the clicks and the voice bar", () => {
    const codes = [
      ..."QWERTYUIOPASDFGHJKLZXCVBNM".split("").map((c) => "Key" + c),
      "Semicolon", "Comma", "Period", "Slash", "Space", "Enter", "ShiftLeft", "MetaLeft", "AltLeft", "AltRight", "Backquote",
    ];
    const reached = new Set(codes.map(position));
    expect(reached.has(null)).toBe(false);
    expect(keys.map((k) => k.id).filter((id) => !reached.has(id))).toEqual([30, 31, 32]);
    // By what is printed on the key, not by the row it is in
    const d = defaults();
    for (const letter of "QWERTYUIOPASDFGHJKLZXCVBNM") expect(keyText(d, 0, position("Key" + letter)!)).toBe(letter);
    expect([position("Digit1"), position("KeyÄ"), position("constructor")]).toEqual([null, null, null]);
    expect(comboText(d, [13, 16], 0)).toBe("F ＋ J");
  });
});
