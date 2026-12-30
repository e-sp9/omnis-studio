import { describe, expect, it, vi } from "vitest";
import { macroAction } from "./actions";
import { blocks } from "./custom";
import { defaults, face, type Settings } from "./settings";
import { WebOmnisTransport, type FirmwareFiles } from "./device";
import { Dfu } from "./dfu";
import { everything } from "./everything";
import { FakeKeyboard } from "./fake-keyboard";
import { crc32 } from "./transport";
import { matrix } from "./vial";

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

describe("losing the keyboard", () => {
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
    const { board, t } = await open(undefined, { files, restartMs: 150 });
    const plug = board.plug;
    board.plug = () => {};
    await t.prepare();
    expect(await run(t)).toMatchObject({ stage: "rollback", cause: "start", restored: false });
    expect(t.snapshot().device.link).toBe("未接続");
    plug.call(board);
    await vi.waitFor(() => expect(t.snapshot()).toMatchObject({ device: { link: "USB + BLE" }, update: { version: "0.9.1", restored: false } }));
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
