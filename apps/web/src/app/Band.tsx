import type { ReactNode } from "react";
import { pending, updateBlock, writing as busy } from "@omnis/core";
import { Wedge } from "@omnis/ui/proof";
import { backend } from "../sources";
import type { Studio } from "./useStudio";
import { blockText, changeText, hhmm, rollbackText } from "./text";

// "Q → Esc を" keeps a space before the particle; Japanese labels do not
const joinJa = (t: string) => (/[\x21-\x7e]$/.test(t) ? `${t} ` : t);

type Action = { id: string; label: string; primary?: boolean; quiet?: boolean; run: () => void };
type Model = {
  dirty?: boolean;
  trial?: boolean;
  tag: string;
  ghost?: boolean;
  tagId?: string;
  msg: ReactNode;
  small?: string;
  actions?: Action[];
  wedge: number;
  live?: boolean;
};

// Step reached in the update, shown on the grey wedge (0-5)
export function fwMile(st: Studio) {
  const { snap, ui, linked } = st,
    u = snap.update;
  if (u.stage === "done" || u.version === u.target) return 5;
  if (u.stage === "right") return 3;
  if (u.stage === "left" || u.stage === "leftVerified" || u.stage === "manual") return 2;
  if (!linked || ui.conn !== "device") return 0;
  return updateBlock(snap.device, u) ? 1 : 2;
}

export function keymapModel(st: Studio): Model {
  const { s, ui, linked, supported, kb, act } = st;
  const list = pending(s);
  const first = list[0] && changeText(list[0], s.device, s.draft);
  const more = list.length > 1 ? `、ほか ${list.length - 1} 件` : "";
  const discard: Action = { id: "discard", label: "すべて元に戻す", run: () => act.dispatch({ type: "discard" }) };
  if (ui.conn === "none")
    return {
      tag: "未接続",
      ghost: true,
      msg: ui.note || "既定の配列を表示しています。キーを選ぶと、実機なしの試用モードで編集を始められます。",
      wedge: 5,
    };
  if (ui.conn === "trial") {
    const next: Action = supported
      ? { id: "connect", label: "キーボードをつなぐ", primary: list.length > 0, run: act.requestConnect }
      : { id: "export", label: "ファイルに保存", primary: list.length > 0, run: act.exportFile };
    if (!list.length)
      return {
        trial: true,
        tag: "既定のまま",
        ghost: true,
        msg: ui.note || (supported ? "まだ何も変えていません。キーボードをつなぐと、いま入っている配列を読み込みます。" : "まだ何も変えていません。このブラウザからはつなげませんが、配列を変えてファイルに保存できます。"),
        actions: [next],
        wedge: 5,
      };
    return {
      dirty: true,
      trial: true,
      tag: `未書き込み ${list.length}`,
      msg: (
        <>
          <b>{first}</b>
          {more}
        </>
      ),
      small: ui.note || (supported ? "つなぐと、まとめて書き込めます" : "このブラウザからは書き込めません"),
      actions: [discard, next],
      wedge: 5,
    };
  }
  // A keyboard was connected
  if (!linked)
    return {
      dirty: list.length > 0,
      tag: "切断",
      ghost: true,
      msg: `${kb}との接続が切れました。${list.length ? `未書き込みの変更 ${list.length} 件は画面に残っています。` : ""}`,
      actions: [{ id: "reconnect", label: "つなぎ直す", primary: true, run: act.connect }],
      wedge: 0,
      live: true,
    };
  if (s.writing) {
    const w = s.writing;
    const step = s.commit ? ` ${Math.min(s.commit.done + 1, s.commit.total)}/${s.commit.total}` : "";
    return {
      tag: `書き込み中${step}`,
      msg: (
        <>
          <b>{joinJa(changeText(w.unit, s.device, w.target))}</b>を{kb}に書き込んでいます…
        </>
      ),
      wedge: 5,
      live: true,
    };
  }
  if (s.failure) {
    const f = s.failure;
    return {
      dirty: true,
      tag: `未書き込み ${list.length}`,
      msg: (
        <>
          <b>書き込めませんでした。</b>
          {f.reason}
          {f.written > 0 ? `${f.total} 件のうち ${f.written} 件は書き込み済みです。` : ""}
        </>
      ),
      small: s.mode === "live" ? "変更は画面に残っています。書き込むまで、ほかの変更も自動では書き込みません" : "変更は画面に残っています",
      actions: [discard, { id: "retry", label: "もう一度書き込む", primary: true, run: () => act.dispatch({ type: "commit" }) }],
      wedge: 5,
      live: true,
    };
  }
  if (list.length)
    return {
      dirty: true,
      tag: `未書き込み ${list.length}`,
      msg: (
        <>
          <b>{first}</b>
          {more}
        </>
      ),
      small:
        s.mode === "live"
          ? "自動では書き込んでいません。まとめて書き込むと、即時反映に戻ります"
          : `${kb}はまだ変わっていません`,
      actions: [discard, { id: "write", label: "まとめて書き込む", primary: true, run: () => act.dispatch({ type: "commit" }) }],
      wedge: 5,
      live: true,
    };
  const last = s.last;
  const lastText = last
    ? last.units.length === 1
      ? undefined
      : `${kb}に ${last.units.length} 件を書き込みました。`
    : undefined;
  return {
    tag: s.mode === "live" ? "反映済み" : "書き込み済み",
    ghost: true,
    msg: last ? (
      <>
        {lastText ?? (
          <>
            <b>{joinJa(changeText(last.units[0], last.from, last.to))}</b>を{kb}に書き込みました。
          </>
        )}
        {s.mode === "live" ? "変えるとすぐ書き込みます。" : ""}
      </>
    ) : s.mode === "live" ? (
      `${kb}と同じ内容です。変えるとすぐ書き込みます。`
    ) : (
      `${kb}と同じ内容です。`
    ),
    small: last ? `${hhmm(last.at)} に書き込み` : undefined,
    actions: s.undo.length && last ? [{ id: "undo", label: "取り消す", quiet: true, run: () => act.dispatch({ type: "undo" }) }] : [],
    wedge: 5,
    live: true,
  };
}

export function firmwareModel(st: Studio): Model {
  const { snap, ui, linked, act, kb } = st,
    u = snap.update,
    d = snap.device;
  const mile = fwMile(st);
  if (ui.conn !== "device" || !linked)
    return {
      trial: ui.conn === "trial",
      tag: "未接続",
      ghost: true,
      msg: "更新するには、まずキーボードをつなぎます。",
      actions: [
        ...(ui.conn === "none" ? [{ id: "trial", label: "実機なしで試す", run: act.trial }] : []),
        ...(ui.conn === "device" ? [{ id: "reconnect", label: "つなぎ直す", primary: true, run: act.connect }] : [{ id: "connect", label: "キーボードをつなぐ", primary: true, run: act.requestConnect }]),
      ],
      wedge: 0,
    };
  if (u.stage === "left" || u.stage === "right" || u.stage === "leftVerified")
    return {
      tag: `${u.stage === "right" ? "右手" : "左手"} ${u.stage === "leftVerified" ? 100 : u.progress}%`,
      tagId: "fwtag",
      msg: u.stage === "right" ? `${kb}の右手へ無線で送っています。左右を近くに置いたまま、触らずにお待ちください。` : `${kb}の左手を更新しています。ケーブルは抜かないでください。`,
      actions: [{ id: "fwcancel", label: "更新をやめる", run: act.fwCancel }],
      wedge: mile,
    };
  if (u.stage === "manual")
    return {
      tag: "左手 手動で切り替え",
      msg: "左手が更新用のモードに切り替わりませんでした。下の手順で切り替えてください。",
      actions: [{ id: "fwcancel", label: "更新をやめる", run: act.fwCancel }],
      wedge: mile,
    };
  const code = updateBlock(d, u);
  if (u.stage === "rollback") {
    const r = rollbackText(u.cause);
    return {
      tag: `元のまま ${u.version}`,
      msg: (
        <>
          <b>{r.reason}</b>左右とも {u.version} に戻っていて、そのまま使えます。
        </>
      ),
      actions: code ? [] : [{ id: "fwstart", label: "もう一度更新する", primary: true, run: act.fwStart }],
      wedge: mile,
    };
  }
  if (u.version === u.target)
    return {
      tag: u.stage === "done" ? "完了" : "最新",
      msg: `${kb}の左右とも ${u.target} になりました。${u.stage === "done" ? "ケーブルは抜いて構いません。" : ""}${backend.kind === "mock" ? "実機のファームウェアは変わっていません。" : ""}`,
      actions: [{ id: "back", label: "キー配列に戻る", primary: true, run: () => act.view("keymap") }],
      wedge: 5,
    };
  if (code) return { tag: "準備中", ghost: true, msg: blockText(code, d), wedge: 1 };
  return {
    tag: "準備完了",
    ghost: true,
    msg: `${kb}を ${u.version} から ${u.target} に更新します。押したあとは、終わるまで待つだけです。`,
    actions: [{ id: "fwstart", label: "更新を始める", primary: true, run: act.fwStart }],
    wedge: 2,
  };
}

// Shown instead of the usual note when another tab replaced the saved changes
export const otherTabNote = "別のタブが、保存してある未書き込みの変更を書き換えました。再読み込みすると、このタブの変更は消えます";

export function Band({ st }: { st: Studio }) {
  const m = st.ui.view === "firmware" ? firmwareModel(st) : keymapModel(st);
  const small = st.ui.otherTab && st.ui.view === "keymap" ? otherTabNote : m.small;
  // The virtual keyboard is updated, never a real one: said on every state
  const demo = st.ui.view === "firmware" && backend.kind === "mock";
  const showLive = st.ui.view === "keymap" && m.live && !busy(st.snap.update.stage);
  const liveOn = st.s.mode === "live";
  return (
    <div className={`band${m.dirty ? " is-dirty" : ""}`} data-band={st.ui.view}>
      {demo && <span className="btag ghost">DEMO</span>}
      {m.trial && <span className="btag ghost">試用</span>}
      <span className={`btag${m.ghost ? " ghost" : ""}`} id={m.tagId}>
        {m.tag}
      </span>
      <span className="bmsg" role="status" tabIndex={-1}>
        {m.msg}
        {small && <small>{small}</small>}
      </span>
      {m.actions?.map((a) => (
        <button
          key={a.id}
          type="button"
          className={`bbtn${a.primary ? " primary" : ""}${a.quiet ? " quiet" : ""}`}
          data-act={a.id}
          onClick={a.run}
        >
          {a.label}
        </button>
      ))}
      {showLive && (
        <button
          type="button"
          className="bsw"
          role="switch"
          aria-checked={liveOn}
          data-act="live"
          title="オンにすると、変えたキーをすぐ書き込みます。オフにすると、画面で確かめてからまとめて書き込みます。"
          onClick={() => st.act.syncMode(liveOn ? "batch" : "live")}
        >
          即時反映 <i aria-hidden="true" />
          <span className="sr">（オフにすると、まとめて書き込みます）</span>
        </button>
      )}
      <Wedge steps={m.wedge} />
    </div>
  );
}

