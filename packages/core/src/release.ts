import { z } from "./zod";

// What a firmware release says about itself. Shown before an update starts.
// `highlights` is for everyone; `technical` goes in the folded details.
export const releaseSchema = z.strictObject({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  // null while the release is not published
  date: z.iso.date().nullable(),
  // true when the text is a placeholder, not a real changelog
  sample: z.boolean(),
  highlights: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(80),
        detail: z.string().min(1).max(240).optional(),
      }),
    )
    .min(1)
    .max(6),
  technical: z.array(z.string().min(1).max(160)).max(20),
});
export type Release = z.infer<typeof releaseSchema>;

export const parseRelease = (data: unknown): Release =>
  releaseSchema.parse(data);

// No firmware has been released yet. This placeholder only shows where the
// notes of a real release will go; it does not describe any change.
export const sampleRelease: Release = {
  version: "0.9.1",
  date: null,
  sample: true,
  highlights: [
    {
      title: "見本：ここに、このバージョンの主な変更点が入ります",
      detail:
        "ファームウェアはまだ公開されていません。公開後は、配布元の更新内容をそのまま表示します。",
    },
    {
      title: "見本：変更点は 1 行ずつ、操作に関わるものから並べます",
    },
  ],
  technical: [
    "左手: USB DFU で書き込み、CRC32 で検証",
    "右手: 左手から左右間の BLE で転送し、CRC32 で検証（RMK 0.9.0 の dfu_split は有線専用のため、専用の転送を追加する設計）",
    "切り替え: 左右とも検証に通った場合だけ、新しいスロット（A/B）から起動し、失敗時は元のスロットを維持する設計",
    "設定: RMK は起動時に版が変わると設定を初期化するため、更新前に読み出して更新後に書き戻す設計",
    "書き込み対象外: 0xED000..0x100000（校正値、RMK の設定、停止記録）",
  ],
};
