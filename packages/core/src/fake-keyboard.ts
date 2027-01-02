// A keyboard to test against: RMK 0.9.0's Vial service with its habits
// (src/host/via), the Omnis reports, and embassy-usb's DFU states. It can be
// reached over the cable, and over Bluetooth in both ways a browser has. Used
// by the tests and by the browser check; the product never loads it.
import { TUNNEL, type BluetoothApi, type GattCharacteristic, type GattDevice } from "./bluetooth";
import { blocks, CHUNK, encodeBlocks, INFO, infoBytes, liveReport, READ, REFUSED, services, u32, type Info } from "./custom";
import type { UsbApi, UsbPort } from "./dfu";
import { COLS, LAYERS, OMNIS, ROWS, VIAL, type HidApi, type HidFilter, type HidPort } from "./hid";
import { defaults, limits, type Settings } from "./settings";
import { crc32 } from "./transport";
import { compile, matrix } from "./vial";

type Reply = Uint8Array | null;
type Way = "cable" | "air";
type Send = (report: Uint8Array) => void;
const u16le = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8);
const put16 = (d: Uint8Array, at: number, n: number) => d.set([n & 255, n >> 8], at);
const table = (rows: number) => Array.from({ length: rows }, () => [0, 0, 0, 0, 0]);

// The number it says it has, unless a test gives it another one, or none (null),
// as older firmware
export const BOARD = "a1b2c3d4e5f60718";

export class FakeKeyboard {
  keymap = Array.from({ length: LAYERS }, () => Array.from({ length: ROWS }, () => Array<number>(COLS).fill(0)));
  morse = table(limits.multi);
  combos = table(limits.combos);
  macros = new Uint8Array(limits.macroBytes);
  behavior = new Map<number, number>();
  records = new Map<number, Uint8Array>();
  info: Info = {
    protocol: 1, layers: LAYERS, rows: ROWS, cols: COLS, version: "0.9.0", slot: "A", right: true, wireless: false,
    millivolts: [1290, 1240], optical: 1, profile: 0, profiles: [2, 1, 0], id: BOARD,
  };
  // Every report that arrived, those of the Omnis interface alone, and what
  // to do to the next answers
  log: Uint8Array[] = [];
  sideLog: Uint8Array[] = [];
  // ("drop": the answer is lost; "lost": the report itself never arrives)
  fault: ((report: Uint8Array) => "drop" | "lost" | "late" | "wrong" | "refuse" | undefined) | null = null;
  delayMs = 0;
  // What the browser's list returns: this keyboard, nothing, or another one
  chooser: "omnis" | "cancel" | "stranger" = "omnis";
  permitted = false;
  plugged = true;
  // The computer is connected to it over Bluetooth
  paired = false;
  // The system keeps what it has over Bluetooth from WebHID
  hidden = false;
  // An attempt to reach it over GATT while it is away fails at once, or waits
  // for it as browsers do ("deaf": also after it was called off)
  patience: "none" | "waits" | "deaf" = "none";
  // How many attempts there were, and how often an interface of it was opened
  tries = 0;
  opens = 0;
  // How much of its state it has: 18 bytes in firmware from before the number,
  // which refuses to read past them
  infoSize = INFO;
  // The next write over GATT hangs for this long, and then fails
  stallMs = 0;
  // What one Bluetooth packet holds, with three bytes in front
  mtu = 247;
  // The keys that are down, and who asked to be told
  down = new Set<number>();
  private told = new Map<Send, Way>();
  // The firmware on its way to each hand
  coming = [0, 1].map(() => ({ size: 0, crc: 0, bytes: [] as number[] }));
  rightStarted = false;
  nextVersion = "0.9.1";
  dfu = { state: 2, status: 0, block: 0, stallAt: -1 };
  private events: Record<"connect" | "disconnect", Set<(e: { device: HidPort }) => void>> = { connect: new Set(), disconnect: new Set() };
  private ports = [this.port("cable", [VIAL]), this.port("cable", [OMNIS])];
  // One HID service with both collections, their reports numbered
  private airPorts = [this.port("air", [VIAL, OMNIS])];

  constructor(settings: Settings = defaults()) {
    this.load(settings);
  }
  load(settings: Settings) {
    const c = compile(settings);
    c.keymap.forEach((row, l) => row.forEach((code, id) => (this.keymap[l][matrix[id][0]][matrix[id][1]] = code)));
    this.morse = table(limits.multi).map((e, i) => c.morse[i] ?? e);
    this.combos = c.combos.map((e) => [...e]);
    this.macros.fill(0).set(c.macros);
    this.behavior = new Map(c.behavior);
    this.records = new Map(Object.entries(encodeBlocks(settings)).map(([name, d]) => [blocks[name as keyof typeof blocks], d]));
  }

  private there = (way: Way) => (way === "cable" ? this.plugged : this.paired);
  // One report in, and what comes back for it
  private take(way: Way, channel: HidFilter, data: Uint8Array, send: Send) {
    const report = data.slice();
    this.log.push(report);
    if (channel === OMNIS) this.sideLog.push(report);
    const fault = this.fault?.(report);
    if (fault === "lost") return;
    let reply = channel === VIAL ? this.vial(report.slice()) : this.side(report.slice(), way, send);
    if (fault === "wrong" && reply) reply = reply.map((v, i) => (i >= 3 ? v ^ 1 : v));
    if (fault === "refuse") reply = report.slice().fill(REFUSED, 0, 1);
    if (!reply || fault === "drop") return;
    const out = reply;
    setTimeout(() => this.there(way) && send(out), fault === "late" ? 250 : this.delayMs);
  }
  private port(way: Way, channels: HidFilter[]): HidPort {
    const listeners = new Set<(e: { data: DataView; reportId: number }) => void>();
    const numbered = channels.length > 1;
    const sends = channels.map((_, i): Send => (out) => listeners.forEach((cb) => cb({ data: new DataView(out.slice().buffer), reportId: numbered ? i + 1 : 0 })));
    const board = this;
    return {
      productName: "Omnis 40", vendorId: 0x1209, productId: 0x4f4d, opened: false,
      collections: channels.map((c, i) => ({ ...c, outputReports: [{ reportId: numbered ? i + 1 : 0 }] })),
      async open() {
        board.opens++;
        if (!board.there(way)) throw Error("gone");
        Object.assign(this, { opened: true });
      },
      async close() {
        sends.forEach((send) => board.told.delete(send));
        Object.assign(this, { opened: false });
      },
      async sendReport(id, data) {
        const at = numbered ? id - 1 : id;
        if (!board.there(way) || !this.opened || !channels[at]) throw Error("gone");
        board.take(way, channels[at], data, sends[at]);
      },
      addEventListener: (_, cb) => void listeners.add(cb),
      removeEventListener: (_, cb) => void listeners.delete(cb),
    };
  }
  hid: HidApi = {
    getDevices: async () => (this.permitted ? [...(this.paired && !this.hidden ? this.airPorts : []), ...(this.plugged ? this.ports : [])] : []),
    requestDevice: async () => {
      if (this.chooser === "cancel") return [];
      if (this.chooser === "stranger") return [{ ...this.ports[0], productName: "Another 60" }];
      this.permitted = true;
      return this.hid.getDevices();
    },
    addEventListener: (type, cb) => void this.events[type].add(cb),
  };
  private leave(way: Way, ports: HidPort[]) {
    for (const [send, w] of this.told) if (w === way) this.told.delete(send);
    for (const device of ports) {
      Object.assign(device, { opened: false });
      this.events.disconnect.forEach((cb) => cb({ device }));
    }
  }
  private arrive(ports: HidPort[]) {
    for (const device of ports) this.events.connect.forEach((cb) => cb({ device }));
  }
  unplug() {
    this.plugged = false;
    this.leave("cable", this.ports);
  }
  plug() {
    this.plugged = true;
    this.arrive((this.ports = [this.port("cable", [VIAL]), this.port("cable", [OMNIS])]));
  }
  // Out of reach of the computer, or switched to another one, and back
  walkOff() {
    this.paired = false;
    this.leave("air", this.airPorts);
    this.gattGone();
  }
  comeBack() {
    this.paired = true;
    this.airPorts = [this.port("air", [VIAL, OMNIS])];
    if (!this.hidden) this.arrive(this.airPorts);
    this.waiting.forEach((w) => w.go());
    this.waiting.clear();
  }

  // The service for Web Bluetooth, on the same connection. The browser keeps
  // pages away from the HID service, and a second write while one is still on
  // its way is refused.
  private gattOpen = false;
  private waiting = new Set<{ go(): void; stop(e: Error): void }>();
  private gattGone = () => {};
  private gattDevice: GattDevice = this.gatt();
  private gatt(): GattDevice {
    const lost = new Set<() => void>();
    let busy = false;
    const board = this;
    const fail = (name: string, message: string) => new DOMException(message, name);
    function characteristic(channel: HidFilter): GattCharacteristic {
      const listeners = new Set<() => void>();
      let value: DataView | null = null;
      let notifying = false;
      const send: Send = (out) => {
        if (!notifying || !board.gattOpen) return;
        value = new DataView(out.slice(0, board.mtu - 3).buffer);
        listeners.forEach((cb) => cb());
      };
      return {
        get value() {
          return value;
        },
        async writeValueWithResponse(data) {
          if (busy) throw fail("NetworkError", "GATT operation already in progress.");
          if (!board.gattOpen) throw fail("NetworkError", "GATT Server is disconnected.");
          busy = true;
          const sent = data.slice();
          const { stallMs } = board;
          board.stallMs = 0;
          await new Promise((r) => setTimeout(r, stallMs));
          busy = false;
          if (stallMs) throw fail("NetworkError", "GATT operation failed for unknown reason.");
          if (!board.gattOpen) throw fail("NetworkError", "GATT Server is disconnected.");
          if (sent.length > board.mtu - 3) throw fail("NotSupportedError", "GATT operation failed.");
          board.take("air", channel, sent, send);
        },
        async startNotifications() {
          notifying = true;
        },
        addEventListener: (_, cb) => void listeners.add(cb),
        removeEventListener: (_, cb) => void listeners.delete(cb),
      };
    }
    this.gattGone = () => {
      if (!this.gattOpen) return;
      this.gattOpen = false;
      lost.forEach((cb) => cb());
    };
    return {
      name: "Omnis 40",
      gatt: {
        get connected() {
          return board.gattOpen;
        },
        async connect() {
          board.tries++;
          if (!board.paired && board.patience !== "none") await new Promise<void>((go, stop) => board.waiting.add({ go, stop }));
          if (!board.paired) throw fail("NetworkError", "Bluetooth Device is no longer in range.");
          board.gattOpen = true;
        },
        disconnect: () => {
          this.gattGone();
          if (this.patience === "deaf") return;
          this.waiting.forEach((w) => w.stop(fail("AbortError", "Connection attempt was aborted.")));
          this.waiting.clear();
        },
        async getPrimaryService(uuid) {
          if (!board.gattOpen) throw fail("NetworkError", "GATT Server is disconnected.");
          if (uuid !== TUNNEL.service) throw fail("NotFoundError", "No Services matching UUID.");
          return {
            async getCharacteristic(id) {
              if (id === TUNNEL.vial) return characteristic(VIAL);
              if (id === TUNNEL.omnis) return characteristic(OMNIS);
              throw fail("NotFoundError", "No Characteristics matching UUID.");
            },
          };
        },
      },
      addEventListener: (_, cb) => void lost.add(cb),
    };
  }
  bluetooth: BluetoothApi = {
    getDevices: async () => (this.permitted ? [this.gattDevice] : []),
    requestDevice: async ({ filters }) => {
      if (filters.some((f) => f.services.some((id) => /^0*1812(-|$)/.test(id)))) throw new DOMException("requestDevice() called with a filter containing a blocklisted UUID.", "SecurityError");
      if (this.chooser === "cancel" || !filters.some((f) => f.services.includes(TUNNEL.service))) throw new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
      this.permitted = true;
      return this.gattDevice;
    },
  };

  // Fingers on the keyboard. The layer follows from what it holds, by the
  // rules of RMK: the highest one that is open, and 04 for 02 and 03 together.
  press(...ids: number[]) {
    ids.forEach((id) => this.down.add(id));
    this.tell();
  }
  release(...ids: number[]) {
    (ids.length ? ids : [...this.down]).forEach((id) => this.down.delete(id));
    this.tell();
  }
  get layer() {
    const on = new Set<number>([0]);
    for (const id of this.down) {
      const [row, col] = matrix[id];
      const code = this.keymap[0][row][col];
      const hold = code >> 8 === 0x57 ? this.morse[code & 255][1] : code;
      if (hold >> 4 === 0x522) on.add(hold & 15);
      else if (hold >> 12 === 4) on.add((hold >> 8) & 15);
    }
    if (this.records.get(blocks.mode)![1] && on.has(1) && on.has(2)) on.add(3);
    return Math.max(...on);
  }
  private tell() {
    const report = liveReport({ layer: this.layer, down: [...this.down] });
    for (const [send, way] of [...this.told]) setTimeout(() => this.there(way) && this.told.has(send) && send(report));
  }

  // The answer is the request with some bytes replaced
  private vial(r: Uint8Array): Reply {
    const at = (r[1] << 8) | r[2];
    switch (r[0]) {
      case 0x01:
        r.set([0, 9], 1);
        return r;
      case 0x04: {
        const code = this.keymap[r[1]]?.[r[2]]?.[r[3]] ?? 0;
        r.set([code >> 8, code & 255], 4);
        return r;
      }
      case 0x05:
        this.keymap[r[1]][r[2]][r[3]] = (r[4] << 8) | r[5];
        return r;
      case 0x0e:
        r.set(this.macros.subarray(at, at + r[3]), 4);
        return r;
      case 0x0f:
        if (at === 0) this.macros.fill(0);
        this.macros.set(r.subarray(4, 4 + r[3]), at);
        return r;
      case 0x12:
        r.set(this.keymap.flat(2).flatMap((c) => [c >> 8, c & 255]).slice(at, at + r[3]), 4);
        return r;
      case 0x13:
        throw Error("RMK 0.9.0 cannot take 0x13");
      case 0xfe:
        return this.vialOnly(r);
    }
    return r.fill(REFUSED, 0, 1);
  }
  private vialOnly(r: Uint8Array): Reply {
    const id = u16le(r, 2);
    const list = r[2] < 3 ? this.morse : this.combos;
    switch (r[1]) {
      case 0x00:
        r.set([6, 0, 0, 0, 0x4f, 0x6d, 0x6e, 0x69, 0x73, 0x34, 0x30, 0]);
        return r;
      case 0x0a:
        r[0] = 0;
        if ([0x16, 0x17, 0x1a].includes(id)) r[1] = this.behavior.get(id) ?? 0;
        else put16(r, 1, this.behavior.get(id) ?? 0);
        return r;
      case 0x0b:
        // Permissive hold is not switched on over hold on other key press
        if (!(id === 0x16 && r[4] && this.behavior.get(0x17))) this.behavior.set(id, u16le(r, 4));
        return r;
      case 0x0d: {
        const slot = r[3];
        if (r[2] === 0) r.set([this.morse.length, this.combos.length]);
        else if (r[2] % 2) {
          r[0] = 0;
          list[slot].forEach((v, i) => put16(r, 1 + 2 * i, v));
        } else list[slot] = Array.from({ length: 5 }, (_, i) => u16le(r, 4 + 2 * i));
        return r;
      }
    }
    return r;
  }
  private side(r: Uint8Array, way: Way, send: Send): Reply {
    const [id, at, len] = r;
    const refuse = () => r.fill(REFUSED, 0, 1);
    if (len > CHUNK) return refuse();
    if (id & READ) {
      const all = id === (services.info | READ) ? infoBytes({ ...this.info, wireless: way === "air" }).subarray(0, this.infoSize) : id === (services.stores | READ) ? this.stored() : this.records.get(id & ~READ);
      if (!all || at + len > all.length) return refuse();
      r.set(all.subarray(at, at + len), 3);
      return r;
    }
    const data = r.subarray(3, 3 + len);
    const v = new DataView(r.buffer, 3);
    if (id === services.profile) {
      const [what, i] = data;
      const states = this.info.profiles.map((s, n) => (n === i ? s : s === 2 ? 1 : s === 3 ? 0 : s));
      states[i] = what === 1 ? 2 : what === 2 ? 3 : 0;
      this.info = { ...this.info, profile: what === 3 ? this.info.profile : i, profiles: states };
    } else if (id === services.begin) this.coming[data[0]] = { size: v.getUint32(1, true), crc: v.getUint32(5, true), bytes: [] };
    else if (id === services.data) data.subarray(4).forEach((b, i) => (this.coming[1].bytes[v.getUint32(0, true) + i] = b));
    else if (id === services.start) {
      if (crc32(Uint8Array.from(this.coming[1].bytes)) !== this.coming[1].crc) return refuse();
      this.rightStarted = true;
    } else if (id === services.watch) {
      if (data[0]) this.told.set(send, way);
      else this.told.delete(send);
    } else {
      const old = this.records.get(id);
      if (!old || at + len > old.length) return refuse();
      const next = old.slice();
      next.set(data, at);
      this.records.set(id, next);
    }
    // Only the first three bytes come back
    return r.fill(0, 3);
  }
  private stored = () => Uint8Array.from(this.coming.flatMap(({ bytes }) => [...u32(bytes.length), ...u32(crc32(Uint8Array.from(bytes)))]));

  // Restarting from the other half of the Flash, with empty settings: RMK
  // clears them when the build changes
  private async restart() {
    this.unplug();
    // Its Bluetooth registrations are among those settings
    if (this.paired) this.walkOff();
    this.info = { ...this.info, version: this.nextVersion, slot: this.info.slot === "A" ? "B" : "A", profiles: [0, 0, 0], profile: 0 };
    if (this.nextVersion !== "0.9.0") this.load(defaults());
    this.dfu = { state: 2, status: 0, block: 0, stallAt: -1 };
    await new Promise((r) => setTimeout(r, 30));
    this.plug();
  }
  private usbPort: UsbPort = {
    vendorId: 0x1209, productId: 0x4f4d, opened: false,
    configuration: { interfaces: [{ interfaceNumber: 5, alternates: [{ alternateSetting: 0, interfaceClass: 0xfe, interfaceSubclass: 1, interfaceProtocol: 2 }] }] },
    open: async () => void Object.assign(this.usbPort, { opened: true }),
    close: async () => void Object.assign(this.usbPort, { opened: false }),
    selectConfiguration: async () => {},
    claimInterface: async () => {},
    controlTransferIn: async (setup) => {
      if (setup.requestType === "standard")
        // Configuration, the DFU interface, then its functional descriptor
        return { status: "ok", data: new DataView(Uint8Array.from([9, 2, 27, 0, 1, 1, 0, 0x80, 50, 9, 4, 5, 0, 0, 0xfe, 1, 2, 0, 9, 0x21, 9, 0xc4, 9, 0, 2, 0x10, 1]).buffer) };
      if (this.dfu.state === 3) this.dfu.state = 5;
      else if (this.dfu.state === 6) {
        void this.restart();
        throw Error("gone");
      }
      return { status: "ok", data: new DataView(Uint8Array.from([this.dfu.status, 0x32, 0, 0, this.dfu.state, 0]).buffer) };
    },
    controlTransferOut: async (setup, data) => {
      const { dfu } = this;
      if (!this.plugged) throw Error("gone");
      if (setup.request === 6 || setup.request === 4) this.dfu = { ...dfu, state: 2, status: 0, block: 0 };
      if (setup.request !== 1) return { status: "ok" };
      if (setup.value !== dfu.block || dfu.block === dfu.stallAt || (data?.length && dfu.block > 0 && dfu.state !== 5)) {
        Object.assign(dfu, { state: 10, status: 0x0e });
        return { status: "stall" };
      }
      if (!data?.length) dfu.state = 6;
      else {
        this.coming[0].bytes.push(...data);
        Object.assign(dfu, { state: 3, block: dfu.block + 1 });
      }
      return { status: "ok" };
    },
  };
  usb: UsbApi = { getDevices: async () => [], requestDevice: async () => this.usbPort };
}

// Several keyboards at one computer, as one page sees them
export const desk = (...boards: FakeKeyboard[]): HidApi => ({
  getDevices: async () => (await Promise.all(boards.map((b) => b.hid.getDevices()))).flat(),
  // The list shows them all; the first one that is there is chosen
  requestDevice: async (options) => {
    for (const b of boards) {
      const found = await b.hid.requestDevice(options);
      if (found.length) return found;
    }
    return [];
  },
  addEventListener: (type, cb) => boards.forEach((b) => b.hid.addEventListener(type, cb)),
});

// The same, with what the browser knows in another order, or only a part of it:
// `pick` says which places of the plain list, one after the other
export const listed = (hid: HidApi, pick: (all: HidPort[]) => HidPort[]): HidApi => ({ ...hid, getDevices: async () => pick(await hid.getDevices()) });
// Every order of a list
export const orders = <T>(list: T[]): T[][] => (list.length < 2 ? [list] : list.flatMap((v, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [v, ...rest])));
