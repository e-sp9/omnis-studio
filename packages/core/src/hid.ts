import {
  blocks, CHUNK, decodeBlocks, decodeInfo, decodeStores, encodeBlocks, fromReports, INFO, INFO_BEFORE, PRESSED, READ, REFUSED, REPORT, services, STORES, toReports,
  type BlockName, type Info,
} from "./custom";
import { defaults, limits, sameKeys, type Combo, type Settings } from "./settings";
import { compile, decompile, macroParts, matrix, setting, type Compiled } from "./vial";

// The parts of WebHID used here, so that a test can stand in for them, and so
// can Web Bluetooth (see bluetooth.ts)
type Report = { reportId?: number };
type Arrived = { data: DataView; reportId?: number };
export interface HidPort {
  readonly productName: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly opened: boolean;
  readonly collections: readonly { usagePage?: number; usage?: number; outputReports?: readonly Report[] }[];
  // The device it is an interface of, where that is known: two of the same one
  // belong together. WebHID does not say.
  readonly of?: object;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
  addEventListener(type: "inputreport", cb: (e: Arrived) => void): void;
  removeEventListener(type: "inputreport", cb: (e: Arrived) => void): void;
}
export interface HidApi {
  getDevices(): Promise<HidPort[]>;
  requestDevice(options: { filters: HidFilter[] }): Promise<HidPort[]>;
  addEventListener(type: "connect" | "disconnect", cb: (e: { device: HidPort }) => void): void;
}
export type HidFilter = { usagePage: number; usage: number };
// RMK's Vial interface (rmk 0.9.0 src/hid.rs), and the one Omnis adds
export const VIAL: HidFilter = { usagePage: 0xff60, usage: 0x61 };
export const OMNIS: HidFilter = { usagePage: 0xff61, usage: 0x61 };
const collection = (port: HidPort, f: HidFilter) => port.collections.find((c) => c.usagePage === f.usagePage && c.usage === f.usage);
export const speaks = (port: HidPort, f: HidFilter) => !!collection(port, f);

export const GONE = "キーボードとの接続が切れました。";
const SILENT = "キーボードから応答がありませんでした（時間切れ）。";
const DIFFERENT = "書き込んだ内容を読み戻したところ、一致しませんでした。もう一度反映してください。";
// The keyboard said no, which is not the same as saying nothing
class Refused extends Error {}
const REFUSAL = "キーボードがこの設定を受け付けませんでした。";
const UNREADABLE = "キーボードの設定に、Studio で読み取れない値がありました。ファームウェアのバージョンが Studio に合っているか確かめてください。";

// A question whose answer cannot be taken for any other: what to ask the nth
// time, and whether a reply answers it
export type Marker = (n: number) => { ask: number[]; answers: (reply: Uint8Array) => boolean };
// Vial's version request returns the bytes it does not use, so a number in
// them comes back
export const vialMarker: Marker = (n) => {
  const mark = [n & 255, 0x4f, 0x6d, 0x6e];
  return { ask: [0x01, 0, 0, ...mark], answers: (r) => r[0] === 0x01 && equal(r.subarray(3, 7), mark) };
};
// The Omnis reports return only which bytes of a block they carry. One byte
// of the keyboard's state is asked for, at another place every time, one that
// older firmware has as well; nothing else reads a single byte of it, and
// reading changes nothing.
export const sideMarker: Marker = (n) => {
  const ask = [services.info | READ, n % INFO_BEFORE, 1];
  return { ask, answers: (r) => equal(r.subarray(0, 3), ask) };
};

// One interface: one report out, one report back, never two at a time. Over
// the cable each interface is a device with unnumbered reports. Over Bluetooth
// both are in one device, told apart by the number of their reports.
export class Talk {
  private take: ((reply: Uint8Array | Error) => void) | null = null;
  private late = false;
  private gone = false;
  private marks = 0;
  private number: number;
  private onReport = (e: Arrived) => {
    if ((e.reportId ?? 0) !== this.number || e.data.byteLength < REPORT) return;
    const report = new Uint8Array(e.data.buffer, e.data.byteOffset, REPORT).slice();
    if (this.told && report[0] === PRESSED) this.told(report);
    else this.take?.(report);
  };
  // `told`: takes what the keyboard says without being asked
  constructor(
    readonly port: HidPort,
    channel: HidFilter,
    private marker: Marker,
    private timeoutMs = 1000,
    private told?: (report: Uint8Array) => void,
  ) {
    this.number = collection(port, channel)?.outputReports?.[0]?.reportId ?? 0;
  }
  async open() {
    if (this.gone) throw Error(GONE);
    if (!this.port.opened) await this.port.open();
    // Let go of while it was being opened
    if (this.gone) {
      await this.close();
      throw Error(GONE);
    }
    this.port.addEventListener("inputreport", this.onReport);
  }
  // The keyboard went away, or is let go. Whoever waits is told.
  close() {
    this.gone = true;
    this.port.removeEventListener("inputreport", this.onReport);
    this.take?.(Error(GONE));
    return this.port.opened ? this.port.close().catch(() => {}) : Promise.resolve();
  }
  private exchange(bytes: readonly number[] | Uint8Array, mine: (reply: Uint8Array) => boolean) {
    if (this.gone) return Promise.reject(Error(GONE));
    const report = new Uint8Array(REPORT);
    report.set(bytes);
    return new Promise<Uint8Array>((resolve, reject) => {
      // A report can fail long after it was given up on. Whoever waits by then
      // waits for something else, so each question only ever ends itself.
      const take = (reply: Uint8Array | Error) => {
        if (reply instanceof Error || mine(reply)) end(reply);
      };
      const end = (reply: Uint8Array | Error) => {
        if (this.take !== take) return;
        clearTimeout(timer);
        this.take = null;
        if (reply instanceof Error) reject(reply);
        else resolve(reply);
      };
      const timer = setTimeout(() => {
        this.late = true;
        end(Error(SILENT));
      }, this.timeoutMs);
      this.take = take;
      this.port.sendReport(this.number, report).catch(() => end(Error(GONE)));
    });
  }
  // An answer that came too late must not be taken for the next one, and not
  // every answer says what it answers. After a silence a question of its own
  // is asked first: answers come in order, so once its answer is there,
  // nothing older can follow.
  // `sure`: the last thing before the report goes out, with nothing to wait for
  // in between. When it throws, the report is not sent.
  async ask(bytes: readonly number[] | Uint8Array, mine: (reply: Uint8Array) => boolean = () => true, sure?: () => Promise<void>) {
    if (this.late) {
      const { ask, answers } = this.marker(++this.marks);
      await this.exchange(ask, answers);
      this.late = false;
    }
    if (sure) await sure();
    return this.exchange(bytes, mine);
  }
}

const u16 = (n: number) => [n & 255, n >> 8];
const words = (d: Uint8Array, at: number, count: number, little = true) => {
  const v = new DataView(d.buffer, d.byteOffset);
  return Array.from({ length: count }, (_, i) => v.getUint16(at + 2 * i, little));
};
const equal = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((v, i) => v === b[i]);
const same = (want: ArrayLike<number>, got: ArrayLike<number>) => {
  if (!equal(want, got)) throw Error(DIFFERENT);
};

export const LAYERS = 4;
export const ROWS = 4;
export const COLS = 12;

// What the keyboard keeps, as the messages of RMK 0.9.0's Vial service and
// the custom reports. Every write is read back before it counts as done.
export class Keyboard {
  // `sure`: asked before every report that changes something. Nothing is sent
  // when it throws.
  constructor(
    private vial: Talk,
    private side: Talk,
    private sure: () => Promise<void> = async () => {},
  ) {}
  // A write of settings has begun to go out, and did not end well since
  sent = false;
  private tell(talk: Talk, bytes: Parameters<Talk["ask"]>[0], mine?: Parameters<Talk["ask"]>[1]) {
    return talk.ask(bytes, mine, async () => {
      await this.sure();
      this.sent = true;
    });
  }

  // Keys go one at a time (0x05). The bulk message 0x13 of RMK 0.9.0 reads
  // past the report for more than 14 keys and may drop what it should store.
  private async setKey(layer: number, id: number, code: number) {
    const [row, col] = matrix[id];
    const place = [layer, row, col];
    await this.tell(this.vial, [0x05, ...place, code >> 8, code & 255]);
    same([code], words(await this.vial.ask([0x04, ...place]), 4, 1, false));
  }
  private async keymap() {
    const size = LAYERS * ROWS * COLS * 2;
    const all = new Uint8Array(size);
    for (let at = 0; at < size; at += 28) {
      const n = Math.min(28, size - at);
      all.set((await this.vial.ask([0x12, at >> 8, at & 255, n])).subarray(4, 4 + n), at);
    }
    const codes = words(all, 0, size / 2, false);
    return Array.from({ length: LAYERS }, (_, l) => matrix.map(([row, col]) => codes[(l * ROWS + row) * COLS + col]));
  }
  // Tap dance (RMK's Morse) and combos: five little-endian words each
  private entry = async (op: 0x01 | 0x03, i: number) => words(await this.vial.ask([0xfe, 0x0d, op, i]), 1, 5);
  private async setEntry(op: 0x01 | 0x03, i: number, entry: number[]) {
    await this.tell(this.vial, [0xfe, 0x0d, op + 1, i, ...entry.flatMap(u16)]);
    same(entry, await this.entry(op, i));
  }
  private async macros(size: number = limits.macroBytes) {
    const all = new Uint8Array(size);
    for (let at = 0; at < size; at += 28) {
      const n = Math.min(28, size - at);
      all.set((await this.vial.ask([0x0e, at >> 8, at & 255, n])).subarray(4, 4 + n), at);
    }
    return all;
  }
  private async setMacros(bytes: Uint8Array) {
    // The first piece clears the whole buffer, so what follows the last one
    // that arrived is zero: the end of a macro
    const all = bytes.length ? bytes : new Uint8Array(1);
    let at = 0;
    for (const part of macroParts(all, 28)) {
      const reply = await this.tell(this.vial, [0x0f, at >> 8, at & 255, part.length, ...part]);
      if (reply[0] === REFUSED) throw new Refused(REFUSAL);
      at += part.length;
    }
    same(all, await this.macros(all.length));
  }
  private async behavior(id: number) {
    const reply = await this.vial.ask([0xfe, 0x0a, ...u16(id)]);
    // On and off come as one byte, everything else as two
    return id === 0x16 || id === 0x17 || id === 0x1a ? reply[1] : words(reply, 1, 1)[0];
  }

  private async record(id: number, size: number) {
    const reports: Uint8Array[] = [];
    for (let at = 0; at < size; at += CHUNK) {
      const head = [id | READ, at, Math.min(CHUNK, size - at)];
      const reply = await this.side.ask(head, (r) => r[0] === REFUSED || equal(r.subarray(0, 3), head));
      if (reply[0] === REFUSED) throw new Refused(REFUSAL);
      reports.push(reply);
    }
    return fromReports(reports);
  }
  async order(id: number, data: readonly number[] | Uint8Array) {
    const report = [id, 0, data.length, ...data];
    const reply = await this.side.ask(report, (r) => r[0] === REFUSED || equal(r.subarray(0, 3), report.slice(0, 3)), this.sure);
    if (reply[0] === REFUSED) throw new Refused(REFUSAL);
  }
  private async setBlock(name: BlockName, data: Uint8Array) {
    for (const report of toReports(name, data)) {
      const reply = await this.tell(this.side, report, (r) => r[0] === REFUSED || equal(r.subarray(0, 3), report.subarray(0, 3)));
      if (reply[0] === REFUSED) throw new Refused(REFUSAL);
    }
    same(data, await this.record(blocks[name], data.length));
  }
  // Firmware from before the number of the keyboard refuses to read past the end
  // of its state. It is asked for what it has, from then on, too.
  private size: typeof INFO | typeof INFO_BEFORE | null = null;
  async info(): Promise<Info> {
    const first = await this.record(services.info, this.size ?? INFO).catch((e: unknown) => {
      if (this.size !== null || !(e instanceof Refused)) throw e;
      return null;
    });
    const bytes = first ?? (await this.record(services.info, INFO_BEFORE));
    this.size ??= first ? INFO : INFO_BEFORE;
    return decodeInfo(bytes);
  }
  stores = async () => decodeStores(await this.record(services.stores, STORES));
  // Asks to be told what is pressed. Firmware that does not know this refuses.
  async watch() {
    const report = [services.watch, 0, 1, 1];
    return (await this.side.ask(report, (r) => r[0] === REFUSED || equal(r.subarray(0, 3), report.slice(0, 3))))[0] !== REFUSED;
  }

  // Whether RMK's Vial service is there, and in the version these messages are for
  async greets() {
    const [via] = words(await this.vial.ask([0x01]), 1, 1, false);
    const [vial] = words(await this.vial.ask([0xfe, 0x00]), 0, 1);
    return via === 9 && vial === 6;
  }

  // `cut`: a write was cut off, so RMK's settings are read as well. The ones
  // behind the guard can be half changed while its own record is not.
  async load(hint?: Settings, cut = false): Promise<Held> {
    const keymap = await this.keymap();
    const morse: number[][] = [];
    for (let i = 0; i < limits.multi; i++) morse.push(await this.entry(0x01, i));
    const combos: number[][] = [];
    for (let i = 0; i < limits.combos; i++) combos.push(await this.entry(0x03, i));
    const macros = await this.macros();
    const [comboMs, holdMs] = [await this.behavior(setting.combo), await this.behavior(setting.hold)];
    const records = {} as Record<BlockName, Uint8Array>;
    for (const [name, data] of Object.entries(encodeBlocks(defaults())) as [BlockName, Uint8Array][])
      records[name] = await this.record(blocks[name], data.length);
    let settings: Settings;
    try {
      settings = decompile({ keymap, morse, combos, macros, comboMs, holdMs }, decodeBlocks(records), hint);
    } catch {
      throw Error(UNREADABLE);
    }
    // A combo said twice reads as one. The other goes with the next write.
    const layers = decodeBlocks(records).comboLayers;
    const twice = combos.map((entry, i) => {
      const at = keymap[layers[i] ?? -1];
      const ids = entry.slice(0, 4).flatMap((code) => (code && at ? [at.indexOf(code)] : []));
      return settings.combos[i] === null && settings.combos.some((c) => c && sameKeys(c, { layer: layers[i]!, keys: ids })) ? entry : null;
    });
    const behavior: Compiled["behavior"] = [];
    if (cut) for (const [id] of compile(settings).behavior) behavior.push([id, await this.behavior(id)]);
    const print = JSON.stringify([keymap, morse, combos, [...macros], comboMs, holdMs, behavior, Object.entries(records).map(([name, d]) => [name, ...d])]);
    return { settings, morse, keymap, twice, print, ...(cut && { behavior }) };
  }

  // Sends what differs, in an order that never leaves a key pointing at
  // something that is not there yet. The keyboard knows the keys of a combo
  // by their keycodes: one whose keys change is taken out first and put back
  // last, so that no other keys set it off, however far this gets.
  async save(from: Held, settings: Settings): Promise<Held> {
    const next = compile(settings, from.morse);
    if (next.problems.length) throw Error(next.problems[0]);
    const now = compile(from.settings, from.morse);
    // The Morse slots its keys really have: after a write that was cut off
    // they cannot be told from the entries
    const { keymap } = from;
    if (keymap) {
      now.keymap = now.keymap.map((row, layer) => row.map((code, id) => (code >> 8 === 0x57 ? keymap[layer][id] : code)));
      now.combos = now.combos.map((entry, i) => entry.map((code, n) => {
        const c = from.settings.combos[i];
        return c && n < c.keys.length ? now.keymap[c.layer][c.keys[n]] : code;
      }));
    }
    if (!equal(now.macros, next.macros)) await this.setMacros(next.macros);
    const morse = [...from.morse];
    for (const [i, entry] of next.morse.entries())
      if (!equal(entry, from.morse[i] ?? [])) {
        await this.setEntry(0x01, i, entry);
        morse[i] = entry;
      }
    now.combos = now.combos.map((entry, i) => from.twice?.[i] ?? entry);
    const changes = ({ layer, keys }: Combo) => keys.some((id) => next.keymap[layer][id] !== now.keymap[layer][id]);
    const combos = [...now.combos];
    for (const [i, c] of from.settings.combos.entries())
      if (c && changes(c)) await this.setEntry(0x03, i, (combos[i] = [0, 0, 0, 0, 0]));
    for (const [layer, row] of next.keymap.entries())
      for (const [id, code] of row.entries()) if (code !== now.keymap[layer][id]) await this.setKey(layer, id, code);
    for (const [i, entry] of next.combos.entries()) if (!equal(entry, combos[i])) await this.setEntry(0x03, i, entry);
    await this.setBehavior(from.behavior ?? now.behavior, next.behavior);
    const [before, after] = [encodeBlocks(from.settings), encodeBlocks(settings)];
    for (const name of Object.keys(after) as BlockName[]) if (!equal(before[name], after[name])) await this.setBlock(name, after[name]);
    this.sent = false;
    return { settings, morse };
  }
  private async setBehavior(now: Compiled["behavior"], next: Compiled["behavior"]) {
    const changed = next.filter(([, v], i) => v !== now[i][1]);
    for (const [id, v] of changed) await this.tell(this.vial, [0xfe, 0x0b, ...u16(id), ...u16(v)]);
    // One can change another, so they are compared once all are written
    for (const [id, v] of changed) same([v], [await this.behavior(id)]);
  }
}
// The settings a keyboard holds, and its Morse entries slot by slot. Straight
// from reading it, also the keycodes and RMK's settings as they are there, and
// the combos it has a second time. `print`: all that was read, to the last byte,
// also what Studio has no word for.
export type Held = { settings: Settings; morse: number[][]; twice?: (number[] | null)[]; print?: string } & Partial<Pick<Compiled, "keymap" | "behavior">>;
