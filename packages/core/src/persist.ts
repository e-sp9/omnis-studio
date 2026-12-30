import { z } from "./zod";
import { diff } from "./changes";
import { packed, settingsSchema, type Settings } from "./settings";

// Unwritten edits kept across a reload. Only the edits and what they were
// made against are stored; nothing is sent anywhere.
const savedSchema = z.strictObject({
  format: z.literal(1),
  savedAt: z.iso.datetime(),
  origin: settingsSchema,
  draft: settingsSchema,
});
export type Saved = z.infer<typeof savedSchema>;

export function saveDraft(origin: Settings, draft: Settings, now = new Date()) {
  if (diff(origin, draft).length === 0) return null;
  return JSON.stringify({
    format: 1,
    savedAt: now.toISOString(),
    origin: packed(origin),
    draft: packed(draft),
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
  const count = diff(r.data.origin, r.data.draft).length;
  if (count === 0) return { ok: false, reason: "保存データに変更がありません。" };
  return { ok: true, saved: r.data, count };
}

// Whether `text` holds these same edits made against the same origin.
// Restoring and saving again only changes `savedAt`; another tab compares
// with this to tell a real change from a tab that just opened.
export function sameDraft(text: string | null, origin: Settings, draft: Settings) {
  if (text === null) return diff(origin, draft).length === 0;
  const r = restoreDraft(text);
  return r.ok && diff(r.saved.origin, origin).length === 0 && diff(r.saved.draft, draft).length === 0;
}
