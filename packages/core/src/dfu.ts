// USB DFU 1.1 over WebUSB, for the interface RMK 0.9.0's `dfu_nrf` adds to
// the running firmware (embassy-usb 0.6.0 src/class/dfu/dfu_mode.rs). What is
// sent goes to the half of the Flash that is not in use.
export interface UsbPort {
  readonly vendorId: number;
  readonly productId: number;
  readonly opened: boolean;
  readonly configuration: {
    interfaces: readonly {
      interfaceNumber: number;
      alternates: readonly { alternateSetting: number; interfaceClass: number; interfaceSubclass: number; interfaceProtocol: number }[];
    }[];
  } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  controlTransferIn(setup: UsbSetup, length: number): Promise<{ data?: DataView; status?: string }>;
  controlTransferOut(setup: UsbSetup, data?: Uint8Array<ArrayBuffer>): Promise<{ status?: string }>;
}
export type UsbSetup = { requestType: "class" | "standard"; recipient: "interface" | "device"; request: number; value: number; index: number };
export interface UsbApi {
  getDevices(): Promise<UsbPort[]>;
  requestDevice(options: { filters: UsbFilter[] }): Promise<UsbPort>;
}
export type UsbFilter = { vendorId?: number; productId?: number; classCode?: number; subclassCode?: number; protocolCode?: number };
export const DFU: UsbFilter = { classCode: 0xfe, subclassCode: 1, protocolCode: 2 };

const request = { download: 1, status: 3, clear: 4, abort: 6 } as const;
const state = { idle: 2, sync: 3, busy: 4, ready: 5, manifestSync: 6, manifest: 7 } as const;
const REFUSED = "左手がファームウェアを受け付けませんでした。";
const STUCK = "左手への書き込みが進まなくなりました。";

const dfuInterface = (port: UsbPort) =>
  port.configuration?.interfaces.find((i) =>
    i.alternates.some((a) => a.interfaceClass === DFU.classCode && a.interfaceSubclass === DFU.subclassCode && a.interfaceProtocol === DFU.protocolCode),
  )?.interfaceNumber;

export class Dfu {
  private block = 0;
  private constructor(
    private port: UsbPort,
    private index: number,
    // The most bytes one block may have
    readonly size: number,
    private timeoutMs: number,
  ) {}

  static async open(port: UsbPort, timeoutMs = 10000) {
    if (!port.opened) await port.open();
    if (!port.configuration) await port.selectConfiguration(1);
    const index = dfuInterface(port);
    if (index === undefined) throw Error(REFUSED);
    await port.claimInterface(index);
    const dfu = new Dfu(port, index, await transferSize(port), timeoutMs);
    // Whatever an earlier attempt left behind
    await dfu.abort();
    return dfu;
  }
  private send(what: number, value = 0, data?: Uint8Array) {
    return this.port.controlTransferOut({ requestType: "class", recipient: "interface", request: what, value, index: this.index }, data && Uint8Array.from(data));
  }
  private async status() {
    const { data } = await this.port.controlTransferIn({ requestType: "class", recipient: "interface", request: request.status, value: 0, index: this.index }, 6);
    if (!data || data.byteLength < 6) throw Error(REFUSED);
    return { status: data.getUint8(0), wait: data.getUint8(1) | (data.getUint16(2, true) << 8), state: data.getUint8(4) };
  }
  async write(data: Uint8Array) {
    const sent = await this.send(request.download, this.block, data);
    // A block that is not taken stalls; the status says why
    let now = await this.status();
    const until = Date.now() + this.timeoutMs;
    while (now.state === state.busy || now.state === state.sync) {
      if (Date.now() >= until) throw Error(STUCK);
      await new Promise((r) => setTimeout(r, now.wait));
      now = await this.status();
    }
    if (now.status || now.state !== state.ready || sent.status === "stall") throw Error(REFUSED);
    this.block = (this.block + 1) & 0xffff;
  }
  // The end of the file: the keyboard marks what it has and restarts from it.
  // It may be gone before it can answer.
  async finish() {
    await this.send(request.download, this.block);
    const now = await this.status().catch(() => null);
    if (now && (now.status || (now.state !== state.manifestSync && now.state !== state.manifest && now.state !== state.idle))) throw Error(REFUSED);
  }
  abort = async () => {
    this.block = 0;
    if ((await this.send(request.abort)).status === "stall") await this.send(request.clear);
  };
  close = () => this.port.close().catch(() => {});
}

// wTransferSize of the DFU functional descriptor (type 0x21), which WebUSB
// does not show; 512 is what RMK uses
async function transferSize(port: UsbPort) {
  const { data } = await port.controlTransferIn({ requestType: "standard", recipient: "device", request: 6, value: 0x0200, index: 0 }, 1024).catch(() => ({ data: undefined }));
  let dfu = false;
  for (let at = 0; data && at + 2 <= data.byteLength && data.getUint8(at) >= 2; at += data.getUint8(at)) {
    const type = data.getUint8(at + 1);
    if (type === 4) dfu = data.getUint8(at + 5) === DFU.classCode && data.getUint8(at + 6) === DFU.subclassCode;
    if (type === 0x21 && dfu && at + 7 <= data.byteLength) return Math.max(8, data.getUint16(at + 5, true));
  }
  return 512;
}
