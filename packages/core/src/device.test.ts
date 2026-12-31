import { describe, expect, it, vi } from "vitest";
import { macroAction } from "./actions";
import { blocks, decodeBlocks, decodeInfo, encodeBlocks, infoBytes, sameBoard } from "./custom";
import { diff } from "./changes";
import { defaults, face, type Settings, type Step } from "./settings";
import { initialSync, pending, runWrite, sync, type SyncState } from "./sync";
import { WebOmnisTransport, type FirmwareFiles } from "./device";
import { Dfu } from "./dfu";
import { everything } from "./everything";
import { FakeKeyboard } from "./fake-keyboard";
import { crc32 } from "./transport";
import { compile, decompile, macroParts, matrix } from "./vial";

type Options = ConstructorParameters<typeof WebOmnisTransport>[1];
const open = async (board = new FakeKeyboard(), options: Options = {}) => {
  let memory: Settings | undefined;
  const t = new WebOmnisTransport({ hid: board.hid, usb: board.usb }, { timeoutMs: 150, restartMs: 2000, memory: { get: () => memory, set: (s) => (memory = s) }, ...options });
  expect(await t.connect()).toBe(true);
  return { board, t };
};
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
// Reports that change something, not the ones that read
const wrote = (board: FakeKeyboard) =>
  board.log.filter(([a, b, c]) => (a === 0xfe ? b === 0x0b || (b === 0x0d && c > 0 && c % 2 === 0) : ![0x01, 0x04, 0x0e, 0x12].includes(a) && a < 0x80));

describe("connecting", () => {
  it("reads what the keyboard holds", async () => {
    const settings = change((s) => {
      s.layers[0][0].tap = "Z";
      s.pointer = { ...s.pointer, ...face({ angle: 10, swap: false, invert_x: false, invert_y: false }) };
    });
    const { t } = await open(new FakeKeyboard(settings));
    expect(await t.read()).toEqual(settings);
    expect(t.snapshot().device).toMatchObject({ link: "USB + BLE", left: 1290, right: 1240, optical: 1, profile: 0 });
    expect(t.snapshot().device.profiles.map((p) => p.state)).toEqual(["接続中", "登録済み", "空き"]);
    expect(t.snapshot().update).toMatchObject({ version: "0.9.0", target: "0.9.0", slot: "A" });
  });
  it("reads which keyboard it is, from the eight bytes after its state", async () => {
    const board = new FakeKeyboard();
    const { t } = await open(board);
    expect(t.snapshot().device.id).toBe("a1b2c3d4e5f60718");
    const bytes = infoBytes(board.info);
    expect(bytes).toHaveLength(26);
    expect([...bytes.subarray(18)]).toEqual([0xa1, 0xb2, 0xc3, 0xd4, 0xe5, 0xf6, 0x07, 0x18]);
    expect(decodeInfo(bytes)).toEqual(board.info);
    // Still known once it is gone
    board.unplug();
    expect(t.snapshot().device).toMatchObject({ link: "未接続", id: "a1b2c3d4e5f60718" });
    // All zero: firmware that does not say so. One byte is enough to be a number.
    const older = new FakeKeyboard();
    older.info.id = null;
    expect([...infoBytes(older.info).subarray(18)]).toEqual(Array(8).fill(0));
    expect((await open(older)).t.snapshot().device.id).toBeNull();
    expect(decodeInfo(infoBytes({ ...board.info, id: "0000000000000001" })).id).toBe("0000000000000001");
    expect([sameBoard("a", "a"), sameBoard("a", "b"), sameBoard("a", null), sameBoard(null, "b"), sameBoard(null, null)]).toEqual([true, false, null, null, null]);
  });
  // (0x90, 0, 26) is turned down, (0x90, 0, 18) is not
  const older = () => Object.assign(new FakeKeyboard(), { infoSize: 18 });
  const asked = (board: FakeKeyboard) => board.sideLog.filter((r) => r[0] === 0x90).map((r) => [...r.subarray(1, 3)]);
  it("connects to firmware that has only the first 18 bytes of its state, without a number", async () => {
    const { board, t } = await open(older());
    expect(t.snapshot().device).toMatchObject({ link: "USB + BLE", left: 1290, right: 1240, optical: 1, profile: 0, id: null });
    expect(t.snapshot().device.profiles.map((p) => p.state)).toEqual(["接続中", "登録済み", "空き"]);
    expect(asked(board)).toEqual([[0, 26], [0, 18]]);
    // It is asked for what it has from then on
    await t.selectProfile(1);
    expect(asked(board).slice(2)).toEqual([[0, 18]]);
    expect(t.snapshot().device).toMatchObject({ profile: 1, id: null });
    await t.write(change((s) => (s.layers[0][0].tap = "Z")));
    expect((await t.read()).layers[0][0].tap).toBe("Z");
  });
  it("asks it for one of those 18 bytes after a silence", async () => {
    const { board, t } = await open(older());
    const s = change((d) => (d.scroll.step = 32));
    board.fault = (r) => (r[0] === blocks.scroll || (r[0] === 0x90 && r[2] === 1) ? "drop" : undefined);
    for (let i = 0; i < 20; i++) await expect(t.write(s)).rejects.toThrow("時間切れ");
    board.fault = null;
    await t.write(s);
    const marks = asked(board).filter(([, n]) => n === 1);
    expect(new Set(marks.map(([at]) => at)).size).toBe(18);
    expect(Math.max(...marks.map(([at]) => at))).toBe(17);
    expect((await t.read()).scroll.step).toBe(32);
  }, 20_000);
  it("takes only a refusal for that, not a silence, and nothing once it knows better", async () => {
    const silent = new FakeKeyboard();
    silent.fault = (r) => (r[0] === 0x90 && r[2] === 26 ? "drop" : undefined);
    await expect(new WebOmnisTransport({ hid: silent.hid }, { timeoutMs: 40 }).connect()).rejects.toThrow("時間切れ");
    expect(asked(silent)).toEqual([[0, 26]]);
    const { board, t } = await open();
    board.fault = (r) => (r[0] === 0x90 ? "refuse" : undefined);
    await expect(t.selectProfile(1)).rejects.toThrow("受け付けませんでした");
    expect(asked(board).map(([, n]) => n)).not.toContain(18);
    expect(t.snapshot().device.id).toBe("a1b2c3d4e5f60718");
  });
  it("asks nothing when the page opens by itself", async () => {
    const board = new FakeKeyboard();
    const t = new WebOmnisTransport({ hid: board.hid });
    expect(await t.connect(false)).toBe(false);
    expect(await t.connect()).toBe(true);
    await t.disconnect();
    expect(await t.connect(false)).toBe(true);
  });
  it("is quiet when the list is closed without choosing", async () => {
    const board = new FakeKeyboard();
    board.chooser = "cancel";
    const t = new WebOmnisTransport({ hid: board.hid });
    expect(await t.connect()).toBe(false);
    expect(t.snapshot().device.link).toBe("未接続");
  });
  it("says so when it is another keyboard, or firmware without the Omnis reports", async () => {
    const board = new FakeKeyboard();
    board.chooser = "stranger";
    await expect(new WebOmnisTransport({ hid: board.hid }).connect()).rejects.toThrow("Omnis ではありません");
    const old = new FakeKeyboard();
    old.info = { ...old.info, protocol: 2 };
    await expect(new WebOmnisTransport({ hid: old.hid }).connect()).rejects.toThrow("まだ対応していません");
    await expect(new WebOmnisTransport({}).connect()).rejects.toThrow("このブラウザ");
  });
  it("lets go of a keyboard that holds a value Studio has no word for", async () => {
    const board = new FakeKeyboard();
    board.records.set(blocks.mode, Uint8Array.of(9, 0));
    const t = new WebOmnisTransport({ hid: board.hid });
    await expect(t.connect()).rejects.toThrow("読み取れない値");
    expect(t.snapshot().device.link).toBe("未接続");
  });
  it("notices that the right hand does not answer", async () => {
    const board = new FakeKeyboard();
    board.info = { ...board.info, right: false };
    const { t } = await open(board);
    expect(t.snapshot().device).toMatchObject({ link: "USB", right: 0 });
  });
});

describe("writing", () => {
  it("takes every kind of setting there and back", async () => {
    const { board, t } = await open();
    const s = everything();
    await t.write(s);
    expect(await t.read()).toEqual(s);
    // Another visit, with nothing but the keyboard to go by
    const again = await open(board, { memory: { get: () => s, set: () => {} } });
    expect(await again.t.read()).toEqual(s);
    await t.write(defaults());
    expect(await t.read()).toEqual(defaults());
  });
  it("sends only what changed, and reads it back", async () => {
    const { board, t } = await open();
    board.log = [];
    await t.write(change((s) => (s.layers[0][5].tap = "Q")));
    expect(wrote(board).map((r) => [...r.subarray(0, 6)])).toEqual([[0x05, 0, ...matrix[5], 0, 0x14]]);
    expect(board.log).toHaveLength(2);
  });
  it("puts a macro there before the key that plays it", async () => {
    const { board, t } = await open();
    board.log = [];
    await t.write(
      change((s) => {
        s.macros[0] = { steps: [{ press: "A" }, { wait: 300 }, { press: "B" }] };
        s.layers[0][5].tap = macroAction(0);
      }),
    );
    expect(wrote(board).map((r) => r[0])).toEqual([0x0f, 0x05]);
  });
  it("switches the two hold rules in the order RMK accepts", async () => {
    const { board, t } = await open();
    const strong = change((s) => (s.feel.guard = "強め"));
    await t.write(strong);
    expect([board.behavior.get(0x16), board.behavior.get(0x17)]).toEqual([1, 0]);
    await t.write(defaults());
    expect([board.behavior.get(0x16), board.behavior.get(0x17)]).toEqual([0, 1]);
  });
  it("fails when what comes back differs, then reads all of it before the next try", async () => {
    const { board, t } = await open();
    const s = change((d) => (d.layers[0][5].tap = "Q"));
    board.fault = (r) => (r[0] === 0x04 ? "wrong" : undefined);
    await expect(t.write(s)).rejects.toThrow("一致しませんでした");
    board.fault = null;
    board.log = [];
    await t.write(s);
    expect(board.log[0][0]).toBe(0x12);
    // It had arrived after all
    expect(wrote(board)).toEqual([]);
    expect(await t.read()).toEqual(s);
  });
  it("does not take a late answer for the next one", async () => {
    const { board, t } = await open();
    const s = change((d) => (d.layers[0][5].tap = "Q"));
    board.fault = (r) => (r[0] === 0x05 ? "late" : undefined);
    await expect(t.write(s)).rejects.toThrow("時間切れ");
    board.fault = null;
    await t.write(change((d) => (d.layers[0][6].tap = "Z"), s));
    expect([5, 6].map((id) => board.keymap[0][matrix[id][0]][matrix[id][1]])).toEqual([0x14, 0x1d]);
    expect((await t.read()).layers[0][6].tap).toBe("Z");
  });
  it("says whether the keyboard was silent or refused", async () => {
    const { board, t } = await open();
    board.fault = (r) => (r[0] === 0x05 ? "drop" : undefined);
    await expect(t.write(change((d) => (d.layers[0][0].tap = "Z")))).rejects.toThrow("時間切れ");
    board.fault = (r) => (r[0] === 0x06 ? "refuse" : undefined);
    await expect(t.write(change((d) => (d.power.sleepMin = 60)))).rejects.toThrow("受け付けませんでした");
  });
  it("never has two reports on their way", async () => {
    const { board, t } = await open();
    board.delayMs = 1;
    const a = change((d) => (d.layers[0][0].tap = "Z"));
    const b = change((d) => (d.scroll.step = 60), a);
    await Promise.all([t.write(a), t.write(b), t.selectProfile(1)]);
    expect(await t.read()).toEqual(b);
    expect(t.snapshot().device.profile).toBe(1);
  });
});

// The screen and the keyboard together, as the page runs them
const attach = async (t: WebOmnisTransport, s = initialSync(defaults())) => sync(s, { type: "attach", device: await t.read() });
const drain = async (s: SyncState, t: WebOmnisTransport) => {
  while (s.writing) s = sync(s, await runWrite(s.writing, (x) => t.write(x)));
  return s;
};
const commit = (s: SyncState, t: WebOmnisTransport) => drain(sync(s, { type: "commit" }), t);
const load = (s: SyncState, draft: Settings) => sync(s, { type: "edit", draft, bulk: true });

describe("changes that are only valid together (PR #24 review, Major 5)", () => {
  const trade = change((s) => ([s.layers[0][13].tap, s.layers[0][16].tap] = ["J", "F"]));
  const F_J = [0x09, 0x0d];
  it("lets two keys of a combo trade places", async () => {
    const { board, t } = await open();
    expect(compile(trade).problems).toEqual([]);
    // A file, then "write"
    let s = await commit(load(await attach(t), trade), t);
    expect([s.failure, pending(s)]).toEqual([null, []]);
    expect(await t.read()).toEqual(trade);
    expect((await open(board)).t.snapshot().settings).toEqual(trade);
    // And back again, by undoing it
    s = await commit(sync(s, { type: "undo" }), t);
    expect([s.failure, pending(s)]).toEqual([null, []]);
    expect(await t.read()).toEqual(defaults());
  });
  it("never has a combo on the keyboard whose keys are half changed", async () => {
    const { board, t } = await open();
    const seen: unknown[] = [];
    board.fault = (r) => {
      if (r[0] === 0x05) seen.push([...board.combos[0]]);
      return undefined;
    };
    await commit(load(await attach(t), trade), t);
    expect(seen).toEqual(Array(2).fill([0, 0, 0, 0, 0]));
    expect(board.combos[0]).toEqual([F_J[1], F_J[0], 0, 0, 0x12c]);
  });
  it("shows a combo that is there twice once, and takes the other away with the next write", async () => {
    const board = new FakeKeyboard(change((d) => (d.combos[1] = { layer: 0, keys: [10, 11], out: "Tab" })));
    // Another tool put the same keys in slot 5, the other way round
    board.combos[5] = [board.combos[1][1], board.combos[1][0], 0, 0, 0x29];
    const slots = board.records.get(blocks.comboLayers)!.slice();
    slots[5] = 0;
    board.records.set(blocks.comboLayers, slots);
    const { t } = await open(board);
    const s = await t.read();
    expect(s.combos.map((c) => c?.out ?? null)).toEqual(["Lang", "Tab", ...Array(6).fill(null)]);
    await t.write(change((d) => (d.combos[1] = null), s));
    expect(board.combos.slice(1)).toEqual(Array(7).fill([0, 0, 0, 0, 0]));
    expect((await open(board)).t.snapshot().settings.combos.filter(Boolean)).toHaveLength(1);
  });
  it("sends one key at a time wherever that is possible", async () => {
    const { t } = await open();
    const s = load(await attach(t), change((d) => [5, 6, 13, 14, 16].forEach((id) => (d.layers[0][id].tap = ["F1", "F2", "J", "F3", "F"][[5, 6, 13, 14, 16].indexOf(id)]))));
    const groups: number[] = [];
    for (let n = sync(s, { type: "commit" }); n.writing; n = sync(n, { type: "written", id: n.writing.id, at: 1 })) groups.push(n.writing.units.length);
    // 13 waits for 16, and takes 14 along
    expect(groups).toEqual([1, 1, 3]);
  });
  it("makes room before it needs it", async () => {
    // 8 kinds of long press are in use, and one of them, on four layers, changes
    const eight = change((s) => {
      for (let i = 0; i < 7; i++) s.layers[0][i].hold = "!";
    });
    const other = change((s) => s.layers.forEach((row) => (row[32] = { tap: "Toggle", hold: "Lang" })), eight);
    // 249 bytes of macros: one grows, another one shrinks
    const long = change((s) => {
      for (let i = 0; i < 6; i++) s.macros[i] = { steps: Array<Step>(i ? 12 : 1).fill({ press: i ? "Primary+C" : "A" }) };
    });
    const shifted = change((s) => {
      s.macros[0] = { steps: Array<Step>(12).fill({ press: "Primary+C" }) };
      s.macros[5] = { steps: [{ press: "A" }] };
    }, long);
    for (const [from, to] of [[eight, other], [long, shifted]]) {
      expect([from, to].map((s) => compile(s).problems)).toEqual([[], []]);
      const { t } = await open(new FakeKeyboard(from), { memory: { get: () => from, set: () => {} } });
      const s = await commit(load(await attach(t), to), t);
      expect([s.failure, pending(s)]).toEqual([null, []]);
      expect(await t.read()).toEqual(to);
    }
  });
  it("writes nothing at all when the whole does not fit", async () => {
    const { board, t } = await open();
    const s = load(await attach(t), change((d) => ((d.layers[0][0].tap = "Esc"), (d.layers[0][13].tap = "J"))));
    board.log = [];
    const failed = await commit(s, t);
    expect(failed.failure).toMatchObject({ reason: "同時押しに使うキーには、それぞれ別の割り当てが必要です。", written: 0, total: 2 });
    expect(board.log).toEqual([]);
    // Put right, it goes through
    const fixed = await commit(sync(failed, { type: "edit", draft: change((d) => (d.layers[0][16].tap = "F"), failed.draft) }), t);
    expect([fixed.failure, pending(fixed)]).toEqual([null, []]);
  });
  it("brings any order of the letters over, and any part of it back", async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const { board, t } = await open();
    let s = await attach(t);
    for (let round = 0; round < 12; round++) {
      const to = change((d) => {
        const row = d.layers[0];
        for (let i = 0; i < 6; i++) {
          const [a, b] = [10 + random(10), 10 + random(10)];
          [row[a].tap, row[b].tap] = [row[b].tap, row[a].tap];
        }
        d.combos[1] = { layer: 0, keys: [10 + (round % 5), 15 + (round % 5)], out: "Esc" };
        if (d.combos[1].keys[0] === 13) d.combos[1] = null;
      }, s.draft);
      expect(compile(to).problems).toEqual([]);
      s = load(s, to);
      if (round % 3 === 2) {
        // The cable comes out in the middle of it
        let left = 2 + random(9);
        board.fault = (r) => (r[0] === 0x05 || r[0] === 0xfe) && !left-- ? (board.unplug(), "drop") : undefined;
        s = sync(sync(s, { type: "commit" }), { type: "commit" });
        while (s.writing && t.snapshot().device.link !== "未接続") s = sync(s, await runWrite(s.writing, (x) => t.write(x)));
        board.fault = null;
        s = sync(s, { type: "detach" });
        board.plug();
        await vi.waitFor(() => expect(t.snapshot().device.link).toBe("USB + BLE"));
        s = await attach(t, s);
        expect(diff(s.draft, to)).toEqual([]);
      }
      s = await commit(s, t);
      expect([s.failure, pending(s)]).toEqual([null, []]);
      const { keymap, combos } = compile(to);
      expect(matrix.map(([r, c]) => board.keymap[0][r][c])).toEqual(keymap[0]);
      expect(board.combos).toEqual(combos);
    }
  });
});

describe("macros that were cut off (PR #24 review, Major 6)", () => {
  // 34 bytes with the end. The first 28 stop inside the wait: ..., 1, 4 | 101, 1
  const steps: Step[] = [
    ...Array.from({ length: 5 }, (_, i): Step => ({ press: `Primary+${"ABCDE"[i]}` })), { press: "F" }, { press: "G" }, { wait: 100 }, { press: "H" },
  ];
  const wanted = change((s) => {
    s.macros[0] = { steps };
    s.macros[1] = { steps: [{ press: "X" }] };
    s.layers[0][39].tap = macroAction(0);
    s.layers[0][31].tap = macroAction(1);
  });
  const bytes = compile(wanted).macros;
  const before = change((s) => {
    s.macros[1] = { steps: [{ press: "X" }] };
    s.layers[0][31].tap = macroAction(1);
  });
  it("is the case that was reported", () => {
    expect([...bytes.subarray(26, 30)]).toEqual([1, 4, 101, 1]);
    expect(bytes.indexOf(0) + 1).toBe(34);
  });
  // The first piece arrives, then nothing more is answered
  const silent = (board: FakeKeyboard) => {
    let pieces = 0;
    board.fault = (r) => (r[0] === 0x0f && pieces++ > 0 ? "lost" : undefined);
  };
  it("writes them again after a silence", async () => {
    const { board, t } = await open(new FakeKeyboard(before));
    let s = load(await attach(t), wanted);
    silent(board);
    s = await commit(s, t);
    expect(s.failure?.reason).toContain("時間切れ");
    expect(board.macros.subarray(28).every((b) => b === 0)).toBe(true);
    board.fault = null;
    s = await commit(s, t);
    expect([s.failure, pending(s)]).toEqual([null, []]);
    expect([...board.macros.subarray(0, bytes.length)]).toEqual([...bytes]);
    expect(await t.read()).toEqual(wanted);
  });
  it("connects again, and brings back everything the buffer held", async () => {
    const { board, t } = await open(new FakeKeyboard(before));
    silent(board);
    let s = await commit(load(await attach(t), wanted), t);
    await t.disconnect();
    s = sync(s, { type: "detach" });
    board.fault = null;
    expect(await t.connect()).toBe(true);
    // The other macro went with the first piece
    expect((await t.read()).macros[1]).toBeNull();
    s = await attach(t, s);
    expect(s.draft).toEqual(wanted);
    s = await commit(s, t);
    expect([s.failure, pending(s)]).toEqual([null, []]);
    expect([...board.macros.subarray(0, bytes.length)]).toEqual([...bytes]);
  });
  it("reads a buffer cut at any byte, up to where it is whole", async () => {
    const beside = decodeBlocks(encodeBlocks(wanted));
    const { keymap, morse, combos } = compile(wanted);
    for (let at = 0; at <= bytes.length; at++) {
      const macros = new Uint8Array(256);
      macros.set(bytes.subarray(0, at));
      const back = decompile({ keymap, morse, combos, macros, comboMs: 45, holdMs: 300 }, beside);
      expect(back.layers).toEqual(wanted.layers);
      const got = back.macros[0]?.steps ?? [];
      expect(got).toEqual(steps.slice(0, got.length));
      expect(back.macros[1]).toEqual(at < bytes.length - 1 ? null : wanted.macros[1]);
    }
    // The way an earlier Studio left it
    const board = new FakeKeyboard(wanted);
    board.macros.fill(0, 28);
    const { t } = await open(board);
    expect((await t.read()).macros[0]).toEqual({ steps: steps.slice(0, 7) });
    await t.write(wanted);
    expect((await open(board)).t.snapshot().settings).toEqual(wanted);
  });
  it("reads any bytes at all", () => {
    let seed = 3;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const { keymap, morse, combos } = compile(defaults());
    for (let round = 0; round < 400; round++) {
      const macros = Uint8Array.from({ length: 256 }, () => [0, 1, 1, 4, 5, random(8), random(256)][random(7)]);
      expect(() => decompile({ keymap, morse, combos, macros, comboMs: 45, holdMs: 300 }, decodeBlocks(encodeBlocks(defaults())))).not.toThrow();
    }
  });
  it("sends pieces that end after a whole step", async () => {
    const parts = macroParts(bytes, 28);
    expect(parts.flatMap((p) => [...p])).toEqual([...bytes]);
    expect(parts.map((p) => p.length)).toEqual([26, 12]);
    // Whatever part arrived, the keyboard has whole steps and then zeros
    const { board, t } = await open();
    board.log = [];
    await t.write(wanted);
    expect(board.log.filter((r) => r[0] === 0x0f).map((r) => [r[2], r[3]])).toEqual([[0, 26], [26, 12]]);
  });
});

describe("the Omnis interface after a silence (PR #24 review, Minor 3)", () => {
  it("asks a question of its own protocol before it goes on", async () => {
    const { board, t } = await open();
    const s = change((d) => (d.power.sleepMin = 60));
    let drops = 1;
    board.fault = (r) => (r[0] === blocks.power && drops-- > 0 ? "drop" : undefined);
    await expect(t.write(s)).rejects.toThrow("時間切れ");
    board.sideLog = [];
    await t.write(s);
    expect((await t.read()).power.sleepMin).toBe(60);
    // One byte of the state, and never Vial's version request, which would
    // be a write to the block `mode` here
    expect([...board.sideLog[0].subarray(0, 3)]).toEqual([0x90, 1, 1]);
    expect(board.sideLog.filter((r) => r[0] === 0x01)).toEqual([]);
    expect((await open(board)).t.snapshot().settings).toEqual(s);
  });
  it("does not take a late answer for the next one", async () => {
    const { board, t } = await open();
    const [a, b] = [change((d) => (d.power.sleepMin = 60)), change((d) => (d.power.sleepMin = 5))];
    // The answer that shows what was written comes after its time
    board.fault = (r) => (r[0] === (blocks.power | 0x80) ? "late" : undefined);
    await expect(t.write(a)).rejects.toThrow("時間切れ");
    board.fault = null;
    await t.write(b);
    expect((await t.read()).power.sleepMin).toBe(5);
    expect([...board.records.get(blocks.power)!]).toEqual([0, 5]);
  });
  it("asks at another place each time, until one is answered", async () => {
    const { board, t } = await open();
    const s = change((d) => (d.scroll.step = 32));
    board.fault = (r) => (r[0] === blocks.scroll || (r[0] === 0x90 && r[2] === 1) ? "drop" : undefined);
    for (let i = 0; i < 3; i++) await expect(t.write(s)).rejects.toThrow("時間切れ");
    board.fault = null;
    board.sideLog = [];
    await t.write(s);
    expect([...board.sideLog[0].subarray(0, 3)]).toEqual([0x90, 3, 1]);
  });
});

describe("losing the keyboard", () => {
  it("connects by itself to one that was not there yet, when it is waited for", async () => {
    const board = new FakeKeyboard();
    board.permitted = true;
    board.plugged = false;
    const t = new WebOmnisTransport({ hid: board.hid }, { timeoutMs: 60 });
    expect(await t.connect(false)).toBe(false);
    board.plug();
    await new Promise((r) => setTimeout(r, 100));
    expect(t.snapshot().device.link).toBe("未接続");
    board.unplug();
    t.expect();
    board.plug();
    await vi.waitFor(() => expect(t.snapshot().device.link).not.toBe("未接続"));
    // Let go of, it is not opened again
    await t.disconnect();
    board.unplug();
    board.plug();
    await new Promise((r) => setTimeout(r, 100));
    expect(t.snapshot().device.link).toBe("未接続");
  });
  it("ends the write that was running and connects again when it returns", async () => {
    const { board, t } = await open();
    board.fault = (r) => {
      if (r[0] === 0x05) queueMicrotask(() => board.unplug());
      return r[0] === 0x05 ? "drop" : undefined;
    };
    await expect(t.write(change((d) => (d.layers[0][0].tap = "Z")))).rejects.toThrow("接続が切れました");
    expect(t.snapshot().device.link).toBe("未接続");
    await expect(t.write(defaults())).rejects.toThrow("つながっていない");
    await expect(t.read()).rejects.toThrow("つながっていない");
    board.fault = null;
    board.plug();
    await vi.waitFor(() => expect(t.snapshot().device.link).toBe("USB + BLE"));
    expect((await t.read()).layers[0][0].tap).toBe("Z");
  });
  it("stays away once it was let go", async () => {
    const { board, t } = await open();
    await t.disconnect();
    expect(t.snapshot().device.link).toBe("未接続");
    board.unplug();
    board.plug();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.snapshot().device.link).toBe("未接続");
    // This page may still use it, so there is no list to choose from
    board.chooser = "cancel";
    expect(await t.connect()).toBe(true);
  });
  it("hears about batteries and pairing without a request", async () => {
    const { board, t } = await open(undefined, { pollMs: 45 });
    await t.pairProfile(2);
    expect(t.snapshot().device.profiles[2].state).toBe("ペアリング待ち");
    board.info = { ...board.info, profiles: [1, 1, 2], millivolts: [1180, 1200] };
    await vi.waitFor(() => expect(t.snapshot().device.profiles[2]).toEqual({ name: "機器 3", state: "接続中" }));
    expect(t.snapshot().device.left).toBe(1180);
    await t.disconnect();
  });
});

describe("updating both hands", () => {
  const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * seed + (i >> 8)) & 255);
  const files: FirmwareFiles = { version: "0.9.1", left: bytes(12345, 7), right: bytes(2345, 11) };
  const run = async (t: WebOmnisTransport) => {
    for (let i = 0; i < 80 && !["done", "rollback"].includes(t.snapshot().update.stage); i++) await t.advance();
    return t.snapshot().update;
  };
  it("writes and checks both, restarts, and puts the settings back", async () => {
    const mine = everything();
    const { board, t } = await open(new FakeKeyboard(mine), { files, memory: { get: () => mine, set: () => {} } });
    expect(t.snapshot().update).toMatchObject({ version: "0.9.0", target: "0.9.1" });
    expect(await t.prepare()).toBe(true);
    const seen = new Set<string>();
    t.subscribe(() => seen.add(t.snapshot().update.stage));
    expect(await run(t)).toMatchObject({ stage: "done", version: "0.9.1", slot: "B", restored: true });
    expect([...seen]).toEqual(["usb", "left", "leftVerified", "right", "done"]);
    expect(board.coming.map(({ bytes: b }) => crc32(Uint8Array.from(b)))).toEqual([crc32(files.left), crc32(files.right)]);
    expect(board.rightStarted).toBe(true);
    expect(await t.read()).toEqual(mine);
    expect((await open(board, { memory: { get: () => mine, set: () => {} } })).t.snapshot().settings).toEqual(mine);
  });
  it("sends a piece again when the right hand does not answer", async () => {
    const { board, t } = await open(undefined, { files });
    await t.prepare();
    let drops = 2;
    board.fault = (r) => (r[0] === 0x13 && drops-- > 0 ? "drop" : undefined);
    expect((await run(t)).stage).toBe("done");
  });
  it.each([
    ["the left hand refuses a block", (b: FakeKeyboard) => { b.dfu.stallAt = 9; }, "left", "left"],
    ["the right hand stays silent", (b: FakeKeyboard) => { b.fault = (r) => (r[0] === 0x13 ? "drop" : undefined); }, "right", "transfer"],
    ["a byte arrives changed", (b: FakeKeyboard) => { b.fault = (r) => (r[0] === 0x94 ? "wrong" : undefined); }, "left", "crc"],
  ] as const)("keeps the old version when %s", async (_, break_, interrupted, cause) => {
    const { board, t } = await open(undefined, { files });
    await t.prepare();
    break_(board);
    expect(await run(t)).toMatchObject({ stage: "rollback", interrupted, cause, version: "0.9.0", slot: "A" });
    expect(board.rightStarted).toBe(false);
    expect(board.info.version).toBe("0.9.0");
    // Starting over works
    board.fault = null;
    board.dfu.stallAt = -1;
    await t.reset();
    await t.prepare();
    expect((await run(t)).stage).toBe("done");
  });
  it("keeps the old version when the cable is pulled or the update is stopped", async () => {
    const { board, t } = await open(undefined, { files });
    await t.prepare();
    for (let i = 0; i < 6; i++) await t.advance();
    await expect(t.write(defaults())).rejects.toThrow("更新中");
    await t.reset();
    expect(t.snapshot().update).toMatchObject({ stage: "rollback", cause: "cancel" });
    await t.reset();
    await t.prepare();
    for (let i = 0; i < 6; i++) await t.advance();
    board.unplug();
    expect(t.snapshot()).toMatchObject({ device: { link: "未接続" }, update: { stage: "rollback", cause: "no-usb" } });
  });
  it("reports firmware that did not start", async () => {
    const { board, t } = await open(undefined, { files });
    board.nextVersion = "0.9.0";
    await t.prepare();
    expect(await run(t)).toMatchObject({ stage: "rollback", version: "0.9.0", cause: "start", restored: true });
  });
  it("says when the settings are not back", async () => {
    const mine = everything();
    const memory = { get: () => mine, set: () => {} };
    const { board, t } = await open(new FakeKeyboard(mine), { files, memory });
    await t.prepare();
    board.fault = (r) => (r[0] === 0x05 && board.info.version === "0.9.1" ? "drop" : undefined);
    expect(await run(t)).toMatchObject({ stage: "done", version: "0.9.1", previous: "0.9.0", restored: false });
    // The next write reads the keyboard again and brings everything over
    board.fault = null;
    await t.write(mine);
    expect((await open(board, { memory })).t.snapshot().settings).toEqual(mine);
  });
  it("finds a keyboard that comes back late, and says the settings are not back", async () => {
    const mine = everything();
    const { board, t } = await open(new FakeKeyboard(mine), { files, restartMs: 150, memory: { get: () => mine, set: () => {} } });
    const plug = board.plug;
    board.plug = () => {};
    await t.prepare();
    expect(await run(t)).toMatchObject({ stage: "rollback", cause: "start", restored: false });
    expect(t.snapshot().device.link).toBe("未接続");
    plug.call(board);
    await vi.waitFor(() => expect(t.snapshot()).toMatchObject({ device: { link: "USB + BLE" }, update: { version: "0.9.1", restored: false, unsure: false } }));
  });
  it("gives up on a left hand that never finishes a block", async () => {
    const port = await new FakeKeyboard().usb.requestDevice({ filters: [] });
    const dfu = await Dfu.open(port, 50);
    port.controlTransferIn = async () => ({ status: "ok", data: new DataView(Uint8Array.of(0, 5, 0, 0, 4, 0).buffer) });
    await expect(dfu.write(Uint8Array.of(1))).rejects.toThrow("進まなく");
  });
  it("has nothing to do without a release", async () => {
    const { t } = await open();
    expect(await t.prepare()).toBe(false);
    await t.advance();
    expect(t.snapshot().update.stage).toBe("check");
  });
});
