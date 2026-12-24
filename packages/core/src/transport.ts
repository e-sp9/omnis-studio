import { battery, type Chemistry } from "./battery";
import { decode, defaults, encode, type Settings } from "./settings";
export const links = ["USB + BLE", "BLE", "未接続"] as const;
export const optical = [
  "初期化中",
  "停止確認済み",
  "再通電禁止",
  "未校正",
  "記録更新中",
  "記録更新の遅延",
  "動作中",
  "起動確認中",
  "異常遮断",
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
export type Device = {
  link: (typeof links)[number];
  left: number;
  right: number;
  type: Chemistry;
  optical: number;
  fault: (typeof faults)[number];
};
export const initial: Device = {
  link: links[0],
  left: 1290,
  right: 1240,
  type: "NiMH",
  optical: 1,
  fault: "なし",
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
const blockText: Record<Block, string> = {
  "same-version": "現在のバージョンと更新ファイルが同じです。",
  "no-usb": "左手を USB で接続し、左右の BLE 接続を確認してください。",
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
export type Cause = Block | "cancel" | "transfer" | "crc";
export type Update = {
  stage: Stage;
  interrupted?: "left" | "right";
  cause?: Cause;
  progress: number;
  reason: string;
  slot: "A" | "B";
  version: string;
  target: string;
};
export type Snapshot = { device: Device; settings: Settings; update: Update };
export interface OmnisTransport {
  connect(link: Device["link"]): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(cb: () => void): () => void;
  snapshot(): Snapshot;
  read(): Promise<Settings>;
  write(s: Settings): Promise<void>;
  advance(): Promise<void>;
  reset(): Promise<void>;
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
const idle = {
  stage: "check",
  progress: 0,
  reason: "",
  slot: "A",
  version: "0.9.0",
  target: "0.9.1",
} as const;
export const transferring = (stage: Stage) =>
  stage === "left" || stage === "right";
export const writing = (stage: Stage) =>
  transferring(stage) || stage === "leftVerified";

function rollback(u: Update, reason: string, cause: Cause): Update {
  return {
    ...u,
    stage: "rollback",
    interrupted: u.stage === "right" ? "right" : "left",
    reason,
    cause,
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
  private delay: number;
  constructor({
    device = {},
    settings = defaults(),
    writeDelayMs = 0,
  }: {
    device?: Partial<Device>;
    settings?: Settings;
    writeDelayMs?: number;
  } = {}) {
    this.state = { device: { ...initial, ...device }, settings, update: idle };
    this.delay = writeDelayMs;
  }
  snapshot = () => this.state;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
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
  async connect(link: Device["link"]) {
    this.simulate({ link });
  }
  async disconnect() {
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
    this.publish({ settings: decode(encode(s)) });
  }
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
          },
        });
      }
    }
  }
}
