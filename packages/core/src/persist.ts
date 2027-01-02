import { z } from "./zod";
import { diff, unsent } from "./changes";
import { defaults, settingsSchema, type Settings } from "./settings";
import type { Cut, Edits } from "./sync";

// Unwritten edits kept across a reload. Only the edits, what they were made
// against, what a write in between was sending and which keyboard they are for
// are stored; nothing is sent anywhere. `before`: the ones to go back to when the
// keyboard in use turns out to have been two (see `SyncState`).
const edits = {
  origin: settingsSchema,
  draft: settingsSchema,
  tried: settingsSchema.optional(),
  base: settingsSchema.optional(),
  bound: z.literal(true).optional(),
  id: z.string().regex(/^[0-9a-f]{16}$/).optional(),
};
const savedSchema = z.strictObject({
  // 2: every setting is written out. 1: see `spelledOut`.
  format: z.literal([1, 2]),
  savedAt: z.iso.datetime(),
  ...edits,
  before: z.strictObject(edits).optional(),
});
export type Saved = z.infer<typeof savedSchema>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sides = ["origin", "draft", "tried", "base"] as const;
// Format 1 kept settings in the short form of a file, which leaves out what is
// as it was at first. At the time that was never to sleep, and a file without a
// word about it has meant 30 minutes since. So the time that was meant is put
// in, or the change to it or from it would be lost.
//
// When a short form is the same as the other side in this, nobody chose never to
// sleep: it is what the demo began with, and that is 30 minutes now. After a
// write that was cut off it is what the keyboard held, and has to stay to know
// that keyboard by.
function spelledOut(data: unknown): unknown {
  if (!isObject(data) || data.format !== 1) return data;
  const short = (v: unknown) => isObject(v) && !("power" in v);
  const long = (v: unknown) => (short(v) ? { ...(v as object), power: { ...defaults().power, sleepMin: 0 } } : v);
  const { origin, draft } = data;
  const next = { ...data, ...Object.fromEntries(sides.filter((k) => k in data).map((k) => [k, long(data[k])])) } as Record<string, unknown>;
  if ("tried" in data || "base" in data) return { ...next, bound: true };
  const never = (v: unknown) => isObject(v) && isObject(v.power) && v.power.sleepMin === 0;
  if (!(short(origin) || short(draft)) || !never(next.origin) || !never(next.draft)) return next;
  const begun = (v: unknown) => ({ ...(v as object), power: { ...(v as { power: object }).power, sleepMin: defaults().power.sleepMin } });
  return { ...next, origin: begun(next.origin), draft: begun(next.draft) };
}

// What there is besides the edits (see `lasts`)
type More = Cut & { before?: Edits };

export function saveDraft(origin: Settings, draft: Settings, now = new Date(), { tried, base, bound, id, before }: More = {}) {
  if (unsent(origin, draft, tried).length === 0) return null;
  return JSON.stringify({
    format: 2,
    savedAt: now.toISOString(),
    origin,
    draft,
    ...(tried && { tried }),
    ...(base && { base }),
    ...(bound && { bound }),
    ...(id && { id }),
    ...(before && { before }),
  });
}

export type Restored =
  | { ok: true; saved: Saved; count: number }
  | { ok: false; reason: string };

export function restoreDraft(text: string): Restored {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "保存データが JSON として読み取れません。" };
  }
  const r = savedSchema.safeParse(spelledOut(data));
  if (!r.success) {
    const where = r.error.issues[0]?.path.join(".") || "全体";
    return {
      ok: false,
      reason: `保存データの形式が合いません（${where}）。`,
    };
  }
  const count = unsent(r.data.origin, r.data.draft, r.data.tried).length;
  if (count === 0) return { ok: false, reason: "保存データに変更がありません。" };
  return { ok: true, saved: r.data, count };
}

// Whether `text` holds these same edits made against the same origin.
// Restoring and saving again only changes `savedAt`; another tab compares
// with this to tell a real change from a tab that just opened.
export function sameDraft(text: string | null, origin: Settings, draft: Settings, more: More = {}) {
  if (text === null) return unsent(origin, draft, more.tried).length === 0;
  const r = restoreDraft(text);
  return r.ok && sameEdits(r.saved, { origin, draft, ...more });
}
function sameEdits(a: Edits & More, b: Edits & More): boolean {
  const same = (x: Settings | undefined, y: Settings | undefined) => (x && y ? diff(x, y).length === 0 : x === y);
  return (
    sides.every((k) => same(a[k], b[k])) &&
    a.bound === b.bound && a.id === b.id &&
    (a.before && b.before ? sameEdits(a.before, b.before) : a.before === b.before)
  );
}
