import { chemistries } from "./battery";
import { keys } from "./layout";
import { dialActions, guards, layers, modes, sleepChoices, swapMods, limits, type Settings } from "./settings";
import { keycode, type Beside } from "./vial";

// What RMK 0.9.0 has no Vial message for. Each block is one record of the
// proposed HID interface and one item in the settings Flash; the length of a
// block is what it costs there besides the 8-byte item header.
export const blocks = {
  mode: 0x01,
  pointer: 0x02,
  dial: 0x03,
  drum: 0x04,
  scroll: 0x05,
  power: 0x06,
  swaps: 0x07,
  comboLayers: 0x08,
  guard: 0x09,
} as const;
export type BlockName = keyof typeof blocks;
export const REPORT = 32;
// Report: block id, offset, length, then data. The keyboard answers with the
// same three bytes, or with 0xFF first when it refuses. With the top bit of
// the id set the report asks for data, which comes in the answer.
export const CHUNK = REPORT - 3;
export const READ = 0x80;
export const REFUSED = 0xff;
// Records that are not settings: what the keyboard says about itself, an
// order for a Bluetooth destination, and firmware on its way: what a hand is
// about to receive (hand, size, CRC32), bytes for the right hand (offset,
// data), what both hands have received, "start the right hand from it", and
// "tell me what is pressed" (1, or 0 to stop)
export const services = { info: 0x10, profile: 0x11, begin: 0x12, data: 0x13, stores: 0x14, start: 0x15, watch: 0x16 } as const;
// Sent without a question, after `watch`: the layer in effect and the keys
// that are down, whenever either changes. No answer starts with this number,
// so it can come between a question and its answer. It is the whole state and
// not a change of it, so one that is lost is made good by the next.
export const PRESSED = 0x20;
export const profileOrders = { selectProfile: 1, pairProfile: 2, clearProfile: 3 } as const;

const flags = (...on: boolean[]) => on.reduce((n, v, i) => n | (Number(v) << i), 0);
const u16 = (n: number) => [n & 255, (n >> 8) & 255];

export function encodeBlocks(s: Settings): Record<BlockName, Uint8Array> {
  const p = s.pointer;
  const list: Record<BlockName, number[]> = {
    mode: [modes.indexOf(s.mode), Number(s.tri)],
    pointer: [...u16(p.cos), ...u16(p.sin), ...u16(p.gain), ...u16(p.autoClickMs), flags(p.swap, p.invert_x, p.invert_y)],
    dial: [s.dial.normal, s.dial.shift, s.dial.nav].map((d) => dialActions.indexOf(d)),
    drum: [flags(s.drum.reverse, s.drum.inertia), s.drum.flickMs, ...u16(s.drum.glideMs)],
    scroll: [flags(s.scroll.invert_x, s.scroll.invert_y), ...u16(s.scroll.step)],
    power: [chemistries.indexOf(s.power.battery), s.power.sleepMin],
    // RMK's fork: trigger, the result while the modifier is held, modifier
    swaps: s.swaps.flatMap((w) =>
      w ? [...u16(keycode(w.key, s.mode)), ...u16(keycode(w.out, s.mode)), swapMods.indexOf(w.mod) + 1] : Array(5).fill(0),
    ),
    // Vial's combo message has no layer
    comboLayers: s.combos.map((c) => (c ? c.layer : 255)),
    guard: [guards.indexOf(s.feel.guard)],
  };
  return Object.fromEntries(Object.entries(list).map(([k, v]) => [k, Uint8Array.from(v)])) as Record<BlockName, Uint8Array>;
}

export function decodeBlocks(b: Record<BlockName, Uint8Array>): Beside {
  const at = (d: Uint8Array, i: number) => new DataView(d.buffer, d.byteOffset).getUint16(i, true);
  const signed = (d: Uint8Array, i: number) => new DataView(d.buffer, d.byteOffset).getInt16(i, true);
  const p = b.pointer;
  const [normal, shift, nav] = [...b.dial].map((i) => dialActions[i]);
  return {
    mode: modes[b.mode[0]],
    tri: b.mode[1] === 1,
    pointer: {
      cos: signed(p, 0),
      sin: signed(p, 2),
      gain: at(p, 4),
      autoClickMs: at(p, 6),
      swap: !!(p[8] & 1),
      invert_x: !!(p[8] & 2),
      invert_y: !!(p[8] & 4),
    },
    dial: { normal, shift, nav },
    drum: { reverse: !!(b.drum[0] & 1), inertia: !!(b.drum[0] & 2), flickMs: b.drum[1], glideMs: at(b.drum, 2) },
    scroll: { step: at(b.scroll, 1), invert_x: !!(b.scroll[0] & 1), invert_y: !!(b.scroll[0] & 2) },
    power: { battery: chemistries[b.power[0]], sleepMin: sleepChoices.find((m) => m === b.power[1])! },
    swaps: Array.from({ length: limits.swaps }, (_, i) => {
      const d = b.swaps.slice(i * 5, i * 5 + 5);
      return d[4] ? { key: at(d, 0), out: at(d, 2), mod: swapMods[d[4] - 1] } : null;
    }),
    comboLayers: [...b.comboLayers].map((l) => (l === 255 ? null : l)),
    guard: guards[b.guard[0]],
  };
}

// The reports a write sends, and putting them back together
export function toReports(name: BlockName, data: Uint8Array): Uint8Array[] {
  return Array.from({ length: Math.ceil(data.length / CHUNK) }, (_, i) => {
    const part = data.slice(i * CHUNK, (i + 1) * CHUNK);
    const report = new Uint8Array(REPORT);
    report.set([blocks[name], i * CHUNK, part.length]);
    report.set(part, 3);
    return report;
  });
}
export function fromReports(reports: Uint8Array[]): Uint8Array {
  const last = reports.at(-1);
  const out = new Uint8Array(last ? last[1] + last[2] : 0);
  for (const r of reports) out.set(r.subarray(3, 3 + r[2]), r[1]);
  return out;
}

// What is pressed on the keyboard right now
export type Live = { layer: number; down: readonly number[] };
export const still: Live = { layer: 0, down: [] };
const BITS = Math.ceil(keys.length / 8);
export function liveReport({ layer, down }: Live): Uint8Array {
  const report = new Uint8Array(REPORT);
  report.set([PRESSED, 0, 1 + BITS, layer]);
  for (const id of down) report[4 + (id >> 3)] |= 1 << (id & 7);
  return report;
}
export const decodeLive = (r: Uint8Array): Live => ({
  layer: Math.min(r[3], layers.length - 1),
  down: keys.flatMap(({ id }) => (r[4 + (id >> 3)] & (1 << (id & 7)) ? [id] : [])),
});

// All of its state, and what there was of it before firmware had a number of its
// keyboard to give (`id`)
export const INFO = 26;
export const INFO_BEFORE = 18;
export const PROTOCOL = 1;
export type Info = {
  protocol: number;
  layers: number;
  rows: number;
  cols: number;
  version: string;
  slot: "A" | "B";
  // The left hand hears the right one
  right: boolean;
  // This question came over Bluetooth, not over the cable
  wireless: boolean;
  millivolts: [left: number, right: number];
  // Index into `optical`
  optical: number;
  profile: number;
  // For each destination: 0 empty, 1 paired, 2 connected, 3 pairing
  profiles: number[];
  // Which keyboard this is, as 16 hex digits: the start of a SHA-256 over the
  // number of its chip, so it stays the same and says nothing about the chip.
  // Null for firmware that leaves these bytes at zero.
  id: string | null;
};
// Whether two of those numbers are of one keyboard. Null when one of them is
// missing: then only what the keyboards hold can tell.
export const sameBoard = (a: string | null, b: string | null) => (a && b ? a === b : null);
const hex = (d: Uint8Array) => (d.some(Boolean) ? [...d].map((b) => b.toString(16).padStart(2, "0")).join("") : null);
const unhex = (id: string | null) => Array.from({ length: INFO - INFO_BEFORE }, (_, i) => (id ? parseInt(id.slice(2 * i, 2 * i + 2), 16) : 0));
export function decodeInfo(bytes: Uint8Array): Info {
  // What older firmware does not say is zero
  const d = new Uint8Array(INFO);
  d.set(bytes);
  const v = new DataView(d.buffer, d.byteOffset);
  return {
    protocol: d[0],
    layers: d[1],
    rows: d[2],
    cols: d[3],
    version: `${d[4]}.${d[5]}.${d[6]}`,
    slot: d[7] ? "B" : "A",
    right: !!(d[8] & 1),
    wireless: !!(d[8] & 2),
    millivolts: [v.getUint16(9, true), v.getUint16(11, true)],
    optical: d[13],
    profile: d[14],
    profiles: [...d.subarray(15, INFO_BEFORE)],
    id: hex(d.subarray(INFO_BEFORE)),
  };
}
// How many bytes of an update each hand has stored, and their CRC32
export const STORES = 16;
export function decodeStores(d: Uint8Array) {
  const v = new DataView(d.buffer, d.byteOffset);
  const [leftSize, leftCrc, rightSize, rightCrc] = [0, 4, 8, 12].map((at) => v.getUint32(at, true));
  return { left: { size: leftSize, crc: leftCrc }, right: { size: rightSize, crc: rightCrc } };
}

export const infoBytes = (i: Info) =>
  Uint8Array.from([
    i.protocol, i.layers, i.rows, i.cols, ...i.version.split(".").map(Number), Number(i.slot === "B"), flags(i.right, i.wireless),
    ...i.millivolts.flatMap(u16), i.optical, i.profile, ...i.profiles, ...unhex(i.id),
  ]);
export const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];

// Flash used by one sequential-storage item: an 8-byte header, a 1-byte
// key and the data, rounded up to the 4-byte word of the nRF52840
export const flashItem = (bytes: number) => 8 + Math.ceil((1 + bytes) / 4) * 4;
