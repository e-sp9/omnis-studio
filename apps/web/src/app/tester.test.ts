import { describe, expect, it } from "vitest";
import { defaults, Engine, type Fired } from "@omnis/core";
import { follow, type Stroke } from "./useTester";

// The tester without the page: the events of a keyboard, what it takes of
// them, and what the engine makes of that
function typing(settings = defaults()) {
  const e = new Engine(settings);
  const down = new Map<string, number>();
  const mods = { ctrlKey: false, metaKey: false };
  const fired: Fired[] = [];
  const names: Record<string, string> = { Space: " ", ControlLeft: "Control", MetaLeft: "Meta", MetaRight: "Meta", AltRight: "Alt", KeyQ: "q", KeyR: "r", KeyK: "k" };
  const event = (type: "keydown" | "keyup", code: string, at: number, more: Partial<Stroke> & { busy?: boolean } = {}) => {
    // As a browser does: a modifier counts from its own press to its release
    if (code === "ControlLeft") mods.ctrlKey = type === "keydown";
    if (/^Meta/.test(code)) mods.metaKey = type === "keydown";
    const { busy, ...own } = more;
    const r = follow(down, { type, code, key: names[code], repeat: false, ...mods, ...own }, busy);
    for (const id of r.release) fired.push(...e.release(id, at));
    if (r.press !== null) fired.push(...e.press(r.press, at));
    return r.taken;
  };
  return {
    e, down, fired,
    press: (code: string, at: number, more?: Partial<Stroke> & { busy?: boolean }) => event("keydown", code, at, more),
    release: (code: string, at: number, more?: { busy?: boolean }) => event("keyup", code, at, more),
    sent: () => fired.map((f) => (f.sent.length ? f.sent.join() : f.action)),
  };
}

describe("keys the tester follows (PR #24 review, Minor 1)", () => {
  it("lets go of a thumb whose release comes while Ctrl is down", () => {
    const t = typing();
    t.press("Space", 0);
    t.fired.push(...t.e.tick(400));
    expect(t.e.layer).toBe(1);
    t.press("ControlLeft", 410);
    expect(t.release("Space", 420)).toBe(true);
    t.release("ControlLeft", 430);
    expect([t.e.held, t.e.layer]).toEqual([[], 0]);
    t.press("KeyQ", 1000);
    t.release("KeyQ", 1040);
    expect(t.sent().at(-1)).toBe("Q");
  });
  it("lets go of keys whose release macOS keeps to itself while Cmd is down", () => {
    const t = typing();
    t.press("Space", 0);
    t.fired.push(...t.e.tick(400));
    t.press("MetaLeft", 410);
    // No keyup for Space ever comes
    t.release("MetaLeft", 430);
    expect([t.e.held, t.e.layer, t.down.size]).toEqual([[], 0, 0]);
  });
  it("leaves shortcuts to the browser, press and release", () => {
    const t = typing();
    t.press("MetaLeft", 0);
    expect(t.press("KeyR", 20)).toBe(false);
    expect(t.release("KeyR", 60)).toBe(false);
    t.release("MetaLeft", 80);
    expect(t.sent()).not.toContain("R");
    expect(t.e.held).toEqual([]);
  });
  it("leaves a key to the page only from its press on", () => {
    const t = typing();
    // Space on a focused button is the button's
    expect(t.press("Space", 0, { busy: true })).toBe(false);
    expect(t.release("Space", 40, { busy: true })).toBe(false);
    expect(t.fired).toEqual([]);
    // Pressed for the tester, then the focus moved to a button
    expect(t.press("Space", 100)).toBe(true);
    expect(t.release("Space", 140, { busy: true })).toBe(true);
    expect([t.sent(), t.e.held]).toEqual([["Space"], []]);
  });
  it("counts two keys that stand for the same one as one, and a repeat as none", () => {
    const t = typing();
    t.press("AltRight", 0);
    t.press("MetaRight", 10);
    t.release("AltRight", 20);
    expect(t.e.held).toEqual([37]);
    t.release("MetaRight", 30);
    expect(t.e.held).toEqual([]);
    t.press("KeyK", 1000);
    expect(t.press("KeyK", 1500, { repeat: true })).toBe(true);
    t.release("KeyK", 1520);
    // A release that got lost does not stop the next press
    t.press("KeyQ", 2000);
    t.press("KeyQ", 3000);
    t.release("KeyQ", 3040);
    expect(t.sent().filter((x) => x === "K" || x === "Q")).toEqual(["K", "Q", "Q"]);
    expect(t.e.held).toEqual([]);
  });
});

// The same engine says which layer is on screen while nothing is tested
describe("the layer on screen while a key is held", () => {
  const held = (t: ReturnType<typeof typing>, code: string, at: number) => {
    t.press(code, at);
    t.fired.push(...t.e.tick(at + 400));
  };
  it("opens with the thumb and closes when it is let go of", () => {
    const t = typing();
    for (const [code, layer] of [["Space", 1], ["Enter", 2], ["AltRight", 3]] as const) {
      held(t, code, 1000 * layer);
      expect(t.e.layer).toBe(layer);
      t.release(code, 1000 * layer + 500);
      expect(t.e.layer).toBe(0);
    }
  });
  it("goes on to Nav when both are held, and back one by one", () => {
    const d = defaults();
    d.tri = true;
    const t = typing(d);
    held(t, "Space", 0);
    held(t, "Enter", 500);
    expect(t.e.layer).toBe(3);
    t.release("Enter", 1000);
    expect(t.e.layer).toBe(1);
    t.release("Space", 1100);
    expect(t.e.layer).toBe(0);
  });
  it("stays open for one key after a one-shot", () => {
    const d = defaults();
    d.layers[0][0].tap = "Once:Symbols";
    const t = typing(d);
    t.press("KeyQ", 0);
    t.release("KeyQ", 40);
    expect(t.e.layer).toBe(2);
    t.press("KeyR", 100);
    t.release("KeyR", 140);
    expect(t.e.layer).toBe(0);
  });
  it("stays as it is while keys are typed for something else", () => {
    const t = typing();
    expect(t.press("Space", 0, { busy: true })).toBe(false);
    t.fired.push(...t.e.tick(400));
    expect([t.e.layer, t.e.held]).toEqual([0, []]);
  });
});
