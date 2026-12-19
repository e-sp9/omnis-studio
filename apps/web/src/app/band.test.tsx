import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { defaults, initial, initialSync, pending, sync, writesLive, type Settings, type Snapshot, type SyncState } from "@omnis/core";
// Test helper from core, not part of its exports
import { randomRun } from "../../../../packages/core/src/sync-random";
import { firmwareModel, keymapModel } from "./Band";
import type { Studio } from "./useStudio";

vi.mock("../sources", () => ({ backend: { kind: "mock" } }));

const assign = (s: Settings, id: number, tap: string) => {
  const d = structuredClone(s);
  d.layers[0][id].tap = tap;
  return d;
};
const update: Snapshot["update"] = { stage: "check", progress: 0, reason: "", slot: "A", version: "0.9.0", target: "0.9.1" };
function studio(s: SyncState, patch: { conn?: "none" | "trial" | "device"; linked?: boolean; supported?: boolean; update?: Partial<Snapshot["update"]>; device?: Partial<Snapshot["device"]> } = {}) {
  const act = new Proxy({}, { get: () => () => {} });
  return {
    s,
    ui: { conn: patch.conn ?? "device", view: "keymap", note: "" },
    snap: { device: { ...initial, ...patch.device }, settings: s.device, update: { ...update, ...patch.update } },
    linked: patch.linked ?? patch.conn !== "trial",
    supported: patch.supported ?? true,
    kb: "仮想キーボード",
    act,
  } as unknown as Studio;
}
const text = (m: ReturnType<typeof keymapModel>) => renderToStaticMarkup(<>{m.msg}</>).replace(/<[^>]+>/g, "");
const ids = (m: ReturnType<typeof keymapModel>) => (m.actions ?? []).map((a) => `${a.id}${a.primary ? "*" : ""}`);
const attached = (mode: "live" | "batch" = "live") => sync(initialSync(defaults(), mode), { type: "attach", device: defaults() });

describe("band on the keymap", () => {
  it("offers to connect after trial edits, or to save a file where connecting is impossible", () => {
    const s = sync(initialSync(defaults()), { type: "edit", draft: assign(defaults(), 0, "Esc") });
    const m = keymapModel(studio(s, { conn: "trial" }));
    expect(m).toMatchObject({ dirty: true, trial: true, tag: "未書き込み 1" });
    expect(text(m)).toBe("Q → Esc");
    expect(ids(m)).toEqual(["discard", "connect*"]);
    expect(ids(keymapModel(studio(s, { conn: "trial", supported: false })))).toEqual(["discard", "export*"]);
  });
  it("shows a live write in progress, then the result with undo", () => {
    let s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, "Esc") });
    let m = keymapModel(studio(s));
    expect(m.tag).toBe("書き込み中");
    expect(text(m)).toContain("Q → Esc を仮想キーボードに書き込んでいます");
    s = sync(s, { type: "written", id: s.writing!.id, at: 0 });
    m = keymapModel(studio(s));
    expect(m.tag).toBe("反映済み");
    expect(text(m)).toContain("Q → Esc を仮想キーボードに書き込みました。");
    expect(ids(m)).toEqual(["undo"]);
    expect(m.live).toBe(true);
  });
  it("keeps a failed change on screen with the reason and a retry", () => {
    let s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, "Esc") });
    s = sync(s, { type: "failed", id: s.writing!.id, reason: "キーボードから応答がありませんでした（時間切れ）。" });
    const m = keymapModel(studio(s));
    expect(m).toMatchObject({ dirty: true, tag: "未書き込み 1" });
    expect(m.small).toContain("変更は画面に残っています");
    expect(text(m)).toContain("時間切れ");
    expect(ids(m)).toEqual(["discard", "retry*"]);
  });
  it("tells how far a batch got", () => {
    let s = sync(attached("batch"), { type: "edit", draft: assign(assign(defaults(), 0, "Esc"), 1, "Tab") });
    s = sync(s, { type: "commit" });
    expect(keymapModel(studio(s)).tag).toBe("書き込み中 1/2");
    s = sync(s, { type: "written", id: s.writing!.id, at: 0 });
    s = sync(s, { type: "failed", id: s.writing!.id, reason: "キーボードとの接続が切れました。" });
    expect(text(keymapModel(studio(s)))).toContain("2 件のうち 1 件は書き込み済みです。");
  });
  it("asks for an explicit write for edits that live mode does not send", () => {
    const s = sync(attached("batch"), { type: "edit", draft: assign(defaults(), 0, "Esc") });
    expect(ids(keymapModel(studio(s)))).toEqual(["discard", "write*"]);
    const live = sync(s, { type: "mode", mode: "live" });
    expect(keymapModel(studio(live)).small).toBe("自動では書き込んでいません。まとめて書き込むと、即時反映に戻ります");
  });
  it("offers to reconnect when the keyboard goes away", () => {
    const s = sync(sync(attached(), { type: "edit", draft: assign(defaults(), 0, "Esc") }), { type: "detach" });
    const m = keymapModel(studio(s, { linked: false }));
    expect(m.tag).toBe("切断");
    expect(text(m)).toContain("未書き込みの変更 1 件は画面に残っています");
    expect(ids(m)).toEqual(["reconnect*"]);
  });
});

describe("band after the review fixes (M1, M2)", () => {
  it("shows a loaded file as unwritten in live mode, with a write button that does something", () => {
    const s = sync(attached(), { type: "edit", draft: assign(assign(defaults(), 0, "Esc"), 1, "Tab"), bulk: true });
    const m = keymapModel(studio(s));
    expect(m.tag).toBe("未書き込み 2");
    expect(m.small).toContain("自動では書き込んでいません");
    expect(ids(m)).toEqual(["discard", "write*"]);
  });
  it("goes back to the plain live state once a failed change is set back", () => {
    let s = sync(attached(), { type: "edit", draft: assign(defaults(), 0, "Esc") });
    s = sync(s, { type: "failed", id: s.writing!.id, reason: "時間切れ" });
    s = sync(s, { type: "edit", draft: defaults() });
    const m = keymapModel(studio(s));
    expect(m.dirty).toBeFalsy();
    expect(m.tag).toBe("反映済み");
    expect(text(m)).toContain("変えるとすぐ書き込みます");
    expect(ids(m).filter((a) => a !== "undo")).toEqual([]);
  });
});

describe("band after the review fixes (R2-1, R2-5)", () => {
  it("M2x: shows the plain hold once the failed change is set back and another remains", () => {
    let s = sync(attached(), { type: "edit", draft: assign(defaults(), 1, "Tab") });
    s = sync(s, { type: "failed", id: s.writing!.id, reason: "キーボードから応答がありませんでした（時間切れ）。" });
    s = sync(s, { type: "edit", draft: assign(s.draft, 2, "Del") });
    s = sync(s, { type: "edit", draft: assign(s.draft, 1, "W") });
    const m = keymapModel(studio(s));
    expect(m.tag).toBe("未書き込み 1");
    expect(text(m)).toBe("E → Del");
    expect(m.small).toBe("自動では書き込んでいません。まとめて書き込むと、即時反映に戻ります");
    expect(ids(m)).toEqual(["discard", "write*"]);
  });
  it("matches what the band says and offers to what live writing does, over 4,000 random sequences", () => {
    const failed: string[] = [];
    for (let seed = 1; seed <= 4000; seed++) {
      const p = randomRun(seed, (s, where) => {
        const n = pending(s).length;
        const m = keymapModel(studio(s));
        const acts = ids(m).map((a) => a.replace("*", ""));
        const said = text(m) + (m.small ?? "");
        if (n === 0 && acts.some((a) => ["write", "retry", "discard"].includes(a))) return `${where}: offers ${acts} with nothing unwritten`;
        if (/変えるとすぐ書き込みます/.test(said) && !writesLive(s)) return `${where}: says live, but live writing is held`;
        if (s.mode === "live" && n > 0 && !/自動では書き込んでいません|自動では書き込みません/.test(said)) return `${where}: live with ${n} unwritten, but does not say it waits`;
        return null;
      });
      if (p) failed.push(p);
    }
    expect(failed).toEqual([]);
  }, 120_000);
});

describe("band on the firmware view", () => {
  const s = attached();
  it("asks for a keyboard first", () => expect(firmwareModel(studio(s, { conn: "none", linked: false })).msg).toContain("まずキーボードをつなぎます"));
  it("says the update finished on the virtual keyboard only", () => {
    const m = firmwareModel(studio(s, { update: { stage: "done", version: "0.9.1" } }));
    expect(m.msg).toContain("仮想キーボードの左右とも 0.9.1 になりました");
    expect(m.msg).toContain("実機のファームウェアは変わっていません");
  });
  it("names what blocks the update in plain words", () => {
    expect(firmwareModel(studio(s, { device: { fault: "充電専用ケーブル" } })).msg).toContain("充電専用のケーブル");
    expect(firmwareModel(studio(s, { device: { right: 1120 } })).msg).toContain("右手の電池");
  });
  it("starts with one press and shows progress", () => {
    expect(ids(firmwareModel(studio(s)))).toEqual(["fwstart*"]);
    const m = firmwareModel(studio(s, { update: { stage: "right", progress: 46 } }));
    expect(m.tag).toBe("右手 46%");
    expect(ids(m)).toEqual(["fwcancel"]);
  });
  it("says the old version stays after a rollback", () => {
    const m = firmwareModel(studio(s, { update: { stage: "rollback", cause: "transfer" } }));
    expect(m.tag).toBe("元のまま 0.9.0");
    expect(renderToStaticMarkup(<>{m.msg}</>)).toContain("右手への転送が途中で切れました。");
    expect(ids(m)).toEqual(["fwstart*"]);
  });
});
