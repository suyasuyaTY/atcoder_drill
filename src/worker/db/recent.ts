/**
 * 最近の登録（SPEC §7.4）。カードができた順に直近の数件を出し、最初の申告を直したり、登録を取り消したりする。
 */

import type { Grade } from "../../lib/scheduler";
import { IN_OPEN_SESSION } from "./cards";

/** 最近の登録に出す件数 */
export const RECENT_LIMIT = 10;

/** 直せる条件: カードに最初の申告（登録・初見）しかなく、開いているセッションに出題中でない */
const EDITABLE = (card: string) =>
  `(SELECT count(*) FROM attempts WHERE user_id = ?1 AND card_id = ${card}) = 1 AND NOT ${IN_OPEN_SESSION(card)}`;

export interface RecentCard {
  cardId: number;
  problemId: string;
  contestId: string;
  problemIndex: string;
  title: string;
  origin: "register" | "fresh";
  /** 最初の申告 */
  grade: Grade;
  createdAt: string;
  nextReviewAt: string | null;
  /** 直せないときの理由。直せるなら null */
  locked: "reviewed" | "in_session" | null;
}

type RecentRow = Omit<RecentCard, "locked"> & { attemptCount: number; inSession: number };

/** カードができた順（新しい順）に直近 RECENT_LIMIT 件 */
export async function recentCards(db: D1Database, userId: number): Promise<RecentCard[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id AS cardId, COALESCE(p.id, c.problem_id) AS problemId, COALESCE(p.contest_id, c.contest_id) AS contestId,
              COALESCE(p.problem_index, c.problem_index) AS problemIndex, COALESCE(p.title, c.title) AS title,
              c.origin, c.first_grade AS grade, c.created_at AS createdAt, c.next_review_at AS nextReviewAt,
              (SELECT count(*) FROM attempts WHERE user_id = ?1 AND card_id = c.id) AS attemptCount, ${IN_OPEN_SESSION("c.id")} AS inSession
       FROM cards c LEFT JOIN problems p ON p.id = c.problem_id COLLATE NOCASE
       WHERE c.user_id = ?1
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ?2`,
    )
    .bind(userId, RECENT_LIMIT)
    .all<RecentRow>();
  return results.map(({ attemptCount, inSession, ...r }) => ({
    ...r,
    locked: attemptCount > 1 ? "reviewed" : inSession === 1 ? "in_session" : null,
  }));
}

/** 最初の申告（直す対象） */
export async function initialAttempt(
  db: D1Database,
  userId: number,
  cardId: number,
): Promise<{ grade: Grade; attemptedAt: string; editable: number } | null> {
  return db
    .prepare(
      `SELECT a.grade, a.attempted_at AS attemptedAt, (${EDITABLE("?2")}) AS editable
       FROM attempts a WHERE a.user_id = ?1 AND a.card_id = ?2 AND a.kind IN ('register', 'fresh')`,
    )
    .bind(userId, cardId)
    .first();
}

export interface Regrade {
  cardId: number;
  from: Grade;
  to: Grade;
  streak: number;
  nextReviewAt: string | null;
  graduatedAt: string | null;
}

/**
 * 最初の申告を直す（SPEC §11.4。attempts を書き換える例外）。申告の行とカードの状態を、直した申告で計算し直した値にする。
 * 読んだ申告で楽観ロックする。戻り値は書き込めたか。
 */
export async function regradeInitial(db: D1Database, userId: number, g: Regrade): Promise<boolean> {
  const [attempt] = await db.batch([
    db
      .prepare(
        `UPDATE attempts SET grade = ?4, streak_after = ?5, next_review_at = ?6
         WHERE user_id = ?1 AND card_id = ?2 AND kind IN ('register', 'fresh') AND grade = ?3 AND ${EDITABLE("?2")}`,
      )
      .bind(userId, g.cardId, g.from, g.to, g.streak, g.nextReviewAt),
    db
      .prepare(
        `UPDATE cards SET first_grade = ?4, streak = ?5, next_review_at = ?6, graduated_at = ?7
         WHERE user_id = ?1 AND id = ?2 AND first_grade = ?3 AND ${EDITABLE("?2")}`,
      )
      .bind(userId, g.cardId, g.from, g.to, g.streak, g.nextReviewAt, g.graduatedAt),
  ]);
  return (attempt?.meta.changes ?? 0) > 0;
}

/**
 * 登録を取り消す（カードと最初の申告を消す）。直せる条件を満たさなければ何もしない。
 * 初見のカードは、閉じたセッションの項目からカードを外してから消す（項目は「出題した問題」として残す）。
 */
export async function undoInitial(db: D1Database, userId: number, cardId: number): Promise<boolean> {
  const [, del] = await db.batch([
    db.prepare(`UPDATE session_items SET card_id = NULL WHERE user_id = ?1 AND card_id = ?2 AND ${EDITABLE("?2")}`).bind(userId, cardId),
    db.prepare(`DELETE FROM cards WHERE user_id = ?1 AND id = ?2 AND ${EDITABLE("?2")}`).bind(userId, cardId),
  ]);
  return (del?.meta.changes ?? 0) > 0;
}
