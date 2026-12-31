import { blockText, crc32, faults, initial, links, rollback, updateBlock, writing, PROFILES, type Cause, type Device, type OmnisTransport, type Profile, type Snapshot, type Update } from "./transport";
import { diff } from "./changes";
import { decodeLive, PROTOCOL, profileOrders, services, still, u32, type Info, type Live } from "./custom";
import { DFU, Dfu, type UsbApi, type UsbPort } from "./dfu";
import { COLS, GONE, Keyboard, LAYERS, OMNIS, ROWS, sideMarker, speaks, Talk, VIAL, vialMarker, type Held, type HidApi, type HidPort } from "./hid";
import { defaults, type Settings } from "./settings";

// Firmware for both hands, from a published release
export type FirmwareFiles = { version: string; left: Uint8Array; right: Uint8Array };
// What this browser wrote last, to tell apart words that share a keycode
export type Memory = { get(): Settings | undefined; set(s: Settings): void };

const text = {
  unready: "この Omnis のファームウェアは、Studio からの設定変更にまだ対応していません。",
  stranger: "選んだ機器は Omnis ではありません。",
  same: "無線でつながっている Omnis が選ばれました。左手を USB ケーブルでつなぎ、もう一度選んでください。",
  busy: "キーボードを開けませんでした。ほかのタブやアプリが使っていないか確かめてください。",
  offline: "キーボードにつながっていないため、変更できません。つなぎ直してから、もう一度試してください。",
  updating: "ファームウェアの更新中は変更できません。更新が終わってから、もう一度試してください。",
  moved: "キーボードとのつなぎ方が替わったため、途中でやめました。もう一度試してください。",
};
const isOmnis = (p: HidPort) => p.productName.startsWith("Omnis");
const sameDevice = (a: HidPort, b: HidPort) => a.vendorId === b.vendorId && a.productId === b.productId && a.productName === b.productName;
// The ways to a keyboard, each with both interfaces: two devices over the
// cable, one with both over Bluetooth. A keyboard can be there both ways.
function ways(ports: HidPort[]): [vial: HidPort, side: HidPort][] {
  const both = ports.filter((p) => speaks(p, VIAL) && speaks(p, OMNIS));
  const rest = ports.filter((p) => !both.includes(p));
  const sides = rest.filter((p) => speaks(p, OMNIS));
  return [
    ...both.map((p): [HidPort, HidPort] => [p, p]),
    ...rest.filter((p) => speaks(p, VIAL)).flatMap((vial): [HidPort, HidPort][] => {
      const at = sides.findIndex((p) => sameDevice(p, vial));
      return at < 0 ? [] : [[vial, ...sides.splice(at, 1)] as [HidPort, HidPort]];
    }),
  ];
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// One report to the right hand: where the bytes go, then the bytes
const PIECE = 25;
const states = ["空き", "登録済み", "接続中", "ペアリング待ち"] as const;

// `live`: what it said is pressed, last of all. `held`: read already
type Meeting = { ports: HidPort[]; talks: Talk[]; keyboard: Keyboard; live: Live; held?: Held };
type Link = Meeting & { info: Info };
// Which keyboard will do. `cable`: not one on the air. `same`: only the one in
// use now, on another way. `asked`: someone chose it.
type Wish = { cable?: boolean; same?: boolean; asked?: boolean };
// Every connection of this page has a number of its own
let sessions = 0;
type Work = { files: FirmwareFiles; usb: UsbPort; dfu: Dfu | null; kept: Settings | null };

// A real keyboard: Vial and the Omnis reports over WebHID, with a cable or
// over Bluetooth, and firmware for the left hand over WebUSB. Everything goes
// through one queue.
export class WebOmnisTransport implements OmnisTransport {
  // Reads all of it again first if the write before this one went wrong
  readonly writeTimeoutMs = 20000;
  private state: Snapshot;
  private listeners = new Set<() => void>();
  private link: Link | null = null;
  // Being opened, and not in use yet
  private meeting: Meeting | null = null;
  private pressed: Live = still;
  private watchers = new Set<() => void>();
  private chosen: HidPort | null = null;
  // Any this page may use is opened once it is plugged in (see `expect`)
  private expected: "any" | "cable" | null = null;
  // The other way this page has to a keyboard (see `pairWith`)
  private partner: WebOmnisTransport | null = null;
  // In use until the partner took over, so it may be wanted again
  protected spare = false;
  // On a cable, and not the keyboard in use: only opened when it is asked for
  private others = new WeakSet<HidPort>();
  // One more each time it is let go of: what was under way by then ends there
  private round = 0;
  // What the keyboard is known to hold; null after a write that did not end well
  private held: Held | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private work: Work | null = null;
  private advancing = false;
  // Restarting into new firmware: the keyboard is expected to go away
  private restarting = false;

  constructor(
    private api: { hid?: HidApi; usb?: UsbApi },
    private options: { files?: FirmwareFiles | null; memory?: Memory; timeoutMs?: number; pollMs?: number; restartMs?: number } = {},
  ) {
    const version = "—";
    this.state = {
      device: { ...initial, link: "未接続", left: 0, right: 0, profiles: Array.from({ length: PROFILES }, () => ({ name: "", state: "空き" as const })) },
      settings: defaults(),
      update: { stage: "check", progress: 0, reason: "", slot: "A", version, target: version },
      session: 0,
    };
    api.hid?.addEventListener("disconnect", ({ device }) => {
      if (this.meeting?.ports.includes(device)) void this.leave(this.meeting);
      if (this.link?.ports.includes(device)) this.lost();
    });
    // Plugged in again, or back after an update; or the cable has come to one
    // that is connected over Bluetooth
    api.hid?.addEventListener("connect", () => void this.again());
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
  private feel(pressed: Live) {
    if (pressed === this.pressed) return;
    this.pressed = pressed;
    this.watchers.forEach((cb) => cb());
  }
  private get wireless() {
    return !!this.link?.info.wireless;
  }
  private publish(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((cb) => cb());
  }
  private queue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.last.then(job, job);
    this.last = next.catch(() => {});
    return next;
  }

  // The two ways a page has: whichever is in use, it is only one of them. A
  // cable takes over from the air by itself when it leads to the same keyboard.
  pairWith(partner: WebOmnisTransport) {
    this.partner = partner;
    partner.partner = this;
  }
  // The connection there is, on either way
  private get current() {
    return this.link ?? this.partner?.link ?? null;
  }
  // Asks which keyboard to use, unless this page may use one already. With
  // `cable`, or while it is connected over Bluetooth, this is about the cable.
  async connect(ask = true, cable = false) {
    const { hid } = this.api;
    if (!hid) throw Error("このブラウザでは実機に接続できません。");
    if (this.link && !(ask && this.wireless)) return true;
    const wish = { cable: cable || !!this.link, asked: true };
    const { round } = this;
    // The browser shows its list only for a few seconds after the click
    const known = await (ask ? Promise.race([this.known(), wait(2500).then((): HidPort[] => [])]) : this.known());
    if (ways(known).length) {
      try {
        await this.take(known, wish, round);
        return true;
      } catch (e) {
        // None of these is on a cable: the list may have one that is
        if (!ask || !wish.cable || round !== this.round) throw e;
      }
    }
    const found = ask ? await hid.requestDevice({ filters: [VIAL, OMNIS] }) : [];
    if (!found.length) return false;
    await this.take(found, wish, round);
    return true;
  }
  // It was not there: open it by itself when it is, like one that went away
  expect() {
    this.waitFor("any");
    this.partner?.standIn();
  }
  private waitFor(what: "any" | "cable") {
    this.expected = what;
    this.look();
  }
  // Whether it is found again without anyone choosing it
  get returns() {
    return true;
  }
  // WebHID says by itself when something is plugged in
  protected look() {
    void this.again();
  }
  protected found() {}
  // Whether this way can be a cable at all
  protected readonly wires: boolean = true;
  // The partner's keyboard went away, and this way may lead to it as well
  protected standIn() {
    this.waitFor(this.spare ? "any" : "cable");
  }
  // Not those in use already
  private known = async () => ((await this.api.hid?.getDevices()) ?? []).filter((p) => isOmnis(p) && !this.link?.ports.includes(p));
  // What may be opened now without being asked for
  private get due(): Wish | null {
    if (this.current) return this.wires && this.current.info.wireless ? { cable: true, same: true } : null;
    return this.expected || this.chosen ? { cable: this.expected === "cable" } : null;
  }
  // The two interfaces of one keyboard arrive one after the other
  private async again() {
    const { round } = this;
    if (!this.due) return;
    const ports = await this.known().catch(() => []);
    if (!this.due || !ways(ports).length) return;
    await this.take(ports, null, round).catch(() => {});
  }
  // In its turn, and in that of the partner when it is the one in use: a write
  // that is on its way comes to its end first, on the way it was made for.
  // `wish`: null for whatever is due by then
  private take(found: HidPort[], wish: Wish | null, round: number) {
    return this.queue(async () => {
      const run = async () => {
        if (round !== this.round) throw Error(GONE);
        const now = wish ?? this.due;
        if (now) await this.open(found, now, round);
      };
      await (this.partner?.link ? this.partner.queue(run) : run());
    });
  }
  // The first way that answers, or better, the one over the cable: it is the
  // faster one, and only it can update. What is in use now stays until then.
  private async open(found: HidPort[], { cable = false, same = false, asked = false }: Wish = {}, round = this.round) {
    if (!found.some(isOmnis)) throw Error(text.stranger);
    // The browser may hand over only the interface that matched
    const known = await this.known();
    const old = this.link;
    const list = ways([...new Set([...found.filter((p) => isOmnis(p) && !old?.ports.includes(p)), ...known])]).filter(([vial]) => asked || !this.others.has(vial));
    if (!list.length) throw Error(old ? text.same : text.unready);
    let next: Link | null = null;
    let problem: unknown;
    for (const way of list) {
      const link = await this.meet(way).catch((e: unknown) => void (problem ??= e));
      if (!link) continue;
      const wired = !link.info.wireless;
      const twin = wired && !!this.current && (await this.alike(link));
      // Another one on a cable will do when it was asked for
      const better = wired ? twin || (!same && !(next && !next.info.wireless)) : !cable && !next;
      await this.leave(better ? next : link);
      if (better) next = link;
      if (wired && (twin || !this.current)) break;
    }
    if (!next) throw problem ?? Error(text.same);
    try {
      const held = next.held ?? (await next.keyboard.load(this.options.memory?.get()));
      await next.keyboard.watch();
      // Let go of while it was read
      if (round !== this.round) throw Error(GONE);
      this.link = next;
      this.held = held;
    } catch (e) {
      await this.leave(next);
      throw e;
    } finally {
      this.meeting = null;
    }
    [this.chosen] = next.ports;
    for (const p of next.ports) this.others.delete(p);
    this.expected = null;
    this.spare = false;
    this.found();
    this.feel(next.live);
    this.show(next.info, { session: ++sessions });
    this.watch();
    // (At once: the partner may be about to do the same)
    await Promise.all([this.partner?.giveWay(), this.leave(old)]);
    if (next.info.wireless) void this.partner?.again();
  }
  // Whether this is the keyboard in use, on another way. WebHID knows no serial
  // number, so it has to hold the same settings, to the last one, and to say the
  // same of its firmware and of its Bluetooth destinations.
  private async alike(link: Link) {
    const from = this.link ? this : this.partner!;
    const { keyboard } = from.link!;
    const about = ({ version, slot, profile, profiles }: Info) => [version, slot, profile, ...profiles].join();
    try {
      const { settings } = (from.held ??= await keyboard.load(from.options.memory?.get(), true));
      const held = await link.keyboard.load(settings);
      if (about(await keyboard.info()) === about(await link.keyboard.info()) && !diff(settings, held.settings).length) {
        link.held = held;
        return true;
      }
      for (const p of link.ports) this.others.add(p);
    } catch {
      // Nobody can tell without an answer
    }
    return false;
  }
  private async meet([vial, side]: [HidPort, HidPort]): Promise<Link> {
    const { timeoutMs } = this.options;
    const talks = [
      new Talk(vial, VIAL, vialMarker, timeoutMs),
      new Talk(side, OMNIS, sideMarker, timeoutMs, (report) => {
        // Also what comes before it is in use: nobody says it again
        link.live = decodeLive(report);
        if (this.link === link) this.feel(link.live);
      }),
    ];
    const link: Meeting = { ports: [...new Set([vial, side])], talks, keyboard: new Keyboard(talks[0], talks[1]), live: still };
    this.meeting = link;
    try {
      for (const t of talks)
        await t.open().catch(() => {
          throw Error(text.busy);
        });
      if (!(await link.keyboard.greets())) throw Error(text.unready);
      const info = await link.keyboard.info();
      if (info.protocol !== PROTOCOL || info.layers !== LAYERS || info.rows !== ROWS || info.cols !== COLS) throw Error(text.unready);
      return Object.assign(link, { info });
    } catch (e) {
      await this.leave(link);
      throw e;
    }
  }
  private leave = async (link: Pick<Link, "talks"> | null) => void (await Promise.all(link?.talks.map((t) => t.close()) ?? []));
  private show(info: Info, patch: Partial<Snapshot> = {}) {
    const settings = this.held?.settings ?? this.state.settings;
    const { update } = this.state;
    const device: Device = {
      link: info.wireless ? "BLE" : info.right ? links[0] : "USB",
      left: info.millivolts[0],
      right: info.right ? info.millivolts[1] : 0,
      type: settings.power.battery,
      optical: info.optical,
      fault: faults[0],
      profile: info.profile,
      // The keyboard only knows an address, so there is no name to show
      profiles: info.profiles.map((n, i): Profile => ({ name: n === 1 || n === 2 ? `機器 ${i + 1}` : "", state: states[n] ?? "空き" })),
    };
    this.publish({
      device,
      settings,
      update: writing(update.stage) ? update : { ...update, slot: info.slot, version: info.version, target: this.options.files?.version ?? info.version },
      ...patch,
    });
  }
  // Batteries, the sensor and Bluetooth change without being asked to
  private watch() {
    clearTimeout(this.timer);
    if (!this.link) return;
    const pairing = this.state.device.profiles.some((p) => p.state === "ペアリング待ち");
    const pollMs = this.options.pollMs ?? 15000;
    this.timer = setTimeout(async () => {
      if (!writing(this.state.update.stage)) await this.queue(async () => this.link && this.show(await this.link.keyboard.info())).catch(() => {});
      this.watch();
    }, pairing ? pollMs / 15 : pollMs);
  }
  private lost() {
    void this.leave(this.link);
    this.drop();
    // The cable came out, and it may still be there over Bluetooth
    if (this.restarting) void this.again();
    else this.expect();
  }
  // Nothing is in use any more
  private drop() {
    this.link = null;
    this.held = null;
    clearTimeout(this.timer);
    this.feel(still);
    const device: Device = { ...this.state.device, link: "未接続" };
    if (writing(this.state.update.stage) && !this.restarting) this.fail(blockText["no-usb"], "no-usb", device);
    else this.publish({ device });
  }
  // Lets go of it, and stops looking for one
  async disconnect() {
    this.round++;
    this.chosen = null;
    this.expected = null;
    this.spare = false;
    const { link, meeting } = this;
    if (link) this.drop();
    await Promise.all([this.leave(link), this.leave(meeting)]);
  }
  // The partner is in use now. This way is good for another time.
  private async giveWay() {
    const spare = this.spare || !!this.chosen;
    await this.disconnect();
    this.spare = spare;
  }

  private online() {
    if (!this.link) throw Error(text.offline);
    return this.link.keyboard;
  }
  private idle() {
    if (writing(this.state.update.stage)) throw Error(text.updating);
  }
  // What was asked for on one connection is not done on the next: that may be
  // another keyboard, and what it holds has to be read and shown first
  private bound(session: number) {
    if (this.link && session !== this.state.session) throw Error(text.moved);
  }
  async read() {
    this.online();
    return structuredClone(this.state.settings);
  }
  write(settings: Settings, reread = false, session = this.state.session) {
    return this.queue(() => {
      this.bound(session);
      this.idle();
      if (reread) this.held = null;
      return this.store(settings);
    });
  }
  private async store(settings: Settings) {
    const keyboard = this.online();
    const from = this.held ?? (await keyboard.load(this.state.settings, true));
    // Until it ends well nobody knows how far it got
    this.held = null;
    this.held = await keyboard.save(from, settings);
    this.options.memory?.set(settings);
    this.publish({ settings });
  }
  private order(what: keyof typeof profileOrders, i: number) {
    const { session } = this.state;
    return this.queue(async () => {
      this.bound(session);
      this.idle();
      const keyboard = this.online();
      await keyboard.order(services.profile, [profileOrders[what], i]);
      this.show(await keyboard.info());
      this.watch();
    });
  }
  selectProfile = (i: number) => (this.state.device.profiles[i].state === "空き" ? this.pairProfile(i) : this.order("selectProfile", i));
  pairProfile = (i: number) => this.order("pairProfile", i);
  clearProfile = (i: number) => this.order("clearProfile", i);

  async prepare() {
    const { usb } = this.api;
    const { files } = this.options;
    if (!usb || !files || !this.chosen || this.wireless) return false;
    const { vendorId, productId } = this.chosen;
    let port = (await usb.getDevices()).find((p) => p.vendorId === vendorId && p.productId === productId);
    if (!port) {
      try {
        port = await usb.requestDevice({ filters: [{ ...DFU, vendorId, productId }] });
      } catch (e) {
        // Closing the browser's list without choosing
        if (e instanceof Error && e.name === "NotFoundError") return false;
        throw e;
      }
    }
    this.work = { files, usb: port, dfu: null, kept: null };
    return true;
  }
  private step(patch: Partial<Update>) {
    this.publish({ update: { ...this.state.update, ...patch } });
  }
  private fail(reason: string, cause: Cause, device = this.state.device) {
    const { work } = this;
    this.work = null;
    this.publish({ device, update: rollback(this.state.update, reason, cause) });
    // Nothing was marked to start from, so the old version stays
    void work?.dfu?.abort().catch(() => {}).then(() => work.dfu?.close());
  }
  async advance() {
    if (this.advancing) return;
    this.advancing = true;
    const { work } = this;
    try {
      if (work) await this.queue(() => this.next(work));
    } catch (e) {
      if (this.work === work)
        this.fail(e instanceof Error && e.message ? e.message : "転送が中断しました。", this.restarting ? "start" : this.state.update.stage === "right" ? "transfer" : "left");
    } finally {
      this.advancing = false;
      this.restarting = false;
    }
  }
  private async next(work: Work) {
    const { device, update } = this.state;
    if (updateBlock(device, update) || this.work !== work) return;
    const { files } = work;
    const keyboard = this.online();
    const from = update.progress;
    const to = Math.min(100, from + 5);
    switch (update.stage) {
      case "check":
        // The new firmware starts with empty settings
        work.kept = (this.held ??= await keyboard.load(this.state.settings)).settings;
        return this.step({ stage: "usb", progress: 0 });
      case "usb":
        work.dfu = await Dfu.open(work.usb);
        await keyboard.order(services.begin, [0, ...u32(files.left.length), ...u32(crc32(files.left))]);
        return this.step({ stage: "left", progress: 0 });
      case "left": {
        const dfu = work.dfu!;
        const blocks = Math.ceil(files.left.length / dfu.size);
        for (let i = Math.ceil((blocks * from) / 100); i < Math.ceil((blocks * to) / 100); i++) {
          if (this.work !== work) return;
          await dfu.write(files.left.subarray(i * dfu.size, (i + 1) * dfu.size));
        }
        if (to === 100 && !(await this.arrived(keyboard, "left", files.left))) return this.fail("CRC32 が一致しません。", "crc");
        return this.work === work ? this.step({ stage: to < 100 ? "left" : "leftVerified", progress: to }) : undefined;
      }
      case "leftVerified":
        await keyboard.order(services.begin, [1, ...u32(files.right.length), ...u32(crc32(files.right))]);
        return this.step({ stage: "right", progress: 0 });
      case "right": {
        const pieces = Math.ceil(files.right.length / PIECE);
        for (let i = Math.ceil((pieces * from) / 100); i < Math.ceil((pieces * to) / 100); i++) {
          if (this.work !== work) return;
          await this.relay(keyboard, i * PIECE, files.right.subarray(i * PIECE, (i + 1) * PIECE));
        }
        if (to < 100) return this.work === work ? this.step({ progress: to }) : undefined;
        if (!(await this.arrived(keyboard, "right", files.right))) return this.fail("CRC32 が一致しません。", "crc");
        if (this.work !== work) return;
        this.step({ progress: 100 });
        return this.restart(work, keyboard);
      }
    }
  }
  // The same bytes may be sent again: each piece says where it goes
  private async relay(keyboard: Keyboard, at: number, data: Uint8Array) {
    for (let left = 3; ; left--) {
      try {
        return await keyboard.order(services.data, [...u32(at), ...data]);
      } catch (e) {
        if (left <= 1 || !this.link) throw e;
      }
    }
  }
  private async arrived(keyboard: Keyboard, hand: "left" | "right", file: Uint8Array) {
    const { size, crc } = (await keyboard.stores())[hand];
    return size === file.length && crc === crc32(file);
  }
  // Both hands have all of it: the right one starts from it, then the left
  // one, which goes away and comes back empty
  private async restart(work: Work, keyboard: Keyboard) {
    this.restarting = true;
    this.step({ restored: false });
    await keyboard.order(services.start, [1]);
    await work.dfu!.finish();
    await work.dfu!.close();
    const until = Date.now() + (this.options.restartMs ?? 60000);
    while (this.link && Date.now() < until) await wait(20);
    for (;;) {
      if (Date.now() >= until) throw Error("更新したあと、左手が戻ってきませんでした。USB ケーブルをつなぎ直してください。");
      const ports = await this.known();
      if (ways(ports).length && (await this.open(ports).then(() => true, () => false))) break;
      await wait(this.options.restartMs ? 20 : 500);
    }
    const info = await this.link!.keyboard.info();
    // Whichever version came back, it gets the settings it had
    const restored = await this.store(work.kept!).then(() => true, () => false);
    const previous = this.state.update.version;
    this.step({ slot: info.slot, version: info.version, restored });
    if (info.version !== work.files.version) return this.fail("新しいバージョンで起動できませんでした。", "start");
    this.work = null;
    this.show(info, { update: { ...this.state.update, stage: "done", progress: 100, reason: "", previous } });
  }
  async reset() {
    const { update } = this.state;
    if (writing(update.stage)) return this.fail("更新を中止しました。", "cancel");
    this.work = null;
    this.step({ stage: "check", progress: 0, reason: "", interrupted: undefined, cause: undefined, previous: undefined, restored: undefined });
  }
}
