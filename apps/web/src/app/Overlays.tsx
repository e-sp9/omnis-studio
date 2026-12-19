import { useEffect, useRef, type ReactNode } from "react";
import { battery, chemistries, decode, defaults, pending, shortcuts } from "@omnis/core";
import { LampFigure } from "@omnis/ui/proof";
import type { Studio } from "./useStudio";

function Modal({ className, label, onClose, children }: { className: string; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    // Focus goes back to the control that opened the dialog, if it is still
    // on screen; otherwise the page moves it (see useFocusRecovery)
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

// Stands in for the browser's device chooser. Step 1 cannot reach a real
// keyboard, so this says plainly that it connects a virtual one.
export function DemoChooser({ st }: { st: Studio }) {
  const { ui, act } = st;
  const close = () => act.set({ overlay: null, pick: false });
  return (
    <Modal className="chooser" label="デモ用の接続画面" onClose={close}>
      <div className="edge-row">
        <span>DEMO / 機器の選択</span>
        <span>STEP 1</span>
      </div>
      <h4>いまの Studio は、実機とまだ通信できません</h4>
      <p>
        本番では、ここでブラウザが機器の一覧を出します。いまはその代わりに、このデモ用の画面を出しています。選ぶと仮想キーボードにつながり、実機には何も書き込みません。仮想キーボードの内容は、ページを再読み込みすると既定の配列に戻ります。
      </p>
      <div className="devices" role="listbox" aria-label="機器">
        <button type="button" role="option" aria-selected={ui.pick} data-act="pick" onClick={() => act.set({ pick: true })}>
          Omnis（仮想キーボード）<small>DEMO</small>
        </button>
      </div>
      <div className="pacts">
        <button type="button" data-act="closeoverlay" onClick={close}>
          キャンセル
        </button>
        <button type="button" className="go" disabled={!ui.pick} data-act="pickgo" onClick={act.connect}>
          仮想キーボードにつなぐ
        </button>
      </div>
    </Modal>
  );
}

export function DeviceDrawer({ st }: { st: Studio }) {
  const { ui, snap, linked, act, kb } = st,
    d = snap.device,
    u = snap.update;
  const trial = ui.conn === "trial";
  const close = () => act.set({ overlay: null, confirmEnd: false });
  const usb = d.link === "USB + BLE";
  const bar = (name: string, mv: number, isUsb: boolean) => {
    const b = battery(mv, d.type, isUsb);
    const pct = b.percent ?? 0;
    return (
      <div className="batt" data-batt={name}>
        <span>{name}</span>
        <span className="bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${name}の電池残量`}>
          <i style={{ transform: `scaleX(${pct / 100})` }} />
        </span>
        <span>
          {b.percent === null ? b.state : `${b.percent}%`}　{mv} mV{b.state !== "正常" && b.percent !== null ? `　${b.state === "低残量" ? "電池交換" : b.state}` : ""}
        </span>
      </div>
    );
  };
  return (
    <Modal className="drawer" label="本体の状態" onClose={close}>
      <h2 className="ph">
        DEVICE
        <span className="state">
          <span className="stag">{trial ? "TRIAL" : linked ? "DEMO" : "NOT CONNECTED"}</span>
          <button type="button" className="link" data-act="closeoverlay" onClick={close}>
            閉じる
          </button>
        </span>
      </h2>
      <p>
        {trial
          ? "試用中です。キーボードにはつないでいません。"
          : linked
            ? `${kb}につながっています（左手は${usb ? " USB" : "無線"}、右手は無線）。実機とは通信していません。${kb}の内容は、ページを再読み込みすると既定の配列に戻ります。`
            : `${kb}との接続が切れています。`}
      </p>
      {linked && (
        <>
          <h3>電池（単3 × 左右 1 本ずつ）</h3>
          {bar("左手", d.left, usb)}
          {bar("右手", d.right, false)}
          <div className="choice" role="group" aria-label="電池の種類">
            {chemistries.map((t) => (
              <button key={t} type="button" aria-pressed={d.type === t} data-act="chem" data-v={t} onClick={() => st.act.chem(t)}>
                {t === "NiMH" ? "ニッケル水素（充電式）" : t === "直線" ? "分からない（直線で換算）" : "アルカリ"}
              </button>
            ))}
          </div>
          <p>電池の種類を合わせると、残量の目安が正確になります。残量は電圧からの推定です。</p>
          <h3>ステータスライト</h3>
          <LampFigure />
          <p>必要なときだけ、Space と Enter の下が暖かい白で光る設計です。電源を入れたとき、Bluetooth を切り替えたりつながったりしたとき、電池が減ってきたときに光ります（実機では未確認）。</p>
          <h3>ファームウェア</h3>
          <p>
            左右とも {u.version}
            {u.version !== u.target ? `。${u.target} に更新できます。` : "（最新）"}
          </p>
          {u.version !== u.target && (
            <div className="acts">
              <button type="button" className="tool" data-act="view" onClick={() => act.view("firmware")}>
                更新の画面を開く
              </button>
            </div>
          )}
        </>
      )}
      <h3>バックアップ</h3>
      <p>いま画面にある配列と設定をファイルに保存したり、保存したファイルから読み込んだりできます。読み込んだ内容は、書き込むまで未書き込みの変更として残ります。</p>
      <div className="acts">
        <button type="button" className="tool" data-act="export" onClick={act.exportFile}>
          ファイルに保存
        </button>
        <label className="tool file">
          ファイルから読み込む
          <input
            type="file"
            accept="application/json,.json"
            data-act="import"
            className="sr"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                const next = decode(await file.text());
                act.edit((dr) => Object.assign(dr, next), undefined, true);
                act.set({ ioMsg: "読み込みました。内容を確かめてから書き込んでください。" });
              } catch (err) {
                act.set({
                  ioMsg:
                    err instanceof SyntaxError
                      ? "JSON として読み取れないファイルです。"
                      : "Omnis の設定ファイルとして読み取れません。形式のバージョン、4 レイヤー × 39 キーの割り当て、ダイヤルとトラックボールの値を確かめてください。",
                });
              }
            }}
          />
        </label>
        <button type="button" className="tool" data-act="defaults" onClick={() => act.edit((dr) => Object.assign(dr, defaults()), undefined, true)}>
          既定の配列に戻す
        </button>
      </div>
      {ui.ioMsg && (
        <p className="msg" role="status">
          {ui.ioMsg}
        </p>
      )}
      <h3>右手の安全操作</h3>
      <p>
        右手の電池で動いているときに {shortcuts.shutdown.join(" + ")} を 5 秒押して離すと、右手が停止します。再通電禁止の原因を取り除き、組み付けを確かめてから、右手に USB をつないで {shortcuts.unlock.join(" + ")} を 5 秒押すと解除できます。
      </p>
      <h3>接続</h3>
      {trial && <p>キーボードにつなぐと、入っている配列を読み込みます。試用中に変えた内容は、未書き込みの変更として残ります。</p>}
      {!trial && linked && <p>接続を切っても、未書き込みの変更は試用中の変更として画面に残ります。</p>}
      <div className="acts">
        {(trial || !linked) && st.supported && (
          <button type="button" className="tool" data-act="connect" onClick={trial ? act.requestConnect : act.connect}>
            {trial ? "キーボードをつなぐ" : "つなぎ直す"}
          </button>
        )}
        {trial ? (
          <button type="button" className="tool" data-act="endtrial" onClick={() => act.endTrial()}>
            試用を終える
          </button>
        ) : (
          <button type="button" className="tool" data-act="disconnect" onClick={() => void act.disconnect()}>
            接続を切る
          </button>
        )}
      </div>
      {trial && ui.confirmEnd && (
        <div className="msg confirm" role="alert">
          <p>試用を終えると、未書き込みの変更 {pending(st.s).length} 件を捨てて、既定の配列に戻ります。</p>
          <div className="acts">
            <button type="button" className="tool" data-act="endtrial-cancel" onClick={() => act.set({ confirmEnd: false })}>
              続けて試す
            </button>
            <button type="button" className="tool danger" data-act="endtrial-confirm" onClick={() => act.endTrial(true)}>
              変更を捨てて終える
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
