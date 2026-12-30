// A keyboard to test against: RMK 0.9.0's Vial service with its habits
// (src/host/via), the Omnis reports, and embassy-usb's DFU states. Used by
// the tests and by the browser check; the product never loads it.
import { blocks, CHUNK, encodeBlocks, infoBytes, READ, REFUSED, services, u32, type Info } from "./custom";
import type { UsbApi, UsbPort } from "./dfu";
import { COLS, LAYERS, OMNIS, ROWS, VIAL, type HidApi, type HidFilter, type HidPort } from "./hid";
import { defaults, limits, type Settings } from "./settings";
import { crc32 } from "./transport";
import { compile, matrix } from "./vial";

type Reply = Uint8Array | null;
const u16le = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8);
const put16 = (d: Uint8Array, at: number, n: number) => d.set([n & 255, n >> 8], at);
const table = (rows: number) => Array.from({ length: rows }, () => [0, 0, 0, 0, 0]);

export class FakeKeyboard {
  keymap = Array.from({ length: LAYERS }, () => Array.from({ length: ROWS }, () => Array<number>(COLS).fill(0)));
  morse = table(limits.multi);
  combos = table(limits.combos);
  macros = new Uint8Array(limits.macroBytes);
  behavior = new Map<number, number>();
  records = new Map<number, Uint8Array>();
  info: Info = {
    protocol: 1, layers: LAYERS, rows: ROWS, cols: COLS, version: "0.9.0", slot: "A", right: true,
    millivolts: [1290, 1240], optical: 1, profile: 0, profiles: [2, 1, 0],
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
  // The firmware on its way to each hand
  coming = [0, 1].map(() => ({ size: 0, crc: 0, bytes: [] as number[] }));
  rightStarted = false;
  nextVersion = "0.9.1";
  dfu = { state: 2, status: 0, block: 0, stallAt: -1 };
  private events: Record<"connect" | "disconnect", Set<(e: { device: HidPort }) => void>> = { connect: new Set(), disconnect: new Set() };
  private ports = [this.port(VIAL, (r) => this.vial(r)), this.port(OMNIS, (r) => this.side(r))];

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

  private port(collection: HidFilter, answer: (r: Uint8Array) => Reply): HidPort {
    const listeners = new Set<(e: { data: DataView }) => void>();
    const board = this;
    return {
      productName: "Omnis 40", vendorId: 0x1209, productId: 0x4f4d, opened: false, collections: [{ ...collection }],
      async open() {
        if (!board.plugged) throw Error("gone");
        Object.assign(this, { opened: true });
      },
      async close() {
        Object.assign(this, { opened: false });
      },
      async sendReport(_, data) {
        if (!board.plugged || !this.opened) throw Error("gone");
        const report = data.slice();
        board.log.push(report);
        if (collection === OMNIS) board.sideLog.push(report);
        const fault = board.fault?.(report);
        if (fault === "lost") return;
        let reply = answer(report.slice());
        if (fault === "wrong" && reply) reply = reply.map((v, i) => (i >= 3 ? v ^ 1 : v));
        if (fault === "refuse") reply = report.slice().fill(REFUSED, 0, 1);
        if (!reply || fault === "drop") return;
        const out = reply;
        setTimeout(() => board.plugged && listeners.forEach((cb) => cb({ data: new DataView(out.buffer) })), fault === "late" ? 250 : board.delayMs);
      },
      addEventListener: (_, cb) => void listeners.add(cb),
      removeEventListener: (_, cb) => void listeners.delete(cb),
    };
  }
  hid: HidApi = {
    getDevices: async () => (this.permitted && this.plugged ? this.ports : []),
    requestDevice: async () => {
      if (this.chooser === "cancel") return [];
      if (this.chooser === "stranger") return [{ ...this.ports[0], productName: "Another 60" }];
      this.permitted = true;
      return this.ports;
    },
    addEventListener: (type, cb) => void this.events[type].add(cb),
  };
  unplug() {
    this.plugged = false;
    for (const device of this.ports) {
      Object.assign(device, { opened: false });
      this.events.disconnect.forEach((cb) => cb({ device }));
    }
  }
  plug() {
    this.plugged = true;
    this.ports = this.ports.map((p) => ({ ...p, opened: false }));
    for (const device of this.ports) this.events.connect.forEach((cb) => cb({ device }));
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
  private side(r: Uint8Array): Reply {
    const [id, at, len] = r;
    const refuse = () => r.fill(REFUSED, 0, 1);
    if (len > CHUNK) return refuse();
    if (id & READ) {
      const all = id === (services.info | READ) ? infoBytes(this.info) : id === (services.stores | READ) ? this.stored() : this.records.get(id & ~READ);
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
