import type { Settings } from "./settings";

// The virtual flywheel of the drum, step for step as in
// firmware/omnis-core/src/scroll.rs, with the threshold and the glide taken
// from the settings instead of constants. The test pad runs on it, so what
// is felt there is what the keyboard will do.
export const TICK = 16;
const RUN = 3;
const FASTEST = 8;
const BOUNCE = 5;
const STALE = 100;
const ONE = 1 << 16;
const REST = ONE / 8;
const FULL = [3 * ONE, (5 * ONE) / 4];
const PUSH = [6, 3];
// Counts of the ball per step and per 1.35 mm at the sensor's 1,200 cpi
export const BASE_CPI = 1200;
export const BALL_STEP = 64;

export type Axis = 0 | 1;
export const decayTicks = (glideMs: number) => Math.max(6, Math.round(glideMs / TICK));

export class Flywheel {
  private axis: Axis = 0;
  private sign = 0;
  private last: number | null = null;
  private run = 0;
  private part = 0;
  private ahead = false;
  private ticked = 0;
  private turned: { sign: number; at: number } | null = null;
  // Steps per tick, in 1/65,536
  speed = 0;
  constructor(private drum: Settings["drum"]) {}

  get fraction() {
    return this.part;
  }
  get coasting() {
    return this.speed !== 0;
  }
  brake() {
    this.speed = this.run = this.part = 0;
    this.sign = 0;
    this.last = null;
    this.ahead = false;
  }
  // One notch. Returns the steps the hand itself makes: +1, -1 or 0
  notch(turn: 1 | -1, now: number, axis: Axis = 0): number {
    const back = this.turned?.sign === -turn ? now - this.turned.at : null;
    if (back !== null && back < BOUNCE) return 0;
    this.turned = { sign: turn, at: now };
    const sign = this.drum.reverse ? -turn : turn;
    // The notch that stops a coast does nothing else
    if (back !== null && this.coasting) {
      this.brake();
      return 0;
    }
    if (!this.drum.inertia) return sign;
    if (axis !== this.axis || sign !== this.sign) this.brake();
    this.axis = axis;
    this.sign = sign;
    const gap = this.last === null ? Infinity : now - this.last;
    this.last = now;
    const ahead = this.ahead;
    this.ahead = false;
    if (gap > this.drum.flickMs) {
      this.run = 0;
      return sign;
    }
    this.run++;
    if (this.run >= RUN || this.speed) {
      const over = Math.floor((TICK * ONE) / Math.max(gap, FASTEST)) - Math.floor((TICK * ONE) / this.drum.flickMs);
      const speed = Math.min(this.speed + Math.floor((Math.max(0, over) * PUSH[axis]) / 4), FULL[axis]);
      if (!this.speed) this.ticked = now;
      this.speed = speed < REST ? 0 : speed;
    }
    if (ahead) return 0;
    this.part = 0;
    return sign;
  }
  // Steps the coast has made until now
  tick(now: number): number {
    let steps = 0;
    while (this.speed) {
      const late = now - this.ticked;
      if (late < TICK) break;
      if (late > STALE) {
        this.brake();
        break;
      }
      this.ticked += TICK;
      this.part += this.speed;
      steps += Math.floor(this.part / ONE);
      this.part %= ONE;
      this.speed -= Math.floor(this.speed / decayTicks(this.drum.glideMs));
      if (this.speed < REST) this.speed = this.part = 0;
    }
    if (steps) this.ahead = true;
    return steps * this.sign;
  }
}

// A flick of the same strength every time, for the drawing next to the
// sliders: the speed over time, and how far and how long it runs.
export function flick(drum: Settings["drum"], gap = 14, notches = 6) {
  const wheel = new Flywheel({ ...drum, reverse: false });
  const speeds: number[] = [];
  let hand = 0,
    coast = 0,
    now = 0;
  for (let i = 0; i < notches; i++, now += gap) {
    coast += wheel.tick(now);
    hand += wheel.notch(1, now);
  }
  const start = now - gap;
  now = start;
  while (wheel.coasting && speeds.length < 1000) {
    speeds.push(wheel.speed / ONE);
    now += TICK;
    coast += wheel.tick(now);
  }
  return { speeds, steps: hand + coast, ms: now - start };
}

// The ball while Nav is held: counts in, steps out. Rolling towards the
// hand scrolls down, like the drum. The remainder is kept for the next one.
export function ballScroll(scroll: Settings["scroll"]) {
  const rest = [0, 0];
  return (x: number, y: number): { wheel: number; pan: number } => {
    const steps = [scroll.invert_y ? y : -y, scroll.invert_x ? -x : x].map((d, i) => {
      const sum = rest[i] + d;
      rest[i] = sum % scroll.step;
      return Math.trunc(sum / scroll.step);
    });
    return { wheel: steps[0], pan: steps[1] };
  };
}
