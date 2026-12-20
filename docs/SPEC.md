# AtCoder 復習ドリル — 仕様書

この文書が挙動の正本。実装と食い違ったら、どちらが正しいかを決めてから両方を揃える。

## 1. コンセプト

応用情報の過去問道場のように、AtCoder の問題を間隔をあけて何度も解き直す。自力で余裕を持って AC できる状態が続けて確認できたら「卒業」とする。

復習データは利用者ごとに分ける。設置者は Google でログインして既存の記録を引き継ぐ。招待された人は Google で新規登録できる（§17）。一般登録は提供しない。第三者は公開コードをフォークして独立した環境を運用できる。ブックマークから開いてすぐ使えることを重視する。

出題元は2つある。

| 出題元 | 中身 | 何で決まるか |
|---|---|---|
| 復習 | 登録した問題のうち、解禁日を過ぎたもの | 登録したかどうかだけ。プロフィールの設定には左右されない |
| 初見 | 登録していない問題のうち、プロフィールで選んだもの | プロフィール（§5） |

- 1回に最大3問を出す。初見の問題数はプロフィールで指定する（既定は2問、§6.2）。初見か復習の候補が足りなければ、もう一方から補う。
- 登録した問題は、卒業するまで復習に出る。簡単すぎて解き直さなくてよい問題は、申告で「卒業」を選ぶと、その場で卒業する（§2.2）。すでにあるカードは、カード詳細から卒業させられる（§11.3）。
- 初見で解いて申告した問題は、その場で登録され、以後は復習に回る。

## 2. 申告

### 2.1 自己申告にする理由

提出 API（kenkoooo）で AC かどうかは取れるが、解説を見て AC したのか自力で AC したのかは区別できない。そのため申告は自己申告にする。提出データは使わない（登録画面での AC / WA の表示も、AC 済みの問題を初見から外す処理もしない）。解いた問題は自分で登録する。

### 2.2 申告の4択

申告は、横一列につながった4つのボタン「WA | AC | AC | 卒業」で選ぶ（DESIGN の `GradeBar`）。2つの AC は、下の小さい文字（苦戦 / 余裕）で区別する。登録画面・セッション画面とも同じ部品を使う。

| grade | ボタン | 意味 | streak |
|---|---|---|---|
| `failed` | WA（解けず） | 自力で AC できなかった（WA のまま、解説・ヒントを見た、撤退した） | 0 にリセット |
| `hard` | AC（苦戦） | 自力で AC したが苦戦した。自力で WA を直した場合もここ | 据え置き |
| `easy` | AC（余裕） | 自力で、実装にも余裕があった | +1 |
| `trivial` | 卒業（簡単すぎ） | 簡単すぎて、もう解き直さなくてよい | 2（その場で卒業） |

- 登録画面では、どれも選んでいない状態が「登録しない」（何も記録しない）。選んだボタンをもう一度押すと選択が外れる。
- 申告欄の近くに判断基準を表示する。「自力で WA を直せたら『AC 苦戦』。解説やヒントを見たら『WA』。復習が不要なら『卒業』。」
- `trivial` は自力で解いた申告として、30日グラフと草に数える（§10）。登録画面・初見・復習のどれでも選べる。

## 3. スケジュール

| 申告後の streak | 次の解禁 |
|---|---|
| 0 | 30日後 |
| 1 | 90日後 |
| 2 | 卒業（以後は出題しない） |

- 30日・90日は固定日数（暦月ではない）。
- 次の解禁日は「申告後の streak」で決まる。
- `trivial` は streak に関係なく 2（卒業）にする（`apply(streak, 'trivial', now)`）。
- `next_review_at` は締切ではなく解禁日。日ごとのノルマは設けない。

### 3.1 初回（登録・初見）

初回の申告も1回分として数える（`register(grade, now)` = `apply(0, grade, now)`、実装済み）。登録画面からの登録でも、初見での申告でも同じ。

| 初回の申告 | 開始時の streak | 解禁 |
|---|---|---|
| AC（余裕） | 1 | 90日後（次も余裕なら卒業） |
| AC（苦戦） | 0 | 30日後 |
| WA | 0 | 30日後 |
| 卒業（簡単すぎ） | 2 | なし（その場で卒業） |

## 4. コンテストの種類（kind）

`contestKind(contestId)`（`src/lib/contest.ts`）で判定する。種類の一覧はこのファイルだけで定義する。

| kind | 判定 | 表示 |
|---|---|---|
| `ABC` | `^abc\d+$` | ABC |
| `ARC` | `^arc\d+$` | ARC |
| `AGC` | `^agc\d+$` | AGC |
| `OTHER` | それ以外すべて | その他 |

`OTHER` は AtCoder Problems の「Other Contests」にあたる。数が多いので、初見に出すものはコンテスト単位で選ぶ（§5）。AtCoder Problems が別枠にしている ABC-Like・PAST・JOI なども、ここでは `OTHER` に含める。

### 4.1 問題記号の正規化

`normalizeIndex(problemIndex)`: `Ex` は `H` として扱う。それ以外は先頭の英大文字1文字（`F2` → `F`）。英大文字を含まない記号はそのまま返す。同期時に `problems.index_norm` に入れる。

## 5. 初見で出す問題（プロフィール）

プロフィールで「登録していなくても出題する問題」を選ぶ。

| 項目 | 内容 | 初期値 |
|---|---|---|
| ABC | 問題記号のチェック（A〜G、Ex/H） | F・G |
| ARC | 問題記号のチェック（A〜F） | なし |
| AGC | 問題記号のチェック（A〜F） | なし |
| その他のコンテスト | コンテスト単位で選ぶ（検索して追加） | なし |
| difficulty の下限・上限 | 補正後の値（§10.1）。上限は「未満」。NULL の問題は範囲に関係なく含める | なし |
| 初見の枠 | 1セッション3問のうち、初見に優先して割り当てる数（0〜3） | 2 |

判定は純粋関数で行う（`src/lib/eligibility.ts`）。

- `isFreshTarget(problem, profile, opts)`: 1問について判定する。カードがある問題は常に偽。
- `buildFreshQuery(userId, profile, kind)`: 同じ条件を D1 の SQL（`WHERE` 句とバインド値）にして返す。件数の集計と抽選に使う。2つの関数が同じ結果になることを、マイグレーションを当てた SQLite でテストする。
- ABC / ARC / AGC は `index_norm` で選ぶ（選べる記号は `FRESH_INDEX_OPTIONS`、`src/lib/contest.ts`。ABC の H は「Ex/H」と表示する）。その他はコンテスト単位で、選んだコンテストの全問が対象。
- difficulty が推定の不確かな問題（`is_experimental`）も区別せずに含める。
- その利用者のプロフィールの行がまだなければ、表の初期値として扱う。
- AtCoder ID はヘッダーの表示名に使うだけ（提出データは使わない。§2.1）。英数字と `_` の 3〜16 文字。
- 保存（`PUT /api/profile`）では、その他のコンテストは `contests` に kind = OTHER で存在するものだけを受け付ける（なければ 400 `unknown_contest`）。difficulty は 0〜5000 の整数で、下限 < 上限。

設定を変えると、次の抽選から反映される。

## 6. 抽選とセッション

### 6.1 ホームでの選択

ホームでは、いまプールにある問題から、どの種類を出すかを選ぶ。

1. 種類: ABC / ARC / AGC / その他 / すべて。各ボタンに「復習 N ・ 初見 M」の件数を表示する。両方0件の種類は押せない。
2. 「今回の出題」には選んだ種類で実際に出せる内訳（例「初見 2問 ＋ 復習 1問」）を表示する。初見の問題数は目安なので、配分の説明はプロフィールにまとめる。
3. 「3問を引く」。

### 6.2 枠の配分とプール

枠の配分は `planSlots(復習の候補数, 初見の候補数, 3, 初見の枠)`（`src/lib/scheduler.ts`、実装済み）で決める。

1. 初見を「初見の枠」（プロフィール、既定 2）まで優先して入れる。
2. 残りの枠を、解禁中の復習で埋める。
3. それでも空いた枠は、もう一方の残りで埋める（復習がなければ初見で、初見がなければ復習で）。

| 例（初見の枠 = 2） | 復習の候補 | 初見の候補 | 結果 |
|---|---|---|---|
| 使い始め | 0 | 500 | 初見 3 |
| ふだん | 10 | 500 | 復習 1 + 初見 2 |
| 初見が残りわずか | 10 | 1 | 復習 2 + 初見 1 |
| 初見を出し切った | 10 | 0 | 復習 3 |

初見を優先すると、1回の出題で新しく増えるカードが復習するカードより多くなることがある。復習開始日は締切ではない。復習できるようになってから日数がたった問題ほど抽選で選ばれやすい。ホームで「今すぐ復習できる問題」の数を確認し、復習を増やしたい場合はプロフィールで初見の問題数を減らせる。

| 出題元 | プール | 重み |
|---|---|---|
| 復習 | 現役（`graduated_at IS NULL`）、解禁済み（`next_review_at <= now`）、種類が一致 | `1 + 解禁からの経過日数 / 30`（`draw()`、実装済み） |
| 初見 | `buildFreshQuery(userId, profile, kind)` に当たる問題 | 一様 |

- 復習は、候補のカードを読み込んで `draw()` に渡し、`planSlots` の `review` 件だけ引く。
- 初見は候補が多いので、件数を数えたあと、`crypto.getRandomValues` で重複のない OFFSET を `fresh` 件選び（`pickDistinct`、`src/lib/scheduler.ts`）、`ORDER BY p.id LIMIT 1 OFFSET ?` で1問ずつ取る。
- 並び順は、初見 → 復習（それぞれ引いた順）。
- streak による重み付けはしない。卒業を急ぐ動機が入ると、申告を甘くする圧力になるため。

### 6.3 セッション

- 引いた結果はすぐに D1 に保存する（`sessions`・`session_items`）。リロードしても同じ問題が出る。
- 開いているセッションは1人につき同時に1つまで。全問申告すると自動で閉じる。開いている間は新しく引けない。ホームのボタンは「続きから解く」になる。未申告の出題だけがある利用者が学習データを取り込むときに限り、本人の同意を得て出題を取り消せる（§16.2）。
- 初見の問題を申告すると、`register(grade, now)` でカードを作る。以後は復習に回る。
- 出題を保存する時点で、本人の初見にカードがなく、抽選した復習が同じ現役・解禁済みのカードであることをまとめて再確認する。途中で候補が欠けたり重複したりした場合も、出題全体を見送って 409 `conflict` を返す。
- 初見で出題中の問題は、登録画面から登録できない（「出題中 ・ セッションで申告する」と表示し、`POST /api/register` は `inSession` に入れて飛ばす）。セッションで申告すればカードができるため。

## 7. 登録

### 7.1 入力

問題の略記・問題 ID・コンテスト ID・AtCoder の URL で検索できる。検索欄の下に1問とコンテスト全体の例を常に示す。解析は `src/lib/problem-id.ts` で行う。

| 入力 | 解釈 |
|---|---|
| `ABC216 F`、`abc216f`、`ABC216-F`、`abc216_f` | ABC216 の F 問題 |
| `ABC216`、`abc216` | ABC216 の全問 |
| `https://atcoder.jp/contests/abc306`（`/tasks` などが続いてもよい） | コンテスト |
| `https://atcoder.jp/contests/abc306/tasks/abc306_d` | 問題 |

- `atcoder.jp` 以外のホストや、解釈できない形は受け付けない。
- URL の問題は、URL のコンテストに属するものとして扱う（`/contests/abc042/tasks/arc058_a` のように、問題 ID の接頭辞とコンテストが違うことがある）。
- 英字の大文字・小文字を区別しない。コンテスト ID と問題記号は半角・全角スペースで区切れる（`dp A`、`AGC028 F2` など）。ABC・ARC・AGC は区切りなしとハイフン区切りにも対応する。
- 略記はまず問題 ID で引く。該当する問題がなければ、指定したコンテストの問題記号と一致する1問を探す（例として `ABC306 Ex` は `abc306_h`）。登録には問題マスタの正式な問題 ID と所属コンテストを使う。
- 同じ問題かどうかは、登録・抽選・出題・問題表・移行を通じて ASCII 英字の大文字小文字を区別せずに判定する。同期済みならリンクに問題マスタの正式な ID を使う。手入力したカードの保存値は同期で書き換えない。
- URL の ID は大文字小文字をそのまま使う（`APG4b`、`chokudai_S001` のように大文字を含むコンテストがある）。短縮形は小文字にそろえるので、サーバーは短縮形を大文字小文字を区別せずに引く。

### 7.2 問題を選んで登録する

1. `GET /register?q=<検索語>` で、コンテストなら全問、問題ならその1問を、`problems` から問題記号順に並べる。
2. 1行が1問。左に記号・タイトル・difficulty・「初見の対象」ラベル（`isFreshTarget` が真の問題）、右に `GradeBar`（WA | AC | AC | 卒業）を置く。初期値はどれも選んでいない（= 登録しない）。
3. すでにカードがある問題は、`GradeBar` の代わりに「登録済み ・ カードを開く」を表示する。
4. 「N問を登録」で `POST /register` に送る。N はボタンを選んだ問題の数。
5. 登録した問題は、プロフィールの設定に関係なく復習に出る。何も選ばなかった問題は記録しない（初見の対象なら、後で初見として出ることがある）。
6. 問題1問だけの場合は、メモ（任意）も入力できる。かかった時間は記録しない（§15）。
7. `problems` にない場合（同期前の新しいコンテストなど）は、まだ同期されていないことを案内する。問題の URL なら、タイトルを手入力して登録できる。
   - コンテストは URL のものを使い、記号は問題 ID の最後の `_` より後ろを大文字にしたもの（`abc999_d` → `D`、`guessProblemIndex`）、difficulty は NULL にする。
   - 短縮形の問題 ID（`abc999_d`）ではコンテストが分からないので、手入力の登録はできない（問題の URL を貼るよう案内する）。
   - 以前に手入力で登録した問題は、未同期のままでもカードから「登録済み」と表示する。

### 7.3 提出状況の表示（作らない）

提出 API は使わない（§2.1）。登録画面に AC / WA は出さない。

### 7.4 最近の登録（直しと取り消し）

- 登録画面の下部に、カードができた順（新しい順）に直近10件を表示する（最近の登録）。登録画面で登録したカードと、初見で申告してできたカードの両方を含む。初見のカードには「初見」のラベルを付ける。
- 各行に、最初の申告を選び直す `GradeBar`（compact。いまの申告が選ばれた状態）と「取り消す」を置く。
- 直せるのは、カードに最初の申告（`register` / `fresh`）しかなく、開いているセッション（§6.3）に出題中でないときだけ。復習の申告が付いたら「復習済み」、出題中なら「出題中」と表示し、申告は `GradeChip` で見せるだけにする。
- 申告を選び直すと、最初の申告の時刻を基準に `register(grade, attempted_at)` で計算し直す（§11.4）。
- 「取り消す」は、カードとその申告を削除する。初見のカードなら、閉じたセッションの項目の `card_id` を NULL に戻してから消す（項目は出題した記録として残す）。
- 登録の申告は利用者ごとに「登録セッション」（`reg_sessions`）にまとめて記録する。最初に登録したときに自動で開き、開いてから24時間たったものは次に登録したときに閉じる。移行時にだけ件数や履歴の有無を示す。

## 8. 画面と API

React の SPA（Vite でビルドし、Worker の静的アセットとして配信）と、Hono の JSON API（`/api/*`）に分ける。見た目は `docs/DESIGN.md` に従う。

- 業務ルール（streak・解禁日・枠の配分・初見の対象）の確定は、必ずサーバー側で行う。クライアントは `src/lib/` の純粋関数を表示用（ボタンの補足文など）にだけ使ってよい。
- API の入力は zod で検証する（スキーマは `src/shared/schema.ts`）。クライアントは Hono RPC（`hc<AppType>`）で型付きで呼ぶ。
- エラーは `{ "error": { "code": string, "message": string } }` と HTTP ステータスで返す。

### 8.1 画面（クライアントのルート）

ヘッダーのナビは「ホーム / 登録 / 問題表」。プロフィールは右上の自分の名前から開く。

| パス | 画面 |
|---|---|
| `/?kind=ABC` | ホーム（§8.3）。`kind` がなければ `ALL`（すべて） |
| `/session` | セッション（§8.4）。開いているセッションがなければ `/` へ移る |
| `/register?q=<検索語>` | 登録（§7） |
| `/table?kind=ABC&page=1` | 問題表（§9） |
| `/cards/:id` | カード詳細と申告履歴。問題・streak・解禁日・申告の履歴（日時・種類・申告・streak の前後・次の解禁・メモ）と「卒業させる」（現役のカードだけ。押すと確認を出す。§11.3）と「カードを削除」（押すと確認を出す。削除したら問題表へ戻る） |
| `/profile` | プロフィール（§5）、本人の学習データの書き出し・取り込み（§16.2）、ログアウト（§17） |
| `/login` | Google ログイン。ログアウトは `/profile` から行う |
| `/join` | 招待からのアカウント登録。リンクのフラグメントを読み取った後、履歴の URL から取り除く（§17.3） |
| `/debug` | デバッグツール（`/api/me` が `debugTools: true` のときだけ表示） |

画面の状態（選んだ種類、ページ番号、検索語）は URL のクエリに持たせる。リロードや戻るで同じ画面に戻れるようにするため。

### 8.2 API

POST・PUT・DELETE は同一 Origin と `Content-Type: application/json` が必須。引数のない変更操作（卒業・削除・取消・時計のリセット・サンプル追加を含む）には `{}` を送る。Google でログイン後は変更操作に `X-Drill-Context` も必要（§17）。

| メソッド・パス | 内容 |
|---|---|
| `GET /api/me` | `{ atcoderUserId, debugTools, clockOffsetDays, contextId }`。未認証なら 401。`none` の contextId は null |
| `POST /api/auth/start` | `{}` → `{ clientId, nonce }` と手続き用の一時 Cookie |
| `POST /api/auth/google` | `{ credential, invitationToken? }` → 既存なら 200 `{ ok: true }` とログイン Cookie。確認待ちなら 202 `{ confirmationId, email }` と新しい一時 Cookie。無効な認証・手続きは 401、未登録で有効な招待がない場合や停止中は 403 |
| `POST /api/auth/join` | `{ confirmationId }` と確認用 Cookie → 201 `{ ok: true }` とログイン Cookie。Cookie の欠落・不一致は 401、登録できない招待や確認待ちは 403 |
| `POST /api/auth/logout` | `{}` → `{ ok: true }`。このブラウザのログインを削除 |
| `POST /api/auth/logout-all` | `{}` → `{ ok: true }`。本人の全端末のログインを削除。無効なログインは 401、タブの識別子の欠落・不一致は 409 |
| `GET /api/home?kind=ABC` | ホームに必要なもの一式: 種類ごとの `{ review, fresh }` 件数、選んだ種類の `planSlots` の結果、統計、次の解禁日、開いているセッションの有無、30日グラフと草の集計。`kind` の既定は `ALL`。`{ kind, kinds, plan, stats, nextUnlockAt, openSession }`（`openSession` は `{ id, kind, drawnAt, total, graded }` か `null`）。`freshQuota`（プロフィールの初見の枠）、`daily`（30日グラフ）、`grass`（草）も返す（§10） |
| `POST /api/sessions` | `{ kind }` で抽選してセッションを作る（201 と `{ session }`）。開いているセッションがあれば、作らずに 409（`session_open`）とそのセッションを返す。出せる問題がなければ 409（`empty_pool`）。保存時に候補が変わった場合は 409（`conflict`） |
| `GET /api/sessions/current` | 開いているセッション（なければ `null`） |
| `POST /api/sessions/current/items/:position/grade` | `{ sessionId, grade, note? }`。結果（streak の前後、次の解禁日、セッションが閉じたか）を返す: `{ position, result: { grade, streakBefore, streakAfter, nextReviewAt, note }, sessionClosed }`。画面が受け取った出題セッションIDと位置で申告先を固定する。次の3問を引いた後でも、申告済みの項目への再送は元の結果を返す。楽観ロックに負けたら 409 |
| `GET /api/register/lookup?q=<検索語>` | 略記・ID・URL を解析し、問題の一覧を返す（各問題の difficulty、カードの有無、`isFreshTarget`）。`{ target, contest, problems, manual }`。`manual` は未同期の問題を手入力で登録するときの既定値（`{ problemId, contestId, problemIndex }`）。解析できなければ 400（`invalid_url`）。各問題に `freshTarget`（`isFreshTarget`）と `inSession`（出題中）を付ける |
| `POST /api/register` | `{ items: [{ problemId, grade, note?, title?, contestId? }] }`（1〜100件、同じ問題は1回まで）。`title` と `contestId` は未同期の問題を手入力で登録するときだけ、組で渡す。`{ registered: [{ cardId, problemId }], skipped: [problemId], inSession: [problemId] }` を返す（`inSession` は出題中で飛ばした問題）。問題データになく `title` もない問題があれば 400（`unknown_problem`）で、何も書き込まない。同時に同じ問題が登録・出題された場合は一括登録を全件取り消して 409 |
| `GET /api/register/recent` | 最近の登録（§7.4）。`{ items: [{ cardId, problemId, contestId, problemIndex, title, origin, grade, createdAt, nextReviewAt, locked }] }`（`locked` は `'reviewed'`・`'in_session'`・`null`） |
| `PUT /api/register/items/:cardId` | `{ grade }`。最初の申告を直す（§7.4・§11.4）。直せなければ 409 `cannot_edit`、楽観ロックに負けたら 409 `conflict`、カードがなければ 404 |
| `DELETE /api/register/items/:cardId` | 登録を取り消す（§7.4 の条件を満たすときだけ。満たさなければ 409 `cannot_edit`、カードがなければ 404） |
| `GET /api/table?kind=ABC&page=1` | 問題表のデータ（20コンテスト分、各セルの状態） |
| `GET /api/cards/:id`・`DELETE /api/cards/:id` | カード詳細と申告履歴 / カード削除（申告も消える）。GET は `{ card: { …, status（cardStatus）, inSession }, attempts }`（申告は新しい順）。開いているセッションに出題中のカードは削除できない（409 `in_session`。申告を済ませれば削除できる） |
| `POST /api/cards/:id/graduate` | カード詳細から卒業させる（§11.3）。`{ ok: true }`。卒業済みなら 409 `graduated`、出題中なら 409 `in_session`、楽観ロックに負けたら 409 `conflict`、カードがなければ 404 |
| `GET /api/profile`・`PUT /api/profile` | プロフィール（§5）。`{ atcoderUserId, targets, minDifficulty, maxDifficulty, freshQuota, otherContests: [{ id, title, problemCount }], freshCandidates }`。PUT の本文は `otherContests` と `freshCandidates` を除いた形で、保存後の内容を返す |
| `GET /api/transfer` | 本人の利用状況（§16.2）。`{ exportedAt, nextExportAt, retryUntil, retries, canExport, canImport, importBlockedBy, pendingSessionId, now }`。`importBlockedBy` は取り込みを妨げる記録の種類（`cards`、`profile`、`sessions`、`registrations` の順で最初に該当するもの。取り込み可能なら null）。初回の前は前回・次回日時が null、再試行できないときは期限が null。取り込み時に同意が必要な場合だけ `pendingSessionId` に出題 ID を返し、他は null |
| `POST /api/transfer/export` | `{}`。JSON 添付ファイルを返す。制限中は 429 `export_limit` |
| `POST /api/transfer/preview` | 移行用 JSON を検証し、保存せず `{ exportedAt, cards, attempts, sessions, regSessions, hasProfile, inProgress, pendingSessionId }` を返す。配列の項目は件数で返す。`inProgress` はファイル内の出題、`pendingSessionId` は移行先の未申告の出題を表す |
| `POST /api/transfer/import` | 確認した JSON を再送・再検証する。移行先に未申告の出題がある場合は、同意後に `X-Drill-Discard-Session` ヘッダーで対象の出題 ID を送る。成功なら 201 `{ ok: true }`。エラーは §16.2 |
| `GET /api/contests?q=` | その他のコンテストの検索（1〜50文字、ID・名前の部分一致。英字の大小を区別せず、記号も文字として扱う。問題数つき。kind = OTHER で問題が1問以上あるものを新しい順に最大20件） |
| `/api/debug/*` | デバッグツール（`DEBUG_TOOLS=1` のときだけ。それ以外は 404）。`POST /clock`（`{ addDays }`、いまのずれに足す。±3650日まで）、`POST /clock/reset`、`POST /unlock`（`{ target }`、カード ID か問題 ID）、`POST /sample` |

### 8.3 ホーム

- コンテストの種類（§6.1）と「初見の範囲と問題数を変更」リンクを表示する。出題できるときは内訳と「N問を引く」を表示し、0問なら「今は出題できる問題がありません。」と案内する。選んだ種類で復習できる問題がなく次回の予定があれば「次の復習は10/4から」と表示する。
- 種類の切り替えで前の種類の取得結果を表示している間は、内訳と次回の予定を隠し、出題ボタンを無効にする。
- 開いているセッションがあれば、選択の代わりに残りの問題数と「続きから解く（1 / 3）」を表示する。
- 統計は「復習の対象」「今すぐ復習できる問題」「卒業」「初見の候補」。
- 30日グラフと草（§10）。

### 8.4 セッション

- 上部に種類・抽選時刻・内訳・進捗を表示する（例「ABCの問題」「初見2問 ・ 復習1問」）。種類が「すべて」なら見出しは「今回の問題」。
- 各問題に「復習」か「初見」のラベルを付ける。初見には streak の代わりに「申告するとカードが作られます」と表示する。
- 各問題は3状態: 未着手（「開始」と「問題を開く」）、挑戦中（`GradeBar`・メモ）、申告済み（1行に畳む）。
- `GradeBar` の補足文は、その問題の streak から `apply()` で計算し、復習までの実際の日数か「卒業」を表示する。初見は streak 0 として扱う。「卒業」ボタンは「簡単すぎ」とだけ補足する。申告後はサーバーが返した結果を表示する。
- 「問題を開く」は新しいタブで開き、その問題を挑戦中にする。
- 申告の送信中はボタンを無効にする（二重送信を防ぐ）。
- 全問を申告したらホームに戻し、「全問の申告が完了しました。」と申告ごとの問題数を1回だけ表示する。卒業の申告があれば先頭に置く。履歴の state は表示後に消し、リロードや戻るでは出さない。
- 未着手から挑戦中にするのは「開始」か「問題を開く」。挑戦中は同時に1問だけ。

## 9. 問題表

AtCoder Problems の Table のように、行をコンテスト、列を問題記号にして、各問題の状態を色で表示する。

- タブは ABC / ARC / AGC / その他。行は新しいコンテストから順に並べ、20コンテストずつページ送りにする。
- 「その他」タブに出すのは、プロフィールで選んだコンテストと、カードが1枚以上あるコンテストだけ。
- 問題が1問もないコンテストは出さない。
- 列はその種類の問題記号（`index_norm`）。基本の列（ABC は A〜G、ARC・AGC は A〜F）に、表示中のコンテストにあるほかの記号（Ex/H、ARC の G など）を足す（`tableColumns`、`src/lib/contest.ts`）。`F` と `F2` のように同じ列に2問入るときは、セルの中に縦に並べ、記号も書く。
- 「その他」は記号がコンテストごとにばらばら（`001`〜`090` など、1回で最大137問）なので列をそろえない。行の中に問題を記号順に並べて折り返す。
- 左端のコンテスト名を押すと、そのコンテストを検索した登録画面が開く（例 `/register?q=ABC216`）。全問を表示し、結果を選んだ問題だけを登録できる。問題 ID や略記と紛らわしいコンテスト名はコンテスト URL で検索する。
- セル: difficulty の点、タイトル、状態の補足。押すと、カードがあればカード詳細へ、なければ問題単位の登録画面（`/register?q=<問題 URL>`）へ移る。
- 状態は `cardStatus(problem, card, profile, now)`（`src/lib/eligibility.ts`）で決める。サーバーで計算して `/api/table` に含める。画面では streak を「習熟度」と呼び、「AC 余裕」で1上がり「WA」で0に戻ることを補足する。

| 状態 | 条件 | セル |
|---|---|---|
| 初見の候補 | カードなし、`isFreshTarget` が真 | 白 |
| 初見の対象外 | カードなし、`isFreshTarget` が偽 | 灰 |
| 待機中 | 現役・未解禁 | streak 0 は橙系、1 は青系。補足「あとN日」 |
| 解禁中 | 現役・解禁済み | streak の色に濃い枠。補足「復習可・N日目」。経過日数が0のときは「復習可」 |
| 卒業 | `graduated_at` あり | 緑系。補足「卒業」 |

## 10. グラフ

集計はサーバー側で行い（`/api/home` に含める）、クライアントは React のコンポーネントで div か SVG として描く。グラフのライブラリは使わない。集計は純粋関数（`src/lib/stats.ts`）にしてテストする。日付の区切りは JST。

### 10.1 difficulty の補正と色

- AtCoder 公式の値ではなく AtCoder Problems の推定値。表示する画面には出典を書く。
- 表示値: `d >= 400 ? d : 400 / exp((400 - d) / 400)`。整数に丸める。
- 色帯（補正後）: 〜399 灰 / 400〜 茶 / 800〜 緑 / 1200〜 水 / 1600〜 青 / 2000〜 黄 / 2400〜 橙 / 2800〜 赤。NULL は「—」で、色は灰。

### 10.2 過去30日間に自力で解いた問題（積み上げ棒グラフ）

- 今日を含む直近30日を、1日1本で並べる。
- 1本 = その日の `grade IN ('trivial', 'easy', 'hard')` の申告（登録・初見・復習のすべて。カード詳細から卒業させた `manual` は除く）。1問1ブロックで、difficulty の色帯ごとに下から易しい順に積む。
- 右上に30日の合計を表示する。
- 色帯は `problems.difficulty_disp`、問題データが未同期なら `cards.difficulty` を補正した値で決める。
- 日付のラベルは、今日から7日おきに付ける。
- 集計は `dailySolved(attempts, now)`。`/api/home` の `daily: [{ date: "2026-10-01", blocks: [色帯] }]`（古い日から30本）。

### 10.3 取り組みの記録（草）

- 直近53週。列が週（日曜始まり）、行が曜日。未来の日は描かない。
- 数えるのは、その日の申告の数（grade は問わない。`manual` は解いていないので除く）。
- 濃さは5段階: 0 / 1 / 2〜3 / 4〜5 / 6以上。
- 右上に1年の合計を表示する（表示している53週の合計）。各セルの `title` に「9/14: 3回」と書く。
- 始まりは、今週の日曜の52週前の日曜（`grassStart`）。集計は `grass(attempts, now)`。`/api/home` の `grass: { weeks: [[{ date, count, level } | null]], total }`（`weeks[列][曜日]`、未来の日は null）。

## 11. データモデル（D1）

- 日時はすべて UTC の ISO 8601 文字列で保存し、表示は JST にする。
- 複数テーブルにまたがる書き込みは `db.batch()` で1トランザクションにする。
- `attempts` は追記専用（例外: 最近の登録での最初の申告の直しと取り消し（§11.4）、カード削除の CASCADE）。

[全15表のER図](drill-er.html) を参照。下記の10表に加え、[0005](../migrations/0005_auth.sql) の認証4表（§17.2）と [0006](../migrations/0006_study_transfers.sql) の `study_transfers`（§16.2）を使用する。[0007](../migrations/0007_problem_identity.sql) は問題 ID の大小を区別しない索引と、出題中の初見の登録を防ぐトリガーを追加する。大小だけ違う本人のカードが既に複数ある場合、移行は自動統合せずに停止する。

- `users` は記録の持ち主を表す。内部IDだけを持ち、プロフィールは未作成でもよい。0003 で既存の利用者1を作り、元のカード・セッション・申告のIDと参照関係を維持してすべて利用者1に移す。
- 個人データの取得・更新・削除は認証で確定した `user_id` に限定する。本人以外のカード・出題セッションをIDで指定したら404を返す。問題表・初見の抽選・登録候補・集計・デバッグのカード操作にも適用する。
- 問題の登録は1人1問につき1枚。開ける出題セッション・登録セッションはそれぞれ1人1つ。出題項目と申告は複合外部キーでカードやセッションと同じ利用者に限定する。
- `contests` と `problems` は全員で共有する。`app_meta` の同期日時とローカルのデバッグ時計も共通。

```sql
-- migrations/0001_init.sql 〜 0004_drop_user_ac.sql

CREATE TABLE contests (
  id                 TEXT PRIMARY KEY,       -- 'abc306'
  title              TEXT NOT NULL,
  start_epoch_second INTEGER NOT NULL,
  duration_second    INTEGER NOT NULL,
  kind               TEXT NOT NULL,          -- contestKind(id)
  synced_at          TEXT NOT NULL
);
CREATE INDEX contests_kind_start ON contests (kind, start_epoch_second DESC);

CREATE TABLE problems (
  id              TEXT PRIMARY KEY,          -- 'abc306_d'
  contest_id      TEXT NOT NULL,
  problem_index   TEXT NOT NULL,             -- 'D'、'Ex' など元の値
  index_norm      TEXT NOT NULL,             -- normalizeIndex() の結果
  kind            TEXT NOT NULL,             -- contestKind(contest_id)
  title           TEXT NOT NULL,
  difficulty      REAL,                      -- problem-models.json の生の値
  difficulty_disp INTEGER,                   -- 補正後の値（§10.1）。同期時に計算する
  is_experimental INTEGER NOT NULL DEFAULT 0,
  synced_at       TEXT NOT NULL
);
CREATE INDEX problems_contest ON problems (contest_id, problem_index);
CREATE INDEX problems_kind ON problems (kind, index_norm);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT
);

CREATE TABLE profile (
  user_id         INTEGER PRIMARY KEY REFERENCES users (id),
  atcoder_user_id TEXT,
  fresh_targets   TEXT NOT NULL,             -- JSON: {"ABC":["F","G"],"ARC":[],"AGC":[],"OTHER":["dp","tdpc","typical90"]}
  min_difficulty  INTEGER,                   -- 補正後。NULL = 下限なし
  max_difficulty  INTEGER,                   -- 補正後、この値未満。NULL = 上限なし
  exclude_solved  INTEGER NOT NULL DEFAULT 1, -- 使わない（§14.2）
  fresh_quota     INTEGER NOT NULL DEFAULT 2 CHECK (fresh_quota BETWEEN 0 AND 3),
  updated_at      TEXT NOT NULL
);

CREATE TABLE cards (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id     TEXT NOT NULL,
  contest_id     TEXT NOT NULL,
  problem_index  TEXT NOT NULL,
  kind           TEXT NOT NULL,
  title          TEXT NOT NULL,              -- 登録時点のスナップショット
  difficulty     REAL,                       -- 同上。表示は problems 側を優先
  streak         INTEGER NOT NULL CHECK (streak IN (0, 1, 2)),
  next_review_at TEXT,                       -- 卒業したら NULL
  graduated_at   TEXT,
  first_grade    TEXT NOT NULL CHECK (first_grade IN ('trivial', 'easy', 'hard', 'failed')),
  origin         TEXT NOT NULL CHECK (origin IN ('register', 'fresh')),  -- 登録画面か、初見か
  created_at     TEXT NOT NULL,
  CHECK ((graduated_at IS NULL) = (next_review_at IS NOT NULL)),
  CHECK ((streak = 2) = (graduated_at IS NOT NULL)),
  UNIQUE (user_id, id),
  UNIQUE (user_id, problem_id)
);
CREATE INDEX cards_pool ON cards (user_id, kind, next_review_at) WHERE graduated_at IS NULL;
CREATE INDEX cards_contest ON cards (user_id, contest_id);
CREATE INDEX cards_recent ON cards (user_id, created_at DESC, id DESC);

CREATE TABLE sessions (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind      TEXT NOT NULL,                   -- 'ABC' / 'ARC' / 'AGC' / 'OTHER' / 'ALL'
  drawn_at  TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX sessions_one_open ON sessions (user_id) WHERE closed_at IS NULL;

CREATE TABLE reg_sessions (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  closed_at  TEXT,
  UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX reg_sessions_one_open ON reg_sessions (user_id) WHERE closed_at IS NULL;

CREATE TABLE session_items (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  session_id INTEGER NOT NULL,
  position   INTEGER NOT NULL,               -- 1..3
  problem_id TEXT NOT NULL,
  card_id    INTEGER,  -- 初見は申告するまで NULL
  PRIMARY KEY (session_id, position),
  UNIQUE (session_id, problem_id),
  FOREIGN KEY (user_id, session_id) REFERENCES sessions (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, card_id) REFERENCES cards (user_id, id) ON DELETE CASCADE
);
CREATE INDEX session_items_card ON session_items (user_id, card_id);

CREATE TABLE attempts (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id        INTEGER NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('register', 'fresh', 'review', 'manual')),  -- manual: カード詳細から卒業させた
  session_id     INTEGER,       -- fresh / review のとき
  reg_session_id INTEGER,   -- register のとき
  attempted_at   TEXT NOT NULL,
  grade          TEXT NOT NULL CHECK (grade IN ('trivial', 'easy', 'hard', 'failed')),
  elapsed_sec    INTEGER,                    -- 使わない（§15）。常に NULL
  streak_before  INTEGER NOT NULL,           -- register / fresh は 0
  streak_after   INTEGER NOT NULL,
  next_review_at TEXT,                       -- この申告で決まった解禁日（卒業なら NULL）
  note           TEXT,
  FOREIGN KEY (user_id, session_id) REFERENCES sessions (user_id, id),
  FOREIGN KEY (user_id, card_id) REFERENCES cards (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, reg_session_id) REFERENCES reg_sessions (user_id, id)
);
CREATE INDEX attempts_card ON attempts (user_id, card_id, attempted_at);
CREATE INDEX attempts_time ON attempts (user_id, attempted_at);
CREATE UNIQUE INDEX attempts_once_per_session ON attempts (session_id, card_id) WHERE session_id IS NOT NULL;

CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,   -- 'problems_synced_at' / 'debug_clock_offset_days'
  value TEXT NOT NULL
);
```

attempts に `streak_before` / `streak_after` / `next_review_at` を残すのは、後でスケジュールのパラメータを変えたくなったときに、生ログから再シミュレーションできるようにするため。

### 11.1 申告の書き込み

1. 本人のセッションに限って、指定された `sessionId` と `position` の項目を読む。申告済みなら保存済みの結果を返す。項目を読んだ直後に最後の申告が確定した場合も、閉鎖を検出した時点で結果を再照合する。項目がない、または未申告のまま閉じている場合は 404。
2. 復習（`card_id` あり）: カードの streak を読み、`apply(streak, grade, now)` を計算する。batch で次を実行する。
   - attempts の INSERT（`kind='review'`）
   - `UPDATE cards ... WHERE user_id=? AND id=? AND streak=?`（読んだ streak で楽観ロック）
   - 全問申告済みなら sessions の `closed_at` を更新
3. 初見（`card_id` が NULL）: `register(grade, now)` を計算する。batch で次を実行する。
   - cards の INSERT（`origin='fresh'`）
   - attempts の INSERT（`kind='fresh'`、`card_id` は `(SELECT id FROM cards WHERE user_id=? AND problem_id=?)`）
   - `UPDATE session_items SET card_id=...`
   - 全問申告済みなら sessions の `closed_at` を更新
4. 一意制約違反は二重送信とみなし、すでに記録された結果を 200 で返す。

### 11.2 登録の書き込み

1問ごとに `register(grade, now)` を計算する（`trivial` なら卒業した状態のカードを作る）。cards の INSERT（`origin='register'`）と attempts の INSERT（`kind='register'`、`reg_session_id`）を、全問まとめて1回の batch で実行する。すでにカードがある問題は飛ばし、レスポンスの `skipped` に入れる。画面では「登録済みのため飛ばしました」と表示する。事前確認の後に別の操作で初見の出題が確定したら、トリガーで登録を中止し、同じ batch の登録履歴・カード・申告をすべて巻き戻す。

### 11.3 カード詳細から卒業させる

1. カードを読む。卒業済み・出題中なら 409。
2. `apply(streak, 'trivial', now)` を計算する。batch で次を実行する（どちらも「streak が読んだ値のまま、現役で、出題中でない」ときだけ効く）。
   - attempts の INSERT（`kind='manual'`、`grade='trivial'`、`session_id`・`reg_session_id` は NULL）
   - `UPDATE cards SET streak=2, next_review_at=NULL, graduated_at=now`
3. 解いたわけではないので、`manual` の行は30日グラフと草に数えない（§10）。

### 11.4 最初の申告の直し

1. カードの最初の申告（`kind IN ('register', 'fresh')`）を読む。直せる条件（§7.4）を満たさなければ 409。同じ申告なら何もしない。
2. `register(新しい grade, 最初の申告の attempted_at)` を計算する。batch で次を実行する（どちらも「読んだ申告のままで、直せる条件を満たす」ときだけ効く）。
   - attempts の UPDATE（`grade`・`streak_after`・`next_review_at`。`attempted_at` は変えない）
   - cards の UPDATE（`first_grade`・`streak`・`next_review_at`・`graduated_at`。卒業なら `graduated_at` は最初の申告の時刻）
3. 復習の申告が付いたあとは直さない。あとの申告の `streak_before` が変わってしまうため。

## 12. 時刻

- サーバー側の現在時刻は `src/worker/clock.ts` の `now(env)` から取る。ずれの計算は純粋関数として `src/lib/clock.ts` に置く。
- `DEBUG_TOOLS=1` のとき、`now()` は実時刻に `app_meta.debug_clock_offset_days` 日を足して返す。本番では常に実時刻。Google 検証、認証の期限、書き出しの日時と回数制限には開発中も `now(env, "auth")` で実時刻を使う。
- 「あと N日」「N日経過」は経過時間で数え、日単位で切り上げる。

## 13. デバッグツール（`/debug`）

`DEBUG_TOOLS=1`（`.dev.vars` にだけ書く）のときだけ動かす。それ以外は `/api/debug/*` が全部 404 を返し、画面にも出さない。

- 時計を ±N 日ずらす。いまのずれを表示し、0 に戻すボタンも置く。
- 指定したカードを今すぐ解禁する（`next_review_at = now()`）。
- サンプルデータを入れる（ローカル D1 だけ）。カードのない ABC / ARC / AGC の C〜F から12問を選び、streak 0 の解禁中・streak 1 の解禁中・streak 0 の待機中・卒業を3枚ずつ、登録の申告（卒業は復習の申告も）と一緒に入れる。問題データの同期が先に要る。
- 画面上部に「DEBUG ・ 時計 +N日」の帯を常に表示する。

## 14. 同期スクリプト

Worker の中では取得しない。Workers Free の CPU 時間は1回 10ms で、数 MB の JSON をパースするには足りないため（`docs/CLOUDFLARE.md` §5）。Node スクリプト `scripts/sync-problems.ts` が取得し、UPSERT の SQL を作って `wrangler d1 execute --file` で流す。`--local` / `--remote` は引数で選ぶ。本番は GitHub Actions で週1回（月曜 03:00 JST）と手動（`workflow_dispatch`）で実行する。

### 14.1 コンテストと問題

- 取得元（AtCoder Problems / kenkoooo）
  - `https://kenkoooo.com/atcoder/resources/contests.json`
  - `https://kenkoooo.com/atcoder/resources/problems.json`
  - `https://kenkoooo.com/atcoder/resources/problem-models.json`（difficulty はここにある）
  - `https://kenkoooo.com/atcoder/resources/contest-problem.json`（どのコンテストにどの問題が、どの記号で入っているか）
- 問題が属するコンテストは1つに決める（`homeContest`、`src/lib/problem-sync.ts`）。`problems.json` の `contest_id` は使わない（`abc306_d` が AtCoder Daily Training の G になっているなど、再収録先のことがある）。
  1. `contest-problem.json` で、問題 ID の接頭辞と一致するコンテスト（`abc306_d` → `abc306`。コンテスト ID のハイフンはアンダースコアとして比べる）
  2. なければ、収録しているコンテストのうち開始がいちばん早いもの（同時刻なら ID 順）
  - `problem_index` は、そのコンテストでの記号にする。
  - ABC と ARC の同時開催（ABC042〜ABC111 の46回）の共通問題（`arc058_a` など）は、1 により ARC 側に属する。問題表の ABC042 の行は A・B だけになり、C・D は ARC058 の行に出る。初見の判定も ARC の問題として行う。
- 同期のときに `kind`・`index_norm`・`difficulty_disp` を計算して入れる（`src/lib` の関数を使い回す）。問題名は `problems.json` の `name`（記号を含まない）を使う。
- UPSERT は値が変わった行だけ更新する（`ON CONFLICT DO UPDATE ... WHERE` で差分のある行に絞る）。`synced_at` は値が変わった行だけ新しくなる。行は削除しない。
- SQL の生成は純粋関数（`buildSyncSql`）にしてテストする。値は `sqlLiteral` でだけ埋め込む（SQL ファイルを流すので bind() を使えない）。
- `--dry-run` を付けると、SQL を作るだけで流さない。取得した問題が1000件未満なら、取得の失敗とみなして止める。
- 最後に `app_meta.problems_synced_at` を更新する。

### 14.2 自分の AC（作らない）

自分の AC は同期しない。AC 済みの問題を初見から自動で外すこともしない（解いた問題は自分で登録する）。未使用の `user_ac` は 0004 で削除した。自己申告の履歴は `attempts` に記録する。`profile.exclude_solved` は未使用のまま残す。

## 15. かかった時間（記録しない）

まとまった時間で解くとは限らず、時間から苦戦したかどうかを判断できないので、かかった時間は記録しない。タイマーも入力欄も作らない。`attempts.elapsed_sec` は常に NULL。localStorage も使わない。

## 16. バックアップと学習データの移行

### 16.1 設置者による DB の復旧

通常は [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)（Free は直近7日）を利用する。DB 全体の定期的な書き出しやダウンロード画面は設けない。

- 例外は本番の移行時だけ。移行直前の復旧用データは暗号化して設置者の手元で一時保管し、移行と復元の確認後に削除する。手順は [CLOUDFLARE §8](CLOUDFLARE.md) を参照。
- 平文のダンプを残さない。DB の内容・復旧用データ・鍵を Git、Actions のログや成果物に保存しない。

### 16.2 本人の学習データの移行（11.5）

- プロフィールから本人のデータをバージョン付き JSON に書き出す。対象はカード（復習予定・卒業状態を含む）、申告履歴・メモ、出題セッションと項目、登録セッション、プロフィール設定。認証情報、招待情報、他人の記録、共通の問題マスタや運用情報は含めない。
- ファイルは `atcoder-drill.json`（UTF-8）。`format: "atcoder-drill"`、`version: 1`、書き出し時刻 `exportedAt`、`profile`（未保存は null）、`cards`、`sessions`（各回の `items` を含む）、`regSessions`、`attempts` を持つ。`cardRef`・`sessionRef`・`regSessionRef` は対応する配列の先頭を1とした番号。詳細は [studyArchive](../src/shared/schema.ts) を参照。ファイルは暗号化せず、サーバーに保管しない。
- 書き出し・取り込みは各8 MiBまで。超過は 413 `too_large`。一度に処理するデータ量を抑え、途中までのファイルや一部の行だけを保存しない。
- 前回の最初の書き出しから168時間後に次の書き出しを許可する。開始から10分未満は追加で2回まで再試行でき、起点は延長しない。ブラウザでの保存完了は分からないため、サーバーで受け付けた時点で1回と数え、中断や生成失敗も含める。再試行時にはその時点の保存済みデータを読み直す。前回・次回と再試行期限は日本時間で年・秒まで表示する。
- D1 の `study_transfers` に全端末共通の起点 `exported_at` と回数 `export_count` を利用者ごとに保存する（主キー `user_id` → `users.id`）。可否の判定と回数の更新は1文で行う。利用者の取り込み履歴や書き出し枠はファイルに含めず、移行先の枠を保つ。
- 取り込み先はカード・申告・完了済みの出題セッション・登録セッション・保存済みプロフィールがすべてない本人のアカウントに限定する。形式・値・参照、重複、申告順とスケジュール、進行中の出題を検査する。申告時の予定は §3 の規則で検証し、カードの現在の解禁日時はデバッグで変更できるため別に保持する。[見本 JSON](atcoder-drill-sample.json) と [AI 向け変換手順](IMPORT.md) はリポジトリのみに置く。
- 初見を引いただけで1問も申告していない出題が移行先に残る場合、画面で明示的な同意を得て、その出題と項目を取り込みと同じトランザクションで取り消す。確認だけ・中止・失敗では残す。この場合、全項目が空のファイルと登録セッションしかないファイルは 400 `invalid_archive`。選び直し時に同意を解除し、同意はファイルに書き込まない。対象の出題 ID と同意の不一致や、書き込み直前に移行先の状態が変わった場合は 409 `destination_changed`。
- 確認画面に書き出し日時、カード・申告・出題・登録セッションの件数、プロフィールと進行中の出題の有無を表示する。確定時も同じ検査を行う。不正な形式や内容は 400 `invalid_archive`、既存データがあれば 409 `not_empty`。未申告の初見問題やプロフィールで選んだ「その他」のコンテストが移行先にない場合は 409 `missing_problems` で同期を案内する。
- 移行先に保存済みの記録がある場合は、カード削除後に残った登録履歴や完了済みの出題を含めて理由を示す。登録セッションだけのファイルを空の移行先に取り込む場合は、その後ほかのファイルを取り込めなくなることを確認画面に表示する。
- 取り込みの成功時、応答が失われた場合、移行先が変わった場合は、古い編集値を破棄しプロフィール・取り込み可否・学習記録を再取得する。再取得までプロフィールの保存はできない。アプリは自動再送しない。ファイルの入力エラーでは未保存の編集を保つ。
- 確定時は空判定から書き込みまでを同じ `db.batch()` で行い、その中だけで `study_transfers.importing` を立てる。移行先の本人に結び付け、新しい ID で参照を復元する。既存データの統合・上書きは行わない。競合で先に記録ができていたら取り込みを拒否し、途中で失敗したら全体を巻き戻す。

## 17. 認証

### 17.1 認証方式と利用範囲

認証は Google のみ。一般登録は提供しない。フォーク先では別の Worker・D1・Google クライアントを用意する。設置者は専用コマンドで連携し、ほかの利用者は招待を受けて登録する。

- 未ログインでトップページを開くと `/login` に移る。公開サイトでは Cloudflare の無料枠内で運営するため、設置者と対面か X（旧Twitter）で交流のある人を招待する。ログイン画面から[設置者の X](https://x.com/suyasuyaTY) に連絡できる。招待の判断は設置者が行う。
- `AUTH_MODE=google` では有効な `GOOGLE_CLIENT_ID` を設定する。未設定・形式不正、未知の認証方式、旧 `token`・`access` は 500。`/api/login` は 404。旧 Cookie や Access のヘッダーからは認証しない。
- Google モードでも、ローカル以外で `DEBUG_TOOLS=1` を検出したら認証設定の不備として 500 を返す。
- ローカル開発用の `AUTH_MODE=none` は `DEBUG_TOOLS=1` かつ localhost、127.0.0.1、IPv6 のループバックに限り利用者1として扱う。このとき `/api/auth/*` は 404。開発サーバーは外部公開しない。
- 静的アセットには個人データや秘密を含めず、学習データは認証後の `/api/*` からだけ返す。公開先は独自ドメインだけにして `workers_dev` と `preview_urls` は false にする。

### 17.2 Google 連携とログイン（0005）

[設計図](drill-auth.html#database)を参照。学習データのキーは `users.id` のまま。本人を識別するキーはサーバーで検証した [Google の sub](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)。メールや AtCoder ID で利用者を決めたり、記録を統合したりしない。

| 表 | 制約と用途 |
|---|---|
| `invitations` | 自動採番の id、重複不可の token_hash、作成・期限・取消日時。使用済みかどうかは google_accounts の参照で決まる |
| `google_accounts` | user_id は users.id を参照する主キー。sub は大文字小文字を区別して一意。invitation_id は invitations.id を参照し一意。利用者1の場合に限り NULL。linked_at と disabled_at を持つ |
| `auth_flows` | flow_hash が主キー。認証前は nonce_hash だけ、登録確認待ちは invitation_id と google_sub の組だけを持つ。expires_at に索引 |
| `auth_sessions` | token_hash が主キー。user_id は google_accounts.user_id を参照。context_id は一意。作成日時と期限を持ち、user_id・expires_at に索引 |

**設置者の連携**　[設置者専用の管理コマンド](SETUP.md#4-設置者の-google-連携をローカルで確認する)だけから行う。専用のループバック画面で Google を選び、検証済みのアカウントと照合番号を画面で確認して端末で確定する。5分以内かつ利用者1が存在し未連携の場合に限り INSERT する。既存の対応は上書きしない。公開 API は未連携の利用者1を取得・作成する手段を提供しない。

**通常のログイン**

1. 未ログインで呼べるのは `POST /api/auth/start`、`POST /api/auth/google`、`POST /api/auth/join`。ログイン済みなら 409。認証開始で一時 Cookie と [nonce](https://developers.google.com/identity/gsi/web/reference/js-reference#nonce) を発行し、両方のハッシュを5分間の手続きに結び付ける。別タブの手続きを上書きしないよう、Cookie 名には nonce のハッシュの先頭16文字を付ける。開始時に既存の一時 Cookie は最大7件を残す。
2. Google の公式ボタンから受けた ID トークンを同一 Origin の JSON で送る。Worker は固定の Google 公開鍵配信先と `jose` で署名（RS256）、発行元、環境固有の宛先、azp（ある場合）、発行時刻、期限、sub を検証する。nonce と Cookie を手続きに照合する。公開鍵の取得障害は 503。
3. 有効な手続きと未停止の連携が揃ったときだけ、新しいログインを作成する。条件付き INSERT と照合済み手続きの削除を同一 batch にし、成功件数を確認してから Cookie を返す。招待なしの未登録・停止中は手続きだけ消費し 403。画面には招待が必要と案内し、再試行可能にする。
4. ログインはブラウザごとに30日固定で自動延長しない。各リクエストで D1 の期限と停止状態を検証し、対応する user_id を Worker で確定する。期限切れ・未認証は 401。通常のログアウトでは対象のログイン行と Cookie を削除する。他端末と学習中の出題は維持する。全端末のログアウトは §17.4 を参照。

**認証情報と画面の保護**

- Cookie は `__Host-drill_flow_…` と `__Host-drill_session`。Secure、HttpOnly、SameSite=Lax、Path=/、Domain 指定なし。Cookie の値、nonce、contextId は独立した32バイトの乱数。Cookie の値と nonce は SHA-256 ハッシュだけを D1 に保存する。ID トークンとメールは保存しない。
- 認証開始時に期限切れ行を各表100件まで削除する。削除前でも期限切れの手続き・ログインは使えない。開始、Google 検証、登録確定を合わせて接続元ごとに60秒20回を目安に制限する（429）。すべての API 応答は `no-store`。変更操作で Origin が欠落・不一致なら 403、JSON 形式以外は 415、入力不正は 400。
- このタブで取得した最初の `/api/me` の contextId を以後のリクエストの `X-Drill-Context` に固定する。変更操作で欠落、または読み書きで不一致なら 409 `context_changed`。所有者は常にログイン Cookie から確定する。
- ログイン・ログアウトを BroadcastChannel で別タブに通知する。認証の変更、保護 API の 401、contextId の不一致で通信を中止し、キャッシュと入力を破棄して画面を読み直す。タブの再表示時は本人を再確認し、履歴キャッシュからの復元時は再読み込みする。

### 17.3 招待による新規登録（11.3）

**発行と取消**　[設置者の管理コマンド](SETUP.md#5-招待をローカルで試す)で接続先を指定して操作する。公開 API や管理画面からは発行できない。

- `invite:create` は宛先を指定せず、発行から7日間有効な招待を作る。32バイトの乱数を base64url にしたトークンは SHA-256 ハッシュだけを保存し、リンクは発行時の端末にだけ表示する。転送された場合も、先に登録を確定した1人だけが使える。
- `invite:list` は番号の降順で発行日時・期限（日本時間）と未使用・使用済み・取消済み・期限切れの状態を表示する。リンクや個人情報は含めない。`invite:revoke` は番号を指定し、有効な未使用の招待だけを取り消す。確認待ちの間も取消できる。停止中の利用者が使った招待も使用済みのまま。

**登録手順**

1. ブラウザは `/join` のフラグメントから招待トークンをメモリに取り出し、Google のスクリプトを読む前に履歴の URL から除く。トークンは `POST /api/auth/google` の JSON 本文だけで送る。再読み込み時は元のリンクを開き直す。
2. ログイン中なら登録せず案内する。登録済みの Google であれば招待を消費せず通常ログインし、停止中なら拒否する。未登録なら、§17.2 の本人確認に加え、表示用メールと有効で未使用の招待が揃う場合に確認待ちを作る。確認用 Cookie を新しく発行し、そのハッシュの先頭16文字を `confirmationId` として返す。別タブの確認待ちを取り違えないための識別子で、これだけでは登録できない。
3. 確認画面では選んだ Google のメールを一時表示する。「別のアカウントを選ぶ」で新しい認証手続きを開始する。「このアカウントで登録」を押すまで利用者を作らない。確認待ちの期限は5分で、元の招待の期限も適用する。
4. 確定時には確認用 Cookie に対応する手続きからのみ招待番号と検証済みの sub を取る。同一の D1 batch 内で確認待ちと招待の期限・取消・使用状態・sub の未連携を再検査する。無効なら確認待ちを破棄する。有効なら利用者を自動採番し、Google 連携・ログインを作成し、確認待ちを削除する。招待番号と sub の重複は一意制約でも防ぐ。書き込みエラーでは全体を巻き戻す。
5. 新規利用者は学習記録が空で、プロフィール未保存の既定値から始まる。登録直後に通信が途切れた場合も、登録済みなら通常のログインで再開できる。同じ Google で別端末からも同じ記録を使える。復旧は Google 側で行い、自己申告でほかの Google に付け替えない。

### 17.4 利用停止と全端末のログアウト（11.4）

**本人の操作**　Google でログイン中のプロフィールから「すべての端末からログアウト」を選び、確認後に実行する。操作元のログインと contextId を削除時にも照合し、その時点で存在する本人の `auth_sessions` をすべて削除する。利用者番号はリクエストから受け取らない。操作元のログイン用・一時 Cookie を消し、同じブラウザの他タブにも通知する。

**設置者の操作**　[管理コマンド](SETUP.md#6-利用者をローカルで管理する)に限る。管理用の公開 API は設けない。

- `user:list` は Google 連携済みの利用者番号、招待番号または「設置者」、連携日時、有効・停止中の状態、期限内の有効なログイン数を表示する。識別には利用者番号を使う。操作前に対象を表示して番号の再入力を求める。確認した連携と状態を変更時にも照合する。
- `user:disable` は利用者1以外を対象に、認証用の実時刻で `disabled_at` を設定し、対象の全ログインを同じ D1 batch で削除する。停止中は既存 Cookie、通常ログイン、招待経由の再登録を拒否する。使用済みの招待、Google 連携、学習記録、進行中の出題は残す。
- `user:enable` は停止中の利用者の残存ログインを削除してから同一 batch で停止を解除する。同じ Google で新しくログインすると以前の記録に戻れる。停止前の Cookie は復活しない。
- `user:logout-all` は利用者1も含めて指定した1人の全ログインを削除する。利用状態は変更しない。

全端末の失効は復習ドリルのログインが対象。Google 自体のログインは維持される。他端末の古い Cookie は次の認証で拒否され、API 通信やタブの再表示でログイン画面に戻る。表示済みの画面を遠隔で即時消去する機能は設けない。停止していなければ新規ログインは可能。

管理コマンドの `--local` はローカル D1 を使用する。`--remote` は別途指定した本番設定の照合と対話確認を接続前に行う。[本番移行手順](CLOUDFLARE.md#7-google-ログインへの本番移行)の実行や本番操作には別途明示的な依頼が必要。

## 18. 未決事項（v1 では作らない）

- 卒業した問題の復帰
- 復習の申告の取り消し（取り消しを表す行を追記する方式が候補。最初の申告は §7.4 で直せる）
- スマホ最適化（レスポンシブの最低限は v1 でやる）

## 19. 実装順と状況

縦に1本ずつ通す。各ステップは `npm test`・`npm run typecheck`・`npm run build` がすべて通った状態で終える。

- [x] 0. scheduler（`src/lib/scheduler.ts`）とテスト
- [x] 1. 土台: 純粋関数（`clock` / `difficulty` / `problem-id` / `contest` / `format`）とテスト、マイグレーション 0001、API の骨組み（エラー形式・zod・RPC の型の書き出し）、認証（`none` / `token`）と CSRF、React 側のレイアウト・ルーター・トークン・`/api/me` と `/login`
- [x] 2. 同期スクリプト（§14.1 を `--local` で確認）
- [x] 3. 登録（略記・ID・URL で検索、登録セッション）と問題表（この時点では「初見に出る / 出ない」の区別なし）
- [x] 4. 復習の抽選 → セッション → 申告、ホーム（種類の選択。この時点では復習だけ）、デバッグツール
- [x] 5. デプロイ（token 認証、workers.dev）と Actions の同期 （旧版。同期は [sync.yml](../.github/workflows/sync.yml)）
- [x] 6. プロフィールと初見（`eligibility.ts`、`planSlots` による混ぜ方、初見の申告、問題表の初見の区別）
- [x] 7. ~~タイマー（`useTimer`）~~ 作らない（§15）
- [x] 8. ホームのグラフと草（`stats.ts`）
- [x] 9. カード詳細とカード削除
- [x] 10. ~~提出状況の表示（§7.3）と `user_ac` の同期（§14.2）~~ 作らない
- [x] 11. 複数ユーザー対応（ローカルで実装・検証。本番移行は下記の項目で管理）
  - [x] 11.1 利用者ごとのデータ分離と、出題セッションIDを指定した申告。既存の認証方式は継続（0003 をローカルに適用し、2人分のAPIテストで確認）
  - [x] 未使用の `user_ac` テーブルを削除（0004）
  - [x] 独自ドメイン（`drill.suyasuyaty.com`）を Wrangler に設定し、`workers_dev` と `preview_urls` を false にする（token 認証を継続）
  - [x] ログイン方式と利用範囲を決定（Google のみ、招待制、フォーク先は独立）
  - [x] 11.2 設置者の Google 連携とログイン・ログアウト。0005 をローカルに適用。テスト鍵で署名した ID トークンで既存の記録の維持、別タブの失効、再ログインを確認。Google ログインは利用者からも動作確認の報告あり
  - [x] 11.3 招待の発行・一覧・取消と新規登録。一時的なローカル D1 とテスト鍵で期限切れ・競合・二重送信・書き込み失敗時の巻き戻しを検証。ブラウザで登録と再ログインを確認。招待は利用者からも動作確認の報告あり
  - [x] 11.4 利用停止・再開、全端末の失効、管理コマンドと[本番移行手順](CLOUDFLARE.md#7-google-ログインへの本番移行)。一時的なローカル D1 とテスト鍵で複数人・複数ブラウザ・別タブの切り替えを確認。本番接続は模擬環境で検証
  - [x] 11.5 学習データの書き出し・取り込み（§16.2）。0006 をローカルに適用。168時間ごとの制限と再試行、本人への限定、不正ファイル・競合時の拒否と失敗時の巻き戻しを確認。一時 D1 とブラウザで JSON の保存、空の移行先での復元、進行中の出題の再開、未申告の出題だけがある場合の同意・中止と見本 JSON の取り込みを確認
  - [x] 11.5 レビュー修正。0007 をローカルに適用。出題・登録・卒業の競合、問題 ID の表記違い、申告の再送、登録履歴だけの移行、検索の境界値をテストし、取り込みの通信断と種類切り替え中の表示をブラウザで確認
- [x] 12. 見た目の仕上げとレスポンシブ。ホームの出題内訳、申告の補足、登録・復習・プロフィールなどの文言を整理し、初見0〜3問の設定と候補不足時の表示をローカルで確認。登録欄に検索例を追加し、略記での検索と登録をスマホ幅と PC 幅で確認。問題表からコンテスト単位で登録画面を開けることを全タブで確認

- [x] ログイン画面に招待制の理由、招待の対象、X の連絡先を追加

### Google ログインへの本番移行

- [x] 開発用の設定を除いたビルド、[配信設定の自動検査](CLOUDFLARE.md#71-準備と対象の確認)と配信の予行確認。架空の記録で 0002 から 0007 への移行、空の D1 への復元、出題の再開を確認
- [x] [準備と接続先の照合](CLOUDFLARE.md#71-準備と対象の確認)。本番用 Google 設定、現在の Worker の版と D1 の移行履歴を確認
- [x] [DB 移行](CLOUDFLARE.md#73-メンテナンスと切り替え)。書き込み停止、復旧用データの保全と復元確認、0007 までの適用と整合性確認
- [x] 設置者の Google 連携と Worker・SPA の配信
- [x] [再開判定](CLOUDFLARE.md#74-再開判定と運用)。2026-12-20 JST に設置者の既存記録と Google ログインを確認。旧トークンを削除し、再ログイン・全端末ログアウトを確認。公開と問題同期を再開し、手動同期の成功と一時バックアップの削除を確認
- [ ] 最初の本番招待時に、新規登録、記録の分離、停止・再開と失効を確認する。設置者の判断で公開後の初回招待時に実施
