// The time to sleep in what is kept in the browser and in files (PR #32 review,
// round 1, Major 3). Version 1 leaves it out while it is as it was at first. In a
// file that means 30 minutes, which is what the firmware did. In a draft of the
// Studio before this one it meant "never", which is what that Studio showed.
import { describe, expect, it } from "vitest";
import {
  cut, decode, defaults, diff, initialSync, owed, pending, restoreDraft, sameDraft, saveDraft, settingsFile, sync, unitKey,
  type Settings,
} from "./index";

type Min = Settings["power"]["sleepMin"];
const change = (f: (s: Settings) => void, from = defaults()) => {
  const s = structuredClone(from);
  f(s);
  return s;
};
const sleeps = (sleepMin: Min, more: (s: Settings) => void = () => {}) => change((s) => ((s.power.sleepMin = sleepMin), more(s)));
const X = (s: Settings) => void (s.layers[0][0].tap = "X");

// `packed` and `saveDraft` as they were on `main` (ba19496): version 1, without
// the extras, when those were what they were at first, with no sleep
const shortForm = (s: Settings) => {
  const file = JSON.parse(settingsFile({ ...s, power: { battery: "NiMH", sleepMin: 30 } }));
  if (s.power.sleepMin === 0 && s.power.battery === "NiMH") return file.version === 1 ? file : { ...file, power: s.power };
  return JSON.parse(settingsFile({ ...s, tri: true }), (k, v) => (k === "tri" ? s.tri : v));
};
const savedBefore = (origin: Settings, draft: Settings, more: Partial<Record<"tried" | "base", Settings>> = {}) =>
  JSON.stringify({
    format: 1, savedAt: "2026-12-01T00:00:00.000Z", origin: shortForm(origin), draft: shortForm(draft),
    ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, shortForm(v)])),
  });
const open = (text: string) => {
  const r = restoreDraft(text);
  if (!r.ok) throw Error(r.reason);
  return r.saved;
};
const changes: [Min, Min][] = [[30, 0], [0, 30], [5, 0], [0, 5], [60, 0]];

describe("a draft of the Studio before this one", () => {
  it("was kept in the form this test takes it for", () => {
    expect(shortForm(sleeps(0))).not.toHaveProperty("power");
    expect(shortForm(sleeps(0)).version).toBe(1);
    expect(shortForm(sleeps(30))).toMatchObject({ version: 2, power: { battery: "NiMH", sleepMin: 30 } });
  });
  it.each(changes)("keeps a time to sleep that was changed from %i to %i", (from, to) => {
    const text = savedBefore(sleeps(from), sleeps(to));
    const saved = open(text);
    expect([saved.origin.power.sleepMin, saved.draft.power.sleepMin]).toEqual([from, to]);
    expect(restoreDraft(text)).toMatchObject({ ok: true, count: 1 });
    // On the keyboard it was changed for, and on one that never heard of it
    const s = sync(sync(initialSync(defaults()), { type: "restore", ...saved }), { type: "attach", device: sleeps(from), id: null });
    expect(pending(s).map(unitKey)).toEqual(["power:sleepMin"]);
    expect(s.draft).toEqual(sleeps(to));
    // Another tab that opens it sees the same
    expect(sameDraft(text, saved.origin, saved.draft)).toBe(true);
  });
  it.each(changes)("keeps it with a write that was cut off, from %i to %i", (from, to) => {
    const saved = open(savedBefore(sleeps(from), sleeps(to, X), { tried: sleeps(to), base: sleeps(from, X) }));
    expect([saved.origin, saved.draft, saved.tried, saved.base]).toEqual([sleeps(from), sleeps(to, X), sleeps(to), sleeps(from, X)]);
    const s = sync(initialSync(defaults()), { type: "restore", ...saved });
    expect(pending(s).map(unitKey)).toEqual(["key:0:0", "power:sleepMin"]);
    expect(owed(s)).toEqual({ device: sleeps(from), tried: sleeps(to), id: null });
    expect(sameDraft(savedBefore(sleeps(from), sleeps(to, X), { tried: sleeps(to), base: sleeps(from, X) }), s.device, s.draft, cut(s))).toBe(true);
  });
  it("has no change of it when only a key was changed, whatever the keyboard has", () => {
    for (const more of [X, (s: Settings) => void (s.layers[0][0].tap = "Kana")]) {
      const saved = open(savedBefore(sleeps(0), sleeps(0, more)));
      expect(diff(saved.origin, saved.draft).map(unitKey)).toEqual(["key:0:0"]);
      // What it begins with now
      expect([saved.origin.power.sleepMin, saved.draft.power.sleepMin]).toEqual([30, 30]);
      for (const min of [0, 5, 30] as const) {
        const s = sync(sync(initialSync(defaults()), { type: "restore", ...saved }), { type: "attach", device: sleeps(min) });
        expect([pending(s).map(unitKey), s.draft.power.sleepMin]).toEqual([["key:0:0"], min]);
      }
    }
    // The other setting beside it
    const alkaline = open(savedBefore(sleeps(0), sleeps(0, (s) => (s.power.battery = "アルカリ"))));
    expect(diff(alkaline.origin, alkaline.draft).map(unitKey)).toEqual(["power:battery"]);
    expect(alkaline.draft.power).toEqual({ battery: "アルカリ", sleepMin: 30 });
  });
  it("leaves what a keyboard held as it was, to know that one by", () => {
    const saved = open(savedBefore(sleeps(0), sleeps(0, X), { tried: sleeps(0, X) }));
    expect(saved).toMatchObject({ bound: true, origin: { power: { sleepMin: 0 } }, draft: { power: { sleepMin: 0 } }, tried: { power: { sleepMin: 0 } } });
  });
  it("is turned down when it is damaged, and does not get in the way of that", () => {
    for (const damaged of [{}, { origin: null, draft: [] }, { origin: { power: 1 }, draft: { power: null } }, { origin: 1, draft: 2, tried: 3, base: 4 }])
      expect(restoreDraft(JSON.stringify({ format: 1, savedAt: "2026-12-01T00:00:00.000Z", ...damaged }))).toMatchObject({ ok: false, reason: expect.stringContaining("形式") });
    for (const text of ["null", "[]", "1"]) expect(restoreDraft(text).ok).toBe(false);
  });
});

describe("a draft of this Studio", () => {
  it.each(changes)("says every time to sleep, from %i to %i", (from, to) => {
    const text = saveDraft(sleeps(from), sleeps(to), new Date(0), { tried: sleeps(to), base: sleeps(from, X), bound: true })!;
    const raw = JSON.parse(text);
    expect(raw.format).toBe(2);
    expect([raw.origin, raw.draft, raw.tried, raw.base].map((s) => s.power.sleepMin)).toEqual([from, to, to, from]);
    const saved = open(text);
    expect([saved.origin, saved.draft, saved.tried, saved.base]).toEqual([sleeps(from), sleeps(to), sleeps(to), sleeps(from, X)]);
  });
  it("is not taken for an older one", () => {
    expect(open(saveDraft(sleeps(0), sleeps(0, X))!).origin.power.sleepMin).toBe(0);
    // Not a word about it in this format is what it is in a file
    const { power: _, ...silent } = defaults();
    expect(open(JSON.stringify({ format: 2, savedAt: "2026-12-01T00:00:00.000Z", origin: silent, draft: sleeps(0) })).origin.power.sleepMin).toBe(30);
  });
});

describe("a file with settings", () => {
  const v1 = JSON.parse(settingsFile(defaults()));
  it("means 30 minutes when it is of version 1 and says nothing, with 40 keys or 39", () => {
    expect(v1).not.toHaveProperty("power");
    expect(decode(JSON.stringify(v1)).power.sleepMin).toBe(30);
    const short = { ...v1, layers: v1.layers.map((row: unknown[]) => row.slice(0, 39)) };
    expect(decode(JSON.stringify(short)).power.sleepMin).toBe(30);
  });
  it.each([1, 2])("means what it says otherwise (version %i)", (version) => {
    const file = version === 1 ? v1 : JSON.parse(settingsFile(change((s) => (s.tri = true))));
    expect(file.version).toBe(version);
    for (const sleepMin of [0, 5, 30]) expect(decode(JSON.stringify({ ...file, power: { battery: "NiMH", sleepMin } })).power.sleepMin).toBe(sleepMin);
  });
});
