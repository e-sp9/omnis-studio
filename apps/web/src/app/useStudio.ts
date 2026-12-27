import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  chemistries,
  defaults,
  diff,
  initialSync,
  keys,
  captureKey,
  pending,
  pickKey,
  restoreDraft,
  runWrite,
  saveDraft,
  sameDraft,
  settingsFile,
  sync,
  transferring,
  updateBlock,
  type FocusKind,
  type Settings,
  type SyncEvent,
  type SyncMode,
} from "@omnis/core";
import { groups, layerNames, type CaseColor, type Selection } from "@omnis/ui/proof";
import { backend } from "../sources";

export type Conn = "none" | "trial" | "device";
export type View = "keymap" | "firmware";
export type Overlay = null | "device";
export type UI = {
  theme: "light" | "dark";
  caseColor: CaseColor;
  view: View;
  conn: Conn;
  layer: number;
  sel: Selection | null;
  slot: "tap" | "hold";
  lastKey: number;
  advance: boolean;
  capture: boolean;
  overlay: Overlay;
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
};

const actionSet = new Set(["None", ...groups.flatMap((g) => g[1])]);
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
    view: qs.get("view") === "firmware" ? "firmware" : "keymap",
    conn: "none",
    layer: 0,
    sel: 13,
    advance: false,
    lastKey: 13,
    slot: "tap",
    capture: false,
    overlay: null,
    physical: store.get("physical") !== "off",
    browser: qs.get("demo") === "unsupported" ? "no" : "auto",
    lampAt: 0,
    note: "",
    hint: "",
    ioMsg: "",
    ioError: "",
    fwGo: false,
    otherTab: false,
  };
}

// Restore unwritten edits saved by an earlier visit
function initialSyncState() {
  const mode: SyncMode = store.get("mode") === "live" ? "live" : "batch";
  const text = store.get("draft");
  let s = initialSync(defaults(), mode);
  let restored = "";
  let ioError = "";
  if (text) {
    const r = restoreDraft(text);
    if (r.ok) {
      s = sync(s, { type: "restore", origin: r.saved.origin, draft: r.saved.draft });
      restored = `前回の未反映の変更 ${r.count} 件を復元しました。`;
    } else {
      store.set("draft", null);
      ioError = `保存した変更を破棄しました。${r.reason}`;
    }
  }
  return { s, restored, ioError };
}

function focusKind(): FocusKind {
  const a = document.activeElement;
  if (!a || a === document.body || a === document.documentElement) return "none";
  if (a.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return "text";
  if (a.closest(".board-area [data-part]")) return "board";
  if (a.matches(":focus-visible")) return "keyboard";
  return "control";
}

export function useStudio() {
  const t = backend.transport;
  const snap = useSyncExternalStore(t.subscribe, t.snapshot);
  const boot = useMemo(initialSyncState, []);
  const [s, dispatch] = useReducer(sync, boot.s);
  const [ui, setUI] = useReducer(
    (u: UI, p: Partial<UI>) => ({ ...u, ...p, lastKey: typeof p.sel === "number" ? p.sel : u.lastKey }),
    undefined,
    initialUI,
  );
  const [reduce, setReduce] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const sRef = useRef(s);
  sRef.current = s;
  // A modifier held down on its own while "press a key to assign" waits
  const alone = useRef<string | null>(null);

  const linked = ui.conn === "device" && snap.device.link !== "未接続";
  const supported = ui.browser === "auto" ? backend.supported() : ui.browser === "ok";

  // Restored edits are rebased when the demo keyboard attaches.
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

  useEffect(() => {
    document.title = `RYOTA KATADA / OMNIS STUDIO / ${ui.view === "keymap" ? "KEYMAP" : "FIRMWARE"}`;
  }, [ui.view]);

  // Run the write the reducer asked for, then report the result
  useEffect(() => {
    const w = s.writing;
    if (!w) return;
    let live = true;
    void runWrite(w, (x) => t.write(x), { timeoutMs: 2500 }).then((e) => live && dispatch(e));
    return () => {
      live = false;
    };
  }, [s.writing, t]);

  // The keyboard went away
  useEffect(() => {
    if (s.attached && !linked) dispatch({ type: "detach" });
  }, [s.attached, linked]);

  // Keep unwritten edits across a reload. What is saved already (restored
  // on opening, or saved by another tab) is not saved again, so opening a
  // second tab does not look like a change to the first.
  useEffect(() => {
    if (!sameDraft(store.get("draft"), s.device, s.draft)) store.set("draft", saveDraft(s.device, s.draft));
    // This tab's changes are the saved ones again
    if (uiRef.current.otherTab) setUI({ otherTab: false });
  }, [s.device, s.draft]);

  // Another tab saved different unwritten edits; the last tab to save wins,
  // so say so instead of letting one tab silently replace the other
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== KEY + "draft") return;
      const st = sRef.current;
      const differs = pending(st).length > 0 && !sameDraft(e.newValue, st.device, st.draft);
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

  const connect = useCallback(async () => {
    await t.connect("USB + BLE");
    const device = await t.read();
    dispatch({ type: "attach", device });
    setUI({ conn: "device", overlay: null, lampAt: Date.now() });
  }, [t]);

  // ?demo=trial / ?demo=connected open the page in that state
  useEffect(() => {
    if (qs.get("demo") === "trial" || qs.get("demo") === "unsupported") {
      if (!boot.restored) startTrial();
    } else if (backend.kind === "mock") void connect();
  }, [boot, startTrial, connect]);

  const act = {
    dispatch: (e: SyncEvent) => dispatch(e),
    history(type: "undo" | "redo") {
      const state = sRef.current;
      const next = type === "undo" ? state.undo.at(-1)?.draft : state.redo.at(-1);
      if (!next) return;
      const changes = diff(state.draft, next);
      const key = changes[0];
      if (changes.length === 1 && key.kind === "key") {
        const { layer, id } = key;
        const tapChanged = state.draft.layers[layer][id].tap !== next.layers[layer][id].tap;
        const advance = type === "redo" && uiRef.current.advance && id + 1 < keys.length;
        setUI({ layer, sel: advance ? id + 1 : id, slot: tapChanged ? "tap" : "hold", hint: "" });
      }
      dispatch({ type });
    },
    edit,
    set: setUI,
    theme() {
      const theme = ui.theme === "dark" ? "light" : "dark";
      store.set("theme", theme);
      setUI({ theme });
    },
    caseColor(c: CaseColor) {
      store.set("case", c);
      setUI({ caseColor: c });
    },
    view(v: View) {
      setUI({ view: v, overlay: null, capture: false });
    },
    connect: () => void connect(),
    // Unwritten changes stay on screen as trial changes
    async disconnect() {
      const left = pending(sRef.current).length;
      await t.disconnect();
      dispatch({ type: "detach", reason: "接続を切りました。" });
      setUI({
        conn: "trial",
        overlay: null,
        fwGo: false,
        note: left ? `接続を切りました。未反映の変更 ${left} 件は画面に残っています。` : "",
      });
      void t.reset();
    },
    select(id: Selection) {
      const u = uiRef.current;
      if (u.conn === "none") startTrial("試用モードで開きました。実機には何も書き込みません。");
      setUI({ sel: id, slot: "tap", capture: false, hint: "" });
    },
    layer(i: number) {
      setUI({ layer: i, hint: "" });
    },
    mode(m: Settings["mode"]) {
      if (uiRef.current.conn === "none") startTrial();
      edit((d) => {
        d.mode = m;
      });
    },
    assign(v: string) {
      const u = uiRef.current;
      if (typeof u.sel !== "number") return;
      const id = u.sel;
      edit((d) => {
        d.layers[u.layer][id][u.slot] = v;
      });
      setUI({
        capture: u.advance && u.capture && id + 1 < keys.length,
        sel: u.advance && id + 1 < keys.length ? id + 1 : id, note: "", hint: "",
      });
    },
    revertDial() {
      edit((d) => {
        d.dial = { ...sRef.current.device.dial };
      });
    },
    revertBall() {
      edit((d) => {
        d.pointer = { ...sRef.current.device.pointer };
      });
    },
    syncMode(mode: SyncMode) {
      store.set("mode", mode);
      dispatch({ type: "mode", mode });
    },
    physical(on: boolean) {
      store.set("physical", on ? null : "off");
      setUI({ physical: on, hint: "" });
    },
    fwStart() {
      if (stage === "rollback" || stage === "done") void t.reset();
      setUI({ fwGo: true });
    },
    fwCancel() {
      setUI({ fwGo: false });
      void t.reset();
    },
    fwManual() {
      void t.advance();
    },
    chem(type: (typeof chemistries)[number]) {
      backend.mock.simulate({ type });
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

  // Keyboard: capture, shortcuts, and choosing the key to edit by pressing it
  useEffect(() => {
    // Shortcuts must still pass through captureKey to clear a pending lone modifier.
    function capture(e: KeyboardEvent | null) {
      const u = uiRef.current;
      if (!u.capture || typeof u.sel !== "number") {
        alone.current = null;
        return false;
      }
      const c = captureKey(
        e
          ? {
              type: e.type === "keyup" ? "keyup" : "keydown",
              key: e.key,
              keyCode: e.keyCode,
              isComposing: e.isComposing,
              repeat: e.repeat,
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              altKey: e.altKey,
              shiftKey: e.shiftKey,
            }
          : { type: "blur", key: "" },
        alone.current,
      );
      alone.current = c.alone;
      if (c.kind === "cancel") {
        e?.preventDefault();
        setUI({ capture: false, hint: "" });
      } else if (c.kind === "assign") {
        e?.preventDefault();
        if (actionSet.has(c.action)) act.assign(c.action);
        else setUI({ hint: `「${c.action}」は割り当てられません。別のキーを押してください。` });
      }
      return true;
    }
    function onKeyUp(e: KeyboardEvent) {
      capture(e);
    }
    // Switching windows (Cmd+Tab, Alt+Tab) releases the modifier elsewhere
    function onBlur() {
      capture(null);
    }
    function onKey(e: KeyboardEvent) {
      const u = uiRef.current,
        st = sRef.current;
      if (e.defaultPrevented) return;
      const capturing = capture(e);
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      const typing = focusKind() === "text";
      const key = e.key.toLowerCase();
      if (u.view === "keymap" && mod && !e.altKey) {
        if (key === "s" && !e.shiftKey) {
          e.preventDefault();
          if (st.attached && pending(st).length && !st.writing) dispatch({ type: "commit" });
          return;
        }
        if (key === "z" || (key === "y" && e.ctrlKey && !e.shiftKey)) {
          if (e.target instanceof HTMLInputElement && e.target.type === "text" && e.target.value) return;
          e.preventDefault();
          act.history(e.shiftKey || key === "y" ? "redo" : "undo");
          return;
        }
      }
      if (capturing) return;
      if (u.view === "keymap" && !u.overlay && ((mod && e.key.toLowerCase() === "k") || (!typing && e.key === "/"))) {
        e.preventDefault();
        const field = document.querySelector<HTMLInputElement>("#search");
        if (field) field.select();
        else {
          setUI({ sel: u.lastKey, slot: "tap" });
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#search")?.select());
        }
        return;
      }
      if (e.key === "Escape") {
        if (u.view === "firmware" && !u.overlay) return;
        if (u.overlay) {
          document.querySelector<HTMLButtonElement>(".device > button")?.focus();
          setUI({ overlay: null });
        } else setUI({ sel: null, hint: "", note: "", ioMsg: "" });
        return;
      }
      const pick = pickKey(st.draft, e, {
        enabled: u.physical && u.view === "keymap",
        blocked: u.overlay !== null || u.capture,
        focus: focusKind(),
        layer: u.layer,
        selected: u.sel,
      });
      if (pick.kind === "select") {
        e.preventDefault();
        if (u.conn === "none") startTrial("試用モードで開きました。実機には何も書き込みません。");
        const n = pick.matches.length;
        setUI({
          sel: pick.id,
          slot: pick.side,
          capture: false,
          hint: n > 1 ? `同じ割り当てが ${n} か所にあります（${pick.index + 1}/${n}）。もう一度押すと次へ移ります。` : "",
        });
      } else if (pick.kind === "missing") {
        setUI({
          hint: pick.elsewhere
            ? `「${pick.action}」は 0${pick.elsewhere.layer + 1} ${layerNames[pick.elsewhere.layer].toUpperCase()} にあります。`
            : `「${pick.action}」はどのレイヤーにもありません。`,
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

  return { ui, s, snap, linked, supported, reduce, act };
}

export type Studio = ReturnType<typeof useStudio>;
