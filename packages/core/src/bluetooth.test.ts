import { describe, expect, it, vi } from "vitest";
import { MIN_MTU, TUNNEL, tunnel, WebBluetoothTransport } from "./bluetooth";
import { decodeLive, liveReport, still, type Live } from "./custom";
import { WebOmnisTransport, type FirmwareFiles } from "./device";
import { everything } from "./everything";
import { FakeKeyboard } from "./fake-keyboard";
import { defaults, type Settings } from "./settings";
import { initialSync, pending, runWrite, sync } from "./sync";
import { MockOmnisTransport, updateBlock, type OmnisTransport } from "./transport";
import { matrix } from "./vial";

const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
// Paired with this computer, and no cable
const wireless = (settings?: Settings) => Object.assign(new FakeKeyboard(settings), { plugged: false, paired: true });
const options = { timeoutMs: 150, retryMs: 10, reachMs: 200, restartMs: 2000 };
const routes = {
  "WebHID over Bluetooth": (board: FakeKeyboard) => new WebOmnisTransport({ hid: board.hid, usb: board.usb }, options),
  "Web Bluetooth": (board: FakeKeyboard) => new WebBluetoothTransport(board.bluetooth, options),
};
const open = async (route: keyof typeof routes, board = wireless()) => {
  const t = routes[route](board);
  expect(await t.connect()).toBe(true);
  return { board, t };
};
// Everything `t` says is pressed, in order
const heard = (t: OmnisTransport) => {
  const list: Live[] = [];
  t.subscribeLive(() => list.push(t.live()));
  return list;
};
const settle = () => new Promise((r) => setTimeout(r, 10));

describe.each(Object.keys(routes) as (keyof typeof routes)[])("%s", (route) => {
  it("reads and writes everything without a cable", async () => {
    const { board, t } = await open(route);
    expect(t.snapshot().device).toMatchObject({ link: "BLE", left: 1290, right: 1240 });
    expect(await t.read()).toEqual(defaults());
    const s = everything();
    await t.write(s);
    const memory = { get: () => s, set: () => {} };
    const again = route === "Web Bluetooth" ? new WebBluetoothTransport(board.bluetooth, { ...options, memory }) : new WebOmnisTransport({ hid: board.hid }, { ...options, memory });
    expect(await again.connect()).toBe(true);
    expect(await again.read()).toEqual(s);
  });
  it("comes back by itself after it was out of reach, and brings the cut-off write to its end", async () => {
    const { board, t } = await open(route);
    const s = change((d) => {
      d.layers[0][0].tap = "Kana";
      d.combos[1] = { layer: 0, keys: [1, 2], out: "Eisu" };
    });
    board.fault = (r) => {
      if (r[0] !== 0xfe || r[1] !== 0x0d || r[2] !== 4) return;
      queueMicrotask(() => board.walkOff());
      return "lost";
    };
    let state = sync(initialSync(defaults(), "live"), { type: "attach", device: await t.read() });
    state = sync(state, { type: "edit", draft: s });
    while (state.writing) state = sync(state, await runWrite(state.writing, (x, reread) => t.write(x, reread)));
    expect(state.failure).toBeTruthy();
    expect(t.snapshot().device.link).toBe("未接続");
    board.fault = null;
    state = sync(state, { type: "detach" });
    await settle();
    board.comeBack();
    await vi.waitFor(() => expect(t.snapshot().device.link).toBe("BLE"));
    state = sync(state, { type: "attach", device: await t.read() });
    expect(pending(state).length).toBeGreaterThan(0);
    state = sync(state, { type: "commit" });
    while (state.writing) state = sync(state, await runWrite(state.writing, (x, reread) => t.write(x, reread)));
    expect(pending(state)).toEqual([]);
    expect(await t.read()).toEqual(s);
    expect(board.keymap[0][matrix[0][0]][matrix[0][1]]).toBe(0x90);
    expect(board.combos[1][4]).toBe(0x91);
  });
  it("hears which keys are down and the layer they open, also in the middle of a write", async () => {
    const { board, t } = await open(route);
    const list = heard(t);
    board.delayMs = 4;
    const write = t.write(everything());
    board.press(34);
    await vi.waitFor(() => expect(t.live()).toEqual({ layer: 1, down: [34] }));
    board.press(10);
    await vi.waitFor(() => expect(t.live()).toEqual({ layer: 1, down: [10, 34] }));
    board.release();
    await vi.waitFor(() => expect(t.live()).toEqual(still));
    await write;
    expect(await t.read()).toEqual(everything());
    expect(list.map((l) => l.layer)).toEqual([1, 1, 0]);
    // 02 and 03 together, which is switched on now
    board.press(34, 38);
    await vi.waitFor(() => expect(t.live().layer).toBe(3));
    // Nothing stays pressed on screen when it goes away
    board.walkOff();
    expect(t.live()).toEqual(still);
  });
  it("does not offer the update of the left hand", async () => {
    const files: FirmwareFiles = { version: "0.9.1", left: new Uint8Array(9), right: new Uint8Array(9) };
    const board = wireless();
    const t = route === "Web Bluetooth" ? new WebBluetoothTransport(board.bluetooth, { ...options, files }) : new WebOmnisTransport({ hid: board.hid, usb: board.usb }, { ...options, files });
    await t.connect();
    expect(updateBlock(t.snapshot().device, t.snapshot().update)).toBe("no-usb");
    expect(await t.prepare()).toBe(false);
    await t.advance();
    expect(t.snapshot().update.stage).toBe("check");
  });
});

describe("the cable and Bluetooth on one keyboard", () => {
  const device = (t: OmnisTransport) => t.snapshot().device.link;
  it("prefers the cable when it is there both ways", async () => {
    const board = Object.assign(new FakeKeyboard(), { paired: true });
    const { t } = await open("WebHID over Bluetooth", board);
    expect(device(t)).toBe("USB + BLE");
  });
  it("moves to the cable when it is plugged in, and back when it comes out", async () => {
    const { board, t } = await open("WebHID over Bluetooth");
    const links: string[] = [];
    t.subscribe(() => links.push(device(t)));
    board.plug();
    await vi.waitFor(() => expect(device(t)).toBe("USB + BLE"));
    // Nothing was let go of on the way
    expect(links).not.toContain("未接続");
    await t.write(change((d) => (d.layers[0][5].tap = "Kana")));
    board.unplug();
    await vi.waitFor(() => expect(device(t)).toBe("BLE"));
    expect((await t.read()).layers[0][5].tap).toBe("Kana");
    board.press(38);
    await vi.waitFor(() => expect(t.live().layer).toBe(2));
  });
  it("asks for the one on the cable, and keeps the other until it is there", async () => {
    const { board, t } = await open("WebHID over Bluetooth");
    await expect(t.connect()).rejects.toThrow("無線でつながっている Omnis");
    expect(device(t)).toBe("BLE");
    await t.write(change((d) => (d.layers[0][5].tap = "Eisu")));
    board.chooser = "cancel";
    expect(await t.connect()).toBe(false);
    expect(device(t)).toBe("BLE");
  });
});

describe("the tunnel through GATT", () => {
  it("asks for the service of Omnis, never for the HID service a page may not have", async () => {
    const board = wireless();
    const ask = vi.spyOn(board.bluetooth, "requestDevice");
    await new WebBluetoothTransport(board.bluetooth, options).connect();
    expect(ask).toHaveBeenCalledWith({ filters: [{ services: [TUNNEL.service] }] });
    await expect(board.bluetooth.requestDevice({ filters: [{ services: ["00001812-0000-1000-8000-00805f9b34fb"] }] })).rejects.toThrow("blocklisted");
    expect(Object.values(TUNNEL).every((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) && !id.endsWith("-0000-1000-8000-00805f9b34fb"))).toBe(true);
  });
  it("is quiet when the list is closed, and asks nothing when the page opens by itself", async () => {
    const board = wireless();
    board.chooser = "cancel";
    const t = new WebBluetoothTransport(board.bluetooth, options);
    expect(await t.connect()).toBe(false);
    expect(await t.connect(false)).toBe(false);
    board.chooser = "omnis";
    expect(await t.connect()).toBe(true);
    await t.disconnect();
    expect(t.snapshot().device.link).toBe("未接続");
    expect(await new WebBluetoothTransport(board.bluetooth, options).connect(false)).toBe(true);
    await expect(new WebBluetoothTransport(undefined).connect()).rejects.toThrow("このブラウザ");
  });
  it("does not look for a keyboard it has let go of", async () => {
    const { board, t } = await open("Web Bluetooth");
    board.walkOff();
    await t.disconnect();
    board.comeBack();
    await new Promise((r) => setTimeout(r, 60));
    expect(t.snapshot().device.link).toBe("未接続");
    expect((await board.bluetooth.getDevices!())[0].gatt!.connected).toBe(false);
  });
  it("gives up on a keyboard that is not there", async () => {
    const board = wireless();
    board.paired = false;
    board.permitted = true;
    expect(await new WebBluetoothTransport(board.bluetooth, options).connect(false)).toBe(false);
    await expect(new WebBluetoothTransport(board.bluetooth, options).connect()).rejects.toThrow();
  });
  it("sends one write at a time for both interfaces together", async () => {
    const board = wireless();
    const ports = await tunnel(board.bluetooth, options).requestDevice({ filters: [] });
    await Promise.all(ports.map((p) => p.open()));
    // The stand-in refuses a write while another is on its way, as Chrome does
    await Promise.all(ports.flatMap((p) => [1, 2, 3].map(() => p.sendReport(0, new Uint8Array(32).fill(1, 0, 1)))));
    expect(board.log).toHaveLength(6);
  });
  it("takes a report in one packet or not at all", async () => {
    const board = wireless();
    board.mtu = MIN_MTU;
    await open("Web Bluetooth", board);
    const small = wireless();
    small.mtu = MIN_MTU - 1;
    await expect(new WebBluetoothTransport(small.bluetooth, options).connect()).rejects.toThrow();
  });
});

describe("what is pressed", () => {
  it("fits all 40 keys and the layer into one report", () => {
    const all: Live = { layer: 3, down: Array.from({ length: 40 }, (_, i) => i) };
    expect(liveReport(all)).toHaveLength(32);
    expect([...liveReport({ layer: 1, down: [0, 9, 34, 39] }).subarray(0, 9)]).toEqual([0x20, 0, 6, 1, 1, 2, 0, 0, 0x84]);
    for (const live of [all, still, { layer: 2, down: [7, 8, 38] }]) expect(decodeLive(liveReport(live))).toEqual(live);
  });
  it("comes over the cable in the same way", async () => {
    const board = new FakeKeyboard();
    const t = new WebOmnisTransport({ hid: board.hid }, options);
    await t.connect();
    board.press(37);
    await vi.waitFor(() => expect(t.live()).toEqual({ layer: 3, down: [37] }));
    board.release(37);
    await vi.waitFor(() => expect(t.live()).toEqual(still));
  });
  it("follows the keymap that was just written", async () => {
    const { board, t } = await open("Web Bluetooth");
    await t.write(
      change((d) => {
        d.layers[0][37].hold = "None";
        d.layers[0][39].hold = "Nav";
      }),
    );
    board.press(39);
    await vi.waitFor(() => expect(t.live()).toEqual({ layer: 3, down: [39] }));
  });
  it("is not there with firmware that does not know the question", async () => {
    const board = new FakeKeyboard();
    board.fault = (r) => (r[0] === 0x16 ? "refuse" : undefined);
    const t = new WebOmnisTransport({ hid: board.hid }, options);
    expect(await t.connect()).toBe(true);
    await t.write(change((d) => (d.layers[0][5].tap = "Q")));
    expect(t.live()).toEqual(still);
  });
  it("is the same for the virtual keyboard, which can be wireless too", async () => {
    const t = new MockOmnisTransport();
    const list = heard(t);
    t.simulatePress({ layer: 1, down: [34] });
    t.simulatePress({ layer: 1, down: [34] });
    await t.disconnect();
    expect(list).toEqual([{ layer: 1, down: [34] }, still]);
    t.simulateWay("BLE");
    await t.disconnect();
    await t.connect();
    expect(t.snapshot().device.link).toBe("BLE");
    await t.write(change((d) => (d.layers[0][0].tap = "Kana")));
    expect(updateBlock(t.snapshot().device, t.snapshot().update)).toBe("no-usb");
  });
});
