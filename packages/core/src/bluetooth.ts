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

// What a browser may do on its own with the keyboard over Bluetooth
export type Air = HidApi & {
  // Looks for it until `rest`, when it is in use, or `stop`. WebHID says by
  // itself when a device is there; here somebody has to go and see. One that
  // `skip` says of is left alone.
  seek(skip?: (port: HidPort) => boolean): Promise<void>;
  rest(): void;
  // Whether it can be found without the list of the browser
  finds(): boolean;
  // Let go of: nothing that was under way by then connects it again
  stop(): void;
};

// Web Bluetooth in the form of WebHID: a device with the two interfaces a
// cable has, so that one transport serves both.
export function tunnel(bluetooth: BluetoothApi, { retryMs = 1000, reachMs = 8000 } = {}): Air {
  const events: Record<"connect" | "disconnect", Set<Changed>> = { connect: new Set(), disconnect: new Set() };
  const known = new Map<GattDevice, HidPort[]>();
  // Devices a connection to is welcome, and the attempts that are on their way
  const wanted = new Set<GattDevice>();
  const attempts = new Map<GattDevice, Promise<void>>();
  // The one in use, or in use until it went out of reach: no other is looked for
  let used: GattDevice | null = null;
  // One more each time it is let go of. Whatever waits for the browser takes
  // the number along, and asks for it first when it goes on: in another one it
  // connects nothing, listens to nothing and calls nobody.
  let epoch = 0;
  const gone = () => Error("The keyboard was let go of.");
  const still = (ticket: number) => {
    if (ticket !== epoch) throw gone();
  };
  // Whether one is looked for now, and the number of that search: one that was
  // ended does not go on when the next one starts
  let seeking = false;
  let searches = 0;

  const open = (device: GattDevice) => !!known.get(device)?.some((p) => p.opened);
  // The computer keeps its own connection, for typing
  function release(device: GattDevice) {
    wanted.delete(device);
    device.gatt!.disconnect();
  }
  // The browser may wait for a device that is not there for as long as it
  // likes, and is there after all when nobody waits any more
  function reach(device: GattDevice, ticket: number): Promise<void> {
    if (ticket !== epoch) return Promise.reject(gone());
    wanted.add(device);
    if (device.gatt!.connected) return Promise.resolve();
    const going = attempts.get(device);
    if (going) return going;
    let timer: ReturnType<typeof setTimeout>;
    const made = device.gatt!.connect().then(() => {
      // (Unless it is asked for again since: then this is that connection, too)
      if (!wanted.has(device)) device.gatt!.disconnect();
      still(ticket);
      if (!wanted.has(device)) throw gone();
    });
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("The keyboard is out of reach.")), reachMs);
    });
    const attempt: Promise<void> = Promise.race([made, late])
      .catch((e: unknown) => {
        // Unless another attempt has taken its place
        if (attempts.get(device) === attempt) release(device);
        throw e;
      })
      .finally(() => {
        clearTimeout(timer);
        if (attempts.get(device) === attempt) attempts.delete(device);
      });
    attempts.set(device, attempt);
    return attempt;
  }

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
      // Both first: whoever hears of one may ask about the other
      for (const p of list) Object.assign(p, { opened: false });
      for (const p of list) events.disconnect.forEach((cb) => cb({ device: p }));
    });
    return list;
  }

  function port(device: GattDevice, filter: HidFilter, uuid: string, turn: <T>(job: () => Promise<T>) => Promise<T>): HidPort {
    const listeners = new Set<Listener>();
    let characteristic: GattCharacteristic | null = null;
    const arrived = () => {
      const data = characteristic?.value;
      if (data) listeners.forEach((cb) => cb({ data }));
    };
    const quiet = () => {
      characteristic?.removeEventListener("characteristicvaluechanged", arrived);
      characteristic = null;
    };
    return {
      // The service says what it is; the name may be missing
      productName: device.name?.startsWith("Omnis") ? device.name : "Omnis",
      vendorId: 0,
      productId: 0,
      opened: false,
      collections: [filter],
      of: device,
      async open() {
        const ticket = epoch;
        let own: GattCharacteristic | null = null;
        try {
          await turn(async () => {
            await reach(device, ticket);
            still(ticket);
            quiet();
            const service = await device.gatt!.getPrimaryService(TUNNEL.service);
            still(ticket);
            const found = await service.getCharacteristic(uuid);
            still(ticket);
            characteristic = own = found;
            found.addEventListener("characteristicvaluechanged", arrived);
            await found.startNotifications();
          });
          still(ticket);
          if (!wanted.has(device)) throw gone();
          Object.assign(this, { opened: true });
        } catch (e) {
          // `stop` has closed the device already, which may be in use again
          const late = ticket !== epoch;
          if (!late || characteristic === own) quiet();
          if (!late && !open(device)) release(device);
          throw e;
        }
      },
      async close() {
        Object.assign(this, { opened: false });
        quiet();
        if (!open(device)) release(device);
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

  const allowed = async () => (used ? [used] : [...new Set([...known.keys(), ...((await bluetooth.getDevices?.()) ?? [])])]);
  const near = (device: GattDevice, ticket: number) => reach(device, ticket).then(() => ticket === epoch, () => false);
  return {
    async getDevices() {
      const ticket = epoch;
      const all = await allowed();
      if (ticket !== epoch) return [];
      // With one at hand there is no need to wait for those that are not
      const here = all.filter((d) => d.gatt!.connected);
      if (here.length) return here.flatMap(meet);
      const there = await Promise.all(all.map((d) => near(d, ticket)));
      return ticket === epoch ? all.filter((_, i) => there[i]).flatMap(meet) : [];
    },
    async requestDevice() {
      const ticket = epoch;
      let device: GattDevice;
      try {
        device = await bluetooth.requestDevice({ filters: [{ services: [TUNNEL.service] }] });
      } catch (e) {
        // The list was closed without choosing
        if (e instanceof Error && e.name === "NotFoundError") return [];
        throw e;
      }
      await reach(device, ticket).catch((e: unknown) => {
        if (ticket === epoch) throw e;
      });
      return ticket === epoch ? meet(device) : [];
    },
    addEventListener: (type, cb) => void events[type].add(cb),
    async seek(skip = () => false) {
      if (seeking) return;
      seeking = true;
      const [mine, ticket] = [++searches, epoch];
      const on = () => seeking && mine === searches && ticket === epoch;
      const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
      for (let ms = retryMs; on(); ms = Math.min(ms * 2, retryMs * 8)) {
        const all = await allowed().catch(() => []);
        if (!on()) return;
        // (`open`: it was found, and is being asked what it holds)
        await Promise.all(all.filter((device) => !open(device) && !known.get(device)?.some(skip)).map(async (device) => {
          if (!(await near(device, ticket)) || !on()) return;
          for (const p of meet(device)) events.connect.forEach((cb) => cb({ device: p }));
        }));
        if (on()) await pause(ms);
      }
    },
    rest() {
      seeking = false;
      used = [...known.keys()].find(open) ?? null;
      for (const device of [...wanted]) if (!open(device)) release(device);
    },
    finds: () => !!bluetooth.getDevices || known.size > 0,
    stop() {
      epoch++;
      seeking = false;
      used = null;
      const all = new Set([...wanted, ...attempts.keys()]);
      wanted.clear();
      attempts.clear();
      for (const device of all) device.gatt!.disconnect();
    },
  };
}

// The same transport on that way. It cannot carry the update of the left hand,
// which needs the cable.
export class WebBluetoothTransport extends WebOmnisTransport {
  private air: Air | null;
  protected override readonly wires = false;
  constructor(bluetooth: BluetoothApi | undefined, options: ConstructorParameters<typeof WebOmnisTransport>[1] & { retryMs?: number; reachMs?: number } = {}) {
    const air = bluetooth ? tunnel(bluetooth, options) : null;
    super({ hid: air ?? undefined }, options);
    this.air = air;
  }
  override get returns() {
    return !!this.air?.finds();
  }
  protected override look() {
    void this.air?.seek((port) => this.others.has(port));
  }
  protected override found() {
    this.air?.rest();
  }
  // For a cable that came out: only a keyboard that was on this way before
  protected override standIn() {
    if (this.spare) super.standIn();
  }
  override async disconnect() {
    // The search first of all, so that nothing starts it again
    const closed = super.disconnect();
    this.air?.stop();
    await closed;
  }
}
