# AtCoder 復習ドリル

AtCoder の問題を間隔をあけて解き直すための Web アプリです。1回に最大3問、復習とプロフィールで選んだ範囲の初見問題を混ぜて出題します。

- 解いた結果は「WA 解けず」「AC 苦戦」「AC 余裕」「卒業」の4択で自己申告します。
- 次の復習は習熟度に応じて30日後または90日後です。「AC 余裕」で段階が2に達すると卒業します。
- 問題表、直近30日のグラフ、年間の取り組み記録で進み具合を確認できます。difficulty は [AtCoder Problems](https://kenkoooo.com/atcoder/) の推定値です。

## 利用するには

[復習ドリル](https://drill.suyasuyaty.com/)は Cloudflare の無料枠内で運営するため、招待制にしています。対面や X（旧Twitter）で交流のある方には招待リンクをお送りします。ご希望の方は [X の @suyasuyaTY](https://x.com/suyasuyaTY) までご連絡ください。

初回は招待リンクを開き、Google アカウントで登録してください。招待リンクは発行から7日間有効で、1人だけが使えます。次回からは同じアカウントでログインできます。

自分で運用する場合は[フォーク先のセットアップ](docs/SETUP.md#3-フォーク先で独立して運用する)に沿って独立した環境を用意してください。

プロフィールから[自分の学習データを移せます](docs/SETUP.md#7-自分の学習データを移す)。書き出しは7日に1回です。取り込み先は空のアカウントに限ります。問題を引いてまだ1問も申告していない場合は、その出題の取り消しに同意すると取り込めます。

## ローカルで試す

Node.js 24 と npm を使う例です。リポジトリのルートで実行します。

```sh
npm ci
# .dev.vars が既にある場合は内容を保持する
test -e .dev.vars || printf 'AUTH_MODE=none\nDEBUG_TOOLS=1\n' > .dev.vars
npm run cf-typegen
npm run db:migrate:local
npm run sync:problems -- --local
npm run dev
```

問題の同期にはネット接続が必要です。開発用の `/debug` でサンプルを登録したり、時計を進めたりできます。開発サーバーはローカルだけで使います。

## 開発資料

React と Hono の API を1つの Cloudflare Worker から配信し、D1 に保存します。問題データは Node.js スクリプトで同期します。

| 読みたい内容 | 資料 |
|---|---|
| 環境構築・設置者連携・招待・利用者管理 | [セットアップ](docs/SETUP.md) |
| 学習記録の取り込み・AI での形式変換 | [変換手順](docs/IMPORT.md) · [サンプル JSON](docs/atcoder-drill-sample.json) |
| 学習ルール・API・実装状況 | [仕様書](docs/SPEC.md) · [進捗](docs/SPEC.md#19-実装順と状況) |
| 画面とコンポーネント | [デザイン](docs/DESIGN.md) |
| テーブルの関係・認証の流れ | [ER図](docs/drill-er.html) · [Google ログインと招待](docs/drill-auth.html) |
| 本番移行・同期・復旧 | [Google ログインの準備](docs/SETUP.md#8-本番用の-google-ログインを準備する) · [Cloudflare の構成と運用](docs/CLOUDFLARE.md) |
| 変更時のルール | [AGENTS.md](AGENTS.md) |

HTML の図は手元のブラウザで開くと表示を切り替えられます。

## ライセンス

独自のコードと文書は [MIT License](LICENSE) です。[外部由来のコードとデータの扱い](docs/licenses/README.md) も確認してください。
