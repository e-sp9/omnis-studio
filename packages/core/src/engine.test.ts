import { describe, expect, it } from "vitest";
import { defaults, Engine, strokes, type Settings } from "./index";

const set = (change: (s: Settings) => void) => {
  const s = defaults();
  change(s);
  return new Engine(s);
};
// "+12@100" presses key 12 at 100 ms, "-12@180" lets it go
function run(e: Engine, script: string, until = 5000) {
  const out = script.split(" ").flatMap((step) => {
    const [, sign, id, at] = /^([+-])(\d+)@(\d+)$/.exec(step)!;
    return sign === "+" ? e.press(+id, +at) : e.release(+id, +at);
  });
  return [...out, ...e.tick(until)].map((f) => (f.sent.length ? `${f.kind}:${f.sent.join(",")}` : `${f.kind}:${f.action}`));
}
const S = 34, N = 38; // Space / Numbers, Enter / Symbols

describe("tap and hold", () => {
  it("opens a layer by holding, or at once when another key follows (標準)", () => {
    expect(run(set(() => {}), "+34@0 -34@100")).toEqual(["tap:Space"]);
    expect(run(set(() => {}), "+34@0 +0@50 -0@90 -34@120")).toEqual(["layer:Numbers", "tap:1"]);
  });
  it("strong guard: a roll on one hand stays letters, a key inside the hold does not", () => {
    const strong = (s: Settings) => {
      s.feel.guard = "強め";
      s.layers[0][10].hold = "Shift";
    };
    // Rolling A, S on the left hand: both released in the order pressed
    expect(run(set(strong), "+10@0 +11@60 -10@110 -11@160")).toEqual(["tap:A", "tap:S"]);
    // S wholly inside A, same hand: still letters
    expect(run(set(strong), "+10@0 +11@60 -11@110 -10@160")).toEqual(["tap:A", "tap:S"]);
    // J of the other hand wholly inside A: Shift+J
    expect(run(set(strong), "+10@0 +17@60 -17@110 -10@160")).toEqual(["hold:Shift", "tap:Shift+K"]);
    // The same roll in 標準 becomes a hold
    expect(run(set((s) => (s.layers[0][10].hold = "Shift")), "+10@0 +11@60 -10@110 -11@160")).toEqual(["hold:Shift", "tap:Shift+S"]);
    // Right after another letter it is typing, even when kept down
    expect(run(set(strong), "+17@0 -17@50 +10@120 -10@600")).toEqual(["tap:K", "tap:A"]);
    // Thumbs still hold right after a letter
    expect(run(set(strong), "+17@0 -17@50 +34@120 +0@200 -0@240 -34@300")).toEqual(["tap:K", "layer:Numbers", "tap:1"]);
  });
  it("sends 英数 and かな as single keys, from a key, a hold and a combo", () => {
    const e = set((s) => {
      s.layers[0][35] = { tap: "Eisu", hold: "Primary" };
      s.layers[0][36] = { tap: "Kana", hold: "Alt" };
      s.combos[1] = { layer: 0, keys: [10, 11], out: "Eisu" };
    });
    expect(run(e, "+35@0 -35@60 +36@400 -36@460 +10@1000 +11@1010 -10@1100 -11@1100")).toEqual(["tap:Eisu", "tap:Kana", "combo:Eisu"]);
    expect(strokes("Kana", ["Shift"], "Windows")).toBe("Shift+Kana");
  });
  it("waits as long as it is told", () => {
    const e = set((s) => (s.feel.holdMs = 200));
    e.press(S, 0);
    expect(e.next()).toBe(200);
    expect(e.tick(199)).toEqual([]);
    expect(e.tick(200)).toHaveLength(1);
    expect(e.layer).toBe(1);
  });
});

describe("keys that came while a guarded key was open (PR #24 review, Minor 2)", () => {
  const strong = (s: Settings) => void (s.feel.guard = "強め");
  it("lets go of them at the time they were let go of", () => {
    // Space held, Enter tapped inside it, both up long before 330 ms
    const e = set(strong);
    const fired = [...e.press(S, 0), ...e.press(N, 30), ...e.release(N, 80), ...e.release(S, 90), ...e.tick(400), ...e.tick(5000)];
    expect(fired.map((f) => [f.kind, f.action, f.at])).toEqual([["layer", "Numbers", 80], ["tap", "Enter", 80]]);
    expect([e.held, e.layer, e.next()]).toEqual([[], 0, null]);
  });
  it("still holds what is really held", () => {
    // Enter stays down: 300 ms after its own press it opens Symbols
    const e = set(strong);
    const fired = [...e.press(S, 0), ...e.press(N, 30), ...e.press(0, 60), ...e.release(0, 90), ...e.tick(400)];
    expect(fired.map((f) => [f.kind, f.action])).toEqual([["layer", "Numbers"], ["layer", "Symbols"], ["tap", "!"]]);
    expect(e.held).toEqual([S, N]);
    e.release(S, 500);
    e.release(N, 510);
    expect([e.held, e.layer]).toEqual([[], 0]);
  });
  it("never holds a key that is up, whatever is typed", () => {
    let seed = 11;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    // Thumbs, home row holds of both hands, the F+J combo, a double tap
    const ids = [S, N, 33, 37, 10, 11, 13, 16, 17, 0];
    for (const guard of ["標準", "強め"] as const)
      for (let round = 0; round < 300; round++) {
        const e = set((s) => {
          s.feel.guard = guard;
          s.layers[0][10].hold = "Shift";
          s.layers[0][17] = { tap: "K", hold: "Ctrl", double: "Esc" };
        });
        const down = new Set<number>();
        const script: string[] = [];
        let at = 0;
        for (let n = 0; n < 30; n++) {
          at += random(120);
          const id = ids[random(ids.length)];
          const up = down.has(id);
          if (!up && down.size > 3) continue;
          script.push(`${up ? "-" : "+"}${id}@${at}`);
          if (up) down.delete(id), e.release(id, at);
          else down.add(id), e.press(id, at);
          for (const h of e.held) expect(down, script.join(" ")).toContain(h);
        }
        for (const id of down) script.push(`-${id}@${++at}`), e.release(id, at);
        e.tick(at + 1000);
        expect([e.held, e.layer, e.next()], script.join(" ")).toEqual([[], e.once ? e.layer : 0, null]);
      }
  });
});

describe("double tap, and tap then hold", () => {
  const multi = (s: Settings) => (s.layers[0][39] = { tap: "Esc", hold: "Nav", double: "Primary+Space", again: "Shift" });
  it("tells the four apart, and shows the wait for a single tap", () => {
    expect(run(set(multi), "+39@0 -39@60 +39@150 -39@200")).toEqual(["double:GUI+Space"]);
    expect(run(set(multi), "+39@0 -39@60 +39@150 -39@700")).toEqual(["again:Shift"]);
    expect(run(set(multi), "+39@0 -39@600")).toEqual(["layer:Nav"]);
    const e = set(multi);
    e.press(39, 0);
    expect(e.release(39, 60)).toEqual([]);
    expect(e.next()).toBe(360);
    expect(e.tick(360)).toMatchObject([{ kind: "tap", action: "Esc", at: 360 }]);
  });
  it("does not make another key wait", () => {
    expect(run(set(multi), "+39@0 -39@60 +0@100 -0@140")).toEqual(["tap:Esc", "tap:Q"]);
  });
});

describe("keys pressed together", () => {
  const three = (s: Settings) => {
    s.combos[1] = { layer: 0, keys: [0, 1], out: "Esc" };
    s.combos[2] = { layer: 0, keys: [0, 1, 2], out: "Primary+Q" };
    s.combos[3] = { layer: 1, keys: [0, 1], out: "Tab" };
  };
  it("prefers three keys over two, and gives up in order", () => {
    expect(run(set(three), "+0@0 +1@10 +2@20 -0@80 -1@80 -2@80")).toEqual(["combo:GUI+Q"]);
    expect(run(set(three), "+0@0 +1@10 -0@80 -1@80")).toEqual(["combo:Esc"]);
    expect(run(set(three), "+0@0 +1@60 -0@80 -1@90")).toEqual(["tap:Q", "tap:W"]);
    expect(run(set(three), "+0@0 +3@10 -0@80 -3@90")).toEqual(["tap:Q", "tap:R"]);
    expect(run(set(three), "+0@0 -0@20")).toEqual(["tap:Q"]);
  });
  it("belongs to its layer", () => {
    expect(run(set(three), "+34@0 +0@400 +1@410 -0@500 -1@500")).toEqual(["layer:Numbers", "combo:Tab"]);
  });
});

describe("the next key only, replacements, macros", () => {
  it("applies a one-shot modifier or layer once", () => {
    const e = (action: string) => set((s) => (s.layers[0][39].tap = action));
    expect(run(e("Once:Shift"), "+39@0 -39@40 +0@200 -0@240 +0@300 -0@340")).toEqual(["once:Once:Shift", "tap:Shift+Q", "tap:Q"]);
    expect(run(e("Once:Symbols"), "+39@0 -39@40 +0@200 -0@240 +0@300 -0@340")).toEqual(["once:Once:Symbols", "tap:!", "tap:Q"]);
  });
  it("replaces a key while the modifier is held, without the modifier", () => {
    const e = () =>
      set((s) => {
        s.layers[0][20].tap = "Bksp";
        s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Del" };
      });
    expect(run(e(), "+33@0 +20@50 -20@90 -33@120 +20@200 -20@240")).toEqual(["tap:Shift", "swap:Del", "tap:Bksp"]);
  });
  it("plays macros, repeats and capitalises a word", () => {
    const e = set((s) => {
      s.layers[0][39].tap = "Macro:1";
      s.macros[0] = { steps: [{ press: "Primary+C" }, { wait: 50 }, { press: "Enter" }] };
      s.layers[0][35].tap = "Repeat";
      s.layers[0][36].tap = "CapsWord";
    });
    expect(run(e, "+39@0 -39@40 +35@100 -35@140")).toEqual(["macro:GUI+C,Enter", "tap:GUI+C,Enter"]);
    e.reset();
    expect(run(e, "+36@6000 -36@6040 +0@6100 -0@6140 +34@6200 -34@6240 +0@6300 -0@6340", 9000)).toEqual([
      "tap:CapsWord", "tap:Shift+Q", "tap:Space", "tap:Q",
    ]);
  });
  it("opens Nav with Numbers and Symbols only when that is on", () => {
    const both = `+${S}@0 +${N}@400 +0@900 -0@940`;
    expect(run(set((s) => (s.tri = true)), both).at(-1)).toBe("tap:F1");
    expect(run(set(() => {}), both).at(-1)).toBe("tap:!");
  });
  it("writes strokes the way the computer gets them", () => {
    expect(strokes("Primary+Shift+4", [], "Mac")).toBe("Shift+GUI+4");
    expect(strokes("Primary+Shift+4", [], "Windows")).toBe("Ctrl+Shift+4");
    expect(strokes("!", ["GUI"], "Mac")).toBe("Shift+GUI+1");
    expect(strokes("Left", ["Shift"], "Mac")).toBe("Left");
  });
});
