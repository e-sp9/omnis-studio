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
  resolve,
  combo,
  serviceGesture,
  wheel,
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
  it("stacks D-107's two front clicks below the 1.75u voice bar without changing the matrix", () => {
    const [left, right, voice] = keys.slice(30, 33);
    expect([left.name, right.name, voice.name]).toEqual([
      "click1",
      "click2",
      "voice",
    ]);
    expect(keys.slice(30, 33).map((k) => [k.id, k.row, k.col, k.u, k.v, k.turn])).toEqual([
      [30, 3, 0, 16.06, 4.08, 90],
      [31, 3, 1, 16.06, -14.08, 270],
      [32, 3, 2, 0, 22.26, 90],
    ]);
    expect(defaults().layers[0].slice(30, 33).map((b) => b.tap)).toEqual(["Left", "Right", "Toggle"]);
    expect(project(left)).toEqual({ x: 110.94, y: 51.92, angle: 0 });
    expect(project(right)).toEqual({ x: 110.94, y: 70.08, angle: 0 });
    expect(project(voice)).toEqual({ x: 127, y: expect.closeTo(33.74, 10), angle: 0 });
    expect(projectCorner(dial)).toEqual({ x: 127, y: 67 });
    for (const k of [left, right]) {
      expect(k).toMatchObject({ width: 16.5, depth: 16.5, units: 1 });
      expect(k.u - dial.u).toBeGreaterThan((k.width + dial.width) / 2);
    }
    expect(voice).toMatchObject({
      width: 29.25,
      depth: 16.5,
      units: 1.75,
      plane: "corner",
    });
    expect(voice.v - dial.v).toBeGreaterThan((voice.depth + dial.diameter) / 2);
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
  it("maps 39 distinct positions in typing order", () => {
    expect(keys.map((k) => k.id)).toEqual(
      Array.from({ length: 39 }, (_, i) => i),
    );
    expect(new Set(keys.map((k) => k.side + k.row + k.col)).size).toBe(39);
    expect(keys.filter((k) => k.side === "L")).toHaveLength(21);
    expect(keys.filter((k) => k.side === "R")).toHaveLength(18);
    expect(keys[5]).toMatchObject({
      side: "R",
      row: 2,
      col: 4,
      u: 67.85,
      v: 30.1,
    });
    expect(keys[34]).toMatchObject({ width: 20.75, u: 64, rotation: -11 });
  });
  it("fits the unfolded planes without overlapping rotated caps", () => {
    for (const a of keys) {
      expect(a.u).toBeGreaterThanOrEqual(0);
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
  it("requires Base and respects a J click already emitted after motion", () => {
    expect(combo(s, 13, 16, 20, { layer: 1 })).toBeNull();
    expect(combo(s, 16, 13, 20, { sinceMotion: 499 })).toBeNull();
    expect(combo(s, 16, 13, 20, { sinceMotion: 500 })).toBe("Ctrl+Space");
    expect(combo(s, 13, 16, 20, { sinceMotion: 499 })).toBe("Ctrl+Space");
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
    expect(resolve(s, 33, [34])).toBe("0");
    expect(resolve(s, 0, [34, 38])).toBe("!");
    expect(resolve(s, 0, [34, 38, 37])).toBe("F1");
    expect(resolve(s, 34, [], 299)).toBe("Space");
    expect(resolve(s, 38, [], 300)).toBe("Symbols");
    expect(resolve(s, 34, [], 300)).toBe("Numbers");
  });
  it("uses OS-specific voice and combo thresholds", () => {
    expect(resolve(s, 32)).toBe("Ctrl+Option+Space");
    expect(resolve({ ...s, mode: "Windows" }, 32, [], 300)).toBe("Ctrl+Shift");
    expect(combo(s, 13, 16, 44)).toBe("Ctrl+Space");
    expect(combo(s, 16, 13, 45)).toBeNull();
    expect(serviceGesture([5, 9, 38], 4999, false, true)).toBeNull();
    expect(serviceGesture([5, 9, 38], 5000, false, false)).toBeNull();
    expect(serviceGesture([5, 9, 38], 5000, false, true)).toBe("shutdown");
    expect(serviceGesture([25, 29, 38], 5000, true, false)).toBe("unlock");
    expect(serviceGesture([25, 29, 38], 5000, false, true)).toBeNull();
    expect(combo({ ...s, mode: "Windows" }, 16, 13, 0)).toBe("Win+Space");
  });
  it("preserves the firmware corner bindings on all layers", () => {
    for (const layer of s.layers) {
      expect(layer.slice(30, 33)).toEqual([
        { tap: "Left", hold: "None" },
        { tap: "Right", hold: "None" },
        { tap: "Toggle", hold: "PTT" },
      ]);
    }
    expect(resolve(s, 32)).toBe("Ctrl+Option+Space");
    expect(resolve(s, 32, [], 300)).toBe("Ctrl+Option");
  });
  it("maps motion and dial modifiers", () => {
    expect([16, 17, 18].map((i) => resolve(s, i, [], 0, 499))).toEqual([
      "Left",
      "Middle",
      "Right",
    ]);
    expect(resolve(s, 16, [], 0, 500)).toBe("J");
    expect([[], [33], [33, 37]].map((v) => wheel(s, v))).toEqual([
      "縦スクロール",
      "横スクロール",
      "音量",
    ]);
    expect(drumDirections[wheel(s, [])]).toEqual({
      pull: "下へ",
      push: "上へ",
    });
    expect(drumDirections[wheel(s, [33])]).toEqual({
      pull: "右へ",
      push: "左へ",
    });
    expect(drumDirections[wheel(s, [37])]).toEqual({
      pull: "音量が下がる",
      push: "音量が上がる",
    });
  });
  it("retains fractional motion", () => {
    const apply = rotation(s.pointer);
    expect(apply(1, 0)).toEqual([0, 0]);
    expect(apply(1, 0)).toEqual([1, 1]);
    expect(
      rotation({ ...s.pointer, swap: true, invert_y: true })(100, 0),
    ).toEqual([57, -81]);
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
