import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { defaults, initial, initialSync, pending, sync, writesLive, type Snapshot, type SyncState } from "@omnis/core";
import { randomRun } from "../../../../packages/core/src/sync-random";
import { Firmware } from "./Firmware";
import { rollbackText, writeNotice } from "./text";
import type { Studio } from "./useStudio";

vi.mock("../sources", () => ({ demo: {}, keyboards: { hid: {}, bluetooth: {} }, supported: { hid: true, bluetooth: true } }));

describe("pending edits in the footer", () => {
  it("keeps the failure visible until the failed key is restored on the keyboard", () => {
    let s = sync(initialSync(defaults()), { type: "attach", device: defaults() });
    const assign = (state: SyncState, id: number, tap: string) => {
      const draft = structuredClone(state.draft);
      draft.layers[0][id].tap = tap;
      return sync(state, { type: "edit", draft });
    };
    s = assign(s, 1, "Tab");
    s = sync(s, { type: "failed", id: s.writing!.id, reason: "timeout" });
    expect(writeNotice(s, "saved")).toBe("timeout");
    expect(writeNotice(s, "saved", true)).toBe("timeout");
    s = assign(s, 2, "Del");
    // Back on screen, but the keyboard may have Tab
    s = assign(s, 1, "W");
    expect(writeNotice(s, "")).toBe("timeout");
    s = sync(s, { type: "discard" });
    expect(writeNotice(s, "")).toBe("");
    expect(writeNotice(sync(s, { type: "failed", id: s.writing!.id, reason: "timeout" }), "")).toBe("timeout");
    s = sync(s, { type: "written", id: s.writing!.id, at: 1 });
    expect([writeNotice(s, ""), pending(s)]).toEqual(["", []]);
  });
  it("matches live writing across 4,000 sequences", () => {
    for (let seed = 1; seed <= 4000; seed++) {
      const issue = randomRun(seed, (s, where) => {
        const message = writeNotice(s, "");
        if (s.failure) return message === s.failure.reason ? null : where;
        const waits = s.attached && s.mode === "live" && !writesLive(s);
        return Boolean(message) === waits ? null : where;
      });
      expect(issue).toBeNull();
    }
  }, 120_000);
});

describe("firmware inspector", () => {
  function render(device: Partial<Snapshot["device"]>, update: Partial<Snapshot["update"]> = {}) {
    const st = {
      ui: { fwGo: update.stage === "right" },
      s: initialSync(defaults()),
      act: {},
      linked: device.link !== "未接続",
      supported: { hid: true, bluetooth: true },
      snap: {
        device: { ...initial, ...device },
        update: { stage: "check", version: "0.9.0", target: "0.9.1", progress: 0, slot: "A", ...update },
      },
    } as unknown as Studio;
    return renderToStaticMarkup(<Firmware st={st} />);
  }
  it.each([
    [{ link: "未接続" }, "デモ機を接続"],
    [{ fault: "充電専用ケーブル" }, "充電専用のケーブル"],
    [{ right: 1120 }, "右手の電池"],
    [{ fault: "光学部の停止待ち" }, "センサーが止まるのを待っています"],
  ] as const)("blocks the update for %j", (device, reason) => {
    const html = render(device);
    expect(html).toContain(reason);
    expect(html).not.toContain("左右をまとめて更新する");
  });
  it("reports combined progress and offers recovery after interruption", () => {
    const writing = render({}, { stage: "right", progress: 46 });
    expect(writing).toContain('value="73"');
    expect(writing).toContain("実機のファームウェアは変わりません");
    // The place in use is not the one being written
    expect(writing).toMatch(/data-now="true"><small>A 面<\/small><b>v0\.9\.0<\/b><span>使用中/);
    expect(writing).toMatch(/data-now="false"><small>B 面<\/small><b>v0\.9\.1<\/b><span>書き込み中/);
    const failed = render({}, { stage: "rollback", cause: "transfer", interrupted: "right" });
    expect(failed).toContain("A 面の v0.9.0 で起動しています");
    expect(failed).toContain("右手への転送が途中で切れました");
    expect(failed).toContain("もう一度更新する");
    expect(render({}, { stage: "done", version: "0.9.1" })).toContain("左右とも最新です");
  });
  it("says what stopped an update and what to do, for every cause", () => {
    const causes = ["cancel", "left", "start", "transfer", "crc", "no-usb", "charge-only", "battery", "optical", undefined] as const;
    const reasons = causes.map((c) => rollbackText(c));
    expect(new Set(reasons.map((r) => r.reason)).size).toBe(causes.length);
    for (const { reason, advice } of reasons) expect(reason + advice).toMatch(/^[^A-Z]*(USB[^A-Z]*)*$/);
    expect(rollbackText("start").advice).toContain("USB ケーブルを挿し直してから");
  });
  it("prioritizes reconnecting over the cached version and still offers a reset", () => {
    const html = render({ link: "未接続" }, { stage: "check", version: "0.9.1" });
    expect(html).toContain("デモ機を接続");
    expect(html).toContain("更新前の状態に戻す");
    expect(html).not.toContain("左右とも最新です");
  });
});
