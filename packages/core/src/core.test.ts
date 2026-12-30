import { it, expect, describe } from "vitest";
import {
  keys,
  project,
  projectCorner,
  dial,
  battery,
  chemistries,
  movingAverage,
  defaults,
  encode,
  decode,
  label,
  serviceGesture,
  Engine,
  drumDirections,
  rotation,
  crc32,
  MockOmnisTransport,
  faults,
  blocked,
  writing,
  type Stage,
  type Key,
} from "./index";

function separate(a: Key, b: Key) {
  function axes(k: Key) {
    const t = (project(k).angle * Math.PI) / 180;
    return [
      [Math.cos(t), Math.sin(t)],
      [-Math.sin(t), Math.cos(t)],
    ];
  }
  return [...axes(a), ...axes(b)].some(([x, y]) => {
    const radius = (k: Key) =>
      axes(k).reduce(
        (r, [u, v], i) =>
          r + (Math.abs(x * u + y * v) * (i ? k.depth : k.width)) / 2,
        0,
      );
    return (
      Math.abs(
        (project(a).x - project(b).x) * x + (project(a).y - project(b).y) * y,
      ) >=
      radius(a) + radius(b)
    );
  });
}
describe("layout", () => {
  it("matches the four corner switches and centres the offset macro cap", () => {
    const corner = keys.filter((k) => k.plane === "corner");
    expect(corner.map((k) => [k.id, k.name, k.row, k.col, k.u, k.v, k.rotation, k.turn])).toEqual([
      [30, "click1", 3, 0, 16.06, 4.08, 0, 90],
      [31, "click2", 3, 1, 16.06, -14.08, 0, 270],
      [32, "voice", 3, 2, 0, 22.26, 0, 90],
      [39, "macro", 3, 5, -17.18, -5, 90, 0],
    ]);
    expect(corner.map((k) => [k.width, k.depth])).toEqual([
      [16.5, 16.5], [16.5, 16.5], [29.25, 16.5], [16.5, 34.66],
    ]);
    expect(projectCorner(dial)).toEqual({ x: 127, y: 67 });
    expect(project(keys[39]).x).toBeCloseTo(143.42, 10);
    expect(project(keys[39])).toMatchObject({ y: 61, angle: 0 });
    for (const k of corner) {
      const p = project(k), centre = projectCorner(dial);
      expect(Math.abs(p.x - centre.x) > (k.width + dial.width) / 2 ||
             Math.abs(p.y - centre.y) > (k.depth + dial.diameter) / 2).toBe(true);
    }
  });
  it("matches the front, home and rear rows on both REV.0 decks", () => {
    const rows = [
      [-12.4, 4.4, 21.2],
      [-8, 9, 26],
      [0, 17, 34],
      [-2.95, 13.9, 30.75],
      [-3.6, 13.25, 30.1],
    ];
    for (const k of keys.slice(0, 30)) {
      expect(k.u).toBeCloseTo([0, 17, 34, 51, 67.85][k.col], 10);
      expect(k.v).toBeCloseTo(rows[k.col][k.row], 10);
    }
  });
  it("maps 40 distinct positions in typing order", () => {
    expect(keys.map((k) => k.id)).toEqual(
      Array.from({ length: 40 }, (_, i) => i),
    );
    expect(new Set(keys.map((k) => k.side + k.row + k.col)).size).toBe(40);
    expect(keys.filter((k) => k.side === "L")).toHaveLength(22);
    expect(keys[35]).toMatchObject({ name: "thumb3", plane: "main", side: "L", row: 0, col: 5 });
    expect(keys.filter((k) => k.side === "R")).toHaveLength(18);
    expect(keys[5]).toMatchObject({
      side: "R",
      row: 2,
      col: 4,
      u: 67.85,
      v: 30.1,
    });
    expect(keys[34]).toMatchObject({ width: 20.66, units: 1.25, u: 64, rotation: -11 });
  });
  it("fits the unfolded planes without overlapping rotated caps", () => {
    for (const a of keys) {
      expect(a.u).toBeGreaterThanOrEqual(a.plane === "corner" ? -30.41 : 0);
      expect(a.u).toBeLessThanOrEqual(68);
      expect(a.v).toBeGreaterThanOrEqual(-26.5);
      expect(a.v).toBeLessThanOrEqual(34);
      for (const b of keys.slice(a.id + 1))
        expect(separate(a, b), a.name + " " + b.name).toBe(true);
    }
  });
});
describe("firmware", () => {
  const s = defaults();
  // Hold `held`, then press the key for `ms`; what the key itself did
  const play = (id: number, held: number[] = [], ms = 0, change: Partial<typeof s> = {}, moved = false) => {
    const e = new Engine({ ...s, ...change });
    held.forEach((h, i) => e.press(h, i * 10));
    e.tick(1000);
    if (moved) e.motion(1000);
    const fired = [...e.press(id, 1001), ...e.tick(1001 + ms), ...e.release(id, 1001 + ms), ...e.tick(3000)];
    return fired.find((f) => f.ids.includes(id))!;
  };
  const pair = (a: number, b: number, gap: number, change: Partial<typeof s> = {}, moved?: number) => {
    const e = new Engine({ ...s, ...change });
    if (moved !== undefined) e.motion(1000 - moved);
    return [...e.press(a, 1000), ...e.press(b, 1000 + gap), ...e.tick(2000)].find((f) => f.kind === "combo")?.sent[0] ?? null;
  };
  it("requires Base and respects a J click already emitted after motion", () => {
    const e = new Engine(s);
    e.press(34, 0);
    e.tick(300);
    expect(e.layer).toBe(1);
    expect([...e.press(13, 400), ...e.press(16, 420)].map((f) => f.action)).toEqual(["9", "["]);
    expect(pair(16, 13, 20, {}, 499)).toBeNull();
    expect(pair(16, 13, 20, {}, 500)).toBe("Ctrl+Space");
  });
  it("matches input.rs rows and layer priority", () => {
    expect(
      s.layers.map((row) =>
        row
          .slice(0, 30)
          .map((k) => k.tap)
          .join(""),
      ),
    ).toEqual([
      "QWERTYUIOPASDFGHJKL;ZXCVBNM,./",
      "123450[]'-6789=+[]\\/`~()_*.,;:",
      '!@#$%{}[]^&*()_=+-|:~`\\<>?",./',
      "F1F2F3F4F5F6Home↑EndPgUpF7F8F9F10F11F12←↓→PgDnEscTabBkspDelProfileLinkMacWindowsCtrlGUI",
    ]);
    expect(play(33, [34]).action).toBe("0");
    expect(play(0, [34, 38]).action).toBe("!");
    expect(play(0, [34, 38, 37]).action).toBe("F1");
    expect(play(34, [], 299)).toMatchObject({ kind: "tap", action: "Space" });
    expect(play(38, [], 300)).toMatchObject({ kind: "layer", action: "Symbols" });
    expect(play(34, [], 300)).toMatchObject({ kind: "layer", action: "Numbers" });
  });
  it("uses OS-specific voice and combo thresholds", () => {
    expect(play(32).sent).toEqual(["Ctrl+Alt+Space"]);
    expect(play(32, [], 300, { mode: "Windows" })).toMatchObject({ kind: "hold", action: "PTT" });
    expect(label("PTT", "Windows")).toBe("Ctrl+Shift");
    expect(pair(13, 16, 44)).toBe("Ctrl+Space");
    expect(pair(16, 13, 45)).toBeNull();
    expect(serviceGesture([5, 9, 38], 4999, false, true)).toBeNull();
    expect(serviceGesture([5, 9, 38], 5000, false, false)).toBeNull();
    expect(serviceGesture([5, 9, 38], 5000, false, true)).toBe("shutdown");
    expect(serviceGesture([25, 29, 38], 5000, true, false)).toBe("unlock");
    expect(serviceGesture([25, 29, 38], 5000, false, true)).toBeNull();
    expect(pair(16, 13, 0, { mode: "Windows" })).toBe("GUI+Space");
  });
  it("preserves the firmware corner bindings on all layers", () => {
    for (const layer of s.layers) {
      expect(layer).toHaveLength(40);
      expect(layer[39]).toEqual({ tap: "None", hold: "None" });
      expect(layer.slice(30, 33)).toEqual([
        { tap: "Left", hold: "None" },
        { tap: "Right", hold: "None" },
        { tap: "Toggle", hold: "PTT" },
      ]);
    }
    expect(label("Toggle", "Mac")).toBe("Ctrl+Option+Space");
    expect(label("PTT", "Mac")).toBe("Ctrl+Option");
  });
  it("maps motion and dial modifiers", () => {
    expect([16, 17, 18].map((i) => play(i, [], 0, {}, true).action)).toEqual(["Left", "Middle", "Right"]);
    expect(play(16).action).toBe("J");
    const dial = (held: number[]) => {
      const e = new Engine(s);
      held.forEach((id) => e.press(id, 0));
      e.tick(1000);
      return s.dial[e.dial];
    };
    expect([[], [33], [33, 37]].map(dial)).toEqual(["縦スクロール", "横スクロール", "音量"]);
    expect(drumDirections[dial([])]).toEqual({
      pull: "下へ",
      push: "上へ",
    });
    expect(drumDirections[dial([33])]).toEqual({
      pull: "右へ",
      push: "左へ",
    });
    expect(drumDirections[dial([37])]).toEqual({
      pull: "音量が下がる",
      push: "音量が上がる",
    });
  });
  it("retains fractional motion", () => {
    const turned = { ...s.pointer, cos: 8192, sin: 5736, swap: false, invert_y: false };
    const apply = rotation(turned);
    expect(apply(1, 0)).toEqual([0, 0]);
    expect(apply(1, 0)).toEqual([1, 1]);
    expect(rotation({ ...turned, swap: true, invert_y: true })(100, 0)).toEqual([57, -81]);
  });
  it("moves the pointer with the thumb, as RIGHT_TRACKBALL does", () => {
    // e-sp9/omnis-keyboard#77: the sensor's counts for the thumb rolling to
    // the right and away, and where the pointer goes. HID +Y points down.
    expect(s.pointer).toEqual({ cos: 10000, sin: 0, gain: 1000, swap: true, invert_x: false, invert_y: true, autoClickMs: 500 });
    const roll = (x: number, y: number) => rotation(s.pointer)(x, y);
    expect(roll(-226, 9659)).toEqual([9659, 226]);
    expect(roll(9962, 0).map((v) => v + 0)).toEqual([0, -9962]);
  });
  it("round trips a changed binding", () => {
    const map = defaults();
    map.layers[3][2].tap = "Esc";
    expect(decode(encode(map))).toEqual(map);
  });
  it.each([
    "{",
    "{}",
    encode(s).replace('"Q"', '"Script"'),
    encode(s).replace("8192", "123"),
    encode(s).replace('"version"', '"unknown"'),
  ])("rejects invalid JSON %#", (json) => expect(() => decode(json)).toThrow());
});
describe("battery", () => {
  it.each(chemistries)("%s monotonic", (kind) => {
    let prev = 0;
    for (let mv = 1000; mv <= 1600; mv++) {
      const pct = battery(mv, kind).percent!;
      expect(pct).toBeGreaterThanOrEqual(prev);
      prev = pct;
    }
    expect(prev).toBe(100);
  });
  it("raw voltage thresholds", () => {
    expect(battery(299, "NiMH", true).percent).toBeNull();
    expect(battery(300, "NiMH", true).state).toBe("低残量");
    expect(battery(1100, "NiMH").state).toBe("停止");
    expect(battery(1101, "NiMH").state).toBe("低残量");
    expect(battery(1149, "アルカリ").state).toBe("低残量");
    expect(battery(1150, "アルカリ").state).toBe("正常");
  });
  it("evicts old samples", () => {
    const avg = movingAverage(2);
    expect([1, 3, 7].map(avg)).toEqual([1, 2, 5]);
  });
});
describe("DFU", () => {
  function setup() {
    const t = new MockOmnisTransport();
    const current = () => t.snapshot().update;
    async function until(stage: Stage) {
      for (let i = 0; i < 60 && current().stage !== stage; i++)
        await t.advance();
      expect(current().stage).toBe(stage);
    }
    return { t, current, until };
  }
  it("matches standard CRC32", () =>
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926));
  it("switches slots only after both images verify", async () => {
    const { t, current, until } = setup();
    for (const stage of ["usb", "left", "leftVerified", "right"] as const) {
      await until(stage);
      expect(current().slot).toBe("A");
    }
    await until("done");
    expect(current().slot).toBe("B");
    await t.reset();
    expect(current().version).toBe("0.9.1");
  });
  it.each([
    { fault: faults[1] },
    { right: 1149 },
    { left: 1100 },
    { optical: 6 },
    { link: "BLE" as const },
  ])("blocks %o", async (patch) => {
    const { t, current } = setup();
    t.simulate(patch);
    expect(blocked(t.snapshot().device, current())).toBeTruthy();
    await t.advance();
    expect(current().stage).toBe("check");
  });
  it.each([faults[4], faults[6]])("keeps slot A on %s", async (fault) => {
    const { t, until, current } = setup();
    t.simulate({ fault });
    await until("rollback");
    expect(current().slot).toBe("A");
  });
  it("rolls back on physical disconnect", async () => {
    const { t, current, until } = setup();
    await until("right");
    expect(writing(current().stage)).toBe(true);
    await t.disconnect();
    expect(current().stage).toBe("rollback");
  });
  it.each(["left", "leftVerified", "right"] as const)(
    "locks settings and rolls back cancellation during %s",
    async (stage) => {
      const { t, current, until } = setup();
      await until(stage);
      expect(writing(stage)).toBe(true);
      await expect(t.write(defaults())).rejects.toThrow();
      await t.reset();
      expect(current()).toMatchObject({
        stage: "rollback",
        slot: "A",
        version: "0.9.0",
        interrupted: stage === "right" ? "right" : "left",
      });
      await t.reset();
      expect(current().stage).toBe("check");
    },
  );
  it("rolls back if the device disconnects while waiting for the right hand", async () => {
    const { t, current, until } = setup();
    await until("leftVerified");
    await t.disconnect();
    expect(current().stage).toBe("rollback");
  });
  it("blocks reinstalling the active version", async () => {
    const { t, current, until } = setup();
    await until("done");
    await t.reset();
    expect(blocked(t.snapshot().device, current())).toContain("同じ");
    await t.advance();
    expect(current()).toMatchObject({
      stage: "check",
      slot: "B",
      version: "0.9.1",
    });
  });
  it("resumes in manual bootloader mode", async () => {
    const { t, until } = setup();
    t.simulate({ fault: faults[5] });
    await until("manual");
    await until("done");
  });
  it("notifies listeners and isolates reads", async () => {
    const { t } = setup();
    let calls = 0;
    const stop = t.subscribe(() => calls++);
    const s = await t.read();
    s.mode = "Windows";
    await t.write(s);
    stop();
    s.mode = "Mac";
    expect((await t.read()).mode).toBe("Windows");
    await t.disconnect();
    expect(calls).toBe(1);
    await expect(t.write(s)).rejects.toThrow();
  });
});
