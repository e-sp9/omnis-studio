import { blockText, crc32, faults, initial, links, rollback, updateBlock, writing, PROFILES, type Cause, type Device, type OmnisTransport, type Profile, type Snapshot, type Update } from "./transport";
import { diff } from "./changes";
import { decodeLive, PROTOCOL, profileOrders, sameBoard, services, still, u32, type Info, type Live } from "./custom";
import { DFU, Dfu, type UsbApi, type UsbPort } from "./dfu";
import { COLS, GONE, Keyboard, LAYERS, OMNIS, ROWS, sideMarker, speaks, Talk, VIAL, vialMarker, type Held, type HidApi, type HidPort } from "./hid";
import { defaults, type Settings } from "./settings";
import { isOwed, type Owed } from "./sync";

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
  other: "未反映の変更がある Omnis とは設定が違うため、つなぎませんでした。",
  another: "未反映の変更がある Omnis とは別の Omnis のため、つなぎませんでした。",
  missing: "選んだ Omnis につなげませんでした。未反映の変更は、この画面に残しています。ケーブルか Bluetooth の接続を確かめて、もう一度つないでください。",
  crowded: "Omnis が 2 台以上 USB でつながっていて、自動では見分けられません。つなぐ 1 台だけを USB に残してから、「お手元の Omnis をつなぐ」を押してください。2 台ともつないだまま、一覧から選ぶこともできます。",
  several: "使える Omnis が 2 台以上あり、どれを選んだのか分かりませんでした。つなぐ 1 台だけを残して、もう一度つないでください。",
};
// Why one that was in use was let go of (see `mistaken`)
export const MIXED_UP = "Omnis が 2 台以上 USB でつながっていて見分けられないため、接続を切りました。つなぐ 1 台だけを USB に残すか、一覧から選んでください。";
// Something is not written yet, and this is not the keyboard it is for: its number
// says so (`certain`), or else its settings do, as far as they can tell. Nothing was
// written to it. `ports`: which one it is, closed again. Whoever says that it
// will do means this one (see `connect`). `guess`: nobody said that these ports
// belong together (see `Way`).
export class OtherKeyboard extends Error {
  constructor(message: string, readonly ports: readonly HidPort[], readonly certain = false, readonly guess = false) {
    super(message);
  }
}
const isOmnis = (p: HidPort) => p.productName.startsWith("Omnis");
const sameDevice = (a: HidPort, b: HidPort) => a.vendorId === b.vendorId && a.productId === b.productId && a.productName === b.productName;
// Over the cable WebHID gives a keyboard as two devices, and does not say that
// they belong together: all keyboards look alike, and the number of one comes from
// its Omnis interface only. A wrong pair would be known by the number of one and
// write to the other.
const loose = (ports: HidPort[]) => ports.filter((p) => !p.of && speaks(p, VIAL) !== speaks(p, OMNIS));
// Whether there are more of those than one keyboard has: then nothing is paired
const isCrowded = (ports: HidPort[]) => [VIAL, OMNIS].some((f) => loose(ports).filter((p) => speaks(p, f)).length > 1);
// The ways to a keyboard, each with both interfaces: one device with both over
// Bluetooth, two of which it is known (`of`), or the only two there are (`guess`).
// A keyboard can be there both ways.
type Way = { vial: HidPort; side: HidPort; guess?: boolean };
function ways(ports: HidPort[]): Way[] {
  const find = (list: HidPort[], f: typeof VIAL) => list.find((p) => speaks(p, f));
  const known = [...new Set(ports.flatMap((p) => p.of ?? []))].map((of) => ports.filter((p) => p.of === of));
  const rest = isCrowded(ports) ? [] : loose(ports);
  return [
    ...ports.filter((p) => speaks(p, VIAL) && speaks(p, OMNIS)).map((p) => ({ vial: p, side: p })),
    ...[...known, rest].flatMap((list) => {
      const [vial, side] = [find(list, VIAL), find(list, OMNIS)];
      return vial && side && sameDevice(vial, side) ? [{ vial, side, ...(list === rest && { guess: true }) }] : [];
    }),
  ];
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// One report to the right hand: where the bytes go, then the bytes
const PIECE = 25;
const states = ["空き", "登録済み", "接続中", "ペアリング待ち"] as const;

// `live`: what it said is pressed, last of all. `held`: read already
type Meeting = { way: Way; ports: HidPort[]; talks: Talk[]; keyboard: Keyboard; live: Live; held?: Held };
type Link = Meeting & { info: Info };
// Which keyboard will do. `cable`: not one on the air. `same`: only the one in
// use now, on another way. `asked`: someone chose it. `only`: the one that was
// found, whatever else is there. `any`: the person has said that this one will
// do, also when something is left for another one (see `owed`). `guess`: that one
// was put together by a guess.
type Wish = { cable?: boolean; same?: boolean; asked?: boolean; only?: boolean; any?: boolean; guess?: boolean };
// Every connection of this page has a number of its own
let sessions = 0;
// `kept`: the settings from before the update, and `id` the keyboard they are of
type Work = { files: FirmwareFiles; usb: UsbPort; dfu: Dfu | null; kept: Settings | null; id: string | null };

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
  // Not the keyboard in use, or not the one that is waited for: only opened
  // when it is asked for
  protected others = new WeakSet<HidPort>();
  // Interfaces of a keyboard that was on the air until its cable took over: they
  // are not on a cable, and do not make a second one of it
  private aired = new WeakSet<HidPort>();
  // The number of the keyboard that was in use last, on either way
  private mine: string | null = null;
  // One more each time it is let go of: what was under way by then ends there,
  // at the first step after whatever it waits for
  private round = 0;
  // What the page still has to write, and the keyboard that is for. Until it is
  // written or given up, no other one is used without a word.
  owed: () => Owed | null = () => null;
  // What the keyboard is known to hold; null after a write that did not end well
  private held: Held | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private work: Work | null = null;
  private advancing = false;
  // Restarting into new firmware: the keyboard is expected to go away
  private restarting = false;
  // Done once it is known what the last guess was (see `judge`)
  private judged: Promise<void> = Promise.resolve();
  // Something was plugged in while that is waited for
  private plugged = () => {};
  // What an update to `version` took off the keyboard `id`, until it is back there
  private backup: { settings: Settings; id: string | null; version: string } | null = null;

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
      // With one keyboard less there may be no doubt any more
      else if (this.wires) void this.again();
    });
    // Plugged in again, or back after an update; or the cable has come to one
    // that is connected over Bluetooth
    api.hid?.addEventListener("connect", ({ device }) => {
      const { link } = this;
      this.plugged();
      // (At once: a write may be on its way)
      if (link && !link.info.wireless && isOmnis(device) && this.isDoubtful(link.way, [device])) this.part(link);
      else void this.again();
    });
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
  // Throws `OtherKeyboard` for one that is not `owed` anything while another
  // one is. With that as `chosen` it will do after all: that very one, and no
  // other in its place when it is gone by then.
  async connect(ask = true, cable = false, chosen: OtherKeyboard | null = null) {
    const { hid } = this.api;
    if (!hid) throw Error("このブラウザでは実機に接続できません。");
    if (chosen) return this.accept(chosen, cable);
    if (this.link && !(ask && this.wireless)) return true;
    const wish = { cable: cable || !!this.link, asked: true };
    const { round } = this;
    // The browser shows its list only for a few seconds after the click
    const known = await (ask ? Promise.race([this.known(), wait(2500).then((): HidPort[] => [])]) : this.known());
    // Let go of meanwhile
    if (round !== this.round) return false;
    // With several on a cable, only the list tells which one is meant
    const crowded = isCrowded(known);
    if (crowded && !ask && !ways(known).length) {
      this.crowd(true);
      throw Error(text.crowded);
    }
    let other: unknown = null;
    if (ways(known).length && !(crowded && ask)) {
      try {
        await this.take(known, wish, round);
        return true;
      } catch (e) {
        // None of these is on a cable, or the one that is waited for: the list
        // may have one that is
        if (e instanceof OtherKeyboard) other = e;
        if (!ask || !(wish.cable || other) || round !== this.round) throw e;
      }
    }
    const found = ask
      ? await hid.requestDevice({ filters: [VIAL, OMNIS] }).catch((e: unknown) => {
          // Too long after the click there is no list any more
          const late = e instanceof Error && e.name === "SecurityError";
          if (!other) throw late && crowded ? Error(text.several) : e;
          // Then it can only be about the one that is there. Otherwise one was
          // chosen, and that one is out of reach.
          if (!late) throw Error(text.missing);
          throw ways(known).length > 1 ? Error(text.several) : other;
        })
      : [];
    if (!found.length || round !== this.round) return false;
    await this.take(found, { ...wish, only: true }, round);
    return true;
  }
  private async accept({ ports, guess }: OtherKeyboard, cable: boolean) {
    if (this.link?.ports.some((p) => ports.includes(p))) return true;
    const { round } = this;
    try {
      await this.take([...ports], { cable, asked: true, only: true, any: true, guess }, round);
    } catch (e) {
      if (round !== this.round) return false;
      throw e instanceof Error && e.message === text.crowded ? e : Error(text.missing);
    }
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
    if (!this.due) return this.link?.way.guess ? this.sure(this.link).catch(() => {}) : this.crowd(false);
    const ports = await this.known().catch(() => []);
    if (round !== this.round) return;
    this.crowd(!!this.due && isCrowded(ports));
    if (!this.due || !ways(ports).length) return;
    await this.take(ports, null, round).catch(() => {});
  }
  private crowd(crowded: boolean) {
    if (crowded !== !!this.state.crowded) this.publish({ crowded });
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
        // It is in use since, and there is one more than there was
        else if (this.link) await this.sure(this.link);
      };
      await (this.partner?.link ? this.partner.queue(run) : run());
    });
  }
  // The first way that answers, or better, the one over the cable: it is the
  // faster one, and only it can update. What is in use now stays until then.
  private async open(found: HidPort[], { cable = false, same = false, asked = false, only = false, any = false, guess = false }: Wish = {}, round = this.round) {
    if (!found.some(isOmnis)) throw Error(text.stranger);
    // Let go of while it was waiting: nothing else is opened from here on
    const on = () => {
      if (round !== this.round) throw Error(GONE);
    };
    // First of all it has to be known what the last guess was, on either way: what was
    // changed there may have to go before the next one is read
    await Promise.all([this.judged, this.partner?.judged]);
    on();
    const old = this.link;
    const own = found.filter((p) => isOmnis(p) && !old?.ports.includes(p));
    // What the browser hands over together belongs together. It may hand over only
    // the interface that matched.
    const given = only ? ways(own).map(({ vial, side }): Way => ({ vial, side, guess })) : [];
    const known = given.length ? [] : await this.known();
    on();
    const near = only ? this.whole(own, known) : [...new Set([...own, ...known])];
    const there = given.length ? given : ways(near);
    const list = there.filter(({ vial, side }) => asked || !(this.others.has(vial) && this.others.has(side)));
    // Looking for it may have connected those that are not wanted, too
    await Promise.all(there.filter((way) => !list.includes(way)).flatMap(({ vial, side }) => [vial, side]).map((p) => p.close().catch(() => {})));
    on();
    if (!list.length) throw Error(!given.length && isCrowded(near) ? text.crowded : old ? text.same : text.unready);
    let next: Link | null = null;
    let link: Link | null = null;
    let problem: unknown;
    const miss = (e: unknown) => void (problem = e instanceof OtherKeyboard ? e : (problem ?? e));
    try {
      for (const way of list) {
        link = (await this.meet(way).catch(miss)) ?? null;
        on();
        if (!link) continue;
        const wired = !link.info.wireless;
        // By itself this page only goes on with the keyboard it had
        const strange = !asked && sameBoard(this.mine, link.info.id) === false;
        if (strange) for (const p of link.ports) this.others.add(p);
        const twin = !strange && !any && wired && !!this.current && (await this.alike(link));
        on();
        // Another one on a cable will do when it was asked for
        const fits = !strange && (wired ? twin || (!same && !(next && !next.info.wireless)) : !cable && !next);
        const better = fits && (twin || any || (await this.awaited(link).catch(miss)) === true);
        on();
        await this.leave(better ? next : link);
        if (better) next = link;
        link = null;
        if (better && wired && (twin || !this.current)) break;
      }
      if (!next) throw problem ?? Error(!given.length && isCrowded(near) ? text.crowded : text.same);
      const held = next.held ?? (await next.keyboard.load(this.options.memory?.get()));
      await next.keyboard.watch();
      await this.certain(next.way);
      // Let go of while it was read
      on();
      if (old?.info.wireless) for (const p of old.ports) this.aired.add(p);
      this.link = next;
      this.held = held;
    } catch (e) {
      await Promise.all([this.leave(next), this.leave(link)]);
      throw e;
    } finally {
      this.meeting = null;
    }
    [this.chosen] = next.ports;
    for (const p of next.ports) this.others.delete(p);
    this.mine = next.info.id;
    if (this.partner) this.partner.mine = this.mine;
    this.expected = null;
    this.spare = false;
    this.found();
    this.feel(next.live);
    this.crowd(!given.length && next.info.wireless && isCrowded(near));
    this.weigh(any);
    const { session, guess: was, sent } = this.state;
    this.show(next.info, { session: ++sessions, mistaken: false, guess: next.way.guess ? "open" : undefined, sent: false, past: { session, guess: was, sent } });
    this.watch();
    // (At once: the partner may be about to do the same)
    await Promise.all([this.partner?.giveWay(), this.leave(old)]);
    // Its cable may be in already. When the person has said which one to use, it
    // is that one as it is, and no other is opened to see.
    if (next.info.wireless && !any) void this.partner?.again();
  }
  // The one that was chosen, with its other interface if that is missing. With
  // more than one keyboard there nobody can tell which one belongs to it.
  private whole(own: HidPort[], known: HidPort[]) {
    if (!own.length || ways(own).length) return own;
    const all = [...new Set([...own, ...loose(known)])];
    if (isCrowded(all)) throw Error(text.several);
    return all;
  }
  // Interfaces come and go one after the other, so for a moment the only two there
  // are can be of two keyboards. Reading one takes longer than that moment: only
  // then a guess counts, if there are no others by now.
  private async certain(way: Way) {
    if (way.guess && this.isDoubtful(way, await this.known())) throw Error(text.crowded);
  }
  // Whether a pair may be of two keyboards, with those that are there beside it
  private isDoubtful({ vial, side, guess }: Way, more: HidPort[]) {
    return !!guess && isCrowded([...new Set([vial, side, ...more])].filter((p) => !this.aired.has(p)));
  }
  // The others can be listed later than that, too. So a guess is looked at again
  // for as long as it is in use: when something is plugged in, and before every
  // report that changes something. What the browser hands over together is no guess.
  private async sure(link: Meeting) {
    if (!link.way.guess) return;
    if (this.isDoubtful(link.way, await this.known())) {
      this.part(link);
      throw Error(MIXED_UP);
    }
    // It went away while that was asked
    if (this.link !== link) throw Error(GONE);
  }
  // Nobody can say any more which keyboard this is. It is let go of like one that
  // went away, and what was read from it may be of two.
  private part(link: Meeting) {
    if (this.link !== link) return;
    this.publish({ crowded: true, mistaken: true, guess: "two", sent: link.keyboard.sent });
    this.lost();
  }
  // A guess that is not in use any more: were those two of one keyboard? Another
  // interface on a cable says that they may not have been. So does one of the two
  // that stays when the other one is gone, unless it only takes a moment longer. No
  // other connection is made until that is known (see `open`).
  // (Those of the way over the air it came from do not count.)
  private async judge({ way: { vial, side }, keyboard }: Link) {
    const { session } = this.state;
    const there = async () => loose(((await this.api.hid?.getDevices()) ?? []).filter((p) => isOmnis(p) && !this.aired.has(p)));
    const own = (p: HidPort) => p === vial || p === side;
    const apart = (ports: HidPort[]) => ports.filter(own).length === 1;
    const two = async () => {
      let ports = await there();
      if (apart(ports) && ports.every(own)) {
        // One that is not of the two settles it at once
        let late = false;
        const moment = wait(500).then(() => void (late = true));
        while (!late && ports.every(own)) {
          await Promise.race([moment, new Promise<void>((done) => (this.plugged = done))]);
          ports = await there();
        }
      }
      return apart(ports) || !ports.every(own);
    };
    // (Nobody can tell without the list)
    const guess = (await two().catch(() => true)) ? "two" : "one";
    // Another connection since then has a guess of its own
    if (session === this.state.session) this.publish({ guess, sent: keyboard.sent });
  }
  // Whether this is the keyboard in use, on another way. The number of each says
  // so, whatever they hold. Without one (older firmware; WebHID knows no serial
  // number) it has to hold the same settings, to the last byte, and to say the
  // same of its firmware and of its Bluetooth destinations. The one in use is
  // read as well then, last of all: what it held when it was connected may have been
  // changed since, over another connection. (`take` has seen to it that nothing
  // else is said to it meanwhile. What it is known to hold stays as it is: that
  // is what the screen shows, and what the next write goes out from.)
  //
  // What is not written yet is for a keyboard with a number as well, also while the
  // one in use says none: one with another number does not take over by itself.
  private async alike(link: Link) {
    const from = this.link ? this : this.partner!;
    const { keyboard, info } = from.link!;
    const known = sameBoard(this.owed()?.id ?? null, link.info.id) === false ? false : sameBoard(info.id, link.info.id);
    const last = from.held?.settings;
    const all = async (k: Keyboard) => {
      const held = await k.load(last ?? from.options.memory?.get(), true);
      const { version, slot, profile, profiles } = await k.info();
      return { held, print: [held.print, version, slot, profile, ...profiles].join() };
    };
    if (known === false) {
      for (const p of link.ports) this.others.add(p);
      return false;
    }
    // (Nobody can tell without an answer)
    const there = await all(link.keyboard).catch(() => null);
    if (known) {
      link.held = there?.held;
      return !!there;
    }
    const here = there && (await all(keyboard).catch(() => null));
    if (here && here.print === there.print) {
      link.held = there.held;
      return true;
    }
    // The one in use may have gone away meanwhile: then what it held last counts
    if (there && (here || (last && diff(last, there.held.settings).length))) for (const p of link.ports) this.others.add(p);
    return false;
  }
  // Whether this can be the keyboard that is waited for, if there is one (see
  // `owed`). One that restarts into new firmware comes back with no settings.
  private async awaited(link: Link) {
    if (this.restarting) return this.updated(link);
    const first = this.owed();
    if (!first) return true;
    const { settings } = (link.held = await link.keyboard.load(first.device));
    // A write that ended well by now has nothing left
    const owed = this.owed();
    const { id } = link.info;
    if (!owed || isOwed(owed, settings, id)) return true;
    for (const p of link.ports) this.others.add(p);
    const certain = sameBoard(owed.id, id) === false;
    await this.certain(link.way);
    throw new OtherKeyboard(certain ? text.another : text.other, link.ports, certain, link.way.guess);
  }
  // Whether this can be the one that restarts, by its number. If only one of the
  // two says a number, it has other firmware than before: the new one, or it is
  // not that keyboard.
  private updated({ info, ports }: Link) {
    const { id, version } = this.backup!;
    const fits = sameBoard(id, info.id) ?? (info.version === version || id === info.id);
    if (!fits) for (const p of ports) this.others.add(p);
    return fits;
  }
  // What was read before an update, and the keyboard that is in use now. It is
  // back there, or that may be another one. `any`: the person has said that this
  // one will do, and the page knows what for.
  private weigh(any: boolean) {
    const { backup, link, held } = this;
    if (!backup || !link || !held) return;
    const there = !diff(held.settings, backup.settings).length;
    if (there || any) this.backup = null;
    this.step({ restored: there || (any ? undefined : false), unsure: !there && !any && sameBoard(backup.id, link.info.id) === null });
  }
  private async meet(way: Way): Promise<Link> {
    const { vial, side } = way;
    const { timeoutMs } = this.options;
    const talks = [
      new Talk(vial, VIAL, vialMarker, timeoutMs),
      new Talk(side, OMNIS, sideMarker, timeoutMs, (report) => {
        // Also what comes before it is in use: nobody says it again
        link.live = decodeLive(report);
        if (this.link === link) this.feel(link.live);
      }),
    ];
    const link: Meeting = { way, ports: [...new Set([vial, side])], talks, keyboard: new Keyboard(talks[0], talks[1], () => this.sure(link)), live: still };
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
      id: info.id,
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
    const { link } = this;
    this.link = null;
    this.held = null;
    clearTimeout(this.timer);
    this.feel(still);
    const device: Device = { ...this.state.device, link: "未接続" };
    if (writing(this.state.update.stage) && !this.restarting) this.fail(blockText["no-usb"], "no-usb", device);
    else this.publish({ device });
    if (link && this.state.guess === "open") this.judged = this.judge(link);
  }
  // Lets go of it, and stops looking for one. Done once it is known what that was.
  async disconnect() {
    this.round++;
    this.chosen = null;
    this.expected = null;
    this.crowd(false);
    this.spare = false;
    const { link, meeting } = this;
    if (link) this.drop();
    await Promise.all([this.leave(link), this.leave(meeting), this.judged]);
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
    this.work = { files, usb: port, dfu: null, kept: null, id: null };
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
        work.id = this.link!.info.id;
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
    this.backup = { settings: work.kept!, id: work.id, version: work.files.version };
    this.step({ restored: false, unsure: false });
    await keyboard.order(services.start, [1]);
    await work.dfu!.finish();
    await work.dfu!.close();
    const until = Date.now() + (this.options.restartMs ?? 60000);
    while (this.link && Date.now() < until) await wait(20);
    for (;;) {
      if (Date.now() >= until) throw Error("更新したあと、左手が戻ってきませんでした。USB ケーブルをつなぎ直してください。");
      const ports = await this.known();
      this.crowd(isCrowded(ports));
      if (ways(ports).length && (await this.open(ports).then(() => true, () => false))) break;
      await wait(this.options.restartMs ? 20 : 500);
    }
    const info = await this.link!.keyboard.info();
    const previous = this.state.update.version;
    const started = info.version === work.files.version;
    // It gets its settings back only when it is certain to be the one that had
    // them, and has the new version. (`backup`: they are not there yet)
    if (this.backup && started && sameBoard(work.id, info.id)) await this.returnTo().catch(() => {});
    this.step({ slot: info.slot, version: info.version });
    if (!started) return this.fail("新しいバージョンで起動できませんでした。", "start");
    this.work = null;
    const update: Update = { ...this.state.update, stage: "done", progress: 100, reason: "", previous };
    // (Let go of while it got its settings back)
    if (this.link) this.show(info, { update });
    else this.publish({ update });
  }
  private async returnTo() {
    await this.store(this.backup!.settings);
    this.backup = null;
    this.step({ restored: true, unsure: false });
  }
  putBack(same: boolean) {
    const { session } = this.state;
    return this.queue(async () => {
      if (!this.backup || !this.state.update.unsure) return;
      this.bound(session);
      this.online();
      if (same) {
        // Whatever comes of it, nobody has to be asked again
        await this.returnTo().finally(() => this.step({ unsure: false }));
        return;
      }
      const { link } = this;
      for (const p of link!.ports) this.others.add(p);
      this.chosen = null;
      // From here on it is the first one again that comes back by itself
      this.mine = this.backup.id;
      if (this.partner) this.partner.mine = this.mine;
      await this.leave(link);
      this.drop();
      // (Only now: until it is gone nobody may take it for the right one)
      this.step({ unsure: false });
      this.expect();
    });
  }
  async reset() {
    const { update } = this.state;
    if (writing(update.stage)) return this.fail("更新を中止しました。", "cancel");
    this.work = null;
    this.backup = null;
    this.step({ stage: "check", progress: 0, reason: "", interrupted: undefined, cause: undefined, previous: undefined, restored: undefined, unsure: undefined });
  }
}
