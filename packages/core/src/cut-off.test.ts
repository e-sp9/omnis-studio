// Writes that were cut off, and what they took along on the keyboard (PR #24
// review, round 3): the page goes away before it knows (Major 2), and the
// change is taken back afterwards (Major 3). Wherever a write ends, the keyboard
// it was for has to be known again, and no other one (PR #26 review, round 2).
import { describe, expect, it } from "vitest";
import {
  allUnits, applyUnit, basis, compile, cut, defaults, diff, differs, initialSync, isOwed, macroAction, onKeyboard, owed, pending, restoreDraft, runWrite, sameDraft, saveDraft, sync, unitKey, WebOmnisTransport,
  type Settings, type Step, type SyncState,
} from "./index";
import { everything } from "./everything";
import { FakeKeyboard } from "./fake-keyboard";

const [F, J] = [13, 16];
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const keys = (s: SyncState) => pending(s).map(unitKey);

// One visit of the page. `saved` is what it keeps in the browser: it is there
// before a write starts, as in useStudio.ts.
class Page {
  s = initialSync(defaults(), "batch");
  saved: string | null = null;
  constructor(readonly t: WebOmnisTransport) {}
  static async open(board: FakeKeyboard, saved: string | null = null) {
    const page = new Page(new WebOmnisTransport({ hid: board.hid }, { timeoutMs: 150 }));
    const r = saved === null ? null : restoreDraft(saved);
    if (r) page.s = sync(page.s, { type: "restore", ...(r as { saved: { origin: Settings; draft: Settings } }).saved });
    // Turned down if it is not taken for the one that was written to
    page.t.owed = () => owed(page.s);
    await page.t.connect();
    // (Without its number: what it holds has to tell, wherever the write ended)
    page.do({ type: "attach", device: await page.t.read() });
    return page;
  }
  do(e: Parameters<typeof sync>[1]) {
    this.s = sync(this.s, e);
    this.saved = saveDraft(this.s.device, this.s.draft, new Date(), cut(this.s));
    expect(sameDraft(this.saved, this.s.device, this.s.draft, cut(this.s))).toBe(true);
  }
  // Writes until all is done or one fails. `saved` is then the text of the
  // last write that was on its way, before the page heard how it ended.
  async run() {
    let flying = this.saved;
    while (this.s.writing) {
      flying = this.saved;
      this.do(await runWrite(this.s.writing, (x, reread) => this.t.write(x, reread)));
    }
    return flying;
  }
  async edit(draft: Settings) {
    this.do({ type: "edit", draft, bulk: true });
    return this.commit();
  }
  commit() {
    this.do({ type: "commit" });
    return this.run();
  }
  discard() {
    this.do({ type: "discard" });
    return this.run();
  }
}
// Nothing left to write, and the keyboard holds exactly this
async function expectHeld(board: FakeKeyboard, page: Page, want: Settings) {
  expect([keys(page.s), page.s.failure, diff(page.s.draft, want).map(unitKey)]).toEqual([[], null, []]);
  expect(page.saved).toBeNull();
  const t = new WebOmnisTransport({ hid: board.hid }, { memory: { get: () => want, set: () => {} } });
  await t.connect();
  expect(diff(await t.read(), want).map(unitKey)).toEqual([]);
  const { macros, behavior, combos } = compile(want);
  expect([...board.macros.subarray(0, macros.length)]).toEqual([...macros]);
  expect(board.macros.subarray(macros.length).some(Boolean)).toBe(false);
  expect(board.combos.map((c) => c.some(Boolean))).toEqual(combos.map((c) => c.some(Boolean)));
  for (const [id, v] of behavior) expect([id, board.behavior.get(id) ?? 0]).toEqual([id, v]);
}
const lose = (board: FakeKeyboard, op: number, after = 0) => {
  let seen = 0;
  board.fault = (r) => (r[0] === op && seen++ >= after ? "lost" : undefined);
};

const X = change((s) => (s.layers[0][F].tap = "X"));
// 34 bytes in place 0, and the macro of another key in place 1
const other = change((s) => {
  s.macros[1] = { steps: [{ press: "X" }] };
  s.layers[0][31].tap = macroAction(1);
});
const long = change((s) => {
  s.macros[0] = { steps: [..."ABCDE"].map((k): Step => ({ press: `Primary+${k}` })).concat([{ press: "F" }, { press: "G" }, { wait: 100 }, { press: "H" }]) };
  s.layers[0][39].tap = macroAction(0);
}, other);

describe("a page that is loaded again before it knows how a write ended (Major 2)", () => {
  it("brings back the combo that was taken out for its key", async () => {
    const board = new FakeKeyboard();
    const first = await Page.open(board);
    lose(board, 0x05);
    const flying = await first.edit(X);
    board.fault = null;
    expect(board.combos[0]).toEqual([0, 0, 0, 0, 0]);
    const page = await Page.open(board, flying);
    expect(page.s.draft).toEqual(X);
    expect(keys(page.s)).toEqual([`key:0:${F}`, "combo:0"]);
    await page.commit();
    await expectHeld(board, page, X);
  });
  it("brings back the macros behind the one that was being written", async () => {
    const board = new FakeKeyboard(other);
    const first = await Page.open(board);
    lose(board, 0x0f, 1);
    const flying = await first.edit(long);
    board.fault = null;
    expect(board.macros.subarray(26).some(Boolean)).toBe(false);
    const page = await Page.open(board, flying);
    expect(page.s.draft).toEqual(long);
    await page.commit();
    await expectHeld(board, page, long);
  });
  it("knows it before the first report goes out, and forgets it when all is there", async () => {
    const page = await Page.open(new FakeKeyboard());
    page.do({ type: "edit", draft: X, bulk: true });
    expect(JSON.parse(page.saved!)).not.toHaveProperty("tried");
    page.do({ type: "commit" });
    expect(page.s.writing).not.toBeNull();
    expect(JSON.parse(page.saved!)).toHaveProperty("tried");
    // Also without a word about it: the combo counts as an edit to bring back
    expect(basis(page.s).combos[0]).toBeNull();
    await page.run();
    expect(page.saved).toBeNull();
  });
  it("writes back what was set back on screen in the meantime", async () => {
    const board = new FakeKeyboard();
    const first = await Page.open(board);
    // The key arrives, its answer does not
    board.fault = (r) => (r[0] === 0x05 ? "drop" : undefined);
    first.do({ type: "edit", draft: X, bulk: true });
    first.do({ type: "commit" });
    first.do({ type: "undo" });
    const flying = first.saved;
    await first.run();
    board.fault = null;
    const page = await Page.open(board, flying);
    expect(page.s.draft).toEqual(defaults());
    await page.commit();
    await expectHeld(board, page, defaults());
  });
});

describe("a discard after a write that did not end well (Major 3)", () => {
  it("puts the combo back on the keyboard before it says that all is written", async () => {
    const board = new FakeKeyboard();
    const page = await Page.open(board);
    lose(board, 0x05);
    await page.edit(X);
    expect(page.s.failure?.reason).toContain("時間切れ");
    expect(board.combos[0]).toEqual([0, 0, 0, 0, 0]);
    // Silent altogether now: it stays unwritten, and can be tried again
    board.fault = () => "lost";
    await page.discard();
    expect(page.s.draft).toEqual(defaults());
    expect(page.s.failure?.reason).toContain("時間切れ");
    expect(keys(page.s)).toEqual([`key:0:${F}`]);
    // What the list says of it: X may be there, F is to be
    expect(onKeyboard(page.s, pending(page.s)[0]).layers[0][F].tap).toBe("X");
    board.fault = null;
    page.do({ type: "discard" });
    expect(keys(page.s)).toEqual([`key:0:${F}`]);
    await page.run();
    await expectHeld(board, page, defaults());
  });
  it.each(["commit", "discard"] as const)("works with %s after the change was undone", async (how) => {
    const board = new FakeKeyboard(other);
    const page = await Page.open(board);
    lose(board, 0x0f, 1);
    await page.edit(long);
    board.fault = null;
    page.do({ type: "undo" });
    expect(page.s.draft).toEqual(other);
    expect(keys(page.s)).toEqual(["macro:0"]);
    await page[how]();
    await expectHeld(board, page, other);
  });
  it("goes back to how it was before the write, also from a keyboard that was connected again", async () => {
    const board = new FakeKeyboard(other);
    let page = await Page.open(board);
    lose(board, 0x0f, 1);
    let saved = await page.edit(long);
    board.fault = null;
    // Loaded again twice: what was read in between is not how it was
    for (let i = 0; i < 2; i++) {
      page = await Page.open(board, saved);
      expect(page.s.device.macros[1]).toBeNull();
      saved = page.saved;
    }
    await page.discard();
    await expectHeld(board, page, other);
  });
  it("without a keyboard, waits for the next one", async () => {
    const board = new FakeKeyboard();
    const page = await Page.open(board);
    lose(board, 0x05);
    await page.edit(X);
    board.fault = null;
    page.do({ type: "detach" });
    page.do({ type: "discard" });
    expect(page.s.draft).toEqual(defaults());
    expect(keys(page.s)).toEqual([`key:0:${F}`]);
    const next = await Page.open(board, page.saved);
    expect(keys(next.s)).toEqual(["combo:0"]);
    await next.commit();
    await expectHeld(board, next, defaults());
  });
});

// Whichever report is the last one to arrive, and whether only its answer is
// lost: the page stays or is loaded again, and the person goes on or goes back
describe("a write cut off after any report", () => {
  const holds = change((s) => {
    s.layers[0][20] = { tap: "Z", hold: "!" };
    s.layers[0][0] = { tap: "Q", hold: "@" };
  });
  const cases: [name: string, from: Settings, to: Settings][] = [
    ["a key of a combo", defaults(), X],
    ["two keys of a combo that trade places", defaults(), change((s) => ([s.layers[0][F].tap, s.layers[0][J].tap] = ["J", "F"]))],
    ["a macro in front of another one", other, long],
    ["the time for a long press", holds, change((s) => (s.feel.holdMs = 220), holds)],
    ["the guard", defaults(), change((s) => (s.feel.guard = "強め"))],
    ["the mode", other, change((s) => ((s.mode = "Windows"), (s.swaps[0] = { mod: "Shift", key: "Bksp", out: "Primary+C" })), other)],
  ];
  it.each(cases)("%s", { timeout: 60_000 }, async (_, from, to) => {
    const attempt = async (arriving: number, last: "drop" | "lost", again: boolean, way: "commit" | "discard") => {
      const board = new FakeKeyboard(from);
      let page = await Page.open(board);
      let left = arriving;
      board.fault = () => (left-- > 0 ? undefined : left === -1 ? last : "lost");
      const flying = await page.edit(to);
      board.fault = null;
      if (!page.s.failure) return false;
      if (again) page = await Page.open(board, flying);
      // Units written before the cut stay when the rest is taken back
      const want = way === "commit" ? to : page.s.base;
      await page[way]();
      await expectHeld(board, page, want);
      return true;
    };
    const ways = [true, false].flatMap((again) => (["commit", "discard"] as const).flatMap((way) => (["drop", "lost"] as const).map((last) => ({ again, way, last }))));
    let cuts = 0;
    for (let at = 0, going = true; going; at += 6) {
      const done = await Promise.all(Array.from({ length: 6 }, (_, i) => ways.map((w) => attempt(at + i, w.last, w.again, w.way))).flat());
      cuts += done.filter(Boolean).length;
      going = done.every(Boolean);
    }
    expect(cuts).toBeGreaterThanOrEqual(ways.length * 4);
  });
});

describe("the keyboard a write was cut off on (PR #26 review, round 2, Major 1)", () => {
  // Everything about it is different from the defaults
  const far = change((s) => {
    s.mode = "Windows";
    for (const row of s.layers) for (const b of row) Object.assign(b, b.tap === "F1" ? { tap: "F2", hold: "None" } : { tap: "F1", hold: "None" });
    s.macros = s.macros.map(() => ({ steps: [{ press: "Esc" }] }));
    s.combos = s.combos.map((_, i) => ({ layer: 3, keys: [i, i + 10], out: "Del" }));
    s.swaps = s.swaps.map(() => ({ mod: "Alt", key: "Tab", out: "Del" }));
    s.dial = { normal: s.dial.shift, shift: s.dial.nav, nav: s.dial.normal };
    s.pointer = { ...s.pointer, cos: 0, gain: s.pointer.gain + 1, autoClickMs: s.pointer.autoClickMs + 100 };
  }, everything());
  // What it may hold other than before, for a write from `from` to `to`
  const loose = (from: Settings, to: Settings | null) =>
    allUnits.filter((u) => differs(from, far, u) && isOwed({ device: from, tried: to, id: null }, applyUnit(from, far, u), null)).map(unitKey);
  it("is told apart from any other by a single thing the write was not at", () => {
    const base = defaults();
    expect(allUnits.filter((u) => !differs(base, far, u)).map(unitKey)).toEqual([]);
    // Nothing was on its way: it holds what it held
    expect(loose(base, null)).toEqual([]);
    expect(isOwed({ device: base, tried: null, id: null }, defaults(), null)).toBe(true);
    expect(loose(base, X)).toEqual([`key:0:${F}`, "combo:0"]);
    expect(loose(base, change((s) => (s.layers[0][0].tap = "X")))).toEqual(["key:0:0"]);
    expect(loose(base, change((s) => (s.drum.glideMs = 700)))).toEqual(["drum:glideMs"]);
    // All macros are one buffer, and a mode changes what is under many keys
    expect(loose(other, long).filter((k) => !k.startsWith("macro:"))).toEqual(["key:0:39"]);
    expect(loose(other, long).filter((k) => k.startsWith("macro:"))).toHaveLength(base.macros.length);
    const mode = loose(base, change((s) => (s.mode = "Windows")));
    expect(mode).toEqual(expect.arrayContaining(["mode", "combo:0", "swap:0"]));
    for (const k of ["key:0:0", "tri", "drum:glideMs", "pointer:gain", "feel:holdMs", "power:sleepMin", "dial:nav"]) expect(mode).not.toContain(k);
  });
  it("is known by what is under a key, whatever that is called in another mode", () => {
    // 0xE0 is Ctrl on a Mac, and Primary on Windows. The mode arrived, its key was not at stake.
    const from = change((s) => (s.layers[0][0].tap = "Ctrl"));
    const tried = change((s) => (s.mode = "Windows"), from);
    const read = change((s) => (s.layers[0][0].tap = "Primary"), tried);
    expect(isOwed({ device: from, tried, id: null }, read, null)).toBe(true);
  });
  it("is another one when a combo that was read as missing is there", () => {
    const page = sync(initialSync(defaults()), { type: "restore", origin: change((s) => (s.combos[0] = null)), draft: X, base: defaults() });
    expect(owed(page)).toEqual({ device: page.device, tried: null, id: null });
    expect(isOwed(owed(page)!, defaults(), null)).toBe(false);
    expect(isOwed(owed(page)!, page.device, null)).toBe(true);
    // Nothing left to bring back, nobody to wait for
    expect(owed(initialSync(defaults()))).toBeNull();
    expect(owed(sync(initialSync(defaults()), { type: "restore", origin: defaults(), draft: X }))).toBeNull();
  });
  it("is known by its number whatever it holds, and no other one is, not even with the same settings", () => {
    const [a, b] = ["00000000000000a1", "00000000000000b2"];
    const left = { device: defaults(), tried: X, id: a };
    expect([isOwed(left, far, a), isOwed(left, X, b), isOwed(left, defaults(), b)]).toEqual([true, false, false]);
    // One that has none, or nothing is known of the first one's: the settings
    for (const [id, now] of [[a, null], [null, b], [null, null]] as const)
      expect([isOwed({ ...left, id }, far, now), isOwed({ ...left, id }, X, now)]).toEqual([false, true]);
  });
  it("keeps the number with what is left, across a reload", () => {
    const id = "00000000000000a1";
    let s = sync(initialSync(defaults(), "batch"), { type: "attach", device: defaults(), id });
    s = sync(s, { type: "edit", draft: X });
    expect([cut(s), owed(s)]).toEqual([{ bound: true, id }, { device: defaults(), tried: null, id }]);
    s = sync(s, { type: "commit" });
    expect(owed(s)).toEqual({ device: defaults(), tried: X, id });
    s = sync(s, { type: "detach" });
    const text = saveDraft(s.device, s.draft, new Date(), cut(s))!;
    expect(sameDraft(text, s.device, s.draft, cut(s))).toBe(true);
    expect(sameDraft(text, s.device, s.draft, { ...cut(s), id: "00000000000000b2" })).toBe(false);
    const r = restoreDraft(text);
    const again = sync(initialSync(defaults()), { type: "restore", ...(r as { saved: { origin: Settings; draft: Settings } }).saved });
    expect(owed(again)).toEqual(owed(s));
    // Saved by a Studio that knew no numbers
    const { id: _, ...old } = JSON.parse(text);
    expect(restoreDraft(JSON.stringify(old))).toMatchObject({ ok: true, count: 1 });
    expect(restoreDraft(JSON.stringify({ ...old, id: "A1" })).ok).toBe(false);
  });
});
