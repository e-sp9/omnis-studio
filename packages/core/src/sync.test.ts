import { describe, expect, it, vi } from "vitest";
import {
  compile,
  cut,
  defaults,
  diff,
  initialSync,
  MockOmnisTransport,
  pending,
  rebase,
  restoreDraft,
  runWrite,
  sameDraft,
  saveDraft,
  sync,
  unitKey,
  type Settings,
  type SyncEvent,
  type SyncState,
} from "./index";

const assign = (s: Settings, layer: number, id: number, tap: string) => {
  const next = structuredClone(s);
  next.layers[layer][id].tap = tap;
  return next;
};
const keys = (s: SyncState) => pending(s).map(unitKey);
const run = (s: SyncState, ...events: SyncEvent[]) => events.reduce(sync, s);
// Finish the write in flight
const ok = (s: SyncState, at = 1) => sync(s, { type: "written", id: s.writing!.id, at });
const fail = (s: SyncState, reason = "キーボードとの接続が切れました。") =>
  sync(s, { type: "failed", id: s.writing!.id, reason });
const attached = (mode: "live" | "batch" = "live", device = defaults()) =>
  sync(initialSync(defaults(), mode), { type: "attach", device });

describe("trial edits, then a keyboard is connected", () => {
  it("keeps the edits unwritten and counts them against the keyboard", () => {
    let s = initialSync(defaults(), "live");
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    // The keyboard already has W -> Tab and a custom key elsewhere
    const device = assign(assign(defaults(), 0, 1, "Tab"), 0, 9, "Bksp");
    s = sync(s, { type: "attach", device });
    expect(s.attached).toBe(true);
    expect(s.writing).toBeNull();
    // Only Q differs: W matches already, P stays as the keyboard has it
    expect(keys(s)).toEqual(["key:0:0"]);
    expect(s.draft.layers[0][9].tap).toBe("Bksp");
  });
  it("writes the kept edits only when committed, and holds live writing until then", () => {
    let s = initialSync(defaults(), "live");
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = sync(s, { type: "attach", device: defaults() });
    expect(s.held).toBe(true);
    // A change made while the earlier one is unwritten waits as well
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 5, "Del") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:0", "key:0:5"]);
    s = sync(s, { type: "commit" });
    expect(s.commit).toEqual({ total: 2, done: 0 });
    s = ok(ok(s));
    expect(keys(s)).toEqual([]);
    expect(s.commit).toBeNull();
    expect(s.held).toBe(false);
    // and live writing is back
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 6, "Tab") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 6 });
  });
  it("rebases only the units that changed", () => {
    const origin = defaults();
    const draft = assign(origin, 2, 4, "Q");
    const onto = assign(defaults(), 0, 0, "Esc");
    const r = rebase(origin, draft, onto);
    expect(diff(onto, r).map(unitKey)).toEqual(["key:2:4"]);
  });
});

describe("live writing", () => {
  it("writes one changed key and reports it", () => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    expect(s.writing?.target.layers[0][0].tap).toBe("Esc");
    expect(s.device.layers[0][0].tap).toBe("Q");
    s = ok(s, 42);
    expect(s.device.layers[0][0].tap).toBe("Esc");
    expect(s.last).toMatchObject({ at: 42, units: [{ kind: "key", layer: 0, id: 0 }] });
    expect(s.last?.from.layers[0][0].tap).toBe("Q");
    expect(s.last?.to.layers[0][0].tap).toBe("Esc");
    expect(keys(s)).toEqual([]);
  });
  it.each([
    "キーボードとの接続が切れました。",
    "キーボードから応答がありませんでした（時間切れ）。",
  ])("keeps a failed change unwritten with the reason: %s", (reason) => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = fail(s, reason);
    expect(s.failure).toMatchObject({ reason, written: 0, total: 1 });
    expect(s.draft.layers[0][0].tap).toBe("Esc");
    expect(keys(s)).toEqual(["key:0:0"]);
    // Live writing is held: a later edit waits for an explicit write
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:0", "key:0:1"]);
    s = sync(s, { type: "commit" });
    expect(s.failure).toBeNull();
    s = ok(ok(s));
    expect(keys(s)).toEqual([]);
    // and resumes afterwards
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    expect(s.writing).not.toBeNull();
  });
  it("writes in order, one at a time, and the newest value of a key wins", () => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    const first = s.writing!;
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Bksp") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    // Still the first write; nothing runs alongside it
    expect(s.writing).toBe(first);
    const order: string[] = [];
    while (s.writing) {
      order.push(`${unitKey(s.writing.unit)}=${s.writing.target.layers[0][s.writing.unit.kind === "key" ? s.writing.unit.id : 0].tap}`);
      s = ok(s);
    }
    // Edit order: Q, W, Q again, E. The second Q was made after the first
    // left, so it is written after W, with its newest value.
    expect(order).toEqual(["key:0:0=Esc", "key:0:1=Tab", "key:0:0=Bksp", "key:0:2=Del"]);
    expect(s.device).toEqual(s.draft);
  });
  it("skips a queued change that was set back before its turn", () => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "W") });
    s = ok(s);
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual([]);
  });
  it("undoes the last change by writing the previous value", () => {
    let s = attached();
    s = ok(sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") }));
    s = sync(s, { type: "undo" });
    expect(s.writing?.target.layers[0][0].tap).toBe("Q");
    s = ok(s);
    expect(s.device.layers[0][0].tap).toBe("Q");
    expect(s.undo).toHaveLength(0);
  });
  it("undoes a slider drag as one step", () => {
    let s = attached("batch");
    for (const gain of [1100, 1200, 1300]) {
      const d = structuredClone(s.draft);
      d.pointer.gain = gain;
      s = sync(s, { type: "edit", draft: d, group: "gain-1" });
    }
    expect(s.undo).toHaveLength(1);
    s = sync(s, { type: "undo" });
    expect(s.draft.pointer.gain).toBe(1000);
  });
  it("writes a discarded change back if it was in flight", () => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = sync(s, { type: "discard" });
    s = ok(s);
    expect(s.writing?.target.layers[0][0].tap).toBe("Q");
    s = ok(s);
    expect(keys(s)).toEqual([]);
  });
});

describe("switching between live and batch", () => {
  it("never writes pending changes by switching, and holds live writing until they are written", () => {
    let s = attached("batch");
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    expect(s.writing).toBeNull();
    s = sync(s, { type: "mode", mode: "live" });
    expect(s.writing).toBeNull();
    expect(s.held).toBe(true);
    expect(keys(s)).toEqual(["key:0:0"]);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing).toBeNull();
    s = ok(ok(sync(s, { type: "commit" })));
    expect(s.held).toBe(false);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 2, "Del") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 2 });
  });
  it("switching to live with nothing unwritten writes later changes right away", () => {
    let s = sync(attached("batch"), { type: "mode", mode: "live" });
    expect(s.held).toBe(false);
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    expect(s.writing?.unit).toEqual({ kind: "key", layer: 0, id: 1 });
  });
  it("lets the write in flight finish and stops the queue when leaving live", () => {
    let s = attached("live");
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 1, "Tab") });
    s = sync(s, { type: "mode", mode: "batch" });
    s = ok(s);
    expect(s.writing).toBeNull();
    expect(keys(s)).toEqual(["key:0:1"]);
  });
});

describe("batch writing", () => {
  it("reports how far a failed batch got and keeps the rest unwritten", () => {
    let s = attached("batch");
    let d = assign(s.draft, 0, 0, "Esc");
    d = assign(d, 1, 3, "Q");
    d.dial.normal = "音量";
    s = run(s, { type: "edit", draft: d }, { type: "commit" });
    expect(s.commit).toEqual({ total: 3, done: 0 });
    s = ok(s);
    s = fail(s);
    expect(s.failure).toMatchObject({ written: 1, total: 3 });
    expect(s.device.layers[0][0].tap).toBe("Esc");
    expect(keys(s)).toEqual(["key:1:3", "dial:normal"]);
    expect(s.commit).toBeNull();
  });
  it("records a write cut by a disconnect", () => {
    let s = attached("batch");
    s = run(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") }, { type: "commit" });
    s = sync(s, { type: "detach" });
    expect(s.attached).toBe(false);
    expect(s.failure?.reason).toContain("切れ");
    expect(keys(s)).toEqual(["key:0:0"]);
    // Reconnecting rebases the unwritten edit onto what is read back
    s = sync(s, { type: "attach", device: defaults() });
    expect(keys(s)).toEqual(["key:0:0"]);
    expect(s.writing).toBeNull();
  });
  it("ignores results of writes it no longer waits for", () => {
    let s = attached();
    s = sync(s, { type: "edit", draft: assign(s.draft, 0, 0, "Esc") });
    const id = s.writing!.id;
    s = sync(s, { type: "detach" });
    expect(sync(s, { type: "written", id, at: 1 })).toBe(s);
  });
});

describe("changes that are only valid together (PR #24 review, Major 5)", () => {
  // F and J are a combo: with the same key twice there is nothing to press
  const swapped = (s = defaults()) => assign(assign(s, 0, 13, "J"), 0, 16, "F");
  it("writes the two keys at once, and a third one on its own", () => {
    let s = attached("batch");
    s = run(s, { type: "edit", draft: assign(swapped(), 0, 0, "Esc"), bulk: true }, { type: "commit" });
    expect(s.writing!.units.map(unitKey)).toEqual(["key:0:0"]);
    s = ok(s);
    expect(s.writing!.units.map(unitKey)).toEqual(["key:0:13", "key:0:16"]);
    expect(compile(s.writing!.target).problems).toEqual([]);
    expect(s.commit).toEqual({ total: 3, done: 1 });
    s = ok(s);
    expect([keys(s), s.commit, s.failure]).toEqual([[], null, null]);
    expect(s.last!.units.map(unitKey)).toEqual(["key:0:0", "key:0:13", "key:0:16"]);
  });
  it("keeps both unwritten when that write fails, and both come back with a discard", () => {
    const begin = () => run(attached("batch"), { type: "edit", draft: swapped(), bulk: true }, { type: "commit" });
    expect(keys(fail(begin()))).toEqual(["key:0:13", "key:0:16"]);
    expect(fail(begin()).failure).toMatchObject({ written: 0, total: 2 });
    let s = sync(begin(), { type: "discard" });
    s = ok(s);
    expect(s.writing!.units.map(unitKey)).toEqual(["key:0:13", "key:0:16"]);
    s = ok(s);
    expect([keys(s), s.device]).toEqual([[], defaults()]);
  });
  it("undoes it in one write as well, in live mode too", () => {
    let s = sync(attached(), { type: "edit", draft: swapped(), bulk: true });
    s = ok(sync(s, { type: "commit" }));
    expect(s.device).toEqual(swapped());
    s = run(s, { type: "undo" }, { type: "commit" });
    expect(s.writing!.units).toHaveLength(2);
    expect(ok(s).device).toEqual(defaults());
  });
  it("refuses a whole that is not valid before anything is written", () => {
    // Q is fine by itself, two F's in one combo are not
    let s = run(attached("batch"), { type: "edit", draft: assign(assign(defaults(), 0, 0, "Esc"), 0, 16, "F"), bulk: true }, { type: "commit" });
    expect(s.writing).toBeNull();
    expect(s.commit).toBeNull();
    expect(s.failure).toMatchObject({ reason: compile(s.draft).problems[0], written: 0, total: 2 });
    expect(keys(s)).toEqual(["key:0:0", "key:0:16"]);
    // Finishing the swap makes it valid
    s = run(s, { type: "edit", draft: assign(s.draft, 0, 13, "J") }, { type: "commit" });
    while (s.writing) s = ok(s);
    expect([keys(s), s.failure]).toEqual([[], null]);
  });
  it("leaves nothing behind when what was not valid is set back", () => {
    // J becomes F, next to the F of the same combo, and then J again
    let s = fail(sync(attached(), { type: "edit", draft: assign(defaults(), 0, 16, "F") }));
    expect([keys(s), cut(s).tried]).toEqual([["key:0:16"], undefined]);
    s = sync(s, { type: "undo" });
    expect([keys(s), s.failure, s.held, s.writing]).toEqual([[], null, false, null]);
    // And the next change is written as it is made
    expect(sync(s, { type: "edit", draft: assign(defaults(), 0, 0, "Esc") }).writing!.units.map(unitKey)).toEqual(["key:0:0"]);
  });
});

describe("runWrite", () => {
  it("turns a hung write into a timeout", async () => {
    vi.useFakeTimers();
    const s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") });
    const result = runWrite(s.writing!, () => new Promise(() => {}), { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toMatchObject({ type: "failed", reason: expect.stringContaining("時間切れ") });
    vi.useRealTimers();
  });
  it("reports the mock's disconnect", async () => {
    const t = new MockOmnisTransport();
    t.simulateWrite("disconnect");
    const s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") });
    expect(await runWrite(s.writing!, (x) => t.write(x))).toMatchObject({
      type: "failed",
      reason: "キーボードとの接続が切れました。",
    });
    expect(t.snapshot().device.link).toBe("未接続");
  });
  it("writes through the mock", async () => {
    const t = new MockOmnisTransport();
    let s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, 0, "Esc") });
    s = sync(s, await runWrite(s.writing!, (x) => t.write(x), { now: () => 7 }));
    expect((await t.read()).layers[0][0].tap).toBe("Esc");
    expect(s.last?.at).toBe(7);
  });
});

describe("unwritten edits across a reload", () => {
  it("saves nothing when there is nothing unwritten", () =>
    expect(saveDraft(defaults(), defaults())).toBeNull());
  it("restores what was saved", () => {
    const text = saveDraft(defaults(), assign(defaults(), 0, 0, "Esc"), new Date(0))!;
    const r = restoreDraft(text);
    expect(r).toMatchObject({ ok: true, count: 1 });
    if (!r.ok) return;
    const s = sync(initialSync(defaults()), {
      type: "restore",
      origin: r.saved.origin,
      draft: r.saved.draft,
    });
    expect(keys(s)).toEqual(["key:0:0"]);
  });
  it.each([
    ["{", "JSON"],
    ['{"format":2}', "形式"],
    [JSON.stringify({ format: 1, savedAt: new Date(0).toISOString(), origin: defaults(), draft: { ...defaults(), mode: "Linux" } }), "draft.mode"],
    [JSON.stringify({ format: 1, savedAt: new Date(0).toISOString(), origin: defaults(), draft: defaults() }), "変更がありません"],
  ])("discards broken data with a reason %#", (text, why) => {
    const r = restoreDraft(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(why);
  });  it("tells the same edits saved again from different ones (R2-3)", () => {
    const edited = assign(defaults(), 0, 0, "Esc");
    const text = saveDraft(defaults(), edited, new Date(0));
    // A second tab restored this and would save it again with a new time
    expect(sameDraft(text, defaults(), structuredClone(edited))).toBe(true);
    expect(sameDraft(saveDraft(defaults(), edited, new Date(1)), defaults(), edited)).toBe(true);
    expect(sameDraft(text, defaults(), assign(edited, 0, 1, "Tab"))).toBe(false);
    expect(sameDraft(text, assign(defaults(), 0, 9, "Bksp"), edited)).toBe(false);
    expect(sameDraft(null, defaults(), edited)).toBe(false);
    expect(sameDraft(null, defaults(), defaults())).toBe(true);
    expect(sameDraft("{", defaults(), edited)).toBe(false);
  });
});
