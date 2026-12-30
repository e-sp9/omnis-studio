import { describe, expect, it } from "vitest";
import {
  compile, decodeBlocks, defaults, encodeBlocks, flashItem, fromReports, isAction, actions, keycode, macroAction, MockOmnisTransport, REPORT, toReports,
  type BlockName, type Stage,
} from "./index";
import { everything } from "./settings.test";

describe("RMK 0.9.0 keycodes", () => {
  it.each([
    ["A", 0x04], ["!", 0x21e], ["Primary+Shift+4", 0xa21], ["Primary", 0xe3], ["Ctrl+Alt", 0x1e2], ["PTT", 0x1e2],
    ["Lang", 0x12c], ["Toggle", 0x52c], ["Numbers", 0x5221], ["Once:Nav", 0x5283], ["Once:Shift", 0x52a2], ["Macro:3", 0x7702],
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
    expect(c.combos).toEqual([[0x09, 0x0d, 0, 0, 0x12c]]);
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
    await t.connect("USB + BLE");
    await t.reset();
    await until("done");
    expect(t.snapshot().update).toMatchObject({ version: "0.9.1", slot: "B", restored: true });
    expect(await t.read()).toEqual(everything());
  });
});
