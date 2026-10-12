/**
 * 登録セッション（SPEC §7.4）。登録の申告をまとめる記録で、画面には出さない。
 * 開いている登録セッションは同時に1つまで（reg_sessions_one_open）。
 */

import type { Grade } from "../../lib/scheduler";

/** 開いてからこの時間がたった登録セッションは、次に登録したときに閉じる */
export const REG_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const OPEN_ID = "(SELECT id FROM reg_sessions WHERE closed_at IS NULL)";

/** 開いてから24時間たった登録セッションを閉じる */
export function closeStale(db: D1Database, now: Date): D1PreparedStatement {
  const cutoff = new Date(now.getTime() - REG_SESSION_TTL_MS).toISOString();
  return db
    .prepare("UPDATE reg_sessions SET closed_at = ? WHERE closed_at IS NULL AND started_at <= ?")
    .bind(now.toISOString(), cutoff);
}

/** 開いている登録セッションがなければ開く */
export function openIfNone(db: D1Database, now: Date): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO reg_sessions (started_at) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM reg_sessions WHERE closed_at IS NULL)",
    )
    .bind(now.toISOString());
}

export interface RegisterAttempt {
  problemId: string;
  attemptedAt: string;
  grade: Grade;
  streakAfter: number;
  nextReviewAt: string | null;
  note: string | null;
}

/** 登録の申告。カードと開いている登録セッションは、同じ batch の前の文で作ったものを引く */
export function insertRegisterAttempt(db: D1Database, a: RegisterAttempt): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO attempts (card_id, kind, session_id, reg_session_id, attempted_at, grade,
                             streak_before, streak_after, next_review_at, note)
       VALUES ((SELECT id FROM cards WHERE problem_id = ?), 'register', NULL, ${OPEN_ID}, ?, ?, 0, ?, ?, ?)`,
    )
    .bind(a.problemId, a.attemptedAt, a.grade, a.streakAfter, a.nextReviewAt, a.note);
}
