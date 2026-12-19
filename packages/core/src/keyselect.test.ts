import { describe, expect, it } from "vitest";
import { actionOf, captureKey, defaults, pickKey, type PickContext } from "./index";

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
  const down = (key: string, mods: Partial<Ev> = {}): Ev => ({ type: "keydown", key, ...mods });
  const up = (key: string, mods: Partial<Ev> = {}): Ev => ({ type: "keyup", key, ...mods });
  // Feed events in order, the way a browser sends them; collect each result
  const run = (events: Ev[]) => {
    let alone: string | null = null;
    return events.map((e) => {
      const c = captureKey(e, alone);
      alone = c.alone;
      return c.kind === "assign" ? c.action : c.kind;
    });
  };
  it.each([
    [{ key: "r", metaKey: true }, "pass"],
    [{ key: "r", ctrlKey: true }, "pass"],
    [{ key: "q", altKey: true }, "pass"],
    [{ key: "a", isComposing: true }, "pass"],
    [{ key: "Process", keyCode: 229 }, "pass"],
    [{ key: "a", repeat: true }, "pass"],
    [{ key: "Escape" }, "cancel"],
  ] as const)("leaves %o alone (%s)", (input, kind) => expect(captureKey({ type: "keydown", ...input }, null)).toMatchObject({ kind }));
  it("assigns plain keys", () => {
    expect(run([down("q")])).toEqual(["Q"]);
    expect(run([down("Tab")])).toEqual(["Tab"]);
    expect(run([down(" ")])).toEqual(["Space"]);
  });
  it("passes shortcuts through in the order a browser sends them", () => {
    // Cmd+R, Ctrl+C, Option+Q, Cmd+Shift+R: no key down is taken, nothing is assigned
    expect(run([down("Meta", { metaKey: true }), down("r", { metaKey: true }), up("r", { metaKey: true }), up("Meta")])).toEqual(["pass", "pass", "pass", "pass"]);
    expect(run([down("Control", { ctrlKey: true }), down("c", { ctrlKey: true }), up("c", { ctrlKey: true }), up("Control")])).toEqual(["pass", "pass", "pass", "pass"]);
    expect(run([down("Alt", { altKey: true }), down("œ", { altKey: true }), up("œ", { altKey: true }), up("Alt")])).toEqual(["pass", "pass", "pass", "pass"]);
    expect(
      run([
        down("Meta", { metaKey: true }),
        down("Shift", { metaKey: true, shiftKey: true }),
        down("r", { metaKey: true, shiftKey: true }),
        up("Shift", { metaKey: true }),
        up("Meta"),
      ]),
    ).toEqual(["pass", "pass", "pass", "pass", "pass"]);
  });
  it("assigns the character Shift types, never Shift itself", () => {
    expect(run([down("Shift", { shiftKey: true }), down("!", { shiftKey: true }), up("!", { shiftKey: true }), up("Shift")])).toEqual(["pass", "!", "pass", "pass"]);
    expect(run([down("Shift", { shiftKey: true }), down("?", { shiftKey: true }), up("Shift")])).toEqual(["pass", "?", "pass"]);
    expect(run([down("Shift", { shiftKey: true }), down("A", { shiftKey: true }), up("Shift")])).toEqual(["pass", "A", "pass"]);
  });
  it("assigns a modifier pressed and released on its own, on release", () => {
    expect(run([down("Shift", { shiftKey: true }), up("Shift")])).toEqual(["pass", "Shift"]);
    expect(run([down("Meta", { metaKey: true }), up("Meta")])).toEqual(["pass", "GUI"]);
    expect(run([down("Control", { ctrlKey: true }), up("Control")])).toEqual(["pass", "Ctrl"]);
    expect(run([down("Alt", { altKey: true }), up("Alt")])).toEqual(["pass", "Alt"]);
    // Holding it down long enough to repeat still counts
    expect(run([down("Meta", { metaKey: true }), down("Meta", { metaKey: true, repeat: true }), up("Meta")])).toEqual(["pass", "pass", "GUI"]);
  });
  it("forgets a modifier held on its own after composition, Escape or a window switch", () => {
    expect(run([down("Shift", { shiftKey: true }), down("Process", { keyCode: 229 }), up("Shift")])).toEqual(["pass", "pass", "pass"]);
    expect(run([down("Meta", { metaKey: true }), down("Escape", { metaKey: true }), up("Meta")])).toEqual(["pass", "cancel", "pass"]);
    expect(run([down("Meta", { metaKey: true }), { type: "blur", key: "" }, up("Meta")])).toEqual(["pass", "pass", "pass"]);
    // Releasing a different modifier does not assign the first one
    expect(run([down("Control", { ctrlKey: true }), down("Shift", { ctrlKey: true, shiftKey: true }), up("Shift", { ctrlKey: true }), up("Control")])).toEqual(["pass", "pass", "pass", "pass"]);
  });
});
