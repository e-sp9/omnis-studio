import { REPORT } from "./custom";
import { WebOmnisTransport } from "./device";
import { OMNIS, VIAL, type HidApi, type HidFilter, type HidPort } from "./hid";

// The keyboard over Web Bluetooth. A page may not touch the HID service
// (0x1812), so the firmware has a service of its own with two characteristics:
// the 32-byte reports of Vial, and those of the Omnis interface. Reports are
// written to a characteristic and come back as its notifications, one report
// in one packet. Everything above that is the same as over the cable.
export const TUNNEL = {
  service: "966c3372-b0e9-4bf2-b44f-fe1ba942df58",
  vial: "966c3373-b0e9-4bf2-b44f-fe1ba942df58",
  omnis: "966c3374-b0e9-4bf2-b44f-fe1ba942df58",
} as const;
// A report and the three bytes ATT puts in front of it
export const MIN_MTU = REPORT + 3;

// The parts of Web Bluetooth used here
export interface GattCharacteristic {
  readonly value?: DataView | null;
  writeValueWithResponse(data: Uint8Array<ArrayBuffer>): Promise<void>;
  startNotifications(): Promise<unknown>;
  addEventListener(type: "characteristicvaluechanged", cb: () => void): void;
  removeEventListener(type: "characteristicvaluechanged", cb: () => void): void;
}
export interface GattServer {
  readonly connected: boolean;
  connect(): Promise<unknown>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<GattCharacteristic> }>;
}
export interface GattDevice {
  readonly name?: string;
  readonly gatt?: GattServer;
  addEventListener(type: "gattserverdisconnected", cb: () => void): void;
}
export interface BluetoothApi {
  requestDevice(options: { filters: { services: string[] }[] }): Promise<GattDevice>;
  // Not in every browser: the devices this page may use without asking
  getDevices?(): Promise<GattDevice[]>;
}

type Listener = Parameters<HidPort["addEventListener"]>[1];
type Changed = Parameters<HidApi["addEventListener"]>[1];

// Web Bluetooth in the form of WebHID: a device with the two interfaces a
// cable has, so that one transport serves both.
export function tunnel(bluetooth: BluetoothApi, { retryMs = 1000, reachMs = 8000 } = {}): HidApi & { stop(): void } {
  const events: Record<"connect" | "disconnect", Set<Changed>> = { connect: new Set(), disconnect: new Set() };
  const known = new Map<GattDevice, HidPort[]>();
  // Devices in use: when one goes out of reach it is looked for again
  const wanted = new Set<GattDevice>();

  // The browser may wait for a device that is not there for as long as it likes
  const reach = (device: GattDevice) =>
    Promise.race([
      device.gatt!.connect(),
      new Promise((_, reject) => setTimeout(() => reject(Error("The keyboard is out of reach.")), reachMs)),
    ]);

  function meet(device: GattDevice): HidPort[] {
    const old = known.get(device);
    if (old) return old;
    // One write at a time on the whole device: a second one is refused
    let last: Promise<unknown> = Promise.resolve();
    const list = ([[VIAL, TUNNEL.vial], [OMNIS, TUNNEL.omnis]] as const).map(([filter, uuid]) => port(device, filter, uuid, (job) => {
      const next = last.then(job, job);
      last = next.catch(() => {});
      return next;
    }));
    known.set(device, list);
    device.addEventListener("gattserverdisconnected", () => {
      // Both first, so that nobody closes the other one, which would end the search
      for (const p of list) Object.assign(p, { opened: false });
      for (const p of list) events.disconnect.forEach((cb) => cb({ device: p }));
      if (wanted.has(device)) void again(device, list);
    });
    return list;
  }
  async function again(device: GattDevice, list: HidPort[]) {
    while (wanted.has(device) && !device.gatt!.connected) {
      await reach(device).catch(() => new Promise((r) => setTimeout(r, retryMs)));
    }
    if (wanted.has(device)) for (const p of list) events.connect.forEach((cb) => cb({ device: p }));
  }

  function port(device: GattDevice, filter: HidFilter, uuid: string, turn: <T>(job: () => Promise<T>) => Promise<T>): HidPort {
    const listeners = new Set<Listener>();
    let characteristic: GattCharacteristic | null = null;
    const arrived = () => {
      const data = characteristic?.value;
      if (data) listeners.forEach((cb) => cb({ data }));
    };
    return {
      // The service says what it is; the name may be missing
      productName: device.name?.startsWith("Omnis") ? device.name : "Omnis",
      vendorId: 0,
      productId: 0,
      opened: false,
      collections: [filter],
      async open() {
        await turn(async () => {
          if (!device.gatt!.connected) await reach(device);
          characteristic?.removeEventListener("characteristicvaluechanged", arrived);
          characteristic = await (await device.gatt!.getPrimaryService(TUNNEL.service)).getCharacteristic(uuid);
          characteristic.addEventListener("characteristicvaluechanged", arrived);
          await characteristic.startNotifications();
        });
        wanted.add(device);
        Object.assign(this, { opened: true });
      },
      async close() {
        Object.assign(this, { opened: false });
        characteristic?.removeEventListener("characteristicvaluechanged", arrived);
        characteristic = null;
        // The computer keeps its own connection, for typing
        if (known.get(device)?.every((p) => !p.opened)) {
          wanted.delete(device);
          device.gatt!.disconnect();
        }
      },
      sendReport: (_, data) =>
        turn(async () => {
          if (!characteristic) throw Error("closed");
          await characteristic.writeValueWithResponse(data);
        }),
      addEventListener: (_, cb) => void listeners.add(cb),
      removeEventListener: (_, cb) => void listeners.delete(cb),
    };
  }

  return {
    async getDevices() {
      const all = new Set([...known.keys(), ...((await bluetooth.getDevices?.()) ?? [])]);
      const near = await Promise.all([...all].map((d) => d.gatt?.connected || reach(d).then(() => true, () => false)));
      return [...all].filter((_, i) => near[i]).flatMap(meet);
    },
    async requestDevice() {
      let device: GattDevice;
      try {
        device = await bluetooth.requestDevice({ filters: [{ services: [TUNNEL.service] }] });
      } catch (e) {
        // The list was closed without choosing
        if (e instanceof Error && e.name === "NotFoundError") return [];
        throw e;
      }
      await reach(device);
      return meet(device);
    },
    addEventListener: (type, cb) => void events[type].add(cb),
    stop: () => wanted.clear(),
  };
}

// The same transport on that way. It cannot carry the update of the left hand,
// which needs the cable.
export class WebBluetoothTransport extends WebOmnisTransport {
  private air: ReturnType<typeof tunnel> | null;
  constructor(bluetooth: BluetoothApi | undefined, options: ConstructorParameters<typeof WebOmnisTransport>[1] & { retryMs?: number; reachMs?: number } = {}) {
    const air = bluetooth ? tunnel(bluetooth, options) : null;
    super({ hid: air ?? undefined }, options);
    this.air = air;
  }
  override async disconnect() {
    this.air?.stop();
    await super.disconnect();
  }
}
