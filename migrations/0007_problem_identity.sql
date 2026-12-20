-- 既存の表記違いがあれば移行を中断し、両方のカードと申告を残す。
CREATE UNIQUE INDEX cards_user_problem_nocase ON cards (user_id, problem_id COLLATE NOCASE);
CREATE INDEX problems_id_nocase ON problems (id COLLATE NOCASE);

-- 登録可否を読んだ後に別タブが引いた初見も保護する。
-- 初見への申告（origin = fresh）は出題中にカードを作るので対象外。
CREATE TRIGGER cards_guard_pending_fresh
BEFORE INSERT ON cards
WHEN NEW.origin = 'register' AND EXISTS (
  SELECT 1 FROM sessions s JOIN session_items si ON si.user_id = s.user_id AND si.session_id = s.id
  WHERE s.user_id = NEW.user_id AND s.closed_at IS NULL
    AND si.card_id IS NULL AND si.problem_id = NEW.problem_id COLLATE NOCASE
)
BEGIN
  SELECT RAISE(ABORT, 'drill_problem_in_session');
END;
