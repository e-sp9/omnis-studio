// Round 2 review, M1 and M2: when live writing holds and when it resumes.
import { describe, expect, it } from "vitest";
import { defaults, initialSync, pending, sync, unitKey, type Settings, type SyncState } from "./index";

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
  it("clears the failure when the key is set back, and the next change is written", () => {
    let s = failed();
    expect(s.failure).not.toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    expect(keys(s)).toEqual([]);
    expect(s.failure).toBeNull();
    expect(s.held).toBe(false);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 1 });
  });
  it("clears the failure on undo", () => {
    let s = sync(failed(), { type: "undo" });
    expect(keys(s)).toEqual([]);
    expect(s.failure).toBeNull();
    expect(s.held).toBe(false);
  });
  it("resumes live writing after discarding everything", () => {
    let s = sync(failed(), { type: "discard" });
    expect(s.failure).toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 1 });
    expect(s.held).toBe(false);
  });
  it("keeps holding while another unwritten change remains", () => {
    let s = failed();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:1"]);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "W") });
    expect(s.failure).toBeNull();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 2 });
  });
  it("does not leave a failure behind when a commit has nothing to write", () => {
    let s = failed();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Q") });
    s = sync(s, { type: "commit" });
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
