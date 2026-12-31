import { describe, expect, it } from "vitest";
import {
  compile, decodeBlocks, decompile, defaults, wordOf, encodeBlocks, flashItem, fromReports, isAction, actions, keycode, macroAction, MockOmnisTransport, REPORT, toReports,
  type BlockName, type Stage,
} from "./index";
import { everything } from "./everything";

describe("RMK 0.9.0 keycodes", () => {
  it.each([
    ["A", 0x04], ["!", 0x21e], ["Primary+Shift+4", 0xa21], ["Primary", 0xe3], ["Ctrl+Alt", 0x1e2], ["PTT", 0x1e2],
    ["Lang", 0x12c], ["Toggle", 0x52c], ["Numbers", 0x5221], ["Once:Nav", 0x5283], ["Once:Shift", 0x52a2], ["Macro:3", 0x7702],
    ["Eisu", 0x91], ["Kana", 0x90], ["Muhenkan", 0x8b], ["Henkan", 0x8a], ["Shift+Kana", 0x290],
    ["CapsWord", 0x7c73], ["Repeat", 0x7c79], ["Profile", 0x7e03], ["Left", 0xd1], ["None", 0],
  ])("%s is %i on a Mac", (action, code) => expect(keycode(action, "Mac")).toBe(code));
  it("follows the mode", () => {
    expect(["Primary+C", "Lang", "Toggle", "PTT"].map((a) => keycode(a, "Windows"))).toEqual([0x106, 0x82c, 0x32c, 0x1e1]);
  });
  it("has a code for every action that can be chosen", () => {
    for (const mode of ["Mac", "Windows"] as const)
      for (const a of [...actions, "Alt+F4", "Once:Primary", macroAction(15)]) {
        expect(isAction(a)).toBe(true);
        expect(keycode(a, mode), a).toBeLessThan(0x7e20);
        if (a !== "None") expect(keycode(a, mode), a).toBeGreaterThan(0);
      }
  });
  it("puts the defaults into RMK's own forms", () => {
    const c = compile(defaults());
    expect(c.keymap[0].slice(30)).toEqual([0xd1, 0xd2, 0x5700, 0xe1, 0x412c, 0xe3, 0xe2, 0x5223, 0x4228, 0]);
    // The voice key is the same on all layers and takes one slot
    expect(c.morse).toEqual([[0x52c, 0x1e2, 0, 0, 300]]);
    expect(c.combos).toEqual([[0x09, 0x0d, 0, 0, 0x12c], ...Array(7).fill([0, 0, 0, 0, 0])]);
    expect(c.macros).toHaveLength(0);
    expect(c.problems).toEqual([]);
  });
  it("encodes macro steps with the lengths RMK reads", () => {
    const s = defaults();
    s.macros[1] = { steps: [{ press: "A" }, { wait: 300 }, { press: "Primary+C" }] };
    expect([...compile(s).macros]).toEqual([0, 1, 1, 4, 1, 4, 46, 2, 1, 5, 6, 8, 0]);
  });
  it("says what does not fit", () => {
    const s = defaults();
    for (let i = 0; i < 8; i++) s.layers[0][i].hold = "!";
    expect(compile(s).problems[0]).toContain("8 種類まで");
    const m = defaults();
    m.macros = m.macros.map(() => ({ steps: Array(12).fill({ press: "Primary+C" }) }));
    expect(compile(m).problems[0]).toContain("バイト");
    const c = defaults();
    c.combos[0]!.keys = [35, 39];
    expect(compile(c).problems[0]).toContain("別の割り当て");
  });
});
describe("reading a keyboard back", () => {
  const read = (s: ReturnType<typeof defaults>, hint?: ReturnType<typeof defaults>) => {
    const { keymap, morse, combos, macros } = compile(s);
    const { comboMs, holdMs } = s.feel;
    return decompile({ keymap, morse, combos, macros, comboMs, holdMs }, decodeBlocks(encodeBlocks(s)), hint);
  };
  it("gives the same settings on both systems, with nothing remembered", () => {
    for (const mode of ["Mac", "Windows"] as const) {
      expect(read({ ...defaults(), mode })).toEqual({ ...defaults(), mode });
      // Words that share a keycode come back as the usual one for it
      const s = { ...everything(), mode };
      const back = read(s);
      expect(compile(back)).toEqual(compile(s));
      expect(back).toEqual(s);
    }
  });
  it("prefers the words this browser wrote last", () => {
    const s = defaults();
    s.layers[0][3].tap = "GUI";
    s.layers[0][4] = { tap: "Cmd", hold: "None" };
    s.layers[0][5] = { tap: "Shift+4", hold: "Ctrl+Alt" };
    s.swaps[2] = { mod: "Alt", key: "GUI", out: "Cmd" };
    s.macros[1] = { steps: [{ press: "Shift+4" }, { wait: 5000 }] };
    s.combos[3] = { layer: 0, keys: [1, 2], out: "GUI" };
    expect(read(s, s)).toEqual(s);
    const plain = read(s);
    expect([3, 4, 5].map((id) => plain.layers[0][id])).toEqual([
      { tap: "Primary", hold: "None" }, { tap: "Primary", hold: "None" }, { tap: "$", hold: "PTT" },
    ]);
    // What was remembered for the other system says nothing about this one
    expect(read({ ...s, mode: "Windows" }, s).layers[0][3].tap).toBe("GUI");
  });
  it("reads every word that has a keycode of its own", () => {
    for (const mode of ["Mac", "Windows"] as const)
      for (const a of [...actions, "Primary+Shift+4", "Ctrl+Alt+Del", "Alt+F4", "Once:Nav", "Once:Shift", macroAction(15)]) {
        const code = keycode(a, mode);
        expect(wordOf(code, mode, a), a).toBe(a);
        expect(keycode(wordOf(code, mode)!, mode), a).toBe(code);
      }
    // Right Ctrl + A, Grave Escape, a media key, layer 9
    for (const code of [0x1104, 0x7c16, 0xa8, 0x5229]) expect(wordOf(code, "Mac")).toBeNull();
  });
  it("keeps the Morse slots of keys that did not change", () => {
    const s = defaults();
    s.layers[0][0] = { tap: "Esc", hold: "!" };
    s.layers[0][1] = { tap: "Tab", hold: "@" };
    const first = compile(s);
    s.layers[0][0] = { tap: "Q", hold: "None" };
    s.layers[0][2] = { tap: "E", hold: "#" };
    const next = compile(s, first.morse);
    expect([1, 32].map((id) => next.keymap[0][id])).toEqual([1, 32].map((id) => first.keymap[0][id]));
    // The new one takes the slot the first key gave up
    expect(next.keymap[0][2]).toBe(first.keymap[0][0]);
    expect(next.morse).toHaveLength(3);
  });
});
describe("英数 and かな", () => {
  it("come back from everywhere they can be put, on both systems", () => {
    for (const mode of ["Mac", "Windows"] as const) {
      const s = { ...defaults(), mode };
      s.layers[0][34] = { tap: "Eisu", hold: "Numbers" };
      s.layers[0][38] = { tap: "Kana", hold: "Symbols" };
      s.layers[0][39] = { tap: "Muhenkan", hold: "Henkan", double: "Kana" };
      s.combos[1] = { layer: 0, keys: [10, 11], out: "Eisu" };
      s.combos[2] = { layer: 0, keys: [18, 19], out: "Kana" };
      s.macros[0] = { steps: [{ press: "Kana" }, { press: "A" }, { press: "Eisu" }] };
      s.swaps[0] = { mod: "Shift", key: "Kana", out: "Eisu" };
      const c = compile(s);
      expect([34, 38].map((id) => c.keymap[0][id])).toEqual([0x4191, 0x4290]);
      expect([1, 2].map((i) => c.combos[i][4])).toEqual([0x91, 0x90]);
      expect([...c.macros.subarray(0, 9)]).toEqual([1, 1, 0x90, 1, 1, 4, 1, 1, 0x91]);
      const { keymap, morse, combos, macros } = c;
      expect(decompile({ keymap, morse, combos, macros, ...s.feel }, decodeBlocks(encodeBlocks(s)))).toEqual(s);
    }
  });
});
describe("the custom reports", () => {
  it("carries every setting RMK has no message for", () => {
    const s = everything();
    const blocks = encodeBlocks(s);
    const back = decodeBlocks(
      Object.fromEntries(
        Object.entries(blocks).map(([n, d]) => {
          const reports = toReports(n as BlockName, d);
          expect(reports.every((r) => r.length === REPORT)).toBe(true);
          return [n, fromReports(reports)];
        }),
      ) as typeof blocks,
    );
    const { mode, tri, pointer, dial, drum, scroll, power } = s;
    expect(back).toMatchObject({ mode, tri, pointer, dial, drum, scroll, power, guard: "強め" });
    expect(back.swaps[0]).toEqual({ key: 0x2a, out: 0x4c, mod: "Shift" });
    expect(back.comboLayers).toEqual([0, 0, null, null, null, null, null, null]);
  });
  it("costs what the report says it does", () => {
    const sizes = Object.fromEntries(Object.entries(encodeBlocks(defaults())).map(([k, v]) => [k, v.length]));
    expect(sizes).toEqual({ mode: 2, pointer: 9, dial: 3, drum: 4, scroll: 3, power: 2, swaps: 40, comboLayers: 8, guard: 1 });
    expect(Object.values(sizes).reduce((n, b) => n + flashItem(b), 0)).toBe(168);
  });
});
describe("the virtual keyboard", () => {
  it("holds everything that was written, and refuses what does not fit", async () => {
    const t = new MockOmnisTransport();
    await t.write(everything());
    expect(await t.read()).toEqual(everything());
    const s = defaults();
    for (let i = 0; i < 8; i++) s.layers[0][i].hold = "!";
    await expect(t.write(s)).rejects.toThrow("8 種類まで");
    expect(await t.read()).toEqual(everything());
  });
  it("switches, pairs and clears the Bluetooth destinations", async () => {
    const t = new MockOmnisTransport();
    const states = () => t.snapshot().device.profiles.map((p) => p.state);
    await t.selectProfile(1);
    expect(states()).toEqual(["登録済み", "接続中", "空き"]);
    await t.selectProfile(2);
    expect(states()).toEqual(["登録済み", "登録済み", "ペアリング待ち"]);
    t.simulatePaired("iPad");
    expect(t.snapshot().device).toMatchObject({ profile: 2 });
    expect(t.snapshot().device.profiles[2]).toEqual({ name: "iPad", state: "接続中" });
    await t.pairProfile(0);
    await t.selectProfile(1);
    expect(states()).toEqual(["空き", "接続中", "登録済み"]);
    await t.clearProfile(1);
    expect(states()).toEqual(["空き", "空き", "登録済み"]);
    await t.disconnect();
    await expect(t.selectProfile(0)).rejects.toThrow("つながっていない");
  });
  it("writes the settings back after an update, and never touches them when one is cut off", async () => {
    const t = new MockOmnisTransport({ settings: everything() });
    const until = async (stage: Stage) => {
      for (let i = 0; i < 60 && t.snapshot().update.stage !== stage; i++) await t.advance();
    };
    await until("right");
    await expect(t.selectProfile(1)).rejects.toThrow("更新中");
    t.simulate({ link: "BLE" });
    expect(t.snapshot().update).toMatchObject({ stage: "rollback", version: "0.9.0", slot: "A" });
    expect(await t.read()).toEqual(everything());
    await t.connect();
    await t.reset();
    await until("done");
    expect(t.snapshot().update).toMatchObject({ version: "0.9.1", slot: "B", restored: true });
    expect(await t.read()).toEqual(everything());
  });
});
