import { z } from "./zod";
import { diff } from "./changes";
import { settingsSchema, type Settings } from "./settings";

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
    origin,
    draft,
  } satisfies Saved);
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
