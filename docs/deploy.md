# omnis-studio.e-sp9.dev への配備

Web Studio は Cloudflare Workers Static Assets で配信します。Worker のコードはなく、`apps/web/dist` のファイルをそのまま配ります。

## 構成

- 設定は `apps/web/wrangler.jsonc` です。存在しないパスには `index.html` を 200 で返します（`not_found_handling: "single-page-application"`）。
- 公開先はカスタムドメイン `omnis-studio.e-sp9.dev` だけです。`workers_dev: false` と `preview_urls: false` で、`workers.dev` とバージョンごとの URL では公開しません。
- 応答ヘッダーは `apps/web/deploy/headers.mjs` に書いてあり、ビルドが `dist/_headers` を作ります。CSP の各ディレクティブを足した理由も、このファイルにあります。`_headers` は存在しないパスに返す `index.html` にも付くことを、`wrangler dev` で確かめています。
- アカウント ID、ゾーン ID、トークンはリポジトリに置きません。アカウントはログイン済みの wrangler か、環境変数 `CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN` で決まります。
- wrangler の利用状況の送信は `send_metrics: false` で止めています。

## 前提

- Node.js 26 と pnpm 11.25.0 で、リポジトリのルートで `pnpm install` を済ませておきます。
- 検査に Playwright 1.64.1 の Chromium headless shell を使います。入っていなければ `pnpm exec playwright install --only-shell chromium` で入れます。
- Cloudflare では、`e-sp9.dev` のゾーンがあるアカウントで Workers を編集できる権限が要ります。`omnis-studio.e-sp9.dev` に CNAME レコードがすでにあると、カスタムドメインを作れません。
- ログインしたユーザーが複数のアカウントに属しているときは、環境変数 `CLOUDFLARE_ACCOUNT_ID` でデプロイ先のアカウントを指定します。指定しないと、wrangler はどのアカウントかを尋ねます。
- API トークンを使うときは、ダッシュボードの「Account API tokens」で「Create Token」を選び、「Edit Cloudflare Workers」のテンプレートから作ります。対象のアカウントはデプロイ先の 1 つに絞り、カスタムドメインの DNS レコードを作るため、ゾーンには `e-sp9.dev` を含めます。トークンの値はリポジトリに置きません。

## 初回の手順

1. wrangler にログインします。`pnpm --filter @omnis/web exec wrangler login` を使うか、上の 2 つの環境変数を設定します。
2. `pnpm web:ship:dry-run` を実行します。ビルド、全パッケージの型検査とテスト、`dist` の静的検査、headless での簡易検証のあと、`wrangler deploy --dry-run` まで進みます。アップロードはしません。
3. `pnpm web:ship` で配備します。手順 2 と同じ検査のあとに `wrangler deploy` を実行します。検査が 1 つでも落ちると、配備しません。
4. カスタムドメインの DNS レコードと証明書は、初回の配備で Cloudflare が作ります。反映まで数分かかることがあります。状態はダッシュボードの「Workers & Pages」> `omnis-studio` >「Settings」>「Domains & Routes」で確かめます。

## 配備後の確認

```sh
curl -sI https://omnis-studio.e-sp9.dev/
curl -sI https://omnis-studio.e-sp9.dev/no/such/page
```

どちらにも `content-security-policy`、`permissions-policy`、`x-content-type-options`、`referrer-policy`、`x-frame-options`、`strict-transport-security` が付き、`cache-control` が `public, max-age=0, must-revalidate` になっていることを確かめます。`/assets/` のファイルは `public, max-age=31536000, immutable` です。

続けて、公開中のサイトに headless の簡易検証をかけます。ヘッダー、`securitypolicyviolation`、コンソールのエラー、主な画面の操作を確かめます。

```sh
node apps/web/verify/verify.mjs --quick --url https://omnis-studio.e-sp9.dev
```

ダッシュボードの「Domains & Routes」で、`workers.dev` とプレビュー用の URL が無効になっていることも確かめます。

## 切り戻し

- 直前のバージョンに戻すときは `pnpm --filter @omnis/web exec wrangler rollback` を実行します。戻すバージョンを指定するときは、`pnpm --filter @omnis/web exec wrangler deployments list` でバージョンの ID を確かめてから渡します。
- 公開そのものを止めるときは、ダッシュボードの「Domains & Routes」からカスタムドメインを外します。

## 検査だけを実行する

```sh
pnpm --filter @omnis/web build
pnpm --filter @omnis/web run audit:dist   # dist の静的検査（CSP との突き合わせ）
pnpm --filter @omnis/web run verify       # 全画面の headless 検証（数分）
pnpm --filter @omnis/web run verify:csp   # zod の対策前後で securitypolicyviolation を比べる
```

検証は `wrangler dev` で `dist` を本番と同じ設定とヘッダーで配信し、空いているポートを使います。スクリーンショットと `report.json` は `$OMNIS_SCRATCH/verify`（未設定ならシステムの一時フォルダ）に書きます。

`wrangler dev` では Cloudflare が Web Analytics のタグを挿入しません。そこでローカルの `verify` と `verify:quick` は HTML にタグを追加し、Playwright でビーコンと送信先の応答を再現します。どちらの形のタグからも同一オリジンの `/cdn-cgi/rum` に POST でき、CSP 違反やコンソールの CSP 警告・エラーが出ないことを確かめます。別のページでは許可外のスクリプトと通信を試し、ブラウザが両方をブロックして `securitypolicyviolation` を通知することを確かめます。

`--url` で公開中のサイトを調べるときは、Cloudflare が挿入した実際のタグが読み込まれ、同一オリジンの `/cdn-cgi/rum` への POST に成功の応答が返ることを確かめます。
