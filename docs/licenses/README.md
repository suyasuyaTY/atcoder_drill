# コードとデータの利用条件

このプロジェクト独自のコードとドキュメントは [MIT License](../../LICENSE) で公開します。フォークや改変、商用利用、再配布ができます。コピーまたは重要な部分を配布する際には著作権表示と許諾表示を残してください。[MIT 原文（OSI）](https://opensource.org/license/mit)

## リポジトリに含まれる外部由来のコード

| 対象 | 由来 | 同梱する表示と本文 |
|---|---|---|
| プロジェクトのひな形 | [Cloudflare Templates](https://github.com/cloudflare/templates/blob/main/LICENSE) の vite-react-template | [MIT](third-party-MIT.txt) |
| [UI 部品](../../src/react-app/components/ui/) など | [shadcn/ui](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) をもとに調整 | [MIT](third-party-MIT.txt) |
| [Worker 型定義](../../worker-configuration.d.ts) のランタイム部分 | Wrangler が生成。Cloudflare と Microsoft の表示はファイル内にあります | [Apache License 2.0](Apache-2.0.txt) |

npm パッケージには各配布元のライセンスが適用されます。上表は直接取り込んだコードの案内です。ビルド成果物を配布する際には、含めた依存パッケージのライセンスと表示条件も確認してください。

## 問題と学習記録

[AtCoder](https://atcoder.jp/) の問題文や、[AtCoder Problems](https://kenkoooo.com/atcoder/) から取得する問題情報・推定 difficulty には、このプロジェクトの MIT 許諾は及びません。各提供元の条件を確認してください。difficulty を表示するときは出典を併記します。

学習履歴、メモ、招待情報、認証情報、D1 の書き出しは公開物に含めません。
