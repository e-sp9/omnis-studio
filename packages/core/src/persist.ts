import { z } from "./zod";
import { diff, unsent } from "./changes";
import { packed, settingsSchema, type Settings } from "./settings";
import type { Cut } from "./sync";

// Unwritten edits kept across a reload. Only the edits, what they were made
// against, what a write in between was sending and which keyboard that was for
// are stored; nothing is sent anywhere.
const savedSchema = z.strictObject({
  format: z.literal(1),
  savedAt: z.iso.datetime(),
  origin: settingsSchema,
  draft: settingsSchema,
  tried: settingsSchema.optional(),
  base: settingsSchema.optional(),
  id: z.string().regex(/^[0-9a-f]{16}$/).optional(),
});
export type Saved = z.infer<typeof savedSchema>;

export function saveDraft(origin: Settings, draft: Settings, now = new Date(), { tried, base, id }: Cut = {}) {
  if (unsent(origin, draft, tried).length === 0) return null;
  return JSON.stringify({
    format: 1,
    savedAt: now.toISOString(),
    origin: packed(origin),
    draft: packed(draft),
    ...(tried && { tried: packed(tried) }),
    ...(base && { base: packed(base) }),
    ...(id && { id }),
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
  const r = savedSchema.safeParse(data);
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
export function sameDraft(text: string | null, origin: Settings, draft: Settings, { tried, base, id }: Cut = {}) {
  if (text === null) return unsent(origin, draft, tried).length === 0;
  const r = restoreDraft(text);
  const same = (a: Settings | undefined, b: Settings | undefined) => (a && b ? diff(a, b).length === 0 : a === b);
  return r.ok && same(r.saved.origin, origin) && same(r.saved.draft, draft) && same(r.saved.tried, tried) && same(r.saved.base, base) && r.saved.id === id;
}
