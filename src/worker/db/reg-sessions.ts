/**
 * 登録セッション（SPEC §7.4）。登録の申告をまとめる記録で、画面には出さない。
 * 開いている登録セッションは1人につき同時に1つまで（reg_sessions_one_open）。
 */

import type { Grade } from "../../lib/scheduler";

/** 開いてからこの時間がたった登録セッションは、次に登録したときに閉じる */
export const REG_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const OPEN_ID = "(SELECT id FROM reg_sessions WHERE user_id = ?1 AND closed_at IS NULL)";

/** 開いてから24時間たった登録セッションを閉じる */
export function closeStale(db: D1Database, userId: number, now: Date): D1PreparedStatement {
  const cutoff = new Date(now.getTime() - REG_SESSION_TTL_MS).toISOString();
  return db
    .prepare("UPDATE reg_sessions SET closed_at = ? WHERE user_id = ? AND closed_at IS NULL AND started_at <= ?")
    .bind(now.toISOString(), userId, cutoff);
}

/** 開いている登録セッションがなければ開く */
export function openIfNone(db: D1Database, userId: number, now: Date): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO reg_sessions (user_id, started_at) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM reg_sessions WHERE user_id = ?1 AND closed_at IS NULL)",
    )
    .bind(userId, now.toISOString());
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
export function insertRegisterAttempt(db: D1Database, userId: number, a: RegisterAttempt): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO attempts (user_id, card_id, kind, session_id, reg_session_id, attempted_at, grade,
                             streak_before, streak_after, next_review_at, note)
       VALUES (?1, (SELECT id FROM cards WHERE user_id = ?1 AND problem_id = ?2), 'register', NULL, ${OPEN_ID}, ?3, ?4, 0, ?5, ?6, ?7)`,
    )
    .bind(userId, a.problemId, a.attemptedAt, a.grade, a.streakAfter, a.nextReviewAt, a.note);
}
