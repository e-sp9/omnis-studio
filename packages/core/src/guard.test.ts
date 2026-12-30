import { describe, expect, it } from "vitest";
import { anchors, canOpen, defaults, lostLayers, moveOpener, occupied, reachable, type Settings } from "./index";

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
