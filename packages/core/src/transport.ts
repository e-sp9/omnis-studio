import { battery, type Chemistry } from "./battery";
import { decodeBlocks, encodeBlocks, fromReports, still, toReports, type BlockName, type Live } from "./custom";
import { decode, defaults, encode, type Settings } from "./settings";
import { compile } from "./vial";
import type { OtherKeyboard } from "./device";
// The computer's link to the left hand and the left hand's to the right.
// "BLE": both links are wireless. "USB" alone: the right hand does not answer
// (its voltage is 0, also when the computer's link is wireless).
export const links = ["USB + BLE", "BLE", "未接続", "USB"] as const;
export const optical = [
  "初期化中",
  "停止確認済み",
  "再通電禁止",
  "未校正",
  "記録更新中",
  "記録更新の遅延",
  "動作中",
  "起動確認中",
  // The chip is too far from the temperature it was calibrated at, or that is
  // not known. Not a fault: it can start again once that is over.
  "温度差による起動抑止",
];
export const faults = [
  "なし",
  "充電専用ケーブル",
  "電池残量不足",
  "光学部の停止待ち",
  "右手転送中断",
  "手動復旧",
  "CRC 不一致",
] as const;
// One Bluetooth destination. RMK 0.9.0 keeps three and connects one at a time.
export type Profile = {
  // The name is given here; the keyboard only knows the address
  name: string;
  state: "接続中" | "登録済み" | "空き" | "ペアリング待ち";
};
export const PROFILES = 3;
export type Device = {
  link: (typeof links)[number];
  left: number;
  right: number;
  type: Chemistry;
  optical: number;
  fault: (typeof faults)[number];
  profiles: Profile[];
  profile: number;
  // Which keyboard it is (see `Info`), also after it went away. The virtual one
  // and older firmware have no number.
  id: string | null;
};
export const initial: Device = {
  link: links[0],
  left: 1290,
  right: 1240,
  type: "NiMH",
  optical: 1,
  fault: "なし",
  profiles: [
    { name: "MacBook", state: "接続中" },
    { name: "デスクトップ PC", state: "登録済み" },
    { name: "", state: "空き" },
  ],
  profile: 0,
  id: null,
};
// Why an update cannot start or continue, as a code the screen can word
export type Block =
  | "same-version"
  | "no-usb"
  | "charge-only"
  | "battery"
  | "optical";
export function updateBlock(d: Device, update: Update): Block | null {
  if (update.version === update.target) return "same-version";
  if (d.link !== links[0]) return "no-usb";
  if (d.fault === faults[1]) return "charge-only";
  if (
    d.fault === faults[2] ||
    battery(d.left, d.type, true).state === "低残量" ||
    d.right < 1150
  )
    return "battery";
  if (d.fault === faults[3] || d.optical !== 1) return "optical";
  return null;
}
export const blockText: Record<Block, string> = {
  "same-version": "現在のバージョンと更新ファイルが同じです。",
  "no-usb": "ファームウェアの更新には USB 接続が必要です。左手を USB で接続し、左右の BLE 接続を確認してください。",
  "charge-only":
    "充電専用ケーブルです。データ通信対応の USB ケーブルに交換してください。",
  battery: "電池残量不足です。電池を交換してください。",
  optical: "右手の光学部が停止し、状態が 1 になるまで待ってください。",
};
export function blocked(d: Device, update: Update) {
  const code = updateBlock(d, update);
  return code ? blockText[code] : "";
}
export type Stage =
  | "check"
  | "usb"
  | "left"
  | "leftVerified"
  | "right"
  | "done"
  | "rollback"
  | "manual";
// Why an update was rolled back
// ("left": writing the left hand, "transfer": the way to the right one,
// "start": the new version did not come up)
export type Cause = Block | "cancel" | "left" | "transfer" | "crc" | "start";
export type Update = {
  stage: Stage;
  interrupted?: "left" | "right";
  cause?: Cause;
  progress: number;
  reason: string;
  slot: "A" | "B";
  version: string;
  target: string;
  // What was in use before the update
  previous?: string;
  // The new firmware starts with empty settings: they are read before the
  // update and written back after it. False while they are not back.
  restored?: boolean;
  // Nobody knows whether the one connected now is the one that was updated: one
  // of them says no number. It gets none of these settings until the person has
  // said so (see `putBack`).
  unsure?: boolean;
};
// `session`: the number of this connection. A new one begins with every keyboard
// that is connected, and with every other way to the same one.
// `crowded`: several are on a cable, and nothing says which interfaces are of one
// keyboard, so none of them is opened by itself. `mistaken`: the last connection was
// let go of for that reason, so what was read on it may be of two keyboards.
// `guess`: nobody said that the two interfaces in use belong together ("open").
// Once they are not in use any more, what else is there tells: nothing, so it was
// one keyboard ("one"), or something, so it may have been two ("two"). `sent`:
// whether a write may have got to one of them. `past`: the same of the connection
// before this one, which the page may not have dealt with yet.
export type Snapshot = {
  device: Device; settings: Settings; update: Update; session: number; crowded?: boolean; mistaken?: boolean;
  guess?: "open" | "one" | "two"; sent?: boolean; past?: Pick<Snapshot, "session" | "guess" | "sent">;
};
export interface OmnisTransport {
  // How long one write may take, with every value read back
  readonly writeTimeoutMs: number;
  // Has to come from a click: the browser asks which keyboard to use. False
  // when nothing was chosen. Without `ask`, only a keyboard this page was
  // allowed to use before. With `cable`, only one that answers over a cable.
  // With `chosen`, that one and no other, although a write was cut off on
  // another one (see device.ts).
  connect(ask?: boolean, cable?: boolean, chosen?: OtherKeyboard | null): Promise<boolean>;
  // Nothing brings it back but another `connect`
  disconnect(): Promise<void>;
  subscribe(cb: () => void): () => void;
  snapshot(): Snapshot;
  // What is pressed on the keyboard, as it happens. Apart from the snapshot,
  // because it changes with every key.
  subscribeLive(cb: () => void): () => void;
  live(): Live;
  read(): Promise<Settings>;
  // `reread`: a write before this one did not end well, so what the keyboard
  // holds has to be read first. `session`: the connection these settings were
  // made for. On any other one they are refused.
  write(s: Settings, reread?: boolean, session?: number): Promise<void>;
  // Bluetooth destinations, 0 to 2
  selectProfile(i: number): Promise<void>;
  pairProfile(i: number): Promise<void>;
  clearProfile(i: number): Promise<void>;
  // An update: `prepare` has to come from a click as well, then each
  // `advance` does the next piece. `reset` stops it, or clears its result.
  prepare(): Promise<boolean>;
  advance(): Promise<void>;
  reset(): Promise<void>;
  // The answer to `unsure`. Without `same` that keyboard is let go of, nothing is
  // written to it, and the settings wait for the other one.
  putBack(same: boolean): Promise<void>;
}
export function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}
const image = Uint8Array.from({ length: 100 }, (_, i) => i);
const checksum = crc32(image);
const idle: Update = {
  stage: "check",
  progress: 0,
  reason: "",
  slot: "A",
  version: "0.9.0",
  target: "0.9.1",
};
export const transferring = (stage: Stage) =>
  stage === "left" || stage === "right";
export const writing = (stage: Stage) =>
  transferring(stage) || stage === "leftVerified";

export function rollback(u: Update, reason: string, cause: Cause): Update {
  return {
    ...u,
    stage: "rollback",
    interrupted: u.stage === "right" ? "right" : "left",
    reason,
    cause,
  };
}
const leave = (p: Profile): Profile =>
  p.state === "接続中" ? { ...p, state: "登録済み" } : p.state === "ペアリング待ち" ? { name: "", state: "空き" } : p;

// What the keyboard holds after a write: everything has to fit RMK's Vial
// tables, and the rest has to survive the custom reports.
function arrive(s: Settings): Settings {
  const sent = decode(encode(s));
  const { problems } = compile(sent);
  if (problems.length) throw Error(problems[0]);
  const blocks = encodeBlocks(sent);
  const names = Object.keys(blocks) as BlockName[];
  const { swaps, comboLayers, guard, ...values } = decodeBlocks(
    Object.fromEntries(names.map((n) => [n, fromReports(toReports(n, blocks[n]))])) as typeof blocks,
  );
  return {
    ...sent,
    ...values,
    feel: { ...sent.feel, guard },
    swaps: sent.swaps.map((w, i) => (swaps[i] ? w : null)),
    combos: sent.combos.map((c, i) => c && { ...c, layer: comboLayers[i]! }),
  };
}

// How a mock write ends, to reproduce failures in the demo
export const writeOutcomes = ["ok", "disconnect", "timeout"] as const;
export type WriteOutcome = (typeof writeOutcomes)[number];
export class MockOmnisTransport implements OmnisTransport {
  private state: Snapshot;
  private listeners = new Set<() => void>();
  private buffer = new Uint8Array(100);
  private outcome: WriteOutcome = "ok";
  private kept: Settings | null = null;
  private pressed: Live = still;
  private watchers = new Set<() => void>();
  private delay: number;
  readonly writeTimeoutMs = 2500;
  constructor({
    device = {},
    settings = defaults(),
    writeDelayMs = 0,
  }: {
    device?: Partial<Device>;
    settings?: Settings;
    writeDelayMs?: number;
  } = {}) {
    this.state = { device: { ...initial, ...device }, settings, update: idle, session: 0 };
    this.delay = writeDelayMs;
  }
  snapshot = () => this.state;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  live = () => this.pressed;
  subscribeLive = (cb: () => void) => {
    this.watchers.add(cb);
    return () => {
      this.watchers.delete(cb);
    };
  };
  // The keys of the virtual keyboard are pressed on another one, or on screen
  simulatePress(pressed: Live) {
    if (JSON.stringify(pressed) === JSON.stringify(this.pressed)) return;
    this.pressed = pressed;
    this.watchers.forEach((cb) => cb());
  }
  private publish(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((cb) => cb());
  }
  simulate(patch: Partial<Device>) {
    const device = { ...this.state.device, ...patch },
      u = this.state.update;
    const code = updateBlock(device, u);
    if (code && writing(u.stage))
      this.publish({ device, update: rollback(u, blockText[code], code) });
    else this.publish({ device });
  }
  // The way it was connected last, over the cable at first
  private way: "USB + BLE" | "BLE" = "USB + BLE";
  async connect() {
    this.simulateWay(this.way);
    return true;
  }
  simulateWay(link: "USB + BLE" | "BLE") {
    this.way = link;
    this.simulate({ link });
  }
  async disconnect() {
    this.simulatePress(still);
    this.simulate({ link: "未接続" });
  }
  async read() {
    return structuredClone(this.state.settings);
  }
  writeOutcome = () => this.outcome;
  simulateWrite(outcome: WriteOutcome) {
    this.outcome = outcome;
    this.listeners.forEach((cb) => cb());
  }
  async write(s: Settings) {
    if (this.state.device.link === "未接続")
      throw Error("キーボードにつながっていないため、書き込めません。つなぎ直してから、もう一度書き込んでください。");
    if (writing(this.state.update.stage))
      throw Error("ファームウェアの更新中は、キー配列を書き込めません。更新が終わってから、もう一度書き込んでください。");
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    if (this.outcome === "timeout") return new Promise<void>(() => {});
    if (this.outcome === "disconnect") {
      await this.disconnect();
      throw Error("キーボードとの接続が切れました。");
    }
    this.publish({ settings: arrive(s) });
  }
  private setProfiles(profiles: Profile[], profile = this.state.device.profile) {
    this.simulate({ profiles, profile });
  }
  private online() {
    if (this.state.device.link === "未接続") throw Error("キーボードにつながっていないため、接続先を変更できません。");
    if (writing(this.state.update.stage)) throw Error("ファームウェアの更新中は、接続先を変更できません。");
    return this.state.device.profiles;
  }
  async selectProfile(i: number) {
    // An empty slot has nothing to connect to, so it starts pairing
    if (this.online()[i].state === "空き") return this.pairProfile(i);
    this.setProfiles(
      this.online().map((p, n) => (n === i ? { ...p, state: "接続中" } : leave(p))),
      i,
    );
  }
  async pairProfile(i: number) {
    this.setProfiles(
      this.online().map((p, n) => (n === i ? { name: "", state: "ペアリング待ち" } : leave(p))),
      i,
    );
  }
  async clearProfile(i: number) {
    this.setProfiles(this.online().map((p, n) => (n === i ? { name: "", state: "空き" } : p)));
  }
  // A computer answers the pairing request
  simulatePaired(name: string) {
    this.setProfiles(this.state.device.profiles.map((p) => (p.state === "ペアリング待ち" ? { name, state: "接続中" } : p)));
  }
  prepare = async () => true;
  // (There is only one virtual keyboard)
  putBack = async () => {};
  restartDemo() {
    const { version, target } = this.state.update;
    if (version === target)
      this.publish({ update: idle, device: { ...this.state.device, fault: "なし" } });
  }
  async reset() {
    const u = this.state.update;
    this.publish({
      update: writing(u.stage)
        ? rollback(u, "更新を中止しました。", "cancel")
        : { ...idle, slot: u.slot, version: u.version },
    });
  }
  async advance() {
    const { device, update: u } = this.state;
    if (blocked(device, u)) return;
    const next = (stage: Stage, progress = 0) =>
      this.publish({ update: { ...u, stage, progress } });
    switch (u.stage) {
      case "check":
        this.kept = await this.read();
        return next("usb");
      case "usb":
        return next(device.fault === faults[5] ? "manual" : "left");
      case "manual":
        return next("left");
      case "leftVerified":
        return next("right");
      case "left":
      case "right": {
        const progress = u.progress + 5;
        this.buffer.set(image.subarray(u.progress, progress), u.progress);
        if (u.stage === "right" && device.fault === faults[4] && progress >= 50)
          return this.publish({
            update: rollback(
              { ...u, progress },
              "右手への転送が中断しました。",
              "transfer",
            ),
          });
        if (progress < 100) return next(u.stage, progress);
        if (device.fault === faults[6]) this.buffer[0] ^= 1;
        if (crc32(this.buffer) !== checksum)
          return this.publish({
            update: rollback(
              { ...u, progress },
              "CRC32 が一致しません。",
              "crc",
            ),
          });
        if (u.stage === "left") return next("leftVerified", 100);
        this.publish({
          update: {
            ...u,
            stage: "done",
            progress,
            reason: "",
            slot: u.slot === "A" ? "B" : "A",
            version: u.target,
            previous: u.version,
            restored: true,
          },
          settings: arrive(this.kept ?? this.state.settings),
        });
      }
    }
  }
}
