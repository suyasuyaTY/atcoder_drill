-- 申告に trivial（簡単すぎ。その場で卒業）を、申告の種類に manual（カード詳細から卒業させる）を足す（SPEC §2.2、§11）。
-- SQLite では CHECK を変えられないので、cards・attempts・session_items を作り直す。
-- cards を DROP すると ON DELETE CASCADE で子の行が消えるので、先に子（attempts・session_items）を
-- 制約のない一時テーブルに退避して DROP し、cards を作り直してから子を戻す。

CREATE TABLE tmp_attempts AS SELECT * FROM attempts;
CREATE TABLE tmp_session_items AS SELECT * FROM session_items;
DROP TABLE attempts;
DROP TABLE session_items;

CREATE TABLE cards_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id     TEXT NOT NULL UNIQUE,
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
  CHECK ((streak = 2) = (graduated_at IS NOT NULL))
);
INSERT INTO cards_new (id, problem_id, contest_id, problem_index, kind, title, difficulty, streak, next_review_at,
                       graduated_at, first_grade, origin, created_at)
SELECT id, problem_id, contest_id, problem_index, kind, title, difficulty, streak, next_review_at,
       graduated_at, first_grade, origin, created_at
FROM cards;
DROP TABLE cards;
ALTER TABLE cards_new RENAME TO cards;
CREATE INDEX cards_pool ON cards (kind, next_review_at) WHERE graduated_at IS NULL;
CREATE INDEX cards_contest ON cards (contest_id);

CREATE TABLE session_items (
  session_id INTEGER NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,               -- 1..3
  problem_id TEXT NOT NULL,
  card_id    INTEGER REFERENCES cards (id) ON DELETE CASCADE,  -- 初見は申告するまで NULL
  PRIMARY KEY (session_id, position),
  UNIQUE (session_id, problem_id)
);
INSERT INTO session_items (session_id, position, problem_id, card_id)
SELECT session_id, position, problem_id, card_id FROM tmp_session_items;

CREATE TABLE attempts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id        INTEGER NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('register', 'fresh', 'review', 'manual')),  -- manual: カード詳細から卒業させた
  session_id     INTEGER REFERENCES sessions (id),       -- fresh / review のとき
  reg_session_id INTEGER REFERENCES reg_sessions (id),   -- register のとき
  attempted_at   TEXT NOT NULL,
  grade          TEXT NOT NULL CHECK (grade IN ('trivial', 'easy', 'hard', 'failed')),
  elapsed_sec    INTEGER,
  streak_before  INTEGER NOT NULL,           -- register / fresh は 0
  streak_after   INTEGER NOT NULL,
  next_review_at TEXT,                       -- この申告で決まった解禁日（卒業なら NULL）
  note           TEXT
);
INSERT INTO attempts (id, card_id, kind, session_id, reg_session_id, attempted_at, grade, elapsed_sec,
                      streak_before, streak_after, next_review_at, note)
SELECT id, card_id, kind, session_id, reg_session_id, attempted_at, grade, elapsed_sec,
       streak_before, streak_after, next_review_at, note
FROM tmp_attempts;
CREATE INDEX attempts_card ON attempts (card_id, attempted_at);
CREATE INDEX attempts_time ON attempts (attempted_at);
CREATE UNIQUE INDEX attempts_once_per_session ON attempts (session_id, card_id) WHERE session_id IS NOT NULL;

DROP TABLE tmp_attempts;
DROP TABLE tmp_session_items;
