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
  it.each([
    [{ key: "r", metaKey: true }, "pass"],
    [{ key: "r", ctrlKey: true }, "pass"],
    [{ key: "q", altKey: true }, "pass"],
    [{ key: "a", isComposing: true }, "pass"],
    [{ key: "Process", keyCode: 229 }, "pass"],
    [{ key: "a", repeat: true }, "pass"],
    [{ key: "Escape" }, "cancel"],
  ] as const)("leaves %o alone (%s)", (input, kind) => expect(captureKey(input)).toEqual({ kind }));
  it("assigns plain keys and modifiers on their own", () => {
    expect(captureKey({ key: "q" })).toEqual({ kind: "assign", action: "Q" });
    expect(captureKey({ key: "Tab" })).toEqual({ kind: "assign", action: "Tab" });
    expect(captureKey({ key: " " })).toEqual({ kind: "assign", action: "Space" });
    expect(captureKey({ key: "Meta", metaKey: true })).toEqual({ kind: "assign", action: "GUI" });
    expect(captureKey({ key: "Control", ctrlKey: true })).toEqual({ kind: "assign", action: "Ctrl" });
  });
});
