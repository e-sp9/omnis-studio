import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import {
  anchors,
  canOpen,
  captureKey,
  chord,
  comboAt,
  cut,
  defaults,
  diff,
  freeMacro,
  hidUsage,
  initialSync,
  isOwed,
  keepsLayers,
  kept as keptBy,
  keys,
  lasts,
  layerOf,
  limits,
  lostLayers,
  macroAction,
  macroProblem,
  macroSlot,
  macroSteps,
  MIXED_UP,
  moveOpener,
  notRecording,
  openers,
  OtherKeyboard,
  owed as owedBy,
  parseChord,
  pending,
  pickKey,
  playedSlots,
  putStep,
  restoreDraft,
  runWrite,
  saveDraft,
  sameDraft,
  settingsFile,
  stepAt,
  sync,
  transferring,
  updateBlock,
  unitKey,
  unshifted,
  writing,
  type Combo,
  type Mod,
  type Recording,
  type Settings,
  type SyncEvent,
  type SyncMode,
  type SyncState,
  type Snapshot,
  type Unit,
} from "@omnis/core";
import { keyName, layerNames, legend, type CaseColor, type Selection } from "@omnis/ui";
import { demo, keyboards, supported as ways, type Way } from "../sources";
import { focusKind, presses, watchFocus } from "./focus";
import { stillPassed } from "./holds";
import { follow, position, useTester } from "./useTester";

export type Conn = "none" | "trial" | "device";
// Everything starts from what is selected on the canvas; the panel follows
// ("combos": all of them; "combo": one, or a new one)
export type Sel = Selection | "combos" | "combo" | "device" | "tester" | null;
// What the next key goes into: a use of the selected key, one step of its
// macro, a replacement, or the result of a combo
export type Slot = "tap" | "hold" | "double" | "again" | "step" | "swap" | "out";
type Change = (d: Settings) => void;
export type UI = {
  theme: "light" | "dark";
  caseColor: CaseColor;
  conn: Conn;
  layer: number;
  sel: Sel;
  slot: Slot;
  // Position in the macro, or its length to add one
  step: number;
  swapMod: Mod;
  // The keys of the combo shown, and its number, null until it has a result.
  // (`of`: the keys it still has, while others are chosen for it; `from`: the
  // key a new one was started from)
  link: { keys: number[]; at: number | null; of?: number[]; from?: number } | null;
  // Clicks on the canvas choose keys for the combo, or a new way into a layer
  linking: boolean;
  // (`from`: the key that opens it now, if one key does)
  move: { target: number; from: number | null; change: Change | null } | null;
  // An edit that would close the last way into a layer, waiting for an answer
  guard: { lost: number[]; from: number | null; change: Change } | null;
  lastKey: number;
  advance: boolean;
  capture: boolean;
  rec: Recording;
  // The list of assignments is open
  list: boolean;
  physical: boolean;
  browser: "auto" | "ok" | "no";
  lampAt: number;
  note: string;
  hint: string;
  ioMsg: string;
  ioError: string;
  fwGo: boolean;
  // Another tab saved different unwritten changes
  otherTab: boolean;
  // The preview of the desktop window, while testing
  hud: boolean;
  // A layer shown for as long as something is held or pointed at
  peek: number | null;
  // Keys to point out on the drawing
  mark: readonly number[];
  // Something is left to write, and this way led to another keyboard. Which of them
  // is meant, the person says. `chosen`: the one that is asked about, not open.
  other: { way: Way; cable: boolean; chosen: OtherKeyboard } | null;
};
// Leaves every mode the canvas can be in
const calm = { link: null, linking: false, move: null, guard: null, capture: false, rec: notRecording, hint: "", peek: null, mark: [], other: null } satisfies Partial<UI>;

const KEY = "omnis-studio:";
const store = {
  get(k: string) {
    try {
      return localStorage.getItem(KEY + k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v === null) localStorage.removeItem(KEY + k);
      else localStorage.setItem(KEY + k, v);
    } catch {
      /* storage blocked: settings last for this visit only */
    }
  },
};

const qs = new URLSearchParams(location.search);
const speed = qs.get("fast") ? 8 : 1;

function initialUI(): UI {
  return {
    theme: (qs.get("theme") ?? store.get("theme")) === "dark" ? "dark" : "light",
    caseColor: (qs.get("case") ?? store.get("case")) === "offwhite" ? "offwhite" : "charcoal",
    ...calm,
    conn: "none",
    layer: 0,
    sel: qs.get("view") === "firmware" ? "device" : null,
    slot: "tap",
    step: 0,
    swapMod: "Shift",
    advance: false,
    lastKey: 13,
    list: false,
    physical: store.get("physical") !== "off",
    browser: qs.get("demo") === "unsupported" ? "no" : "auto",
    lampAt: 0,
    note: "",
    ioMsg: "",
    ioError: "",
    fwGo: false,
    otherTab: false,
    hud: true,
    peek: null,
    mark: [],
  };
}

// Restore unwritten edits saved by an earlier visit
function initialSyncState() {
  const mode: SyncMode = store.get("mode") === "batch" ? "batch" : "live";
  const text = store.get("draft");
  let s = initialSync(defaults(), mode);
  let restored = "";
  let ioError = "";
  if (text) {
    const r = restoreDraft(text);
    if (r.ok) {
      s = sync(s, { type: "restore", ...r.saved });
      restored = `前回の未反映の変更 ${r.count} 件を復元しました。`;
    } else {
      store.set("draft", null);
      ioError = `保存した変更を破棄しました。${r.reason}`;
    }
  }
  return { s, restored, ioError };
}

// The assignment the recorder and the list write to
export function slotValue(d: Settings, u: Pick<UI, "sel" | "slot" | "layer" | "step" | "swapMod" | "link">): string {
  if (u.slot === "out") return (u.link?.at != null && d.combos[u.link.at]?.out) || "None";
  if (typeof u.sel !== "number") return "None";
  const b = d.layers[u.layer][u.sel];
  if (u.slot === "swap") return d.swaps.find((w) => w?.key === b.tap && w.mod === u.swapMod)?.out ?? "None";
  if (u.slot === "step") {
    const step = macroSteps(d, b.tap)[u.step];
    return step && "press" in step ? step.press : "None";
  }
  return b[u.slot] ?? "None";
}
// The screen keeps places in the settings: a step, a combo. An undo, a discard
// or another keyboard can take away what was there or give its number to
// something else, so they are looked up in the settings of the moment, a combo
// by its keys, and a place that is gone is one to add at.
export function placed(ui: UI, d: Settings): UI {
  const tap = typeof ui.sel === "number" ? d.layers[ui.layer][ui.sel].tap : "None";
  const step = ui.slot === "step" ? stepAt(macroSteps(d, tap), ui.step) : ui.step;
  const found = ui.link ? comboAt(d, { layer: ui.layer, keys: ui.link.of ?? ui.link.keys }) : -1;
  const at = found < 0 ? null : found;
  const link = ui.link && ui.link.at !== at ? { ...ui.link, at } : ui.link;
  return step === ui.step && link === ui.link ? ui : { ...ui, step, link };
}
// `next` in place of the combo that `c` says, or in the first free slot
function putCombo(d: Settings, c: Pick<Combo, "layer" | "keys">, next: Combo | null) {
  const at = comboAt(d, c);
  const slot = at < 0 && next ? d.combos.indexOf(null) : at;
  if (slot >= 0) d.combos[slot] = next;
}
// What a macro step can press: one stroke, not a layer or another macro
export const strokes = (a: string) =>
  Object.hasOwn(hidUsage, a) || Object.hasOwn(unshifted, a) || !!parseChord(a)?.key || ["Lang", "Toggle", "Left", "Middle", "Right"].includes(a);

const registered = "この組み合わせは登録済みです。";
// The combo a layer has already of the keys chosen for a new one, or -1
export const registeredAt = (d: Settings, layer: number, keys: readonly number[]) => (keys.length > 1 ? comboAt(d, { layer, keys: [...keys] }) : -1);
// The way the keyboard was connected on an earlier visit
const lastWay = (): Way | null => {
  const way = store.get("real");
  return way === "bluetooth" ? way : way ? "hid" : null;
};

const isLinked = (s: Snapshot) => s.device.link !== "未接続";
// Something is not written yet, and it is for one keyboard only
const isFor = (s: SyncState) => Object.keys(cut(s)).length > 0;
// What came of a keyboard that was put together by a guess and is not in use any
// more. Null: it was none, or nobody can say yet.
const verdict = ({ guess, sent }: Pick<Snapshot, "guess" | "sent">): SyncEvent | null => (!guess || guess === "open" ? null : { type: "judged", two: guess === "two", sent });
// Said beside the reason, which stays until it is dealt with
const PUT_BACK = "未反映の変更は、つなぐ前の状態に戻しました。";
// Whether the demo holds already what some of these edits are about: connecting
// it would leave nothing of them for the keyboard they were made for
export const takenUp = (s: SyncState, device: Settings) => {
  if (isFor(s)) return false;
  const left = new Set(pending(sync(s, { type: "attach", device })).map(unitKey));
  return pending(s).some((u) => !left.has(unitKey(u)));
};

export function useStudio() {
  // How the keyboard of the person is connected, instead of the virtual one.
  // Its two ways change places by themselves, so the one in use counts.
  const [way, setReal] = useState<Way | null>(null);
  const cable = useSyncExternalStore(keyboards.hid.subscribe, keyboards.hid.snapshot);
  const air = useSyncExternalStore(keyboards.bluetooth.subscribe, keyboards.bluetooth.snapshot);
  const real = way && isLinked(cable) !== isLinked(air) ? (isLinked(cable) ? "hid" : "bluetooth") : way;
  const [joining, setJoining] = useState(false);
  const t = real ? keyboards[real] : demo;
  const snap = useSyncExternalStore(t.subscribe, t.snapshot);
  // The keys that are down on it, and the layer they open
  const live = useSyncExternalStore(t.subscribeLive, t.live);
  const boot = useMemo(initialSyncState, []);
  const [s, dispatch] = useReducer(sync, boot.s);
  const [kept, setUI] = useReducer(
    (u: UI, p: Partial<UI>) => ({ ...u, ...p, lastKey: typeof p.sel === "number" ? p.sel : u.lastKey }),
    undefined,
    initialUI,
  );
  const ui = useMemo(() => placed(kept, s.draft), [kept, s.draft]);
  const [reduce, setReduce] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const sRef = useRef(s);
  sRef.current = s;
  // The modifiers of the assignment being recorded, ahead of the next render
  const rec = useRef(notRecording);
  const linked = ui.conn === "device" && isLinked(snap);
  // The connection the screen has read. Nothing goes out on another one.
  const joined = useRef(-1);
  // It has changed under changes that were on their way
  const moved = useRef(false);
  // Whether the last keyboard was the virtual one. What is left for a real one is
  // known only here, and a write that was cut off may have left that one without a
  // combo, so the demo must not take its place.
  const virtual = useRef(store.get("virtual") !== null);
  // (What is left may not be what the screen shows, see `kept` in sync.ts)
  const owes = () => !virtual.current && isFor(keptBy(sRef.current));
  // No other one takes its place without a word (see device.ts). Once the person
  // has said so, what is left is given up as soon as another one is there.
  useEffect(() => {
    for (const k of Object.values(keyboards)) k.owed = () => (owes() ? owedBy(keptBy(sRef.current)) : null);
  }, []);
  const givenUp = useRef(false);
  const lasting = useMemo(() => keptBy(s), [s]);
  const owed = !real && !s.attached && !virtual.current && isFor(lasting);
  const supported = ui.browser === "auto" ? ways : { hid: ui.browser === "ok", bluetooth: ui.browser === "ok" };

  // The layer on screen follows the keys that are held: those of the keyboard
  // when one is connected, else the same places on the keyboard in use. While
  // keys are typed for something else, to be assigned, to be chosen or as
  // text, it stays.
  const testing = ui.sel === "tester";
  const busy = ui.capture || ui.linking || ui.move !== null || ui.guard !== null || ui.fwGo;
  const following = !testing && !busy && !(real && linked);
  const tester = useTester(s.draft, testing ? "test" : following ? "follow" : "off");
  const { play } = tester;
  useEffect(() => {
    if (!real) demo.simulatePress(testing ? { layer: 0, down: [] } : { layer: play.layer, down: play.down });
  }, [real, testing, play]);
  const held = !busy && !testing && focusKind() !== "text" ? live : null;
  // The keys that were down when a layer was chosen, and still are
  const [passed, setPassed] = useState<readonly number[] | null>(null);
  useEffect(() => {
    const stop = t.subscribeLive(() => {
      const now = t.live();
      setPassed((was) => stillPassed(was, now));
    });
    return () => {
      stop();
      setPassed(null);
    };
  }, [t]);
  const layer = testing ? play.layer : (ui.peek ?? ((!passed && held?.layer) || ui.layer));
  const shown = useRef(layer);
  shown.current = layer;

  // Restored edits are rebased when a keyboard attaches.
  useEffect(() => {
    if (boot.restored) setUI({ conn: "trial", note: boot.restored });
    if (boot.ioError) setUI({ ioError: boot.ioError });
  }, [boot]);

  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = ui.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ui.theme === "dark" ? "#141414" : "#f7f7f5");
  }, [ui.theme]);

  // Keep unwritten edits across a reload. What is saved already (restored
  // on opening, or saved by another tab) is not saved again, so opening a
  // second tab does not look like a change to the first. This comes before the
  // write is run: the page may go away at any moment of it, and what it takes
  // along has to be known by then. For as long as the keyboard in use is a guess,
  // there is a copy of what was unwritten before it, too.
  useEffect(() => {
    const more = lasts(lasting);
    if (s.attached) virtual.current = !real;
    store.set("virtual", virtual.current ? "1" : null);
    if (!sameDraft(store.get("draft"), lasting.device, lasting.draft, more)) store.set("draft", saveDraft(lasting.device, lasting.draft, new Date(), more));
    // This tab's changes are the saved ones again
    if (uiRef.current.otherTab) setUI({ otherTab: false });
  }, [s.device, s.id, s.draft, s.base, s.tried, s.bound, s.writing, s.before]);

  // Run the write the reducer asked for, then report the result
  useEffect(() => {
    const w = s.writing;
    if (!w) return;
    let live = true;
    void runWrite(w, (x, reread) => t.write(x, reread, joined.current), { timeoutMs: t.writeTimeoutMs }).then((e) => {
      if (live) dispatch(e);
    });
    return () => {
      live = false;
    };
  }, [s.writing, t]);

  // It has changed over to its other way: that is the one to use next time
  useEffect(() => {
    if (real === way) return;
    store.set("real", real);
    setReal(real);
  }, [real, way]);

  // The keyboard went away. A real one comes back by itself, in new firmware
  // or once the cable is in again.
  const settled = !writing(snap.update.stage);
  useEffect(() => {
    if (!s.attached || linked) return;
    dispatch({ type: "detach", ...(snap.mistaken && { reason: MIXED_UP }) });
    if (snap.mistaken) setUI({ ioError: MIXED_UP });
    else if (real && settled) setUI({ note: `Omnis との接続が切れました。${real === "hid" ? "左手をつなぎ直す" : "左手をそばに戻す"}と、続きから使えます。` });
  }, [s.attached, linked]);
  // If that one was a guess, and it may have been two, it is all as it was before.
  // It can take a moment to know. After a reload nobody can say what it was, but
  // several that are there now say enough. The next connection may be there by the time
  // this is known here: it is read only after that (see below).
  const judge = (e: SyncEvent | null) => {
    const { before, draft, attached } = sRef.current;
    if (!e || attached) return;
    dispatch(e);
    if (before && e.type === "judged" && e.two && diff(before.draft, draft).length) setUI(linked ? { note: PUT_BACK } : { ioError: MIXED_UP + PUT_BACK });
  };
  const several = !!cable.crowded;
  useEffect(() => {
    if (s.attached) return;
    const last = [cable, cable.past].find((x) => x?.session === joined.current);
    judge(!linked && several && s.before ? { type: "judged", two: true } : last ? verdict(last) : null);
  }, [cable, s.before, s.attached, linked, several]);

  // An update that starts the new firmware takes the settings off the keyboard.
  // Until they are back they are what is left to write to it, and to no other:
  // it holds either them or none.
  const taken = snap.update.restored === false && !settled;
  useEffect(() => {
    const { attached, device, base, draft, id } = sRef.current;
    if (taken && attached) dispatch({ type: "restore", origin: defaults(), draft, tried: device, base, bound: true, ...(id && { id }) });
  }, [taken]);
  // It may be another keyboard that is there after an update (see `unsure`).
  // Until the person has said which one it is, nothing goes there.
  const asking = linked && !!snap.update.unsure;

  // Another connection, on the other way or to another keyboard: the screen
  // goes on when what it knows is what is there. If not, or while a write is on
  // its way, that is read first, and what is not written yet waits on top of it.
  useEffect(() => {
    if (!linked || !s.attached || joined.current === snap.session) return;
    if (!givenUp.current && !s.before && !s.writing && !s.tried && s.id === snap.device.id && !diff(s.device, snap.settings).length) joined.current = snap.session;
    else {
      moved.current = true;
      dispatch({ type: "detach" });
    }
  }, [linked, s.attached, snap.session]);

  // It is there, and nothing is replacing its settings: read them. An update
  // can lose them; then they are offered again as changes not written yet.
  useEffect(() => {
    if (!linked || s.attached || !settled || asking) return;
    let live = true;
    const { session, guess, device: { id } } = t.snapshot();
    void t.read().then((device) => {
      if (!live) return;
      joined.current = session;
      const mine = sRef.current.draft;
      // A write was cut off on the virtual keyboard, so what is left is for no real
      // one yet
      if (real && virtual.current && isFor(sRef.current)) dispatch({ type: "restore", origin: sRef.current.device, draft: mine });
      const rest = givenUp.current && owes() ? owedBy(keptBy(sRef.current)) : null;
      const anew = rest !== null && !isOwed(rest, device, id);
      givenUp.current = false;
      const left = anew ? 0 : pending(sync(sRef.current, { type: "attach", device, id })).length;
      const stopped = moved.current && left > 0;
      moved.current = false;
      if (anew) dispatch({ type: "reset", settings: device });
      dispatch({ type: "attach", device, id, guess: guess === "open", virtual: !real });
      // It holds all of that already
      if (!left && boot.restored && uiRef.current.note === boot.restored) setUI({ note: "" });
      if (stopped) setUI({ ioMsg: "", note: `つなぎ方が替わったため、書き込みをいったん止めました。未反映の変更 ${left} 件は、「変更を反映」を押すと書き込みます。` });
      if (!anew && t.snapshot().update.restored === false) dispatch({ type: "edit", draft: mine, bulk: true });
      setUI({ lampAt: Date.now(), other: null, ...(uiRef.current.ioError.startsWith(MIXED_UP) && { ioError: "" }) });
    });
    return () => {
      live = false;
    };
  }, [linked, s.attached, settled, asking, t]);

  // On both ways, so that neither brings it back
  const leave = () => Promise.all((real ? [keyboards.hid, keyboards.bluetooth] : [demo]).map((k) => k.disconnect()));

  // It has no room for what was added here. Nothing was written: let go of
  // it, and everything on screen stays as it was.
  useEffect(() => {
    if (!s.refused) return;
    // (What that one was says nothing about these changes)
    joined.current = -1;
    store.set("real", null);
    void leave();
    setReal(null);
    setUI({ conn: "trial", note: "", ioError: s.refused.reason });
  }, [s.refused]);

  // Another tab saved different unwritten edits; the last tab to save wins,
  // so say so instead of letting one tab silently replace the other
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== KEY + "draft") return;
      const st = sRef.current;
      const keep = keptBy(st);
      const differs = pending(st).length > 0 && !sameDraft(e.newValue, keep.device, keep.draft, lasts(keep));
      if (differs !== uiRef.current.otherTab) setUI({ otherTab: differs });
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);

  // Firmware update: one press, then it runs until done or rolled back
  const stage = snap.update.stage;
  useEffect(() => {
    if (!ui.fwGo) return;
    if (stage === "done" || stage === "rollback") {
      setUI({ fwGo: false });
      return;
    }
    if (stage === "manual" || updateBlock(snap.device, snap.update)) return;
    const delay = transferring(stage) ? 100 / speed : 60;
    const timer = setTimeout(() => void t.advance(), delay);
    return () => clearTimeout(timer);
  }, [ui.fwGo, snap.update, snap.device, stage, t]);

  // Keep the lights under Space and Enter on for 2.6 s after connecting
  useEffect(() => {
    if (!ui.lampAt) return;
    const timer = setTimeout(tick, 2700);
    return () => clearTimeout(timer);
  }, [ui.lampAt]);

  // `bulk`: a change of many things at once (a file, the defaults). It is
  // never written live; see packages/core/src/sync.ts.
  const edit = useCallback((f: (d: Settings) => void, group?: string, bulk = false) => {
    const d = structuredClone(sRef.current.draft);
    f(d);
    dispatch({ type: "edit", draft: d, group, bulk });
  }, []);

  const startTrial = useCallback((note = "") => {
    dispatch({ type: "reset", settings: defaults() });
    setUI({ conn: "trial", note });
  }, []);

  // Has to come from a click for a real keyboard, unless it may be used
  // already (`ask`: false). `cable`: over the cable and no other way. `chosen`:
  // this one and no other, although a write was cut off on another one. False
  // when it is not there.
  const connect = useCallback(async (to: "demo" | Way, ask = true, cable = false, chosen: OtherKeyboard | null = null) => {
    if (to === "demo" && owes()) {
      setUI({ conn: "trial", note: `${ask ? "" : boot.restored}お手元の Omnis をつなぐと、続きから使えます。` });
      return false;
    }
    const next = to === "demo" ? demo : keyboards[to];
    setJoining(true);
    // Opening the page connects by itself, and may have something to say
    if (ask) setUI({ ioError: "" });
    try {
      if (!(await next.connect(ask, cable, chosen))) return false;
    } catch (e) {
      if (to === "demo" || !(e instanceof OtherKeyboard)) setUI({ ioError: e instanceof Error ? e.message : "キーボードにつなげませんでした。" });
      // What is left stays as it is until the person has said what to do
      else if (ask) arm({ ...calm, sel: "device", other: { way: to, cable, chosen: e } });
      return false;
    } finally {
      setJoining(false);
    }
    if (to !== "demo" && isLinked(demo.snapshot())) {
      // What was tried in the demo comes along, and waits to be sent
      const { draft } = sRef.current;
      dispatch({ type: "restore", origin: defaults(), draft });
      const n = diff(defaults(), draft).length;
      setUI({ ...calm, note: n ? `デモで変えた ${n} 件は、まだ Omnis に書き込んでいません。「変更を反映」を押すと書き込みます。` : "Omnis につながりました。" });
      await demo.disconnect();
    }
    store.set("real", to === "demo" ? null : to);
    setReal(to === "demo" ? null : to);
    setUI({ conn: "device" });
    return true;
  }, []);

  // ?demo=trial / ?demo=connected open the page in that state
  useEffect(() => {
    if (qs.get("demo") === "trial" || qs.get("demo") === "unsupported") {
      if (!boot.restored) startTrial();
      return;
    }
    // The keyboard of the last visit, if it is there. When something is left to
    // write to it, that is for no other one: wait for it, as after a cable that
    // came out, and do not go on with the demo.
    const last = lastWay();
    const again = last && !qs.get("demo") && ways[last] ? last : null;
    void (async () => {
      if (again && (await connect(again, false))) return;
      // (What is left depends on that, see `judge`)
      if (sRef.current.before && keyboards.hid.snapshot().crowded) flushSync(() => judge({ type: "judged", two: true }));
      if (!owes() && takenUp(sRef.current, demo.snapshot().settings)) return;
      if (!again || !owes()) return connect("demo", false);
      keyboards[again].expect();
      setReal(again);
      const how = again === "hid" ? "左手をつなぎ直すと" : keyboards.bluetooth.returns ? "左手をそばに戻すと" : "左手をそばに戻して「Omnis をつなぐ」を押すと";
      setUI({ conn: "device", note: `${boot.restored}${how}、続きから使えます。` });
    })();
  }, [boot, startTrial, connect]);

  // Every edit made on screen comes through here. Closing the last way into
  // a layer is asked about first; a macro nothing plays any more goes away.
  // An answer can take a while, so `change` finds what it is about in the
  // settings it is given: numbers seen before may belong to something else.
  function apply(change: Change, then: Partial<UI> = {}, sure = false) {
    const before = sRef.current.draft;
    const next = structuredClone(before);
    change(next);
    const [used, left] = [playedSlots(before), playedSlots(next)];
    next.macros = next.macros.map((m, i) => (used.has(i) && !left.has(i) ? null : m));
    const problem = macroProblem(before, next);
    if (problem) return setUI({ hint: problem, capture: false });
    const lost = lostLayers(before, next);
    if (lost.length && !sure) {
      const from = anchors(before, lost[0])[0]?.ids[0] ?? null;
      setUI({ guard: { lost, from, change }, capture: false, hint: "" });
      return;
    }
    if (uiRef.current.conn === "none") startTrial();
    dispatch({ type: "edit", draft: next });
    setUI({ guard: null, note: "", hint: "", ...then });
  }
  // Keys for a combo on the layer shown, or the combo that has them already
  function link(ids: number[]) {
    const u = uiRef.current;
    const d = sRef.current.draft;
    const same = comboAt(d, { layer: u.layer, keys: ids });
    const at = u.link?.at ?? null;
    if (same >= 0) {
      act.combo(same);
      if (at !== same) setUI({ hint: registered });
      return;
    }
    const was = at === null ? null : d.combos[at];
    if (was && ids.length > 1) apply((n) => putCombo(n, was, { ...was, keys: [...ids].sort((a, b) => a - b) }));
    const from = u.link ? u.link.from : typeof u.sel === "number" ? u.sel : undefined;
    arm({ sel: "combo", slot: "out", mark: [], link: { keys: ids, at, from, ...(was && ids.length < 2 && { of: was.keys }) }, linking: ids.length < 2, capture: ids.length > 1 && !was });
  }
  // Keys pressed together, to be the ones of a combo
  const chosen = useRef({ down: new Map<string, number>(), all: new Set<number>() });
  function gather(down: readonly number[]) {
    const { all } = chosen.current;
    const u = uiRef.current;
    for (const id of down) all.add(id);
    if (down.length || !all.size) {
      if (all.size) setUI({ mark: [...all] });
      return;
    }
    const ids = [...all];
    all.clear();
    const have = u.link?.keys ?? [];
    const next = ids.length === 1 && have.includes(ids[0]) ? have.filter((k) => k !== ids[0]) : [...new Set([...have, ...ids])];
    if (next.length > 3) return setUI({ hint: "同時押しにできるのは 3 キーまでです。", mark: [] });
    link(next);
  }
  useEffect(() => {
    if (ui.linking) return;
    chosen.current.down.clear();
    chosen.current.all.clear();
  }, [ui.linking]);
  // On the keyboard itself, once it says which keys are down
  useEffect(() => {
    if (real && ui.linking) gather(live.down);
  }, [real, ui.linking, live]);

  function arm(p: Partial<UI>) {
    rec.current = notRecording;
    setUI({ rec: notRecording, hint: "", ...p });
  }

  const act = {
    dispatch: (e: SyncEvent) => dispatch(e),
    history(type: "undo" | "redo") {
      const state = sRef.current;
      const next = state[type].at(-1)?.draft;
      if (!next) return;
      const changes = diff(state.draft, next);
      const key = changes.length < 4 ? changes.find((u) => u.kind === "key") : undefined;
      const combo = changes.length === 1 && changes[0].kind === "combo" ? changes[0].slot : null;
      if (key?.kind === "key") {
        const { layer, id } = key;
        const slot = (["tap", "hold", "double", "again"] as const).find((k) => state.draft.layers[layer][id][k] !== next.layers[layer][id][k])!;
        const advance = type === "redo" && uiRef.current.advance && id + 1 < keys.length;
        arm({ ...calm, layer, sel: advance ? id + 1 : id, slot });
      } else if (combo !== null) {
        const c = next.combos[combo];
        const one = c && uiRef.current.sel !== "combos";
        arm({ ...calm, sel: one ? "combo" : "combos", slot: "out", ...(c && { layer: c.layer }), ...(one && { link: { keys: c.keys, at: combo } }) });
      } else setUI({ guard: null, capture: false });
      dispatch({ type });
    },
    edit,
    apply,
    set: setUI,
    arm,
    theme() {
      const theme = ui.theme === "dark" ? "light" : "dark";
      store.set("theme", theme);
      setUI({ theme });
    },
    caseColor(c: CaseColor) {
      store.set("case", c);
      setUI({ caseColor: c });
    },
    connect() {
      // On which way it is there, the person says
      if (owed) arm({ ...calm, sel: "device" });
      else void connect(real ?? "demo");
    },
    connectReal: (way: Way, cable = false) => void connect(way, true, cable),
    // The one that was not the one waited for, after all. `same`: it is that
    // one, with settings that were changed elsewhere, so what is left is for it.
    // Otherwise that is given up, but not before the other one is connected.
    async takeOther(same: boolean) {
      const { other } = uiRef.current;
      if (!other) return;
      givenUp.current = !same;
      setUI({ other: null });
      if (!(await connect(other.way, true, other.cable, other.chosen))) givenUp.current = false;
    },
    // Whether the keyboard that is there after an update is the one that was
    // updated. If not, it is let go of, and the settings wait for that one.
    async putBack(same: boolean) {
      setJoining(true);
      try {
        await t.putBack(same);
      } catch (e) {
        setUI({ ioError: e instanceof Error ? e.message : "更新前の設定を書き戻せませんでした。" });
      } finally {
        setJoining(false);
      }
    },
    // The demo in place of a keyboard that something is left for. Nobody can say
    // afterwards what is missing on it, so this is asked for twice.
    giveUp() {
      virtual.current = true;
      dispatch({ type: "reset", settings: defaults() });
      void connect("demo");
    },
    // Unwritten changes stay on screen as trial changes
    async disconnect() {
      store.set("real", null);
      await leave();
      const ends = [{ type: "detach", reason: "接続を切りました。" } as const, verdict(t.snapshot()) ?? []].flat();
      const left = pending(ends.reduce(sync, sRef.current)).length;
      ends.forEach(dispatch);
      setUI({
        conn: "trial",
        fwGo: false,
        note: left ? `接続を切りました。未反映の変更 ${left} 件は画面に残っています。` : "",
      });
      void t.reset();
      // Back where it began, with both ways to connect on offer
      setReal(null);
    },
    // `ready`: the next key pressed is assigned. Choosing by typing or with
    // the arrow keys only moves the selection.
    select(id: Selection, { ready = false, together = false } = {}) {
      const u = uiRef.current;
      if (u.conn === "none") startTrial("試用モードで開きました。実機には何も書き込みません。");
      if (typeof id === "number" && u.move) {
        const { target, from, change } = u.move;
        if (id === from) return setUI({ move: null, sel: id });
        const d = sRef.current.draft;
        const open = canOpen(d, target, id);
        if (!open && (d.layers[0][id].again !== undefined || d.layers.some((row) => row[id].hold !== "None")))
          return setUI({ hint: `「${keyName(d, id)}」には長押しの割り当てがあります。長押しが空いているキーを選んでください。` });
        // What the keyboard would do in the end is what counts
        const moved = moveOpener(d, target, from, id, change);
        if (!open || !keepsLayers(d, moved, target, id))
          return setUI({ hint: `「${keyName(d, id)}」に移すと、開けなくなるレイヤーがあります。別のキーを選んでください。` });
        const once = openers(moved).some((o) => o.target === target && o.how === "next" && o.ids.join() === String(id));
        return apply(
          (n) => Object.assign(n, moved),
          {
            ...calm,
            sel: change && from !== null ? from : id,
            slot: u.slot === "out" ? "tap" : u.slot,
            note: `${layerNames[target]} を開くキーを「${keyName(d, id)}」に移しました。${once ? "長押しすると、次の 1 打だけ開きます。" : ""}`,
          },
          true,
        );
      }
      if (typeof id === "number" && u.linking && u.link) {
        const has = u.link.keys.includes(id);
        if (!has && u.link.keys.length >= 3) return setUI({ hint: "同時押しにできるのは 3 キーまでです。" });
        return link(has ? u.link.keys.filter((k) => k !== id) : [...u.link.keys, id]);
      }
      if (together && typeof id === "number" && typeof u.sel === "number" && u.sel !== id) return link([u.sel, id]);
      // On the layer that is on screen, also while it is only held open
      arm({ ...calm, layer: shown.current, sel: id, slot: "tap", step: 0, capture: ready && typeof id === "number" });
    },
    clear: () => arm({ ...calm, sel: null }),
    // A panel of its own: the keyboard as a whole, the combos, or the tester
    open(sel: "device" | "tester" | "combos") {
      arm({ ...calm, sel: uiRef.current.sel === sel ? null : sel });
    },
    slot(slot: Slot, p: Partial<UI> = {}) {
      arm({ slot, capture: true, ...p });
    },
    // A new combo, from this key or from none yet
    linkFrom(id?: number) {
      if (sRef.current.draft.combos.every(Boolean)) return setUI({ hint: `同時押しは ${limits.combos} 個までです。使わないものを消してください。` });
      arm({ ...calm, sel: "combo", slot: "out", link: { keys: id === undefined ? [] : [id], at: null, from: id }, linking: true });
    },
    // Enough keys. With fewer than two there is no combo of them: it keeps the
    // ones it has.
    linkDone() {
      const { link: was, sel } = uiRef.current;
      const link = was?.of ? { keys: was.of, at: was.at } : was;
      arm({ linking: false, link, mark: [], capture: sel === "combo" && link?.at === null && link.keys.length > 1 });
    },
    // Back to where the new combo was started
    unlink() {
      const from = uiRef.current.link?.from;
      arm({ ...calm, sel: from ?? "combos", slot: "tap" });
    },
    combo(at: number) {
      const c = sRef.current.draft.combos[at];
      if (c) arm({ ...calm, sel: "combo", slot: "out", layer: c.layer, link: { keys: c.keys, at } });
    },
    // What it does, changed without leaving the list
    comboOut(at: number) {
      const u = uiRef.current;
      const c = sRef.current.draft.combos[at];
      if (c) arm(u.link?.at === at ? { ...calm } : { ...calm, slot: "out", layer: c.layer, link: { keys: c.keys, at }, capture: true });
    },
    comboLayer(at: number, layer: number) {
      const d = sRef.current.draft;
      const c = d.combos[at];
      if (!c || c.layer === layer) return;
      if (comboAt(d, { layer, keys: c.keys }) >= 0) return setUI({ hint: `${layerNames[layer]} には、同じキーの同時押しがあります。` });
      apply((n) => putCombo(n, c, { ...c, layer }), { ...calm, layer, link: uiRef.current.link && { keys: c.keys, at } });
    },
    removeCombo(at: number) {
      const c = sRef.current.draft.combos[at];
      if (c) apply((d) => putCombo(d, c, null), { ...calm, sel: "combos", note: "同時押しを消しました。" });
    },
    // Go to where an unwritten change was made
    show(u: Unit) {
      const slot = "slot" in u && typeof u.slot === "number" ? u.slot : -1;
      const { draft } = sRef.current;
      const uses = u.kind === "macro" ? macroAction(slot) : u.kind === "swap" ? draft.swaps[slot]?.key : null;
      if (u.kind === "key") arm({ ...calm, layer: u.layer, sel: u.id, slot: "tap" });
      else if (u.kind === "combo") draft.combos[slot] ? act.combo(slot) : arm({ ...calm, sel: "combos" });
      else if (uses) {
        const layer = draft.layers.findIndex((row) => row.some((b) => b.tap === uses));
        if (layer >= 0) arm({ ...calm, layer, sel: draft.layers[layer].findIndex((b) => b.tap === uses), slot: u.kind === "macro" ? "step" : "tap" });
      } else if (u.kind === "tri") arm({ ...calm, layer: 3, sel: null });
      else if (u.kind === "feel") {
        if (u.field === "comboMs" && draft.combos[0]) act.combo(0);
        else arm({ ...calm, layer: 0, sel: 34, slot: "hold" });
      } else if (u.kind === "mode" || u.kind === "power") arm({ ...calm, sel: "device" });
      else arm({ ...calm, sel: u.kind === "dial" || u.kind === "drum" ? "dial" : "ball" });
    },
    layer(i: number) {
      const u = uiRef.current;
      // It stays, whatever was held before
      tester.reset();
      const { layer, down } = t.live();
      setPassed(layer ? down : null);
      // The keys chosen for a new combo may be meant for another layer, unless
      // that one has a combo of them
      if (u.sel === "combo" && u.link?.at === null) {
        const same = registeredAt(sRef.current.draft, i, u.link.keys);
        if (same < 0) return arm({ layer: i, peek: null });
        act.combo(same);
        return setUI({ hint: registered });
      }
      arm({ ...calm, layer: i, sel: u.sel === "combo" || u.sel === "tester" ? null : u.sel });
    },
    mode(m: Settings["mode"]) {
      apply((d) => (d.mode = m));
    },
    // Give `v` to the slot that is active
    assign(v: string) {
      const u = uiRef.current;
      const d = sRef.current.draft;
      const done = { ...calm, link: u.link };
      if (u.slot === "out") {
        if (!u.link || u.link.keys.length < 2) return;
        const { at } = u.link;
        if (v === "None") return at === null ? undefined : act.removeCombo(at);
        if (at === null && d.combos.every(Boolean)) return setUI({ hint: `同時押しは ${limits.combos} 個までです。`, capture: false });
        const c = { layer: u.layer, keys: [...u.link.keys].sort((a, b) => a - b), out: v };
        return apply((n) => putCombo(n, c, c), { ...done, link: { keys: c.keys, at } });
      }
      if (typeof u.sel !== "number") return;
      const id = u.sel;
      const { tap } = d.layers[u.layer][id];
      if (u.slot === "swap") {
        const found = d.swaps.findIndex((w) => w?.key === tap && w.mod === u.swapMod);
        const at = found < 0 ? d.swaps.findIndex((w) => !w) : found;
        if (at < 0) return setUI({ hint: `キーの置き換えは ${limits.swaps} 個までです。`, capture: false });
        return apply((n) => (n.swaps[at] = v === "None" ? null : { mod: u.swapMod, key: tap, out: v }), done);
      }
      if (u.slot === "step") {
        if (!strokes(v)) return setUI({ hint: "手順には、文字・記号・ショートカットだけを入れられます。", capture: false });
        if (macroSlot(tap) === null && freeMacro(d) < 0) return setUI({ hint: `手順を登録できるのは ${limits.macros} 個までです。`, capture: false });
        const steps = macroSteps(d, tap);
        const more = stepAt(steps, u.step) === steps.length;
        return apply(
          (n) => {
            const b = n.layers[u.layer][id];
            const at = macroSlot(b.tap) ?? freeMacro(n);
            if (at < 0) return;
            n.macros[at] = { steps: putStep(macroSteps(n, b.tap), u.step, v) };
            b.tap = macroAction(at);
          },
          // Adding goes on until Esc; changing one step is a single key
          { ...done, step: more ? steps.length + 1 : u.step, capture: more && u.capture },
        );
      }
      const slot = u.slot;
      const next = u.advance && id + 1 < keys.length;
      apply(
        (n) => {
          const b = n.layers[u.layer][id];
          if (v === "None" && (slot === "double" || slot === "again")) delete b[slot];
          else b[slot] = v;
        },
        { ...done, capture: next && u.capture, sel: next ? id + 1 : id },
      );
    },
    // Several strokes from one key. What it does now becomes the first step.
    startSteps() {
      const u = uiRef.current;
      if (typeof u.sel !== "number") return;
      arm({ slot: "step", step: 0, list: false });
      const { tap } = sRef.current.draft.layers[u.layer][u.sel];
      uiRef.current = { ...u, slot: "step", step: 0 };
      if (strokes(tap)) act.assign(tap);
      setUI({ capture: true });
    },
    // Choosing from the list keeps the modifiers that are switched on
    pick(v: string) {
      const kept = rec.current.kept;
      const key = Object.hasOwn(hidUsage, v) ? v : unshifted[v];
      act.assign(kept.length && key ? chord(key === v ? kept : [...kept, "Shift"], key) : v);
    },
    keepMod(m: Mod) {
      const kept = rec.current.kept;
      rec.current = { ...notRecording, kept: kept.includes(m) ? kept.filter((k) => k !== m) : [...kept, m] };
      setUI({ rec: rec.current, capture: true });
    },
    modsOnly() {
      const kept = rec.current.kept;
      if (kept.length) act.assign(kept.length > 1 ? chord(kept, null) : kept[0]);
    },
    async profile(what: "selectProfile" | "pairProfile" | "clearProfile", i: number) {
      try {
        await t[what](i);
        // Another computer answers the virtual keyboard after a moment
        if (!real && t.snapshot().device.profiles[i].state === "ペアリング待ち")
          setTimeout(() => demo.simulatePaired(["MacBook", "デスクトップ PC", "iPad"][i]), 2200 / speed);
      } catch (e) {
        setUI({ ioError: e instanceof Error ? e.message : "接続先を変更できませんでした。" });
      }
    },
    reset(what: "dial" | "ball") {
      const { dial, drum, pointer, scroll } = defaults();
      edit((d) => Object.assign(d, what === "dial" ? { dial, drum } : { pointer, scroll }));
    },
    syncMode(mode: SyncMode) {
      store.set("mode", mode);
      dispatch({ type: "mode", mode });
    },
    physical(on: boolean) {
      store.set("physical", on ? null : "off");
      setUI({ physical: on, hint: "" });
    },
    async fwStart() {
      try {
        if (stage === "rollback" || stage === "done") await t.reset();
        if (await t.prepare()) setUI({ fwGo: true });
      } catch (e) {
        setUI({ ioError: e instanceof Error ? e.message : "更新を始められませんでした。" });
      }
    },
    fwCancel() {
      setUI({ fwGo: false });
      void t.reset();
    },
    fwManual() {
      void t.advance();
    },
    exportFile() {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([settingsFile(sRef.current.draft)], { type: "application/json" }));
      a.download = "omnis.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setUI({ ioMsg: "omnis.json を保存しました。" });
    },
  };

  useEffect(watchFocus, []);
  // The press of a key that may turn out to open a layer
  const lead = useRef<KeyboardEvent | null>(null);
  // Keyboard: recording an assignment, the tester, shortcuts, and choosing
  // the key to edit by pressing it
  useEffect(() => {
    function capture(e: KeyboardEvent | null): "off" | "wait" | "taken" {
      const u = uiRef.current;
      if (!u.capture) {
        rec.current = { ...notRecording, kept: rec.current.kept };
        return "off";
      }
      const c = captureKey(
        e
          ? {
              type: e.type === "keyup" ? "keyup" : "keydown",
              key: e.key,
              code: e.code,
              keyCode: e.keyCode,
              isComposing: e.isComposing,
              repeat: e.repeat,
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              altKey: e.altKey,
              shiftKey: e.shiftKey,
            }
          : { type: "blur", key: "" },
        rec.current,
        sRef.current.draft.mode,
      );
      if (c.rec !== rec.current) setUI({ rec: c.rec });
      rec.current = c.rec;
      if (c.kind === "cancel") {
        e?.preventDefault();
        setUI({ capture: false, hint: "" });
        return "taken";
      }
      if (c.kind === "assign") {
        e?.preventDefault();
        act.assign(c.action);
        return "taken";
      }
      // Alt on its own would open the menu of a Windows browser
      if (e?.key === "Alt") e.preventDefault();
      if (e?.key === "Tab" && e.type === "keydown") setUI({ capture: false });
      return "wait";
    }
    // A press that belongs to the control that has the focus
    const native = (e: KeyboardEvent) => focusKind() === "text" || (focusKind() === "keyboard" && presses(e));
    // The tester takes the keys Omnis has. Shortcuts stay with the browser.
    // Elsewhere they only say which layer is open. A key that opens one does
    // that while it is held, and what it does otherwise when it is let go of
    // before that, as on the keyboard.
    function test(e: KeyboardEvent) {
      const taken = tester.type(e, native(e) || e.isComposing);
      const press = lead.current;
      if (e.type === "keyup" && press?.code === e.code) {
        lead.current = null;
        e.preventDefault();
        if (!following || play.layer) return true;
        if (presses(press)) (document.activeElement as HTMLElement).click();
        else strike(press);
        return true;
      }
      if (!taken) return false;
      if (testing) {
        e.preventDefault();
        return true;
      }
      const id = position(e.code);
      if (!following || e.type === "keyup" || id === null) return false;
      const { tap, hold } = sRef.current.draft.layers[0][id];
      if (!layerOf(tap) && !layerOf(hold)) return false;
      if (!e.repeat) lead.current = e;
      e.preventDefault();
      return true;
    }
    // The keys of a new combo, pressed instead of clicked. A keyboard that is
    // connected tells which they are; what they type is not wanted here.
    function choose(e: KeyboardEvent) {
      const u = uiRef.current;
      if (!u.linking || u.capture) return false;
      const { down } = chosen.current;
      const { taken } = follow(down, e, native(e) || e.isComposing);
      if (!taken) return false;
      e.preventDefault();
      if (!real || !linked) gather([...new Set(down.values())]);
      return true;
    }
    function onKeyUp(e: KeyboardEvent) {
      if (!test(e) && !choose(e)) capture(e);
    }
    // Switching windows (Cmd+Tab, Alt+Tab) releases the modifier elsewhere
    function onBlur() {
      lead.current = null;
      capture(null);
      tester.reset();
      chosen.current.down.clear();
      chosen.current.all.clear();
    }
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (!test(e) && !choose(e)) strike(e);
    }
    function strike(e: KeyboardEvent) {
      const u = uiRef.current,
        st = sRef.current;
      const recording = capture(e);
      if (recording === "taken" || e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      const typing = focusKind() === "text";
      const key = e.key.toLowerCase();
      if (mod && !e.altKey) {
        if (key === "s" && !e.shiftKey) {
          e.preventDefault();
          if (st.attached && pending(st).length && !st.writing) dispatch({ type: "commit" });
          return;
        }
        if (key === "z" || (key === "y" && e.ctrlKey && !e.shiftKey)) {
          if (e.target instanceof HTMLInputElement && e.target.type === "text" && e.target.value) return;
          e.preventDefault();
          if (!u.fwGo) act.history(e.shiftKey || key === "y" ? "redo" : "undo");
          return;
        }
      }
      if (recording === "wait") return;
      if (!u.fwGo && ((mod && key === "k") || (!typing && !mod && e.key === "/"))) {
        e.preventDefault();
        // On the screen at once, so that the next key typed is part of the search
        flushSync(() => {
          if (typeof u.sel !== "number" && !u.link) arm({ ...calm, sel: u.lastKey, slot: "tap", list: true });
          else setUI({ list: true });
        });
        document.querySelector<HTMLInputElement>("#search")?.select();
        return;
      }
      if (e.key === "Escape") {
        tester.reset();
        // One step back: a question, choosing on the canvas, the selection
        if (u.guard) setUI({ guard: null });
        else if (u.move) setUI({ move: null, hint: "" });
        else if (u.linking && u.link?.at != null) act.linkDone();
        else if (u.sel === "combo" && u.link?.at === null) act.unlink();
        else if (u.sel === "combos" && u.link) arm({ ...calm });
        else if (!u.fwGo) arm({ ...calm, sel: null, note: "", ioMsg: "" });
        return;
      }
      const pick = pickKey(st.draft, e, {
        enabled: u.physical && !u.fwGo,
        // Another layer is held open: what is typed there comes from it
        blocked: u.guard !== null || u.linking || u.move !== null || u.sel === "tester" || shown.current !== u.layer,
        focus: focusKind(),
        layer: u.layer,
        selected: typeof u.sel === "number" ? u.sel : null,
      });
      if (pick.kind === "select") {
        e.preventDefault();
        if (u.conn === "none") startTrial("試用モードで開きました。実機には何も書き込みません。");
        const n = pick.matches.length;
        arm({
          ...calm,
          sel: pick.id,
          slot: pick.side,
          hint: n > 1 ? `同じ割り当てが ${n} か所にあります（${pick.index + 1}/${n}）。もう一度押すと次へ移ります。` : "",
        });
      } else if (pick.kind === "missing") {
        setUI({
          hint: pick.elsewhere
            ? `「${legend(pick.action, st.draft.mode)}」は 0${pick.elsewhere.layer + 1} ${layerNames[pick.elsewhere.layer]} にあります。`
            : `「${legend(pick.action, st.draft.mode)}」はどのレイヤーにもありません。`,
        });
      }
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  });

  // `layer`: the one on screen. `held`: keys that are down for it now
  return {
    ui, s, snap, real, joining, linked, supported, reduce, act, tester, layer, held: held?.down ?? [],
    // Something is left for a real keyboard, and none is chosen now
    owed,
    // Whether the one that is there was updated is not known
    asking,
    // Several are on a cable, so none of them is opened by itself
    crowded: !!cable.crowded,
    // It went away, and this browser cannot find it by itself
    byHand: real !== null && !linked && !keyboards[real].returns,
  };
}

export type Studio = ReturnType<typeof useStudio>;
