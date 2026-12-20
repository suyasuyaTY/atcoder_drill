# Cloudflare の構成と運用

[移行状況](SPEC.md#google-ログインへの本番移行) · [本番移行](#7-google-ログインへの本番移行) · [バックアップと復旧](#8-バックアップと復旧) · [フォーク先の設定](SETUP.md#3-フォーク先で独立して運用する)

## 1. 全体構成

```
ブラウザ（ブックマーク）
   │  https://drill.suyasuyaty.com
   ▼
Worker: atcoder-drill
   ├─ 静的アセット: React の SPA（HTML・JS・CSS）
   │     画面のパス（/session など）は SPA フォールバックで index.html。Worker は動かない
   └─ /api/*（run_worker_first）: Hono の JSON API
         └─ D1 binding: DB ──▶ D1: atcoder-drill

GitHub Actions（週1回）
   └─ scripts/sync-problems.ts ─ kenkoooo から取得 → SQL 生成 → wrangler d1 execute --remote
```

## 2. リソース一覧

| 種類 | 名前 | 用途 | 備考 |
|---|---|---|---|
| Worker | `atcoder-drill` | アプリ本体 | エントリポイントは `src/worker/index.ts`（Hono の `app`）。静的アセットは `assets`（`not_found_handling: "single-page-application"`、`run_worker_first: ["/api/*"]`） |
| D1 | `atcoder-drill`（binding `DB`） | users / cards / attempts / sessions / session_items / reg_sessions / profile / contests / problems / app_meta と、0005 の invitations / google_accounts / auth_flows / auth_sessions、0006 の study_transfers | マイグレーションは `migrations/` |
| DNS ゾーン | `suyasuyaty.com` | 独自ドメイン | Porkbun で取得し、ネームサーバーを Cloudflare に向ける |
| Custom Domain | `drill.suyasuyaty.com` | Worker の公開先 | `workers_dev` と `preview_urls` は無効 |
| Cron Trigger | なし | | 理由は §5 |

## 3. 環境変数・シークレット

| 名前 | 種類 | ローカル | 本番（Google ログイン） |
|---|---|---|---|
| `AUTH_MODE` | var | 通常は `none`、認証確認時は `google` | `google` |
| `GOOGLE_CLIENT_ID` | 環境ごとの設定 | 認証確認時に開発専用の Web クライアント ID | 公開先専用の Web クライアント ID |
| `DEBUG_TOOLS` | var | `1` | 設定しない |
| `AUTH_LIMITER` | Rate Limiting binding | `wrangler.jsonc` に定義 | 認証開始・検証・登録確定を合わせて接続元ごとに60秒20回が目安 |

- `wrangler.jsonc` の `vars` には公開可能な設定だけを書く。ローカルでは `.dev.vars` で上書きする。変更時は `npm run cf-typegen` で `worker-configuration.d.ts` を再生成する。
- 旧版の `AUTH_MODE=token`、`AUTH_TOKEN`、Access 設定は移行後は利用できない。Google のクライアント ID は `/api/auth/start` が返す公開情報。クライアントシークレットは不要。設定がない場合は認証を閉じる。
- [Workers の頻度制限](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)は拠点ごとの概算。ログインの一回性と失効は D1 側で保証する。

## 4. 認証と公開範囲

独自ドメインの Custom Domain を `routes` で指定する。`workers_dev` と `preview_urls` は false。静的ファイルは公開されるため、秘密や学習データを含めない。個人データは認証後に `/api/*` だけから返す。

### ローカルの確認

[セットアップ §4〜6](SETUP.md#4-設置者の-google-連携をローカルで確認する) で設置者の連携、招待、複数端末でのログアウトと停止・再開を試す。`--local` ではリモート接続を無効にし、招待先は `http://localhost:5173` に固定する。ログインは30日間、招待は7日間、認証前と登録確認待ちはそれぞれ5分間有効。

### 設置者の管理

設置者の初回連携・招待管理・利用者管理は端末から操作する。管理者向けの公開 API は設けない。本番接続の設定と切り替えは §7、障害時の復旧は §8 を参照。

## 5. 問題データの同期

数 MB の JSON を取得・変換する処理は Worker の CPU 時間を圧迫するため、[GitHub Actions](../.github/workflows/sync.yml) で [Node スクリプト](../scripts/sync-problems.ts) を実行する。

### GitHub Actions の設定

- secrets
  - `CLOUDFLARE_API_TOKEN`: 権限は「Account › D1 › Edit」だけ
  - `CLOUDFLARE_ACCOUNT_ID`
- スケジュール: `cron: '0 18 * * 0'`（月曜 03:00 JST）と `workflow_dispatch`（手動実行）
- 手順: `npm ci` → `npm run sync:problems -- --remote`

## 6. 無料枠の見積もり

[Workers の制限](https://developers.cloudflare.com/workers/platform/limits/)、[D1 の制限](https://developers.cloudflare.com/d1/platform/limits/)と[読み書きの集計方法](https://developers.cloudflare.com/d1/platform/pricing/)に基づく。実際の使用量は利用者数と学習記録の量によって変わる。

| 制限（Free） | 値 | この用途での見込み |
|---|---|---|
| Worker リクエスト | 100,000 / 日 | `/api/*` だけ数える。静的アセットの配信は数えない。1日数百程度 |
| Worker CPU | 10ms / リクエスト | Google の検証、集計、上限付近の移行ファイルの検査・生成を個別に測る |
| D1 ストレージ | 1 DB 500 MB、合計 5 GB | メモと索引を含めて確認する |
| D1 読み取り | 500万行 / 日 | 走査した行も含む。ホームの初見候補数・履歴集計を確認する |
| D1 書き込み | 10万行 / 日 | 問題同期・通常利用・移行で共有する。索引の更新も含む |
| Cron Trigger | 5 / アカウント | 使わない |

日次の上限に達すると、枠がリセットされるまで該当する操作が失敗する。ホームの候補数の集計、申告、問題の同期、取り込みの確認と確定を分けて計測する。

ローカルの参考値では、架空の ABC 5,001問、カードなしの状態で、初見候補の件数を求める SQL だけで 5,005 行を読み取った。約 7.3 MiB の移行ファイルを Node.js で解析・検証したときの経過時間は 11〜59 ms だった。本番の CPU 時間や同時利用人数は公開後の実測で判断する。

## 7. Google ログインへの本番移行

設置者の明示的な依頼で実施する。実データの書き出しには別途許可が必要。ローカルの連携・招待・セッションは本番に移さない。

### 7.1 準備と対象の確認

1. 適用するリビジョンを固定し、既存の本番 Worker の版、公開先、Cloudflare アカウント、D1 の名前と UUID、同期ジョブの状態を管理画面で確認する。旧版の復旧に必要な設定を安全に管理する。値の転記やコマンド出力に秘密を含めない。
2. [Google ログインの設定手順](SETUP.md#8-本番用の-google-ログインを準備する)に沿って、公開サイト用と初回連携用のプロジェクトを分け、それぞれウェブアプリケーション用のクライアントを作る。下表の [JavaScript 生成元](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) を登録する。リダイレクト URI とクライアントシークレットは使わない。
3. 配信用のディレクトリから `.dev.vars`、`.env`、古いビルド出力を除外する。`wrangler.jsonc` の Worker 名、独自ドメイン、D1 を照合し、`vars` に `AUTH_MODE: "google"` と本番アプリ用の `GOOGLE_CLIENT_ID` を設定する。`DEBUG_TOOLS` は定義しない。
4. 下のコマンドで検証し、§8 の復元練習と [SETUP §4〜6](SETUP.md#4-設置者の-google-連携をローカルで確認する) を済ませる。Google での本人確認とテスト鍵による検証を区別する。

| 用途 | 承認済みの JavaScript 生成元 | クライアント ID の設定先 |
|---|---|---|
| 本番アプリ | `https://drill.suyasuyaty.com`（フォーク先は自分の公開先） | 配信用の `vars.GOOGLE_CLIENT_ID` |
| 設置者の初回連携 | `http://localhost` と `http://localhost:8789` を別々の行に追加 | 管理端末の `DRILL_OWNER_CLIENT_ID` |

両方で同じ Google アカウントを選ぶ。[Google の sub](https://developers.google.com/identity/openid-connect/openid-connect) で本人を識別する。本番アプリを招待相手も使えるように、Google 側の公開状態とテストユーザーの制限を確認する。

```sh
npm ci
npm run cf-typegen
npm test
npm run typecheck
npm run lint
npm run build
npm run check:deploy
npx wrangler deploy --dry-run
```

`check:deploy` は Vite のビルド後に実行する。配信設定の Google クライアント ID の形式、認証方式、デバッグ設定、公開範囲、`DB`、`AUTH_LIMITER`、`/api/*` のルーティングを検査する。`npm run deploy` でもアップロード前に実行する。実際の接続先の照合と Google 側の確認は別途行う。

### 7.2 管理端末の接続先

本番用の対話端末で `npx wrangler whoami` を確認する。未ログインなら `npx wrangler login` で認証する。対象アカウントの `npx wrangler d1 info DB` と管理画面を照合する。GitHub Actions の同期用認証情報を流用しない。以下は端末の環境変数として設定し、Worker の変数や開発用 `.dev.vars` に入れない。

| 変数 | 指定する値 |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | 対象の Cloudflare アカウント ID。設定ファイルに `account_id` がある場合は一致が必要 |
| `DRILL_PRODUCTION_DATABASE_ID` | 管理画面で照合した本番 D1 の UUID。設定ファイルの `DB` と一致が必要 |
| `DRILL_PRODUCTION_ORIGIN` | 本番の HTTPS オリジン。末尾のスラッシュは付けず、設定ファイルの独自ドメインと一致させる |
| `DRILL_OWNER_CLIENT_ID` | 初回連携時だけ使う管理ツール専用の Google Web クライアント ID |

`auth:link-owner`、`invite:*`、`user:*` は `--remote` を明示した場合だけ本番を選択する。**接続前**に操作・アカウント・D1・公開先の表示を照合し、公開先のオリジンを正確に入力する。違っていれば空欄で中止する。確認後、[Wrangler のリモート接続](https://developers.cloudflare.com/workers/local-development/)に対象 D1 だけを渡す。これらの確認は Wrangler 自体のコマンド、同期やデプロイには適用されない。通常の開発設定には `remote: true` を追加しない。

### 7.3 メンテナンスと切り替え

1. 既存運用では GitHub Actions の同期を無効にし、実行中のジョブが終了したことを確認する。対象ホストの全パスを一時的に遮断する（例として Cloudflare WAF のカスタムルールで対象ホストを Block）。既存のタブを閉じ、外部から `/api/me` が遮断され、他の公開先から迂回できないことを確認する。処理中のリクエストが終わってから移行する。遮断できない場合は切り替えを中止する。
2. `npx wrangler d1 migrations list DB --remote` で[未適用の移行](https://developers.cloudflare.com/d1/reference/migrations/)を確認する。既存 DB は下の「0007 の適用前後」を確認し、§8 の復元時点の記録と暗号化保管を済ませる。想定と異なる移行履歴や既存の連携がある場合は中断する。空の新規 D1 では既存データの退避は不要。
3. `npm run db:migrate:remote` で未適用分を順番に適用する。11.5 のレビュー修正を含めた最終番号は 0007。再度一覧を確認する。0003 でプロフィールのキーと各表の所有者が変わるため旧 Worker へのアクセスは遮断したままにする。既存のカード、申告、出題、登録、プロフィールの件数と利用者1への帰属、外部キーの整合性を確認する。新設時は `npm run sync:problems -- --remote` で問題マスタを用意する。
4. `npm run auth:link-owner -- --remote` を設置者の端末で実行する。接続先を確認し、5分以内に同じ端末の `http://localhost:8789` を開く。画面に「本番」と意図した Google のメールが表示され、確認番号が端末と一致した場合だけ `yes` を入力する。既存連携は上書きできない。応答が途切れた場合は `npm run user:list -- --remote` で状態を確認する。連携後は管理用クライアントの使用を終了し、端末から `DRILL_OWNER_CLIENT_ID` を外す。
5. 設置者の連携が1件だけ確認できたら `npm run deploy` で対応する Worker と SPA を配信する。設定を再確認し、遮断を設置者の確認用経路だけ解除する（対象ホストで確認用送信元 IP 以外を Block するなど）。旧タブは使わず、新しく開く。

#### 0007 の適用前後

既存 DB の切り替え時は、書き込み停止中に件数だけを調べる。適用前に、同じ利用者のカードに大小だけ違う問題 ID がないことを確認する。0003 より前の単一利用者の構成では、最初の SQL の `GROUP BY` から `user_id,` を除く。

```sql
SELECT count(*) AS duplicate_groups FROM (
  SELECT 1 FROM cards GROUP BY user_id, problem_id COLLATE NOCASE HAVING count(*) > 1
);
```

適用後は、未申告の初見にカードができていないか、未申告の復習が既に卒業していないかも確認する。進行中でも申告済みの卒業は正常。

```sql
SELECT count(*) AS inconsistent_pending FROM sessions s
JOIN session_items i ON i.user_id = s.user_id AND i.session_id = s.id
LEFT JOIN cards c ON c.user_id = i.user_id AND c.problem_id = i.problem_id COLLATE NOCASE
WHERE s.closed_at IS NULL AND (
  (i.card_id IS NULL AND c.id IS NOT NULL)
  OR (i.card_id IS NOT NULL AND (c.id IS NOT i.card_id OR c.graduated_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.user_id = i.user_id AND a.session_id = i.session_id AND a.card_id = i.card_id))
);
```

どちらかが0件を超えた場合は切り替えを止める。重複したカードには両方にメモや履歴があり得る。自動的に統合・削除せず、復旧用のコピーで所有者、申告、出題の対応を確認する。確定済みの申告を保つ修復案を決め、隔離環境で件数・外部キー・出題再開・本人用 JSON の復元を確認した上で、対象 DB の修復について別途合意を取る。

### 7.4 再開判定と運用

- 未認証の `/api/me` は 401、旧 `/api/login` と `/api/debug/*` は 404。旧 Cookie で学習データを取得できず、未登録の Google では招待なしで入れないことを確認する。
- 設置者が公開先で Google ログインし、移行前のカード・メモ・プロフィール・進行中の出題と一致することを確認する。別ブラウザで再ログインし、通常ログアウトと全端末ログアウトを確認する。問題があれば遮断を維持して §8 へ進む。
- 旧版に戻す必要がないことを確認し、旧 `AUTH_TOKEN` が残っていれば削除する。削除後も Google ログインが有効か、旧認証・デバッグ経路が閉じているか確認する。
- 設置者が確認を終えたら一時遮断を解除し、同期を再開する。手動の同期を1回確認する。移行記録には実施時刻・対象の版・成否だけを残し、§8 の一時保管分を削除する。
- 最初の招待時は、相手の同意を得て、新規登録時に本人の記録が空であること、ほかの人の記録が見えないこと、停止・再開と全端末失効が働くことを確認する。招待リンクは使用済みになり、登録したアカウントは残る。

| 操作 | 設置者が本番で使うコマンド例 |
|---|---|
| 招待の発行・一覧・取消 | `npm run invite:create -- --remote`、`npm run invite:list -- --remote`、`npm run invite:revoke -- --remote 12` |
| 利用者の確認 | `npm run user:list -- --remote` |
| 停止・再開 | `npm run user:disable -- --remote 2`、`npm run user:enable -- --remote 2` |
| 全端末のログアウト | `npm run user:logout-all -- --remote 2` |

例の 12 は招待番号、2 は利用者番号。利用者の変更には対象番号の再入力が必要。出力の転送や端末の記録を止めておく。招待リンクは発行時だけ確認できる。招待相手本人に個別に渡す。

## 8. バックアップと復旧

利用者が自分の学習記録を移す場合は、[プロフィールからの JSON 書き出しと取り込み](SETUP.md#7-自分の学習データを移す)を使う。利用者ごとの転送は最大8 MiB。取り込みでは [D1 の値の上限](https://developers.cloudflare.com/d1/platform/limits/) に合わせて行の配列を分割し、[1回の batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) でまとめて書き込む。ファイル本体はサーバーに保管しない。運用者による DB 全体の復旧手順は以下のとおり。

通常は [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) を使う。Free プランの対象は直近7日。復元は本番の書き換えを伴うため、対象と復元時点を照合し、明示的な承認を得てから実施する。

### 本番移行時だけの一時保管（SPEC §16.1）

1. 事前に合成データで空の検証用 DB への復元を試す。移行履歴、データ件数、削除済みの最大 ID を含む採番状態、カードとメモの対応、出題の再開を確認する。外部キー違反は `SELECT count(*) FROM pragma_foreign_key_check;` で0件と確認する。
2. 本番の書き込み停止後に Time Travel が使えることを確認し、切り替え直前のブックマーク、UTC 時刻、対応するアプリの版を管理端末で記録する。
3. [D1 の書き出し](https://developers.cloudflare.com/d1/best-practices/import-export-data/#export-an-existing-d1-database) は許可を得た場合だけ行う。リポジトリや同期対象の外に暗号化ボリュームを用意し、マウントと空き容量を確認する。`npx wrangler d1 export DB --remote --output=<暗号化領域内のパス>` の出力先を直接その中に指定する。復号鍵は別管理とし、作業用ファイルも暗号化領域に限定する。復元可能な状態を確認できるまで移行を始めない。
4. 移行と復元の確認が終わるまで暗号化して保管する。両方の確認が済んだら一時保管分を削除し、暗号化領域を閉じる。平文のダンプを残さず、DB・認証情報・招待リンクを Git、ログ、Actions の成果物に含めない。

### 失敗時の判断

- 書き込みと同期を停止したまま、最後に成功した移行番号、Worker の版、設置者連携の状態を確認する。通信失敗時は処理済みかを確認してから再試行する。
- DB 変更前なら対応する旧版に戻せる。変更後は [Worker のロールバック](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)だけでは D1 は戻らない。可能なら現在の DB に対応する修正版を配信する。新規登録や学習の再開前に切り戻す場合は、事前に記録した時点の D1 と対応する Worker・SPA・認証設定をまとめて復旧し、設置者だけで確認する。
- 新規登録や学習の再開後は、変更の消失範囲を確認するまで過去の DB を復元しない。利用者1固定の旧版で複数人に再公開しない。Time Travel を使えない場合は暗号化保管分を隔離した空の DB に復元し、整合性と接続先を再確認する。
- Google 認証版を過去の時点に復元すると、失効したログインや招待が復活し得る。アクセスを閉じたまま `auth_sessions` と `auth_flows` を全件失効させ、未使用招待を取り消し、設置者連携と利用停止状態を照合する。再開判定は §7.4 に従う。
