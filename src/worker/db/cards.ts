import type { ContestKind } from "../../lib/contest";
import type { Grade } from "../../lib/scheduler";

export interface CardRef {
  id: number;
  problemId: string;
  contestId: string;
  problemIndex: string;
  title: string;
}

/** 問題 ID → カード（ID は大文字小文字を区別しない） */
export async function cardsByProblemIds(db: D1Database, userId: number, problemIds: readonly string[]): Promise<CardRef[]> {
  const { results } = await db
    .prepare(
      `SELECT id, problem_id AS problemId, contest_id AS contestId, problem_index AS problemIndex, title
       FROM cards WHERE user_id = ? AND problem_id COLLATE NOCASE IN (SELECT value FROM json_each(?))`,
    )
    .bind(userId, JSON.stringify(problemIds))
    .all<CardRef>();
  return results;
}

export interface NewCard {
  problemId: string;
  contestId: string;
  problemIndex: string;
  kind: ContestKind;
  title: string;
  difficulty: number | null;
  streak: number;
  /** 卒業（trivial）なら NULL */
  nextReviewAt: string | null;
  graduatedAt: string | null;
  firstGrade: Grade;
  origin: "register" | "fresh";
  createdAt: string;
}

export function insertCard(db: D1Database, userId: number, c: NewCard): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO cards (user_id, problem_id, contest_id, problem_index, kind, title, difficulty, streak, next_review_at,
                          graduated_at, first_grade, origin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      userId,
      c.problemId,
      c.contestId,
      c.problemIndex,
      c.kind,
      c.title,
      c.difficulty,
      c.streak,
      c.nextReviewAt,
      c.graduatedAt,
      c.firstGrade,
      c.origin,
      c.createdAt,
    );
}

/** 削除・取消が0件のときも、他の利用者のカードは存在しないものとして扱う。 */
export async function cardExists(db: D1Database, userId: number, cardId: number): Promise<boolean> {
  const row = await db.prepare("SELECT 1 FROM cards WHERE user_id = ? AND id = ?").bind(userId, cardId).first();
  return row !== null;
}

export interface CardDetail {
  id: number;
  problemId: string;
  contestId: string;
  problemIndex: string;
  indexNorm: string;
  kind: ContestKind;
  title: string;
  /** 補正後の値。problems を優先し、未同期ならスナップショットを補正する（呼び出し側で） */
  problemDifficulty: number | null;
  cardDifficulty: number | null;
  streak: number;
  nextReviewAt: string | null;
  graduatedAt: string | null;
  firstGrade: Grade;
  origin: "register" | "fresh";
  createdAt: string;
  /** 開いているセッションに出題中か（0 / 1） */
  inSession: number;
}

/** 開いているセッションに出題中か（?1 は利用者ID、card は SQL の式） */
export const IN_OPEN_SESSION = (card: string) =>
  `EXISTS (SELECT 1 FROM session_items si JOIN sessions s ON s.user_id = si.user_id AND s.id = si.session_id
           WHERE s.user_id = ?1 AND s.closed_at IS NULL AND si.card_id = ${card})`;

export async function cardDetail(db: D1Database, userId: number, id: number): Promise<CardDetail | null> {
  return db
    .prepare(
      `SELECT c.id, COALESCE(p.id, c.problem_id) AS problemId, COALESCE(p.contest_id, c.contest_id) AS contestId,
              COALESCE(p.problem_index, c.problem_index) AS problemIndex, COALESCE(p.index_norm, c.problem_index) AS indexNorm,
              c.kind, COALESCE(p.title, c.title) AS title, p.difficulty_disp AS problemDifficulty, c.difficulty AS cardDifficulty,
              c.streak, c.next_review_at AS nextReviewAt, c.graduated_at AS graduatedAt, c.first_grade AS firstGrade,
              c.origin, c.created_at AS createdAt, ${IN_OPEN_SESSION("c.id")} AS inSession
       FROM cards c LEFT JOIN problems p ON p.id = c.problem_id COLLATE NOCASE WHERE c.user_id = ?1 AND c.id = ?2`,
    )
    .bind(userId, id)
    .first<CardDetail>();
}

export interface CardAttempt {
  id: number;
  kind: "register" | "fresh" | "review" | "manual";
  attemptedAt: string;
  grade: Grade;
  streakBefore: number;
  streakAfter: number;
  nextReviewAt: string | null;
  note: string | null;
}

/** 申告の履歴（新しい順） */
export async function cardAttempts(db: D1Database, userId: number, cardId: number): Promise<CardAttempt[]> {
  const { results } = await db
    .prepare(
      `SELECT id, kind, attempted_at AS attemptedAt, grade, streak_before AS streakBefore, streak_after AS streakAfter,
              next_review_at AS nextReviewAt, note
       FROM attempts WHERE user_id = ? AND card_id = ? ORDER BY attempted_at DESC, id DESC`,
    )
    .bind(userId, cardId)
    .all<CardAttempt>();
  return results;
}

export interface ManualGraduation {
  cardId: number;
  attemptedAt: string;
  streakBefore: number;
  streakAfter: number;
}

/**
 * カード詳細から卒業させる（SPEC §11.3）。申告（kind = manual、grade = trivial）を足し、カードを卒業にする。
 * 読んだ streak で楽観ロックする。出題中のカードは対象外。戻り値は書き込めたか。
 */
export async function graduateCard(db: D1Database, userId: number, g: ManualGraduation): Promise<boolean> {
  const target = `user_id = ?1 AND id = ?2 AND streak = ?4 AND graduated_at IS NULL AND NOT ${IN_OPEN_SESSION("?2")}`;
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO attempts (user_id, card_id, kind, session_id, reg_session_id, attempted_at, grade,
                               streak_before, streak_after, next_review_at, note)
         SELECT ?1, ?2, 'manual', NULL, NULL, ?3, 'trivial', ?4, ?5, NULL, NULL
         WHERE EXISTS (SELECT 1 FROM cards WHERE ${target})`,
      )
      .bind(userId, g.cardId, g.attemptedAt, g.streakBefore, g.streakAfter),
    db
      .prepare(`UPDATE cards SET streak = ?5, next_review_at = NULL, graduated_at = ?3 WHERE ${target}`)
      .bind(userId, g.cardId, g.attemptedAt, g.streakBefore, g.streakAfter),
  ]);
  return (insert?.meta.changes ?? 0) > 0;
}

/**
 * カードを削除する（申告は ON DELETE CASCADE で消える。SPEC §11）。
 * 開いているセッションに出題中なら何もしない（申告を済ませるまで削除できない）。
 */
export async function deleteCard(db: D1Database, userId: number, id: number): Promise<boolean> {
  const r = await db.prepare(`DELETE FROM cards WHERE user_id = ?1 AND id = ?2 AND NOT ${IN_OPEN_SESSION("?2")}`).bind(userId, id).run();
  return r.meta.changes > 0;
}
