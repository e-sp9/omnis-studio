# Omnis Studio

[Omnis](https://github.com/e-sp9/omnis-keyboard) はトラックボールを備えた左右分割式の 39 キーキーボードです。Phase 1 では仮想デバイスを使って、配列の編集、左右のファームウェア更新、デスクトップでの残量表示と配列の確認を試せます。実機には接続せず、ファームウェアも書き込みません。

## Web で試す

Node.js 26 と pnpm 11.25.0 で動作を確認しています。リポジトリのルートで次のコマンドを実行し、[Web Studio](http://localhost:5173) を開きます。

```sh
pnpm install
pnpm web
```

「キー配列」でレイヤーとキーを選び、タップとホールドの動作を変更します。ダイヤルとトラックボールも図から選べます。設定は再読み込みで消えるため、残したいときは「JSON 書き出し」で保存してください。「読み込み」では形式のバージョン、4 層それぞれの 39 キー、割り当て、ポインタの設定値を検査します。

「ファームウェア更新」では、事前確認から左手の USB DFU、右手への BLE 転送、バージョン確認まで進めます。左右の CRC32 が一致すると新しいスロットに切り替わります。右手への転送中に接続を切ると、両側とも元のスロットに戻ります。

「モック設定」で接続、電圧、電池種別、右手の光学部を変更できます。充電専用ケーブルや手動復旧を試すには「障害シナリオ」で選びます。通常に戻すときは「なし」を選び、事前確認からやり直してください。復旧の画面は手順の試作です。実機の復旧には使えません。

## デスクトップで試す

別の端末で `pnpm desktop` を実行すると、ブラウザで[トレイのポップオーバー](http://localhost:5174)と[配列の早見表（HUD）](http://localhost:5174/?hud)を確認できます。HUD は Esc で閉じます。Web とデスクトップはそれぞれ独立した仮想デバイスを使います。HUD は既定の配列を表示します。

常駐アプリには Rust と Tauri v2 のビルド環境が必要です。デスクトップのプレビューを止め、リポジトリのルートで次を実行します。「Web Studio を開く」を使うときは `pnpm web` を起動しておきます。

```sh
export OMNIS_SCRATCH="${TMPDIR:-/tmp}/omnis-studio"
export CARGO_TARGET_DIR="$OMNIS_SCRATCH/cargo-target"
pnpm --filter @omnis/desktop tauri dev
```

トレイアイコンを左クリックすると残量と設定が開きます。右クリックのメニューから低残量の通知を試せます。HUD の既定のショートカットは macOS では Command + Shift + K、Windows では Ctrl + Shift + K です。短く押すと表示と非表示が切り替わり、300 ms 以上押すと離したときに閉じます。

## 設計と実機での確認事項

- `packages/core` は物理配置、既定の配列、電池残量の換算、設定 JSON、通信と更新の状態を管理します。`packages/ui` は Web と HUD で同じ配列図を描きます。
- 配置と既定値は [Omnis の設計とファームウェア](https://github.com/e-sp9/omnis-keyboard/tree/cb372be25ea20f2da1acf6c45d7f9d42b2cc6f1e) に基づきます。`case/a/omnis_a/params.py` の主親指キーは 1.25u、クリックキーは 1.75u です。図では異なる面を同じ縮尺で展開しています。面どうしの距離は実寸を表しません。
- 電池残量は仮の放電曲線による推定値です。電池種別が分からないときは「直線」を選べます。USB 給電中の 300 mV 未満は未装着、1150 mV 未満は警告、電池動作中の 1100 mV 以下は停止と判定します。モックはスライダーの値を即時判定します。実測時には移動平均による表示の安定化と、ファームウェアでの連続測定による判定を確認します。
- `apps/web` の通信先は `OmnisTransport`、`apps/desktop/src-tauri` の通信先は `Transport` で切り替えます。実機で WebHID、WebUSB DFU、BLE GATT、RMK 0.9.0 の rynk と dfu_split の接続を確認する必要があります。光学部の停止状態を取得する方法、末尾領域の保護、A/B ブートローダーの復旧動作も未検証です。

## 検査

```sh
pnpm -r typecheck
pnpm -r test
pnpm -r build
cd apps/desktop/src-tauri
export CARGO_TARGET_DIR="${TMPDIR:-/tmp}/omnis-studio/cargo-target"
cargo check --all-targets
cargo test
```

[MIT License](LICENSE)
