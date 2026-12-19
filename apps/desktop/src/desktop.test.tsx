import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { defaults, diff, settingsFile, type Settings } from "@omnis/core";
import { activators, Board } from "@omnis/ui/proof";
import { HudView } from "./Hud";
import { applied, readSettingsFile, SETTINGS_LIMIT } from "./keymap";
import { prettyShortcut } from "./state";
import { PRODUCTION, type Status } from "./types";

// A keymap edited in the Web Studio: keys, tap/hold, dial and trackball
function custom(): Settings {
  const s = defaults();
  s.mode = "Windows";
  s.layers[0][0] = { tap: "Esc", hold: "Nav" };
  s.layers[0][10] = { tap: "A", hold: "Ctrl" };
  s.layers[0][34] = { tap: "Space", hold: "Symbols" };
  s.layers[0][38] = { tap: "Enter", hold: "Numbers" };
  s.layers[1][5] = { tap: "F5", hold: "None" };
  s.layers[3][16] = { tap: "Home", hold: "Shift" };
  s.dial = { normal: "音量", shift: "縦スクロール", nav: "横スクロール" };
  const r = (-20 * Math.PI) / 180;
  s.pointer = { cos: Math.round(1e4 * Math.cos(r)), sin: Math.round(1e4 * Math.sin(r)), gain: 1600, swap: false, invert_x: true, invert_y: false, autoClickMs: 0 };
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
  studio: PRODUCTION,
  studioNote: null,
  ...patch,
});
// useId differs with the place in the tree; compare the drawing without it
const drawing = (html: string) => /<svg[^>]*class="board[^]*?<\/svg>/.exec(html)![0].replace(/\b(id="|url\(#)[^")]+/g, "$1ID");
const hud = (s: Status, layer: number) => renderToStaticMarkup(<HudView status={s} layer={layer} onLayer={() => {}} onClose={() => {}} reduce />);

describe("a file saved by the Web Studio, read by the desktop app", () => {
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
      const web = renderToStaticMarkup(<Board settings={edited} layer={layer} caseColor="charcoal" lamp={{ still: true, lowLeft: false, lowRight: false }} held={activators(edited, layer)} />);
      expect(drawing(shown)).toBe(drawing(web));
    }
    const base = hud(status(k), 0);
    expect(base).toContain('data-label="Esc / 04 Nav"');
    expect(base).toContain('data-label="A / Ctrl"');
    expect(base).toContain("case-charcoal");
    expect(base).toContain("<b>omnis.json</b> · " + a.changes + " か所");
    expect(base).toContain("WIN");
    expect(base).toMatch(/DIAL<\/span>音量<small>Shift<\/small>縦スクロール<small>Nav<\/small>横スクロール/);
    expect(base).toContain("-20° · ×1.60 · 自動クリック なし · 左右逆");
    expect(base).toContain("Win+Space");
    // Layer 03 is now held on Space; the drawing marks that key
    const sym = hud(status(k), 2);
    expect(sym).toContain("Space を押している間");
    expect(sym.match(/class="heldbar"/g)).toHaveLength(1);
  });

  it("draws the default keymap until a file is imported", () => {
    const html = hud(status(null, { case: "offwhite" }), 0);
    expect(drawing(html)).toBe(drawing(renderToStaticMarkup(<Board settings={defaults()} layer={0} caseColor="offwhite" lamp={{ still: true, lowLeft: false, lowRight: false }} held={[]} />)));
    expect(html).toContain('data-keymap="default"');
    expect(html.match(/data-key="/g)).toHaveLength(39);
    expect(html).toContain("data-homing");
  });

  it("lights Space and Enter for a low battery, as the Web Studio does", () => {
    const html = hud(status(null, { left: 1140, right: 1130, demo: "low" }), 0);
    expect(html.match(/class="lamp is-low is-on"/g)).toHaveLength(2);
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
    ['{"version":1,', "JSON として読み取れません。Web Studio の「ファイルに保存」で書き出したファイルを選んでください。"],
    ["<html></html>", "JSON として読み取れません。Web Studio の「ファイルに保存」で書き出したファイルを選んでください。"],
    ["[]", "Omnis の設定ファイルではありません（中身が JSON のオブジェクトではありません）。"],
    ["null", "Omnis の設定ファイルではありません（中身が JSON のオブジェクトではありません）。"],
    [withValue((s) => (s.version = 2)), "形式のバージョン（version: 2）が違います。読み込めるのは version 1 のファイルです。"],
    [withValue((s) => (s.mode = "Linux")), "パソコンの種類（mode: Linux）が違います。Mac か Windows です。"],
    [withValue((s) => s.layers.pop()), "レイヤーが 4 つではありません。"],
    [withValue((s) => s.layers[2].pop()), "Symbols レイヤーのキーが 39 個ではありません。"],
    [withValue((s) => (s.layers[0][3] = "R")), "Base レイヤーの既定で R があるキーの形式が違います（tap と hold を書きます）。"],
    [withValue((s) => (s.layers[1][34].hold = "Hyper")), "Numbers レイヤーの既定で Space があるキーで、押し続けたときの割り当て「Hyper」は使えません。"],
    [withValue((s) => (s.layers[3][37].tap = 42)), "Nav レイヤーの右手 · 親指 · 中央 1u のキーで、短く押したときの割り当て「42」は使えません。"],
    [withValue((s) => (s.layers[0][0].macro = "x")), "Base レイヤーの既定で Q があるキーにOmnis の設定にない項目「macro」があります。"],
    [withValue((s) => (s.extra = true)), "Omnis の設定にない項目「extra」があります。"],
    [withValue((s) => (s.dial.shift = "zoom")), "ダイヤルをShift を押して回したときの動き「zoom」は使えません。"],
    [withValue((s) => delete s.dial), "ダイヤルの設定（dial）がありません。"],
    [withValue((s) => (s.pointer.gain = 5000)), "トラックボールの速さ（gain）が範囲外か、形式が違います（5000）。"],
    [withValue((s) => (s.pointer.autoClickMs = 1.5)), "トラックボールの自動クリックの時間（autoClickMs）が範囲外か、形式が違います（1.5）。"],
    [withValue((s) => (s.pointer.swap = "yes")), "トラックボールの縦と横の入れ替え（swap）が範囲外か、形式が違います（yes）。"],
    [withValue((s) => (s.pointer.cos = 1)), "トラックボールの向き（cos と sin）の組み合わせが正しくありません。"],
  ];
  it.each(cases)("%#", (text, reason) => {
    expect(readSettingsFile(text)).toEqual({ ok: false, reason });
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
    expect(readSettingsFile("﻿" + JSON.stringify(custom())).ok).toBe(true);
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

describe("shortcut as printed on the keys", () => {
  it("uses the symbols of a Mac and the names on Windows", () => {
    expect(prettyShortcut("CommandOrControl+Shift+K", true)).toBe("⌘⇧K");
    expect(prettyShortcut("CommandOrControl+Shift+K", false)).toBe("Ctrl+Shift+K");
    expect(prettyShortcut("Alt+Shift+KeyJ", true)).toBe("⌥⇧J");
    expect(prettyShortcut("Ctrl+Digit1", false)).toBe("Ctrl+1");
  });
});

vi.mock("./backend", () => ({ backend: { native: false } }));
