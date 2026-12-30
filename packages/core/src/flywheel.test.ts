import { describe, expect, it } from "vitest";
import { ballScroll, defaults, flick, Flywheel } from "./index";
// [time, turn, steps so far, speed, fraction] after each notch, printed by
// firmware/omnis-core/src/scroll.rs itself for 12 s of a pseudo-random hand
import trace from "./flywheel.trace.json";

const drum = defaults().drum;
describe("the drum's flywheel", () => {
  it("moves exactly as the firmware does with the default settings", () => {
    const wheel = new Flywheel(drum);
    let total = 0;
    const turns = new Map(trace.map(([at, turn]) => [at, turn as 1 | -1]));
    const seen: number[][] = [];
    for (let now = trace[0][0]; now <= trace.at(-1)![0]; now++) {
      total += wheel.tick(now);
      const turn = turns.get(now);
      if (!turn) continue;
      total += wheel.notch(turn, now);
      seen.push([now, turn, total, wheel.speed, wheel.fraction]);
    }
    expect(seen).toEqual(trace);
  });
  it("coasts further with a longer glide and starts later with a shorter threshold", () => {
    const base = flick(drum);
    expect(base.speeds.length).toBeGreaterThan(10);
    expect(flick({ ...drum, glideMs: 800 }).steps).toBeGreaterThan(base.steps);
    expect(flick({ ...drum, glideMs: 160 }).ms).toBeLessThan(base.ms);
    expect(flick({ ...drum, flickMs: 16 }, 20).speeds).toEqual([]);
    expect(flick({ ...drum, inertia: false })).toEqual({ speeds: [], steps: 6, ms: 0 });
  });
  it("reverses, and a notch back stops the coast without a step", () => {
    const wheel = new Flywheel({ ...drum, reverse: true });
    for (let i = 0; i < 6; i++) expect(wheel.notch(1, i * 12)).toBeLessThanOrEqual(0);
    expect(wheel.coasting).toBe(true);
    expect(wheel.tick(92)).toBeLessThan(0);
    expect(wheel.notch(-1, 100)).toBe(0);
    expect(wheel.coasting).toBe(false);
    expect(wheel.notch(-1, 200)).toBe(1);
  });
});
it("scrolls with the ball while Nav is held, keeping the remainder", () => {
  const roll = ballScroll(defaults().scroll);
  expect(roll(0, 63)).toEqual({ wheel: -0, pan: 0 });
  expect(roll(0, 1)).toEqual({ wheel: -1, pan: 0 });
  expect(ballScroll({ step: 32, invert_x: true, invert_y: true })(64, 64)).toEqual({ wheel: 2, pan: -2 });
});
