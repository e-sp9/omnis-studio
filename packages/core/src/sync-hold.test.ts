// Round 2 review, M1 and M2: when live writing holds and when it resumes.
import { describe, expect, it } from "vitest";
import { defaults, initialSync, pending, sync, unitKey, type Settings, type SyncState } from "./index";
import { randomRun } from "./sync-random";

const assign = (s: Settings, layer: number, id: number, tap: string) => {
  const next = structuredClone(s);
  next.layers[layer][id].tap = tap;
  return next;
};
const keys = (s: SyncState) => pending(s).map(unitKey);
const ok = (s: SyncState) => sync(s, { type: "written", id: s.writing!.id, at: 1 });
const timeout = (s: SyncState) => sync(s, { type: "failed", id: s.writing!.id, reason: "キーボードから応答がありませんでした（時間切れ）。" });
const live = () => sync(initialSync(defaults(), "live"), { type: "attach", device: defaults() });
// A settings file with three keys and the dial changed
function file(base: Settings) {
  let f = assign(assign(assign(base, 0, 0, "Esc"), 0, 1, "Tab"), 0, 2, "Del");
  f = structuredClone(f);
  f.dial.normal = "音量";
  return f;
}

describe("M1: changes of many things at once are never written live", () => {
  it("keeps a loaded settings file unwritten even with live writing on", () => {
    let s = sync(live(), { type: "edit", draft: file(defaults()), bulk: true });
    expect(s.writing).toBeNull();
    expect(s.held).toBe(true);
    expect(keys(s)).toEqual(["key:0:0", "key:0:1", "key:0:2", "dial:normal"]);
    // A single change on top of it waits too
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 3, "Bksp") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toHaveLength(5);
    // Writing them resumes live writing
    s = sync(s, { type: "commit" });
    while (s.writing) s = ok(s);
    expect(keys(s)).toEqual([]);
    expect(s.held).toBe(false);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 4, "Esc") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 4 });
  });
  it("keeps the defaults unwritten when they replace several changes", () => {
    let s = live();
    for (const [id, v] of [[0, "Esc"], [1, "Tab"]] as const) {
      s = sync(s, { type: "edit", draft: assign(s.draft, 0, id, v) });
      s = ok(s);
    }
    expect(keys(s)).toEqual([]);
    s = sync(s, { type: "edit", draft: defaults(), bulk: true });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:0", "key:0:1"]);
  });
  it("treats one undo that changes several things like a bulk change", () => {
    let s = sync(live(), { type: "edit", draft: file(defaults()), bulk: true });
    s = sync(s, { type: "commit" });
    while (s.writing) s = ok(s);
    s = sync(s, { type: "undo" });
    expect(s.writing).toBeNull();
    expect(s.held).toBe(true);
    expect(keys(s)).toHaveLength(4);
  });
  it("stops the queue behind a bulk change, and finishes the write in flight", () => {
    let s = sync(live(), { type: "edit", draft: assign(defaults(), 0, 7, "Esc") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 8, "Tab") });
    s = sync(s, { type: "edit", draft: file(s.draft), bulk: true });
    s = ok(s);
    expect(s.writing).toBeNull();
    expect(keys(s)).toContain("key:0:8");
    expect(keys(s)).not.toContain("key:0:7");
  });
});

describe("M2: a failure holds live writing only while something is unwritten", () => {
  const failed = () => timeout(sync(live(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") }));
  // The keyboard may have Esc all the same, so the key that is Q again is
  // written once more before anything counts as done
  const back = (s: SyncState) => {
    expect(s.draft).toEqual(defaults());
    expect(keys(s)).toEqual(["key:0:0"]);
    expect([s.failure !== null, s.held, s.writing]).toEqual([true, true, null]);
    s = sync(s, { type: "commit" });
    expect(s.writing).toMatchObject({ unit: { kind: "key", layer: 0, id: 0 }, target: defaults(), reread: true });
    s = ok(s);
    expect([keys(s), s.failure, s.held]).toEqual([[], null, false]);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toMatchObject({ unit: { kind: "key", layer: 0, id: 1 }, reread: false });
  };
  it("keeps a key that was set back unwritten until the keyboard has it, then the next change is written", () => {
    const s = failed();
    expect(s.failure).not.toBeNull();
    back(sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") }));
  });
  it("does the same after an undo", () => back(sync(failed(), { type: "undo" })));
  it("writes back by itself after discarding everything, and resumes live writing", () => {
    let s = sync(failed(), { type: "discard" });
    expect([s.failure, s.held]).toEqual([null, false]);
    expect(s.writing).toMatchObject({ unit: { kind: "key", layer: 0, id: 0 }, target: defaults(), reread: true });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    s = ok(s);
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 1 });
    expect([keys(ok(s)), ok(s).held]).toEqual([[], false]);
  });
  it("keeps holding while another unwritten change remains", () => {
    let s = failed();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:0", "key:0:1"]);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "W") });
    expect(keys(s)).toEqual(["key:0:0"]);
    s = ok(sync(s, { type: "commit" }));
    expect(s.failure).toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 2 });
  });
  it("does not leave a failure behind when a commit has nothing new to write", () => {
    let s = failed();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    s = sync(s, { type: "commit" });
    expect(s.failure).toBeNull();
    s = ok(s);
    expect(s.failure).toBeNull();
    expect(s.held).toBe(false);
  });
});

describe("attaching while attached", () => {
  it("does not carry changes already written to one keyboard onto the next", () => {
    let s = ok(sync(live(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") }));
    // Another keyboard, with its own P key, is attached without a detach
    s = sync(s, { type: "attach", device: assign(defaults(), 0, 9, "Bksp") });
    expect(keys(s)).toEqual([]);
    expect(s.draft.layers[0][0].tap).toBe("Q");
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 1 });
  });
});

describe("Round 2 review, R2-1: a write that lands after the queue was emptied", () => {
  it("holds live writing when the landed unit is left unwritten", () => {
    let s = sync(live(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") });
    // Set back while Q → Esc is in flight, then live writing off and on
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    s = sync(s, { type: "mode", mode: "batch" });
    s = sync(s, { type: "mode", mode: "live" });
    expect(s.held).toBe(false);
    s = ok(s);
    // The keyboard has Esc, the screen has Q: one unwritten change, held
    expect(keys(s)).toEqual(["key:0:0"]);
    expect(s.held).toBe(true);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:0", "key:0:1"]);
  });
  it("holds when a commit and a live change finish after the landed unit", () => {
    // A is in flight; the defaults set it back; B waits; the commit writes B;
    // C is a live change; then A lands, and B and C are written
    let s = sync(live(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") });
    s = sync(s, { type: "edit", draft: defaults(), bulk: true });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    s = sync(s, { type: "commit" });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    while (s.writing) s = ok(s);
    expect(keys(s)).toEqual(["key:0:0"]);
    expect(s.held).toBe(true);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 3, "Bksp") });
    expect(s.writing).toBeNull();
  });
});

describe("Round 2 review, R2-5: the failure goes when its change is no longer unwritten", () => {
  it("M2x: keeps the hold for the other change and drops the failure", () => {
    // F → J is refused before anything is written, as F and J are a combo;
    // E → Del waits because writing is held
    let s = sync(sync(live(), { type: "edit", draft: assign(defaults(), 0, 13, "J"), bulk: true }), { type: "commit" });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    expect(s.writing).toBeNull();
    expect(s.failure?.unit).toEqual({ kind: "key", layer: 0, id: 13 });
    // F goes back
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 13, "F") });
    expect(keys(s)).toEqual(["key:0:2"]);
    expect(s.failure).toBeNull();
    expect(s.held).toBe(true);
    expect(s.writing).toBeNull();
    // Writing the rest resumes live writing
    s = ok(sync(s, { type: "commit" }));
    expect(keys(s)).toEqual([]);
    expect(s.held).toBe(false);
  });
});

describe("Round 2 review, R2-1: random sequences", () => {
  it("keeps the live writing rules over 4,000 seeds of 40 steps", () => {
    const failed: string[] = [];
    for (let seed = 1; seed <= 4000; seed++) {
      const p = randomRun(seed);
      if (p) failed.push(p);
    }
    console.log(`random sequences: ${4000 - failed.length} of 4000 seeds passed`);
    expect(failed).toEqual([]);
  }, 60_000);
});
