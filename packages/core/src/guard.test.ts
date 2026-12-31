import { describe, expect, it } from "vitest";
import { anchors, canOpen, compile, defaults, Engine, keepsLayers, lostLayers, moveOpener, occupied, openers, reachable, type Settings } from "./index";

const change = (f: (s: Settings) => void) => {
  const s = defaults();
  f(s);
  return s;
};
describe("the way into each layer", () => {
  it("finds the thumb keys", () => {
    const s = defaults();
    expect([1, 2, 3].map((l) => anchors(s, l).map((a) => a.ids))).toEqual([[[34]], [[38]], [[37]]]);
    expect(occupied(s, 1)).toEqual([34]);
    expect([...reachable(s)].sort()).toEqual([0, 1, 2, 3]);
  });
  it("notices when the last way is overwritten, whatever edit did it", () => {
    const s = defaults();
    expect(lostLayers(s, change((n) => (n.layers[0][34].hold = "Shift")))).toEqual([1]);
    expect(lostLayers(s, change((n) => (n.layers[0][34].tap = "Tab")))).toEqual([]);
    // Numbers would still open Nav through Space, but the thumb no longer does
    expect(lostLayers(s, change((n) => (n.layers[0][37].hold = "Shift")))).toEqual([3]);
    // Another key still opens it
    const two = change((n) => (n.layers[0][39] = { tap: "Numbers", hold: "None" }));
    expect(occupied(two, 1)).toEqual([]);
    expect(lostLayers(two, { ...two, layers: change((n) => {
      n.layers[0][39] = { tap: "Numbers", hold: "None" };
      n.layers[0][34].hold = "None";
    }).layers })).toEqual([]);
  });
  it("counts a tap only when it can be held, a one-shot always, and combos", () => {
    const only = (b: Settings["layers"][0][0]) => {
      const s = change((n) => {
        n.layers[0][34].hold = "None";
        n.layers[0][39] = b;
      });
      return reachable(s).has(1);
    };
    expect(only({ tap: "Numbers", hold: "None" })).toBe(true);
    expect(only({ tap: "Numbers", hold: "Shift" })).toBe(false);
    expect(only({ tap: "Once:Numbers", hold: "Shift" })).toBe(true);
    expect(only({ tap: "Esc", hold: "None", again: "Numbers" })).toBe(true);
    const combo = change((n) => {
      n.layers[0][34].hold = "None";
      n.combos[1] = { layer: 0, keys: [35, 36], out: "Numbers" };
    });
    expect(anchors(combo, 1)[0].ids).toEqual([35, 36]);
  });
  it("reaches Nav through both thumbs", () => {
    const tri = change((n) => {
      n.tri = true;
      n.layers.forEach((row) => (row[37] = { tap: "None", hold: "None" }));
    });
    expect(reachable(tri).has(3)).toBe(true);
    expect(lostLayers(tri, { ...tri, tri: false })).toEqual([3]);
  });
  it("moves the way in to another key on every layer", () => {
    const s = defaults();
    expect(canOpen(s, 1, 35)).toBe(true);
    expect(canOpen(s, 1, 38)).toBe(false);
    const moved = moveOpener(s, 1, 34, 35);
    expect(moved.layers.map((r) => [r[34].hold, r[35].hold])).toEqual(Array(4).fill(["None", "Numbers"]));
    expect(moved.layers[0][35].tap).toBe("Primary");
    expect(lostLayers(s, moved)).toEqual([]);
  });
});
describe("moving the way into a layer (PR #24 review, Major 3)", () => {
  // Long press on `to`, then Q: what the keyboard types
  const types = (s: Settings, to: number) => {
    const e = new Engine(s);
    return [...e.press(to, 0), ...e.tick(400), ...e.release(to, 450), ...e.press(0, 600), ...e.release(0, 650)].flatMap((f) => f.sent);
  };
  const onceOnly = change((n) => {
    n.layers[0][0].tap = "Once:Numbers";
    n.layers[0][34].hold = "None";
  });
  it("keeps a layer that opens for the next key only", () => {
    const edit = (n: Settings) => (n.layers[0][0].tap = "M");
    const plain = structuredClone(onceOnly);
    edit(plain);
    expect(lostLayers(onceOnly, plain)).toEqual([1]);
    expect(anchors(onceOnly, 1)).toEqual([{ target: 1, layer: 0, ids: [0], how: "next" }]);
    const moved = moveOpener(onceOnly, 1, 0, 1, edit);
    expect(moved.layers[0][0]).toEqual({ tap: "M", hold: "None" });
    expect(moved.layers[0][1]).toEqual({ tap: "W", hold: "Once:Numbers" });
    expect(openers(moved).filter((o) => o.target === 1)).toEqual([{ target: 1, layer: 0, ids: [1], how: "next" }]);
    expect(keepsLayers(onceOnly, moved, 1, 1)).toBe(true);
    expect(types(moved, 1)).toEqual(["1"]);
    expect(compile(moved).problems).toEqual([]);
  });
  it("finds the way in wherever the key had it", () => {
    for (const [b, how] of [
      [{ tap: "Numbers", hold: "None" }, "held"],
      [{ tap: "Esc", hold: "Once:Numbers" }, "next"],
      [{ tap: "Esc", hold: "None", double: "Once:Numbers" }, "next"],
      [{ tap: "Esc", hold: "None", again: "Numbers" }, "held"],
    ] as const) {
      const s = structuredClone(onceOnly);
      s.layers[0][0] = { ...b };
      const moved = moveOpener(s, 1, 0, 1);
      expect(openers(moved).filter((o) => o.target === 1)).toEqual([{ target: 1, layer: 0, ids: [1], how }]);
      expect(moved.layers[0][0]).toEqual({ tap: b.tap === "Numbers" ? "None" : "Esc", hold: "None" });
      expect(keepsLayers(s, moved, 1, 1)).toBe(true);
    }
  });
  it("takes it from two keys pressed together", () => {
    const s = change((n) => {
      n.layers[0][34].hold = "None";
      n.combos[1] = { layer: 0, keys: [11, 12], out: "Numbers" };
    });
    const moved = moveOpener(s, 1, 11, 1, (n) => (n.combos[1] = null));
    expect(moved.layers[0][1].hold).toBe("Numbers");
    expect(moveOpener(s, 1, 11, 1).combos[1]).toBeNull();
    expect(keepsLayers(s, moved, 1, 1)).toBe(true);
  });
  it("gives the layer a key when both thumbs opened it", () => {
    const s = change((n) => {
      n.tri = true;
      n.layers.forEach((row) => (row[37] = { tap: "None", hold: "None" }));
    });
    const moved = moveOpener(s, 3, null, 39, (n) => (n.tri = false));
    expect(moved.layers[0][39].hold).toBe("Nav");
    expect(keepsLayers(s, moved, 3, 39)).toBe(true);
  });
  it("says so when the new key would close another layer", () => {
    const s = change((n) => {
      n.layers.forEach((row) => (row[38].hold = "None"));
      n.layers[0][39] = { tap: "Symbols", hold: "None" };
    });
    expect(canOpen(s, 1, 39)).toBe(false);
    expect(canOpen(s, 1, 1)).toBe(true);
    expect(keepsLayers(s, moveOpener(s, 1, 34, 39), 1, 39)).toBe(false);
  });
});
