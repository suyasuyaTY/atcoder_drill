-- 個人データを既存の利用者1に移す。問題マスタと app_meta は共有のまま。
-- CASCADE で子の行が消えないように退避し、子から順に旧表を落とす。
CREATE TABLE tmp_attempts AS SELECT * FROM attempts;
CREATE TABLE tmp_session_items AS SELECT * FROM session_items;
CREATE TABLE tmp_sequences AS SELECT name, seq FROM sqlite_sequence
  WHERE name IN ('cards', 'sessions', 'reg_sessions', 'attempts');
DROP TABLE attempts;
DROP TABLE session_items;

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT
);
INSERT INTO users (id) VALUES (1);

CREATE TABLE profile_new (
  user_id         INTEGER PRIMARY KEY REFERENCES users (id),
  atcoder_user_id TEXT,
  fresh_targets   TEXT NOT NULL,             -- JSON: {"ABC":["F","G"],"ARC":[],"AGC":[],"OTHER":["dp","tdpc","typical90"]}
  min_difficulty  INTEGER,                   -- 補正後。NULL = 下限なし
  max_difficulty  INTEGER,                   -- 補正後、この値未満。NULL = 上限なし
  exclude_solved  INTEGER NOT NULL DEFAULT 1, -- 使わない（§14.2）
  fresh_quota     INTEGER NOT NULL DEFAULT 2 CHECK (fresh_quota BETWEEN 0 AND 3),
  updated_at      TEXT NOT NULL
);
INSERT INTO profile_new (user_id, atcoder_user_id, fresh_targets, min_difficulty, max_difficulty, exclude_solved, fresh_quota, updated_at)
SELECT 1, atcoder_user_id, fresh_targets, min_difficulty, max_difficulty, exclude_solved, fresh_quota, updated_at
FROM profile;
DROP TABLE profile;
ALTER TABLE profile_new RENAME TO profile;

CREATE TABLE cards_new (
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
INSERT INTO cards_new (user_id, id, problem_id, contest_id, problem_index, kind, title, difficulty, streak, next_review_at, graduated_at, first_grade, origin, created_at)
SELECT 1, id, problem_id, contest_id, problem_index, kind, title, difficulty, streak, next_review_at, graduated_at, first_grade, origin, created_at
FROM cards;
DROP TABLE cards;
ALTER TABLE cards_new RENAME TO cards;
CREATE INDEX cards_pool ON cards (user_id, kind, next_review_at) WHERE graduated_at IS NULL;
CREATE INDEX cards_contest ON cards (user_id, contest_id);
CREATE INDEX cards_recent ON cards (user_id, created_at DESC, id DESC);

CREATE TABLE sessions_new (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind      TEXT NOT NULL,                   -- 'ABC' / 'ARC' / 'AGC' / 'OTHER' / 'ALL'
  drawn_at  TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (user_id, id)
);
INSERT INTO sessions_new (user_id, id, kind, drawn_at, closed_at)
SELECT 1, id, kind, drawn_at, closed_at
FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE UNIQUE INDEX sessions_one_open ON sessions (user_id) WHERE closed_at IS NULL;

CREATE TABLE reg_sessions_new (
  user_id        INTEGER NOT NULL REFERENCES users (id),
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  closed_at  TEXT,
  UNIQUE (user_id, id)
);
INSERT INTO reg_sessions_new (user_id, id, started_at, closed_at)
SELECT 1, id, started_at, closed_at
FROM reg_sessions;
DROP TABLE reg_sessions;
ALTER TABLE reg_sessions_new RENAME TO reg_sessions;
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
INSERT INTO session_items (user_id, session_id, position, problem_id, card_id)
SELECT 1, session_id, position, problem_id, card_id
FROM tmp_session_items;
DROP TABLE tmp_session_items;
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
INSERT INTO attempts (user_id, id, card_id, kind, session_id, reg_session_id, attempted_at, grade, elapsed_sec, streak_before, streak_after, next_review_at, note)
SELECT 1, id, card_id, kind, session_id, reg_session_id, attempted_at, grade, elapsed_sec, streak_before, streak_after, next_review_at, note
FROM tmp_attempts;
DROP TABLE tmp_attempts;
CREATE INDEX attempts_card ON attempts (user_id, card_id, attempted_at);
CREATE INDEX attempts_time ON attempts (user_id, attempted_at);
CREATE UNIQUE INDEX attempts_once_per_session ON attempts (session_id, card_id) WHERE session_id IS NOT NULL;

-- 最大IDの行が削除済みでも、旧IDを再利用しない。
UPDATE sqlite_sequence SET seq = (SELECT seq FROM tmp_sequences WHERE name = sqlite_sequence.name)
WHERE name IN (SELECT name FROM tmp_sequences);
DROP TABLE tmp_sequences;
