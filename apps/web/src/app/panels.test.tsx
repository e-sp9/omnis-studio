import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { actions, defaults, diff, initial, initialSync, keys, limits, notRecording, OtherKeyboard, sync, type Settings } from "@omnis/core";
import { everything } from "../../../../packages/core/src/everything";
import { ComboPanel, CombosPanel } from "./Combos";
import { KeyPanel } from "./KeyPanel";
import { DevicePanel } from "./Device";
import { PointerPanel } from "./Pointer";
import { TesterPanel } from "./Tester";
import { position } from "./useTester";
import { comboText, keyText, short } from "@omnis/ui";
import { changeText } from "./text";
import type { Studio } from "./useStudio";

vi.hoisted(() => vi.stubGlobal("location", { search: "" }));
vi.mock("../sources", () => ({ demo: {}, keyboards: { hid: {}, bluetooth: {} }, supported: { hid: true, bluetooth: true } }));
const { registeredAt, restored, takenUp } = await import("./useStudio");

function studio(draft: Settings, ui: Partial<Studio["ui"]> = {}): Studio {
  return {
    ui: { sel: null, slot: "tap", layer: 0, step: 0, swapMod: "Shift", link: null, linking: false, move: null, guard: null, rec: notRecording, list: false, capture: false, advance: false, fwGo: false, physical: true, hud: true, peek: null, mark: [], ...ui },
    s: { ...initialSync(defaults()), draft },
    act: {},
    linked: true,
    supported: { hid: true, bluetooth: true },
    real: null,
    layer: ui.layer ?? 0,
    held: [],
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
    expect(words(renderToStaticMarkup(<CombosPanel st={studio(s, { sel: "combos" })} />))).not.toMatch(inside);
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
    const st = { ...studio(defaults(), { sel: "device" }), joining: false, ...p } as Studio;
    return renderToStaticMarkup(<DevicePanel st={st} />);
  };
  const latest = { session: 1, settings: defaults(), device: { ...initial, link: "USB + BLE" as const }, update: { stage: "check" as const, version: "0.9.0", target: "0.9.0", progress: 0, reason: "", slot: "A" as const } };
  it("starts in the demo, which says so, and says what to choose", () => {
    const html = panel({});
    expect(html).toContain("いまはデモです");
    expect(html).toContain("「Omnis」を選んでください");
    expect(html).toContain(">お手元の Omnis をつなぐ</button>");
    expect(panel({ joining: true })).toMatch(/disabled="">設定を読み出しています/);
  });
  it("names a browser that can, instead of a button that cannot work", () => {
    const html = panel({ supported: { hid: false, bluetooth: false } });
    expect(html).toContain("パソコンの Chrome か Edge で開いてください");
    expect(html).not.toContain("お手元の Omnis をつなぐ</button>");
    expect(html).not.toContain("探してつなぐ</button>");
    // Only one of the two ways
    const air = panel({ supported: { hid: false, bluetooth: true } });
    expect(air).not.toContain("お手元の Omnis をつなぐ</button>");
    expect(air).toContain(">無線（Bluetooth）で探してつなぐ</button>");
  });
  it("says what to do when the cable is out, and that nothing is lost", () => {
    const html = panel({ real: "hid", linked: false, snap: { ...latest, device: { ...initial, link: "未接続" } } });
    expect(html).toContain("接続が切れています");
    expect(html).toContain("変えた内容は画面に残っています");
    expect(html).not.toContain("デモ");
    // No level, and no destination to switch to
    expect(html.match(/<b>—<\/b>/g)).toHaveLength(2);
  });
  const gone = { linked: false, snap: { ...latest, device: { ...initial, link: "未接続" as const } } };
  it("offers both ways to a keyboard that is away, and says when only a click brings it back", () => {
    for (const real of ["hid", "bluetooth"] as const) {
      const html = panel({ real, ...gone });
      expect(html).toContain(">お手元の Omnis をつなぐ</button>");
      expect(html).toContain(">無線（Bluetooth）で探してつなぐ</button>");
      expect(html).toContain("自動でつながります");
    }
    const html = panel({ real: "bluetooth", byHand: true, ...gone });
    expect(html).toContain("左手を Bluetooth の届く場所に戻してから、下のボタンでつないでください");
    expect(html).not.toContain("自動でつながります");
    // Connected, there is nothing to choose here
    expect(panel({ real: "hid", snap: latest })).not.toContain("お手元の Omnis をつなぐ</button>");
  });
  it("does not give way to the demo while a write to a real keyboard is cut off, unless it is asked for twice", () => {
    const owed = { owed: true, ...gone };
    const html = panel(owed);
    expect(html).toContain("書き込みの続きがあります");
    expect(html).not.toMatch(/いまはデモです|デモ機を接続|仮想キーボード|ファームウェアの更新/);
    expect(html).toContain(">お手元の Omnis をつなぐ</button>");
    expect(html).toContain(">無線（Bluetooth）で探してつなぐ</button>");
    // Behind a line of its own, with what it costs
    expect(html).toMatch(/<details[^>]*><summary>つながずにデモを使う.*書き込みの残り 0 件を、この画面から消します.*残りを消してデモを使う<\/button><\/details>/);
    const none = panel({ ...owed, supported: { hid: false, bluetooth: false } });
    expect(none).toContain("パソコンの Chrome か Edge で開いてください");
    expect(none).not.toContain("デモはこのまま使えます");
  });
  it("asks which keyboard is meant when it is not the one a write was cut off on, and says what each answer costs", () => {
    const st = { ...studio(defaults(), { sel: "device", other: { way: "hid", cable: false, chosen: new OtherKeyboard("", []) } }), joining: false, owed: true, ...gone } as Studio;
    const html = renderToStaticMarkup(<DevicePanel st={st} />);
    expect(html).toContain("別の Omnis のようです");
    expect(html).toContain("この Omnis には何も書き込んでいません。書き込みの残り 0 件は、この画面に残しています");
    // In this order: nothing happens, nothing is lost, the rest is lost
    expect(html).toMatch(/>つながずに戻る<\/button>.*>同じ Omnis として続ける<\/button>.*残りをこの画面から消します.*>残りを消してつなぐ<\/button>/);
    expect(html).not.toMatch(/お手元の Omnis をつなぐ<\/button>|いまはデモです/);
    expect(words(html)).not.toMatch(inside);
  });
  it("does not offer to go on with one that is certainly another one", () => {
    const st = { ...studio(defaults(), { sel: "device", other: { way: "hid", cable: false, chosen: new OtherKeyboard("", [], true) } }), joining: false, owed: true, ...gone } as Studio;
    const html = renderToStaticMarkup(<DevicePanel st={st} />);
    expect(html).toContain("<h3>別の Omnis です</h3>");
    expect(html).toContain("書き込みが途中で切れた Omnis とは別のキーボードのため、つなぎませんでした。この Omnis には何も書き込んでいません");
    expect(html).toMatch(/>つながずに戻る<\/button>.*残りをこの画面から消します.*>残りを消してつなぐ<\/button>/);
    expect(html).not.toMatch(/同じ Omnis|設定が違う/);
    expect(words(html)).not.toMatch(inside);
  });
  it("asks whether the one that is there was updated, and offers no other way on until that is answered", () => {
    const html = panel({ real: "hid", asking: true, snap: { ...latest, update: { ...latest.update, stage: "done", previous: "0.8.0", restored: false, unsure: true } } });
    expect(html).toContain("更新した Omnis か確かめてください");
    expect(html).toContain("この Omnis には何も書き込んでいません。更新前の設定は、この画面に残しています");
    expect(html).toMatch(/>同じ Omnis なので書き戻す<\/button>.*別の Omnis のときは.*>書き戻さずに待つ<\/button>/);
    expect(html).not.toMatch(/左右とも最新|書き戻しました|変更を反映|USB でつながっています|お手元の Omnis をつなぐ<\/button>/);
    expect(words(html)).not.toMatch(inside);
  });
  it("says why none is opened while several are on a cable, and what to do", () => {
    const html = panel({ real: "hid", crowded: true, ...gone });
    expect(html).toContain("自動では見分けられません。つなぐ 1 台だけを USB に残すか、下のボタンを押して一覧から選んでください");
    expect(html).not.toContain("自動でつながります");
    expect(html).toContain(">お手元の Omnis をつなぐ</button>");
    // On the air meanwhile
    const air = panel({ real: "bluetooth", crowded: true, snap: { ...latest, device: { ...latest.device, link: "BLE" } } });
    expect(air).toContain("無線でつながっています");
    expect(air).toContain("USB には切り替えていません。いま使っている Omnis の左手だけを USB に残すと");
    expect(panel({ real: "bluetooth", snap: { ...latest, device: { ...latest.device, link: "BLE" } } })).not.toContain("見分けられない");
  });
  it("starts with the time to sleep that the firmware has", () => {
    expect(panel({})).toMatch(/<option value="30" selected="">30 分<\/option>/);
  });
  it("shows nothing of the demo with a real keyboard, and makes up no level for a hand out of reach", () => {
    const html = panel({ real: "hid", snap: { ...latest, device: { ...latest.device, right: 0 } } });
    expect(html).not.toMatch(/デモ|仮想/);
    expect(html).toContain("公開中の更新はありません");
    expect(html.match(/<b>—<\/b>/g)).toHaveLength(1);
    expect(html).toContain("Omnis との接続を解除");
  });
});

describe("changes kept from an earlier visit", () => {
  const minutes = (sleepMin: Settings["power"]["sleepMin"]) => ({ ...defaults(), power: { ...defaults().power, sleepMin } });
  const kept = (from: Settings, to: Settings, more: object = {}) => sync(initialSync(defaults()), { type: "restore", origin: from, draft: to, ...more });
  it("are not used up by the demo, which may hold already what they change to", () => {
    expect(takenUp(kept(minutes(0), minutes(30)), defaults())).toBe(true);
    expect(takenUp(kept(minutes(30), minutes(0)), defaults())).toBe(false);
    expect(takenUp(kept(minutes(5), minutes(0)), defaults())).toBe(false);
    // The demo reads what a write to it may have left, as any keyboard does
    expect(takenUp(kept(minutes(0), minutes(30), { tried: minutes(30) }), defaults())).toBe(false);
    expect(takenUp(initialSync(defaults()), defaults())).toBe(false);
  });
  it("are as they were after a pair of two keyboards was read, with what was changed since", () => {
    const keys = (q: string, w: string) => {
      const s = defaults();
      [s.layers[0][0].tap, s.layers[0][1].tap] = [q, w];
      return s;
    };
    const was = kept(defaults(), keys("X", "W"), { bound: true, id: "00000000000000a1" });
    // That pair held X already, so nothing seemed to be left
    const read = sync(was, { type: "attach", device: keys("X", "W"), id: "00000000000000a1" });
    expect(read).toMatchObject({ attached: true, bound: false });
    expect(sync(read, restored(was, read.draft, read.draft)!)).toMatchObject({ attached: false, device: defaults(), draft: keys("X", "W"), bound: true, id: "00000000000000a1" });
    expect(sync(read, restored(was, read.draft, keys("X", "Y"))!)).toMatchObject({ draft: keys("X", "Y"), bound: true });
  });
});

describe("Bluetooth, for everything but the firmware itself", () => {
  const over = (link: "BLE" | "USB + BLE", p: Partial<Studio> = {}) => {
    const st = { ...studio(defaults(), { sel: "device" }), joining: false, ...p } as Studio;
    return renderToStaticMarkup(<DevicePanel st={{ ...st, snap: { ...st.snap, device: { ...initial, link } } }} />);
  };
  const cable = "キー配置や感度の変更は無線のまま反映されます。ファームウェア本体の更新を行うときだけ、左手を USB ケーブルでつないでください";
  it("says that settings need no cable, and that an update does", () => {
    const air = over("BLE");
    expect(air).toContain("どちらでも、キー配置、同時押し、ドラムやボールの設定を変えられます");
    expect(air).toContain(cable);
    expect(air).not.toContain("左右をまとめて更新する");
    expect(air).toMatch(/aria-pressed="true">無線<\/button>/);
    const wire = over("USB + BLE");
    expect(wire).not.toContain(cable);
    expect(wire).toContain("左右をまとめて更新する");
    expect(wire).toMatch(/aria-pressed="true">USB<\/button>/);
  });
  it("says how the keyboard on the desk is connected", () => {
    expect(over("BLE", { real: "bluetooth" })).toContain("無線でつながっています");
    expect(over("BLE", { real: "hid" })).toContain("ケーブルをつながずにこのまま変えられます");
    expect(over("USB + BLE", { real: "hid" })).toContain("USB でつながっています");
    const away = { linked: false, snap: { device: { ...initial, link: "未接続" }, update: { stage: "check", version: "0.9.0", target: "0.9.0", progress: 0, slot: "A" } } } as unknown as Partial<Studio>;
    const lost = (real: "hid" | "bluetooth") => renderToStaticMarkup(<DevicePanel st={{ ...studio(defaults(), { sel: "device" }), joining: false, ...away, real } as Studio} />);
    expect(lost("bluetooth")).toContain("左手を Bluetooth の届く場所に戻すと、自動でつながります");
    expect(lost("bluetooth")).not.toContain("USB-C ケーブル");
    expect(lost("hid")).toContain("USB-C ケーブルでつなぎ直すか、Bluetooth の届く場所に戻すと");
  });
});

describe("choosing other keys for a combo", () => {
  const panel = (keys: number[], more: object = {}) => {
    const link = { keys, at: 0, ...more };
    return renderToStaticMarkup(<ComboPanel st={studio(defaults(), { sel: "combo", slot: "out", link, linking: true })} />);
  };
  it("cannot end with a single key: only giving up is left, which keeps the ones it had", () => {
    const html = panel([13], { of: [13, 16] });
    expect(html).toMatch(/<button aria-pressed="true" disabled="">選び終わる<\/button><button>やめる<\/button>/);
    expect(html).toContain("一緒に押すキーをもう 1 つ選んでください");
  });
  it("can end with two or three", () => {
    for (const keys of [[13, 16], [13, 16, 17]]) {
      const html = panel(keys);
      expect(html).toMatch(/<button aria-pressed="true">選び終わる<\/button>/);
      expect(html).not.toContain("やめる</button>");
    }
  });
});

describe("keys chosen for a new combo, on another layer", () => {
  it("lead to the combo that layer has of them, in any order, and to no other", () => {
    const d = defaults();
    d.combos[2] = { layer: 1, keys: [16, 17], out: "Esc" };
    expect(registeredAt(d, 1, [17, 16])).toBe(2);
    // Free on the other layers, and with other keys
    expect(registeredAt(d, 0, [16, 17])).toBe(-1);
    expect(registeredAt(d, 1, [16, 17, 18])).toBe(-1);
    // One key is no combo yet
    expect(registeredAt(d, 1, [16])).toBe(-1);
  });
});

describe("the list of combos", () => {
  const four = () => {
    const d = defaults();
    d.combos = Array(limits.combos).fill(null);
    d.combos[0] = { layer: 0, keys: [10, 11], out: "Tab" };
    d.combos[1] = { layer: 0, keys: [0, 1], out: "Esc" };
    d.combos[2] = { layer: 0, keys: [12, 13], out: "Kana" };
    d.combos[3] = { layer: 0, keys: [13, 16], out: "Lang" };
    return d;
  };
  const caps = (html: string) => [...html.matchAll(/<span class="pair">(.*?)<\/span>/g)].map((m) => [...m[1].matchAll(/<kbd>(.*?)<\/kbd>/g)].map((k) => k[1]));
  const list = (d: Settings, p: Partial<Studio["ui"]> = {}) => renderToStaticMarkup(<CombosPanel st={studio(d, { sel: "combos", ...p })} />);
  it("has a row for each, as keycaps, with what it does, its layer and a way to take it away", () => {
    const html = list(four());
    expect(caps(html)).toEqual([["A", "S"], ["Q", "W"], ["D", "F"], ["F", "J"]]);
    expect(html).toContain(`4 / ${limits.combos}`);
    for (const label of ["A ＋ S の同時押しを編集", "A ＋ S で出すキー Tab を変える", "A ＋ S が働くレイヤー", "A ＋ S の同時押しを消す", "D ＋ F で出すキー かな を変える"]) expect(html).toContain(`aria-label="${label}"`);
  });
  it("tells keys with the same letter apart by where they are", () => {
    const d = four();
    // J types F too, as in the owner's picture
    d.layers[0][16].tap = "F";
    expect(caps(list(d))).toEqual([["A", "S"], ["Q", "W"], ["D", "左 F"], ["左 F", "右 F"]]);
    // Both on one hand
    d.layers[0][16].tap = "J";
    d.layers[0][3].tap = "F";
    expect(caps(list(d)).at(-1)).toEqual(["中段 F", "J"]);
  });
  it("changes what one does in its row", () => {
    const html = list(four(), { slot: "out", capture: true, link: { keys: [0, 1], at: 1 } });
    const row = html.split("<li").find((r) => r.includes("Q ＋ W"))!;
    expect(row).toContain('data-open="true"');
    for (const text of ["英数入力にする", "かな入力にする", "日本語と英字の切り替え"]) expect(row).toContain(text);
    expect(html.match(/class="recorder"/g)).toHaveLength(1);
  });
  it("is full at the number the keyboard has room for", () => {
    const d = defaults();
    d.combos = Array.from({ length: limits.combos }, (_, i) => ({ layer: 0, keys: [i, i + 10], out: "Tab" }));
    const html = list(d);
    expect(html).toMatch(/<button class="capture new" disabled="">/);
    expect(html).toContain(`${limits.combos} 個までです`);
    d.combos = Array(limits.combos).fill(null);
    expect(list(d)).toContain("まだありません");
  });
  it("makes one in two steps: the keys, then what they do", () => {
    const step = (link: Studio["ui"]["link"], linking: boolean) => renderToStaticMarkup(<ComboPanel st={studio(four(), { sel: "combo", slot: "out", link, linking })} />);
    const none = step({ keys: [], at: null }, true);
    expect(none).toContain("手元のキーボードの同じ位置で同時に押しても選べます");
    // From a key: that one is there already
    const one = step({ keys: [3], at: null, from: 3 }, true);
    expect(caps(one)).toEqual([["R"]]);
    expect(one).toContain("一緒に押すキーをもう 1 つ選んでください");
    expect(one).not.toContain('class="record');
    const two = step({ keys: [3, 4], at: null }, false);
    expect(caps(two)).toEqual([["R", "T"]]);
    expect(two).toContain('class="record');
    expect(two).toContain("かな入力にする");
    expect(two).not.toContain("この同時押しを消す");
  });
});

describe("the uses offered for a key", () => {
  it("have one key for English and one for Japanese next to the one that switches", () => {
    const html = renderToStaticMarkup(<KeyPanel st={studio(defaults(), { sel: 1 })} id={1} />);
    const at = ["英数入力にする", "かな入力にする", "日本語と英字の切り替え"].map((t) => html.indexOf(t));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const d = defaults();
    d.layers[0][1].tap = "Kana";
    expect(words(renderToStaticMarkup(<KeyPanel st={studio(d, { sel: 1 })} id={1} />))).toContain("かな");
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
