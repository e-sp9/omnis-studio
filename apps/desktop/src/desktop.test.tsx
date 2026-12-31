import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { decode, defaults, diff, extras, face, keys, restoreDraft, settingsFile, type Settings } from "@omnis/core";
import editedExport from "./fixtures/omnis-5a67f33.json?raw";
import previousExport from "./fixtures/omnis-3a6ca01.json?raw";
import { activators, Board } from "@omnis/ui";
import { HudView, joined, sideBySide } from "./Hud";
import { applied, readSettingsFile, SETTINGS_LIMIT } from "./keymap";
import { prettyShortcut } from "./state";
import { failure, Failure } from "./failure";
import { messages, middle, noMsg, shortcutRefused, shortcutUnavailable, shownMessage, type MsgEvent, type MsgState } from "./message";
import { accelerator, HudButton } from "./Tray";
import { PRODUCTION, type Status } from "./types";

// A keymap edited in the Web Studio: keys, tap/hold, dial and trackball
function custom(): Settings {
  const s = defaults();
  s.mode = "Windows";
  s.layers[0][0] = { tap: "Esc", hold: "Nav" };
  s.layers[0][10] = { tap: "A", hold: "Ctrl" };
  s.layers[0][34] = { tap: "Space", hold: "Symbols" };
  s.layers[0][38] = { tap: "Enter", hold: "Numbers" };
  s.layers[0][39] = { tap: "F9", hold: "Shift" };
  s.layers[1][5] = { tap: "F5", hold: "None" };
  s.layers[3][16] = { tap: "Home", hold: "Shift" };
  s.dial = { normal: "音量", shift: "縦スクロール", nav: "横スクロール" };
  s.pointer = { ...face({ angle: -20, swap: false, invert_x: true, invert_y: false }), gain: 1600, autoClickMs: 0 };
  return s;
}
const status = (keymap: Status["keymap"], patch: Partial<Status> = {}): Status => ({
  rev: 1,
  left: 1290,
  right: 1240,
  optical: 1,
  link: "USB + BLE",
  shortcut: "CommandOrControl+Shift+K",
  type: "NiMH",
  theme: "light",
  case: "charcoal",
  autostart: false,
  demo: "normal",
  keymap,
  notice: null,
  prefsNotice: null,
  shortcutError: null,
  studio: PRODUCTION,
  studioNote: null,
  ...patch,
});
// useId differs with the place in the tree; compare the drawing without it
const drawing = (html: string) => /<svg[^>]*class="board[^]*?<\/svg>/.exec(html)![0].replace(/\b(id="|url\(#)[^")]+/g, "$1ID");
const text = (html: string) => html.replace(/<[^>]+>/g, "");
const hud = (s: Status, layer: number) => renderToStaticMarkup(<HudView status={s} layer={layer} onLayer={() => {}} onClose={() => {}} />);

describe("a file saved by the Web Studio, read by the desktop app", () => {
  it("keeps every binding from the pre-Astra-D Web export in both editors", () => {
    const expected = defaults();
    expected.layers[0][30].tap = "Middle";
    expected.layers[1][31].hold = "Shift";
    expected.layers[3][32].tap = "Esc";
    expect(decode(previousExport)).toEqual(expected);
    expect(readSettingsFile(previousExport)).toEqual({ ok: true, settings: expected });
  });

  it("preserves 39 custom tap/hold pairs per layer across file import, restart and localStorage", () => {
    const draft = JSON.parse(editedExport) as Settings;
    const origin = JSON.parse(previousExport) as Settings;
    // Version 1 says nothing about what version 2 adds
    const expected: Settings = { ...extras(), ...structuredClone(draft), version: 2 };
    // Left at the old default, 35° away from the straight one of today
    expected.pointer = defaults().pointer;
    expect(keys[35]).toMatchObject({ name: "thumb3", side: "L", row: 0, col: 5 });
    expect(keys[39]).toMatchObject({ name: "macro", side: "L", row: 3, col: 5 });
    for (const row of expected.layers) {
      expect(row).toHaveLength(39);
      row.push({ tap: "None", hold: "None" });
    }
    expect(decode(editedExport)).toEqual(expected);
    expect(readSettingsFile(editedExport)).toEqual({ ok: true, settings: expected });
    expect(applied({ format: 1, name: "old.json", importedAt: 1, settings: draft }).settings).toEqual(expected);
    const saved = { format: 1, savedAt: "2026-12-26T10:00:00.000Z", origin, draft };
    expect(restoreDraft(JSON.stringify(saved))).toEqual({
      ok: true, count: 39 * 4,
      saved: { ...saved, origin: decode(previousExport), draft: expected },
    });
    expect(decode(settingsFile(expected))).toEqual(expected);
  });

  it("comes back as the same settings and the HUD draws them as the Web Studio does", () => {
    const edited = custom();
    // apps/web saves with settingsFile (useStudio.ts, exportFile)
    const file = settingsFile(edited);
    const read = readSettingsFile(file);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.settings).toEqual(edited);
    // What the Rust side keeps and sends back to both windows
    const k = { format: 1 as const, name: "omnis.json", importedAt: Date.UTC(2026, 11, 19, 11, 30), settings: JSON.parse(JSON.stringify(read.settings)) };
    const a = applied(k);
    expect(a.problem).toBeNull();
    expect(a.settings).toEqual(edited);
    expect(a.changes).toBe(diff(defaults(), edited).length);
    for (const layer of [0, 1, 2, 3]) {
      const shown = hud(status(k), layer);
      const web = renderToStaticMarkup(<Board settings={edited} layer={layer} caseColor="charcoal" low={{ left: false, right: false }} held={activators(edited, layer)} />);
      expect(drawing(shown)).toBe(drawing(web));
    }
    const base = hud(status(k), 0);
    expect(base).toContain('data-label="Esc / 04 Nav"');
    expect(base).toContain('data-label="A / Ctrl"');
    expect(base).toContain("case-charcoal");
    expect(base).toContain("omnis.json · " + a.changes + " か所");
    expect(base).toContain("Windows");
    expect(text(base)).toContain("ドラム音量Shift縦スクロールNav横スクロール");
    expect(base).toContain("-20° · ×1.60 · 自動クリックなし · 左右逆");
    expect(base).toContain("F ＋ J  入力切替");
    // Layer 03 is now held on Space; the drawing marks that key
    const sym = hud(status(k), 2);
    expect(sym).toContain("Space を押している間");
    expect(sym.match(/is-held/g)).toHaveLength(1);
    expect(sym).toMatch(/class="key is-held" data-key="34"/);
  });

  it("draws the default keymap until a file is imported", () => {
    const html = hud(status(null, { case: "offwhite" }), 0);
    expect(drawing(html)).toBe(drawing(renderToStaticMarkup(<Board settings={defaults()} layer={0} caseColor="offwhite" low={{ left: false, right: false }} />)));
    expect(html).toContain('data-keymap="default"');
    expect(html.match(/data-key="/g)).toHaveLength(40);
    expect(html).toContain("data-homing");
  });

  it("lights Space and Enter for a low battery", () => {
    const html = hud(status(null, { left: 1140, right: 1130, demo: "low" }), 0);
    expect(html.match(/class="lamp is-low"/g)).toHaveLength(2);
  });
});

describe("what version 2 adds, in the HUD", () => {
  const names = (s: Settings, layer = 0) => joined(s, layer).map((l) => l.label);
  it("names the combos of the layer shown", () => {
    const s = defaults();
    expect(names(s)).toEqual(["F ＋ J  入力切替"]);
    expect(names(s, 3)).toEqual([]);
    s.combos[1] = { layer: 0, keys: [1, 2], out: "Esc" };
    s.combos[2] = { layer: 3, keys: [15, 16], out: "Primary+Shift+4" };
    expect(names(s)).toEqual(["F ＋ J  入力切替", "W ＋ E  Esc"]);
    expect(names(s, 3)).toEqual(["F12 ＋ ←  ⌘⇧4"]);
    const shown = hud(status({ format: 1, name: "a.json", importedAt: 1, settings: JSON.parse(settingsFile(s)) }), 0);
    expect(shown).toContain("W ＋ E  Esc");
    expect(shown).not.toContain("⌘⇧4");
  });
  it("shows 英数 and かな on their keys and as what a combo does", () => {
    const s = defaults();
    s.layers[0][35] = { tap: "Eisu", hold: "None" };
    s.layers[0][36] = { tap: "Kana", hold: "Shift" };
    s.combos[1] = { layer: 0, keys: [12, 13], out: "Eisu" };
    s.combos[2] = { layer: 0, keys: [16, 17], out: "Kana" };
    expect(names(s)).toEqual(["F ＋ J  入力切替", "D ＋ F  英数", "J ＋ K  かな"]);
    const read = readSettingsFile(settingsFile(s));
    expect(read).toEqual({ ok: true, settings: s });
    const shown = hud(status({ format: 1, name: "a.json", importedAt: 1, settings: JSON.parse(settingsFile(s)) }), 0);
    expect(shown).toContain('data-label="英数"');
    expect(shown).toContain('data-label="かな / Shift"');
    expect(shown).toContain("D ＋ F  英数");
    expect(shown).toContain("J ＋ K  かな");
  });
  it("names keys that change with a modifier where they are, and the two keys that open Nav", () => {
    const s = defaults();
    s.combos.fill(null);
    s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
    s.tri = true;
    expect(joined(s, 0)).toEqual([{ id: "tri", ids: [34, 38], label: "Space ＋ Enter  04 Nav" }]);
    expect(joined(s, 3).map((l) => [l.label, l.ids])).toEqual([
      ["⇧ ＋ ⌫  Del", [22]],
      ["Space ＋ Enter でも開く", [34, 38]],
    ]);
  });
  it("sets the names side by side near their keys, in two rows when one is too short", () => {
    const spot = (x: number, w: number) => ({ x, y: 0, w, h: 26 });
    const names = (n: number, w: number) => {
      const links = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, ids: [i], label: "" }));
      const spots = Object.fromEntries(links.flatMap((l, i) => [[l.id, spot(0, w)], [String(i), spot(100 + i * 10, 40)]]));
      return sideBySide(links, { ...spots, view: { x: 475, y: 0, w: 950, h: 0 } });
    };
    expect(names(1, 90).c0).toMatchObject({ x: 100, y: 14 });
    for (const [n, w] of [[3, 120], [8, 110], [8, 200]]) {
      const at = Object.values(names(n, w));
      expect(at).toHaveLength(n);
      for (const a of at) {
        expect(a.x - w / 2).toBeGreaterThanOrEqual(0);
        expect(a.x + w / 2).toBeLessThanOrEqual(950);
        for (const b of at) if (a !== b && a.y === b.y) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(w + 8);
      }
      expect(new Set(at.map((a) => a.y)).size).toBe(n * (w + 8) > 958 ? 2 : 1);
    }
  });
  it("reads what a keyboard with every new kind of assignment is saved as", () => {
    const s = defaults();
    s.layers[0][39] = { tap: "Macro:1", hold: "None", double: "Esc", again: "Shift" };
    s.macros[0] = { steps: [{ press: "Primary+C" }, { wait: 100 }, { press: "Enter" }] };
    s.layers[0][33].tap = "Once:Shift";
    s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
    s.tri = true;
    s.power = { battery: "アルカリ", sleepMin: 15 };
    expect(readSettingsFile(settingsFile(s))).toEqual({ ok: true, settings: s });
  });
});

describe("files the desktop app refuses, with the reason", () => {
  const base = JSON.parse(settingsFile(defaults()));
  const withValue = (f: (s: any) => void) => {
    const s = structuredClone(base);
    f(s);
    return JSON.stringify(s);
  };
  const cases: [string, string, number?][] = [
    ["", "ファイルが空です。"],
    ["   \n", "ファイルが空です。"],
    ['{"version":1,', "JSON として読み取れません。Web Studio の「書き出す」で保存したファイルを選んでください。"],
    ["<html></html>", "JSON として読み取れません。Web Studio の「書き出す」で保存したファイルを選んでください。"],
    ["[]", "Omnis の設定ファイルではありません（中身が JSON のオブジェクトではありません）。"],
    ["null", "Omnis の設定ファイルではありません（中身が JSON のオブジェクトではありません）。"],
    [withValue((s) => (s.version = 3)), "形式のバージョン（version: 3）が違います。読み込めるのは version 1 か 2 のファイルです。"],
    [withValue((s) => (s.mode = "Linux")), "パソコンの種類（mode: Linux）が違います。Mac か Windows です。"],
    [withValue((s) => s.layers.pop()), "レイヤーが 4 つではありません。"],
    [withValue((s) => s.layers[2].pop()), "Symbols レイヤーのキーが 40 個ではありません。"],
    [withValue((s) => (s.layers[0][3] = "R")), "Base レイヤーの既定で R があるキーの形式が違います（tap と hold を書きます）。"],
    [withValue((s) => (s.layers[1][34].hold = "Hyper")), "Numbers レイヤーの既定で Space があるキーで、押し続けたときの割り当て「Hyper」は使えません。"],
    [withValue((s) => (s.layers[3][37].tap = 42)), "Nav レイヤーの右手 · 親指 · 中央 1u のキーで、短く押したときの割り当て「42」は使えません。"],
    [withValue((s) => (s.layers[0][0].macro = "x")), "Base レイヤーの既定で Q があるキーに Omnis の設定にない項目「macro」があります。"],
    [withValue((s) => (s.extra = true)), "Omnis の設定にない項目「extra」があります。"],
    [withValue((s) => (s.dial.shift = "zoom")), "Shift を押しながらドラムを回したときの動き「zoom」は使えません。"],
    [withValue((s) => delete s.dial), "ドラムの設定（dial）がありません。"],
    [withValue((s) => (s.pointer.gain = 5000)), "トラックボールの速さ（gain）が範囲外か、形式が違います（5000）。"],
    [withValue((s) => (s.pointer.autoClickMs = 1.5)), "トラックボールの自動クリックの時間（autoClickMs）が範囲外か、形式が違います（1.5）。"],
    [withValue((s) => (s.pointer.swap = "yes")), "トラックボールの縦と横の入れ替え（swap）が範囲外か、形式が違います（yes）。"],
    [withValue((s) => (s.pointer.cos = 1)), "トラックボールの向き（cos と sin）の組み合わせが正しくありません。"],
    // Missing fields are named as missing
    [withValue((s) => delete s.mode), "パソコンの種類（mode）が書かれていません。Mac か Windows を書きます。"],
    [withValue((s) => delete s.version), "形式のバージョン（version）が書かれていません。読み込めるのは version 1 か 2 のファイルです。"],
    [withValue((s) => delete s.layers), "レイヤー（layers）が書かれていません。"],
    [withValue((s) => delete s.layers[0][0].hold), "Base レイヤーの既定で Q があるキーに、押し続けたときの割り当て（hold）がありません。"],
    [withValue((s) => delete s.dial.nav), "Nav レイヤーでドラムを回したときの動き（nav）が書かれていません。"],
    [withValue((s) => (s.dial.normal = "zoom")), "ドラムを回したときの動き「zoom」は使えません。"],
    [withValue((s) => delete s.pointer.gain), "トラックボールの速さ（gain）が書かれていません。"],
    // What version 2 added
    [withValue((s) => (s.layers[0][39].double = "Hyper")), "Base レイヤーのマクロバーで、2 回押したときの割り当て「Hyper」は使えません。"],
    [withValue((s) => (s.combos = [null, { layer: 0, keys: [1], out: "Esc" }])), "2 番目の同時押し（combos）の内容が正しくありません。"],
    [withValue((s) => (s.combos = Array(9).fill(null))), "同時押し（combos）の数が多すぎるか、形式が違います。"],
    [withValue((s) => (s.swaps = [{ mod: "Hyper", key: "Bksp", out: "Del" }])), "1 番目のキーの置き換え（swaps）の内容が正しくありません。"],
    [withValue((s) => (s.macros = [{ steps: [] }])), "1 番目の連続手順（macros）の内容が正しくありません。"],
    [withValue((s) => (s.tri = "on")), "2 つのレイヤーキーで Nav を開く設定（tri）が範囲外か、形式が違います。"],
    [withValue((s) => (s.feel = { holdMs: 20, comboMs: 45, guard: "標準" })), "長押しと同時押しの反応の設定（feel）が範囲外か、形式が違います。"],
    [withValue((s) => (s.drum = {})), "ドラムの慣性の設定（drum）が範囲外か、形式が違います。"],
    [withValue((s) => (s.scroll = { step: 0 })), "ボールで行うスクロールの設定（scroll）が範囲外か、形式が違います。"],
    [withValue((s) => (s.power = { battery: "リチウム", sleepMin: 0 })), "電池とスリープの設定（power）が範囲外か、形式が違います。"],
  ];
  it.each(cases)("%#", (text, reason) => {
    expect(readSettingsFile(text)).toEqual({ ok: false, reason });
    // No "undefined", and a space wherever Latin text meets Japanese
    expect(reason).not.toMatch(/undefined|[\u3040-\u30ff\u4e00-\u9fff][A-Za-z]|[A-Za-z][\u3040-\u30ff\u4e00-\u9fff]/);
  });
  it("refuses a file over the limit before reading it, by the size the OS reports", () => {
    expect(readSettingsFile("", SETTINGS_LIMIT + 1)).toEqual({ ok: false, reason: "ファイルが大きすぎます（257 KB）。Omnis の設定ファイルは 256 KB までです。" });
    const padded = settingsFile(defaults()) + " ".repeat(SETTINGS_LIMIT);
    expect(readSettingsFile(padded).ok).toBe(false);
    // The limit is in bytes of UTF-8 (the dial names are Japanese)
    const bytes = new TextEncoder().encode(settingsFile(defaults())).length;
    expect(readSettingsFile(settingsFile(defaults()) + " ".repeat(SETTINGS_LIMIT - bytes)).ok).toBe(true);
    expect(readSettingsFile(settingsFile(defaults()) + " ".repeat(SETTINGS_LIMIT - bytes + 1)).ok).toBe(false);
  });
  it("accepts a byte order mark and other indentation", () => {
    expect(readSettingsFile("\uFEFF" + JSON.stringify(custom())).ok).toBe(true);
    expect(readSettingsFile(JSON.stringify(custom(), null, "\t")).ok).toBe(true);
  });
  it("keeps the reason short enough for the tray's three lines", () => {
    for (const [text] of cases) {
      const r = readSettingsFile(text);
      expect(!r.ok && r.reason.length).toBeLessThanOrEqual(64);
    }
  });
  it("shows the default keymap when the stored one no longer passes the schema", () => {
    const a = applied({ format: 1, name: "old.json", importedAt: 0, settings: { version: 1 } });
    expect(a.settings).toEqual(defaults());
    expect(a.name).toBeNull();
    expect(a.problem).toBe("保存してある配列を読み取れないため、既定の配列を表示しています。");
  });
  it("never reaches the Function constructor (no CSP violation without unsafe-eval)", () => {
    const original = globalThis.Function;
    let calls = 0;
    globalThis.Function = new Proxy(original, {
      apply: (t, self, a) => (calls++, Reflect.apply(t, self, a)),
      construct: (t, a) => (calls++, Reflect.construct(t, a)),
    });
    try {
      for (const [text] of cases) readSettingsFile(text);
      readSettingsFile(settingsFile(custom()));
      applied({ format: 1, name: "a", importedAt: 0, settings: custom() });
    } finally {
      globalThis.Function = original;
    }
    expect(calls).toBe(0);
  });
});

describe("the tray's message line", () => {
  const run = (events: MsgEvent[], from: MsgState = noMsg) => events.reduce(messages, from);
  const refused = { type: "say", said: { kind: "error", text: "bad.json は読み込めません。" }, at: 10 } as const;
  it("drops a result once another action succeeds", () => {
    expect(run([refused]).msg?.text).toBe("bad.json は読み込めません。");
    expect(run([refused, { type: "done" }]).msg).toBeNull();
  });
  it("drops a result from before the tray was closed when it opens again", () => {
    expect(run([refused, { type: "blur", at: 20 }, { type: "focus" }]).msg).toBeNull();
    // Said after the last blur (the file dialog closing): kept
    expect(run([{ type: "blur", at: 5 }, refused, { type: "focus" }]).msg?.text).toBe("bad.json は読み込めません。");
    // Nothing said: focus changes nothing
    expect(run([{ type: "focus" }])).toEqual(noMsg);
  });
  it("shows, once the result is gone, what the Rust side reports", () => {
    const s = status(null, { notice: "保存してある配列が壊れているため、既定の配列を表示しています。", shortcutError: "taken", prefsNotice: "p", studioNote: "u" });
    expect(shownMessage(null, s, null)?.text).toBe(s.notice);
    expect(shownMessage(null, { ...s, notice: null }, null)?.text).toBe(shortcutUnavailable(s));
    expect(shownMessage(null, { ...s, notice: null, shortcutError: null }, null)?.text).toBe("p");
    expect(shownMessage(null, { ...s, notice: null, shortcutError: null, prefsNotice: null }, null)?.text).toBe("u");
    expect(shownMessage(run([refused]).msg, s, null)?.text).toBe("bad.json は読み込めません。");
    expect(shownMessage(null, status(null), null)).toBeNull();
  });
  it("shortens a long file name in the middle and keeps the extension", () => {
    expect(middle("omnis.json")).toBe("omnis.json");
    const ja = "とても長い名前の設定ファイル".repeat(8).slice(0, 115) + ".json";
    expect(Array.from(middle(ja))).toHaveLength(24);
    expect(middle(ja)).toBe("とても長い名前の設定ファイルとて…イル.json");
    expect(middle("W".repeat(115) + ".json")).toBe("W".repeat(16) + "…" + "WW.json");
    // Characters outside the BMP count as one
    expect(Array.from(middle("😀".repeat(40)))).toHaveLength(24);
  });
  it("tells a shortcut that was not registered from one that was not saved", () => {
    const save = failure({ kind: "save", message: "設定を保存できません（disk full）。次に起動したときは前の設定に戻ります。" });
    expect(save).toBeInstanceOf(Failure);
    expect(shortcutRefused("CmdOrCtrl+Alt+J", "CommandOrControl+Shift+K", save, false)).toBe(
      "早見表のショートカットを Ctrl+Alt+J にしましたが、設定を保存できません（disk full）。次に起動したときは前の設定に戻ります。",
    );
    const taken = failure({ kind: "shortcut", message: "in use" });
    expect(shortcutRefused("CmdOrCtrl+Alt+J", "CommandOrControl+Shift+K", taken, false)).toBe("CmdOrCtrl+Alt+J は使えません（in use）。早見表のショートカットは Ctrl+Shift+K のままです。");
    expect(failure("plain").kind).toBe("other");
    expect(shortcutRefused("Ctrl+" + "A".repeat(300), "CommandOrControl+Shift+K", taken, false).length).toBeLessThan(80);
  });
});

describe("a shortcut another app holds", () => {
  const taken = status(null, { shortcutError: "HotKey already registered" });
  it("is struck through on the HUD button, with the reason in its title", () => {
    const ok = renderToStaticMarkup(<HudButton status={status(null)} />);
    expect(ok).toContain("<kbd>" + prettyShortcut("CommandOrControl+Shift+K") + "</kbd>");
    expect(ok).not.toContain("title=");
    const off = renderToStaticMarkup(<HudButton status={taken} />);
    expect(off).toContain('<kbd class="is-off"><s>' + prettyShortcut("CommandOrControl+Shift+K") + "</s></kbd>");
    expect(off).toContain("は、いまは使えません");
  });
  it("is not offered on the HUD's close button", () => {
    expect(hud(status(null), 0)).toContain(`title="Esc か ${prettyShortcut("CommandOrControl+Shift+K")} で閉じる"`);
    expect(hud(taken, 0)).toContain('title="Esc で閉じる"');
  });
  it("is said in the tray's message line", () => {
    expect(shortcutUnavailable(taken, true)).toBe("早見表のショートカット ⌘⇧K は、いまは使えません。ほかのアプリが使っていないか確かめるか、下で別のキーに変えてください（HotKey already registered）。");
  });
});

describe("shortcut as printed on the keys", () => {
  it("uses the symbols of a Mac and the names on Windows", () => {
    expect(prettyShortcut("CommandOrControl+Shift+K", true)).toBe("⌘⇧K");
    expect(prettyShortcut("CommandOrControl+Shift+K", false)).toBe("Ctrl+Shift+K");
    expect(prettyShortcut("Alt+Shift+KeyJ", true)).toBe("⌥⇧J");
    expect(prettyShortcut("Ctrl+Digit1", false)).toBe("Ctrl+1");
    expect(prettyShortcut("CommandOrControl+ArrowUp", true)).toBe("⌘↑");
  });
  it("is taken from the keys pressed, by their place on the keyboard", () => {
    const press = (code: string, mods = "") => ({ code, metaKey: mods.includes("m"), ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });
    // Modifiers alone: still waiting
    expect(accelerator(press("MetaLeft", "m"), true)).toBeNull();
    expect(accelerator(press("KeyJ", "ma"), true)).toBe("CommandOrControl+Alt+J");
    expect(accelerator(press("KeyJ", "ca"), false)).toBe("CommandOrControl+Alt+J");
    expect(accelerator(press("Digit1", "cs"), true)).toBe("Control+Shift+1");
    expect(accelerator(press("Comma", "mc"), false)).toBe("CommandOrControl+Super+Comma");
    // Refused by the app, with its reason
    expect(accelerator(press("KeyK"), true)).toBe("K");
  });
});

vi.mock("./backend", () => ({ backend: { native: false } }));
