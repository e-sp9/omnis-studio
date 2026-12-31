import { describe, expect, it } from "vitest";
import { actionOf, captureKey, defaults, notRecording, pickKey, type PickContext, type Recording } from "./index";

const s = defaults();
const ctx = (patch: Partial<PickContext> = {}): PickContext => ({
  enabled: true,
  blocked: false,
  focus: "none",
  layer: 0,
  selected: null,
  ...patch,
});

describe("choosing a key by pressing it", () => {
  it("selects the key with that assignment on the layer shown", () => {
    expect(pickKey(s, { key: "q" }, ctx())).toMatchObject({ kind: "select", id: 0, side: "tap" });
    expect(pickKey(s, { key: "J" }, ctx())).toMatchObject({ kind: "select", id: 16 });
    expect(pickKey(s, { key: ";" }, ctx())).toMatchObject({ kind: "select", id: 19 });
    expect(pickKey(s, { key: " " }, ctx())).toMatchObject({ kind: "select", id: 34 });
    expect(pickKey(s, { key: "Enter" }, ctx())).toMatchObject({ kind: "select", id: 38 });
    // Nav layer: arrows and named keys
    expect(pickKey(s, { key: "ArrowUp" }, ctx({ layer: 3 }))).toMatchObject({ kind: "select", id: 7 });
    expect(pickKey(s, { key: "Backspace" }, ctx({ layer: 3 }))).toMatchObject({ kind: "select", id: 22 });
  });
  it("cycles through keys that share an assignment", () => {
    // "[" is on two keys of the Numbers layer
    const first = pickKey(s, { key: "[" }, ctx({ layer: 1 }));
    expect(first).toMatchObject({ kind: "select", id: 6, matches: [6, 16], index: 0 });
    expect(pickKey(s, { key: "[" }, ctx({ layer: 1, selected: 6 }))).toMatchObject({ id: 16, index: 1 });
    expect(pickKey(s, { key: "[" }, ctx({ layer: 1, selected: 16 }))).toMatchObject({ id: 6, index: 0 });
  });
  it("falls back to hold assignments and tells where a missing one lives", () => {
    const custom = structuredClone(s);
    custom.layers[0][5].hold = "Esc";
    expect(pickKey(custom, { key: "Escape" }, ctx())).toMatchObject({ kind: "ignore", reason: "reserved" });
    custom.layers[0][7].hold = "Del";
    expect(pickKey(custom, { key: "Delete" }, ctx())).toMatchObject({ kind: "select", id: 7, side: "hold" });
    expect(pickKey(s, { key: "1" }, ctx())).toEqual({
      kind: "missing",
      action: "1",
      elsewhere: { layer: 1, ids: [0] },
    });
    expect(pickKey(s, { key: "€" }, ctx())).toEqual({ kind: "missing", action: "€", elsewhere: null });
  });
  it.each([
    ["off", { key: "q" }, { enabled: false }],
    ["blocked", { key: "q" }, { blocked: true }],
    ["composing", { key: "q", isComposing: true }, {}],
    ["composing", { key: "Process", keyCode: 229 }, {}],
    ["repeat", { key: "q", repeat: true }, {}],
    ["shortcut", { key: "r", metaKey: true }, {}],
    ["shortcut", { key: "r", ctrlKey: true }, {}],
    ["shortcut", { key: "q", altKey: true }, {}],
    ["reserved", { key: "Tab" }, {}],
    ["reserved", { key: "Shift" }, {}],
    ["reserved", { key: "Meta" }, {}],
    ["reserved", { key: "F5" }, { layer: 3 }],
    ["reserved", { key: "F12" }, { layer: 3 }],
    ["focus", { key: "q" }, { focus: "text" }],
    ["focus", { key: "q" }, { focus: "keyboard" }],
    ["focus", { key: " " }, { focus: "control" }],
    ["focus", { key: "Enter" }, { focus: "control" }],
    ["focus", { key: " " }, { focus: "board" }],
    ["focus", { key: "ArrowLeft" }, { focus: "board", layer: 3 }],
    ["unknown", { key: "AudioVolumeUp" }, {}],
  ] as const)("ignores %s: %o", (reason, input, patch) => {
    expect(pickKey(s, input, ctx(patch))).toEqual({ kind: "ignore", reason });
  });
  it("still selects printable keys after a pointer click on a button or key", () => {
    expect(pickKey(s, { key: "w" }, ctx({ focus: "control" }))).toMatchObject({ id: 1 });
    expect(pickKey(s, { key: "w" }, ctx({ focus: "board" }))).toMatchObject({ id: 1 });
  });
  it("finds a key by a language key, and leaves one that nothing has to the computer", () => {
    const own = structuredClone(s);
    own.layers[0][20].tap = "Eisu";
    const eisu = { key: "Eisu", code: "Lang2" };
    expect(pickKey(own, eisu, ctx({}))).toMatchObject({ kind: "select", id: 20 });
    expect(pickKey(own, eisu, ctx({ layer: 1 }))).toMatchObject({ kind: "missing", elsewhere: { layer: 0, ids: [20] } });
    expect(pickKey(s, eisu, ctx({}))).toEqual({ kind: "ignore", reason: "reserved" });
  });
  it("names keys the way the editor does", () => {
    expect(["a", "Z", " ", "PageDown", "Delete", "Escape", "Unidentified"].map(actionOf)).toEqual([
      "A",
      "Z",
      "Space",
      "PgDn",
      "Del",
      null,
      null,
    ]);
  });
});

describe("pressing a key to assign it", () => {
  type Ev = Parameters<typeof captureKey>[0];
  const m = { metaKey: true }, c = { ctrlKey: true }, a = { altKey: true }, h = { shiftKey: true };
  const down = (key: string, mods: Partial<Ev> = {}): Ev => ({ type: "keydown", key, ...mods });
  const up = (key: string, mods: Partial<Ev> = {}): Ev => ({ type: "keyup", key, ...mods });
  // Feed events in order, the way a browser sends them; collect each result
  const run = (events: Ev[], mode: "Mac" | "Windows" = "Mac", kept: Recording["kept"] = []) => {
    let rec: Recording = { ...notRecording, kept };
    return events.map((e) => {
      const r = captureKey(e, rec, mode);
      rec = r.rec;
      return r.kind === "assign" ? r.action : r.kind === "wait" && rec.kept.length && !rec.down.length ? rec.kept.join("+") + "+" : r.kind;
    });
  };
  it.each([
    [{ key: "z", metaKey: true }, "pass"],
    [{ key: "z", metaKey: true, shiftKey: true }, "pass"],
    [{ key: "y", ctrlKey: true }, "pass"],
    [{ key: "Tab" }, "pass"],
    [{ key: "a", isComposing: true }, "pass"],
    [{ key: "Process", keyCode: 229 }, "pass"],
    [{ key: "a", repeat: true }, "pass"],
    [{ key: "AudioVolumeUp" }, "pass"],
    [{ key: "Escape" }, "cancel"],
  ] as const)("leaves %o alone (%s)", (input, kind) => expect(captureKey({ type: "keydown", ...input }, notRecording, "Mac")).toMatchObject({ kind }));
  it("assigns plain keys", () => {
    expect(["q", " ", "ArrowUp", "F5", "Backspace", "7", ";"].map((k) => run([down(k)])[0])).toEqual(["Q", "Space", "↑", "F5", "Bksp", "7", ";"]);
  });
  it.each([
    // Chrome and Firefox on a Mac, with the IME off and on
    [{ key: "Eisu", code: "Lang2" }, "Eisu"],
    [{ key: "Eisu", code: "Lang2", keyCode: 229 }, "Eisu"],
    [{ key: "Alphanumeric", code: "" }, "Eisu"],
    [{ key: "KanaMode", code: "Lang1" }, "Kana"],
    [{ key: "KanjiMode", code: "Lang1" }, "Kana"],
    [{ key: "Process", code: "Lang1", keyCode: 229 }, "Kana"],
    // A Japanese keyboard on Windows
    [{ key: "Convert", code: "Convert" }, "Henkan"],
    [{ key: "Process", code: "NonConvert", keyCode: 229 }, "Muhenkan"],
  ])("takes a language key in one press: %o", (input, action) => {
    expect(run([down(input.key, input)])).toEqual([action]);
    // While a word is being composed the key belongs to the IME
    expect(run([down(input.key, { ...input, isComposing: true })])).toEqual(["pass"]);
  });
  it("takes a whole shortcut in one press", () => {
    expect(run([down("Meta", m), down("Shift", { ...m, ...h }), down("$", { ...m, ...h, code: "Digit4" }), up("Shift", m), up("Meta")])).toEqual(["wait", "wait", "Primary+Shift+4", "pass", "pass"]);
    expect(run([down("Control", c), down("c", c), up("c", c), up("Control")])).toEqual(["wait", "Ctrl+C", "pass", "pass"]);
    expect(run([down("Control", c), down("c", c)], "Windows")).toEqual(["wait", "Primary+C"]);
    expect(run([down("Meta", m), down("e", m)], "Windows")).toEqual(["wait", "GUI+E"]);
    expect(run([down("Alt", a), down("¡", { ...a, code: "Digit1" })])).toEqual(["wait", "Alt+1"]);
    expect(run([down("Alt", a), down("å", { ...a, code: "KeyA" })])).toEqual(["wait", "Alt+A"]);
    expect(run([down("Meta", m), down("ArrowLeft", m)])).toEqual(["wait", "Primary+←"]);
  });
  it("assigns the character Shift types, and keeps Shift with letters and named keys", () => {
    expect(run([down("Shift", h), down("!", { ...h, code: "Digit1" }), up("Shift")])).toEqual(["wait", "!", "pass"]);
    expect(run([down("Shift", h), down("A", h)])).toEqual(["wait", "Shift+A"]);
    expect(run([down("Shift", h), down("Enter", h)])).toEqual(["wait", "Shift+Enter"]);
  });
  it("assigns a modifier pressed and released on its own, on release", () => {
    expect(run([down("Shift", h), up("Shift")])).toEqual(["wait", "Shift"]);
    expect(run([down("Meta", m), up("Meta")])).toEqual(["wait", "GUI"]);
    expect(run([down("Control", c), up("Control")])).toEqual(["wait", "Ctrl"]);
    expect(run([down("Alt", a), down("Alt", { ...a, repeat: true }), up("Alt")])).toEqual(["wait", "pass", "Alt"]);
  });
  it("keeps the modifiers of a shortcut the system took, and completes them with the next key", () => {
    const taken = [down("Meta", m), down("Shift", { ...m, ...h }), up("Shift", m), up("Meta")];
    expect(run(taken)).toEqual(["wait", "wait", "pass", "Primary+Shift+"]);
    expect(run([...taken, down("4", { code: "Digit4" })]).at(-1)).toBe("Primary+Shift+4");
    expect(run([down("5")], "Mac", ["Primary", "Alt"])).toEqual(["Primary+Alt+5"]);
    // A modifier pressed on its own joins them
    expect(run([down("Shift", h), up("Shift")], "Mac", ["Primary"])).toEqual(["wait", "Primary+Shift+"]);
  });
  it("forgets modifiers that are down after composition, Escape or a window switch", () => {
    expect(run([down("Shift", h), down("Process", { keyCode: 229 }), up("Shift")])).toEqual(["wait", "pass", "pass"]);
    expect(run([down("Meta", m), down("Escape", m), up("Meta")])).toEqual(["wait", "cancel", "pass"]);
    expect(run([down("Meta", m), { type: "blur", key: "" }, up("Meta")])).toEqual(["wait", "pass", "pass"]);
  });
});
