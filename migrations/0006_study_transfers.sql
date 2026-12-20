-- ファイルの中身は保存しない。書き出し枠と、同じ batch 内の取り込み可否のみ。
CREATE TABLE study_transfers (
  user_id      INTEGER PRIMARY KEY REFERENCES users (id),
  exported_at  TEXT,
  export_count INTEGER NOT NULL DEFAULT 0 CHECK (export_count BETWEEN 0 AND 3),
  importing    INTEGER NOT NULL DEFAULT 0 CHECK (importing IN (0, 1)),
  CHECK ((exported_at IS NULL) = (export_count = 0))
);
