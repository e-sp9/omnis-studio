// What is held on the drawing, and the layer that shows (PR #26 review, round
// 1): fingers and windows that go away (Major 4), a layer that is chosen while
// a key is down (Minor 4).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holding, stillPassed, whileHeld } from "./holds";

describe("keys held on the drawing (Major 4)", () => {
  const [SPACE, ENTER] = [1, 2];
  let shown: (number | null)[];
  let may: boolean;
  let held: ReturnType<typeof holding>;
  const down = (pointer: number, layer: number) => held.down(pointer, layer, 200, () => may);
  beforeEach(() => {
    vi.useFakeTimers();
    [shown, may] = [[], true];
    held = holding((layer) => shown.push(layer));
  });
  afterEach(() => void vi.useRealTimers());

  it("open their layer after a while, until they are let go of", () => {
    down(1, SPACE);
    vi.advanceTimersByTime(199);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([SPACE]);
    expect(held.up(1)).toBe(true);
    expect(shown).toEqual([SPACE, null]);
  });
  it("open nothing when they are pressed for a moment", () => {
    down(1, SPACE);
    expect(held.up(1)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual([]);
  });
  it.each([[1, 2], [2, 1]])("count each finger on its own, whichever goes first (%i, then %i)", (first, second) => {
    down(1, SPACE);
    down(2, ENTER);
    vi.advanceTimersByTime(200);
    expect(shown).toEqual([SPACE, ENTER]);
    held.up(first);
    // The other one is still down
    expect(shown.at(-1)).toBe(second === 1 ? SPACE : ENTER);
    held.up(second);
    expect(shown.at(-1)).toBeNull();
  });
  it("are not over for a finger that was never one of them", () => {
    down(1, SPACE);
    vi.advanceTimersByTime(200);
    expect(held.up(7)).toBe(false);
    expect(shown).toEqual([SPACE]);
  });
  it("are all over at once when the window goes away, those that were about to open too", () => {
    down(1, SPACE);
    vi.advanceTimersByTime(200);
    down(2, ENTER);
    expect(held.none()).toBe(true);
    expect(shown).toEqual([SPACE, null]);
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual([SPACE, null]);
    expect(held.none()).toBe(false);
  });
  it("open nothing when something is waiting for a key by then", () => {
    down(1, SPACE);
    may = false;
    vi.advanceTimersByTime(1000);
    expect(held.up(1)).toBe(false);
    expect(shown).toEqual([]);
  });
});

describe("the button of a layer, held (Major 4)", () => {
  const event = (type: string, pointerId?: number) => Object.assign(new Event(type), pointerId !== undefined && { pointerId });
  it.each([["pointerup", 1], ["pointercancel", 1], ["blur"], ["visibilitychange"]] as [string, number?][])("is over with %s, once", (type, pointer) => {
    const [target, end] = [new EventTarget(), vi.fn()];
    whileHeld(target, 1, end);
    target.dispatchEvent(event(type, pointer));
    target.dispatchEvent(event("pointerup", 1));
    expect(end).toHaveBeenCalledTimes(1);
    expect(end.mock.calls[0][0].type).toBe(type);
  });
  it("goes on when another finger is let go of, and is not told after it was stopped", () => {
    const [target, end] = [new EventTarget(), vi.fn()];
    const stop = whileHeld(target, 1, end);
    target.dispatchEvent(event("pointerup", 2));
    target.dispatchEvent(event("pointercancel", 2));
    expect(end).not.toHaveBeenCalled();
    stop();
    target.dispatchEvent(event("pointerup", 1));
    expect(end).not.toHaveBeenCalled();
  });
});

describe("a layer that is chosen while keys are held (Minor 4)", () => {
  it("stays while they are let go of one by one", () => {
    expect(stillPassed([34, 12], { layer: 1, down: [34] })).toEqual([34]);
    expect(stillPassed([34], { layer: 1, down: [34] })).toEqual([34]);
  });
  it("gives way to the next press, or once no layer is held any more", () => {
    expect(stillPassed([34], { layer: 1, down: [34, 12] })).toBeNull();
    expect(stillPassed([34], { layer: 2, down: [38] })).toBeNull();
    expect(stillPassed([34], { layer: 0, down: [] })).toBeNull();
    expect(stillPassed(null, { layer: 1, down: [34] })).toBeNull();
  });
});
