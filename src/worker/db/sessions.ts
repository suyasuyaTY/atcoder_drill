/**
 * 抽選のセッション（SPEC §6.3、§11.1）。開いているセッションは1人につき同時に1つまで（sessions_one_open）。
 */

import type { SessionKind } from "../../lib/contest";
import type { Grade } from "../../lib/scheduler";
import { insertCard, type NewCard } from "./cards";

const KIND_FILTER = "(?3 = 'ALL' OR kind = ?3)";

export interface PoolCard {
  id: number;
  problemId: string;
  nextReviewAt: string;
}

/** 復習のプール: 現役・解禁済み・種類が一致（SPEC §6.2） */
export async function reviewPool(db: D1Database, userId: number, kind: SessionKind, now: Date): Promise<PoolCard[]> {
  const { results } = await db
    .prepare(
      `SELECT id, problem_id AS problemId, next_review_at AS nextReviewAt FROM cards
       WHERE user_id = ?1 AND graduated_at IS NULL AND next_review_at <= ?2 AND ${KIND_FILTER}`,
    )
    .bind(userId, now.toISOString(), kind)
    .all<PoolCard>();
  return results;
}

export interface OpenSession {
  id: number;
  kind: SessionKind;
  drawnAt: string;
}

export async function openSession(db: D1Database, userId: number): Promise<OpenSession | null> {
  return db
    .prepare("SELECT id, kind, drawn_at AS drawnAt FROM sessions WHERE user_id = ? AND closed_at IS NULL")
    .bind(userId)
    .first<OpenSession>();
}

export interface NewItem {
  problemId: string;
  cardId: number | null;
}

/** 抽選後に登録・卒業・削除があれば、出題全体を見送る（SPEC §6.3）。 */
export async function createSession(
  db: D1Database,
  userId: number,
  kind: SessionKind,
  now: Date,
  items: readonly NewItem[],
): Promise<boolean> {
  const selected = JSON.stringify(items);
  const [created] = await db.batch([
    db.prepare(
      `INSERT INTO sessions (user_id, kind, drawn_at)
       SELECT ?1, ?2, ?3 WHERE NOT EXISTS (
         SELECT 1 FROM json_each(?4) j
         LEFT JOIN cards c ON c.user_id = ?1 AND c.problem_id = (j.value->>'problemId') COLLATE NOCASE
         WHERE c.id IS NOT (j.value->>'cardId')
            OR (c.id IS NOT NULL AND (c.graduated_at IS NOT NULL OR c.next_review_at > ?3))
       )`,
    ).bind(userId, kind, now.toISOString(), selected),
    // 直前の INSERT が成功したときだけ、この batch で作った出題に全項目を入れる。
    db.prepare(
      `INSERT INTO session_items (user_id, session_id, position, problem_id, card_id)
       SELECT ?1, s.id, j.key + 1, j.value->>'problemId', j.value->>'cardId'
       FROM sessions s, json_each(?2) j
       WHERE changes() = 1 AND s.user_id = ?1 AND s.closed_at IS NULL`,
    ).bind(userId, selected),
  ]);
  return created?.meta.changes === 1;
}

export interface ItemResult {
  grade: Grade;
  streakBefore: number;
  streakAfter: number;
  nextReviewAt: string | null;
  note: string | null;
}

export interface SessionItem {
  position: number;
  problemId: string;
  contestId: string;
  problemIndex: string;
  title: string;
  difficulty: number | null;
  source: "review" | "fresh";
  cardId: number | null;
  /** いまのカードの streak（初見は 0） */
  streak: number;
  result: ItemResult | null;
}

type ItemRow = Omit<SessionItem, "source" | "result" | "streak"> & {
  streak: number | null;
  attemptKind: "fresh" | "review" | null;
  grade: Grade | null;
  streakBefore: number | null;
  streakAfter: number | null;
  resultNextReviewAt: string | null;
  note: string | null;
};

export async function sessionItems(db: D1Database, userId: number, sessionId: number): Promise<SessionItem[]> {
  const { results } = await db
    .prepare(
      `SELECT si.position, COALESCE(p.id, si.problem_id) AS problemId,
              COALESCE(p.contest_id, c.contest_id) AS contestId, COALESCE(p.problem_index, c.problem_index) AS problemIndex,
              COALESCE(p.title, c.title) AS title, p.difficulty_disp AS difficulty, si.card_id AS cardId, c.streak,
              a.kind AS attemptKind, a.grade, a.streak_before AS streakBefore, a.streak_after AS streakAfter,
              a.next_review_at AS resultNextReviewAt, a.note
       FROM session_items si
       LEFT JOIN problems p ON p.id = si.problem_id COLLATE NOCASE
       LEFT JOIN cards c ON c.user_id = si.user_id AND c.id = si.card_id
       LEFT JOIN attempts a ON a.user_id = si.user_id AND a.session_id = si.session_id AND a.card_id = si.card_id
       WHERE si.user_id = ? AND si.session_id = ?
       ORDER BY si.position`,
    )
    .bind(userId, sessionId)
    .all<ItemRow>();
  return results.map((r) => ({
    position: r.position,
    problemId: r.problemId,
    contestId: r.contestId,
    problemIndex: r.problemIndex,
    title: r.title,
    difficulty: r.difficulty,
    // 初見の項目は申告するまで card_id が NULL（SPEC §11）。申告後は申告の kind で見分ける
    source: r.attemptKind !== null ? r.attemptKind : r.cardId === null ? "fresh" : "review",
    cardId: r.cardId,
    streak: r.grade !== null ? r.streakBefore! : (r.streak ?? 0),
    result:
      r.grade === null
        ? null
        : {
            grade: r.grade,
            streakBefore: r.streakBefore!,
            streakAfter: r.streakAfter!,
            nextReviewAt: r.resultNextReviewAt,
            note: r.note,
          },
  }));
}

export interface ReviewGrade {
  sessionId: number;
  cardId: number;
  attemptedAt: string;
  grade: Grade;
  note: string | null;
  streakBefore: number;
  streakAfter: number;
  nextReviewAt: string | null;
  graduatedAt: string | null;
}

/**
 * 復習の申告（SPEC §11.1 の 2）。読んだ streak で楽観ロックする:
 * 申告の INSERT もカードの UPDATE も「streak がまだ streakBefore のとき」だけ効く。
 * 全問申告済みならセッションを閉じる。戻り値は、書き込めたかと、セッションが閉じたか。
 */
export async function gradeReview(db: D1Database, userId: number, g: ReviewGrade): Promise<{ written: boolean; closed: boolean }> {
  const [insert, , close] = await db.batch([
    db
      .prepare(
        `INSERT INTO attempts (user_id, card_id, kind, session_id, reg_session_id, attempted_at, grade,
                               streak_before, streak_after, next_review_at, note)
         SELECT ?1, ?2, 'review', ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9
         WHERE EXISTS (SELECT 1 FROM cards WHERE user_id = ?1 AND id = ?2 AND streak = ?6 AND graduated_at IS NULL)`,
      )
      .bind(
        userId,
        g.cardId,
        g.sessionId,
        g.attemptedAt,
        g.grade,
        g.streakBefore,
        g.streakAfter,
        g.nextReviewAt,
        g.note,
      ),
    db
      .prepare(
        "UPDATE cards SET streak = ?, next_review_at = ?, graduated_at = ? WHERE user_id = ? AND id = ? AND streak = ? AND graduated_at IS NULL",
      )
      .bind(g.streakAfter, g.nextReviewAt, g.graduatedAt, userId, g.cardId, g.streakBefore),
    closeIfDone(db, userId, g.sessionId, g.attemptedAt),
  ]);
  return { written: (insert?.meta.changes ?? 0) > 0, closed: (close?.meta.changes ?? 0) > 0 };
}

export interface FreshGrade {
  sessionId: number;
  position: number;
  card: NewCard;
  attemptedAt: string;
  grade: Grade;
  note: string | null;
  streakAfter: number;
  nextReviewAt: string | null;
}

/**
 * 初見の申告（SPEC §11.1 の 3）。カードを作り（origin = fresh）、申告を足し、項目にカードを結び付ける。
 * 全問申告済みならセッションを閉じる。同じ問題のカードがすでにあれば一意制約で全体が失敗する。
 */
export async function gradeFresh(db: D1Database, userId: number, g: FreshGrade): Promise<void> {
  await db.batch([
    insertCard(db, userId, g.card),
    db
      .prepare(
        `INSERT INTO attempts (user_id, card_id, kind, session_id, reg_session_id, attempted_at, grade,
                               streak_before, streak_after, next_review_at, note)
         VALUES (?1, (SELECT id FROM cards WHERE user_id = ?1 AND problem_id = ?2), 'fresh', ?3, NULL, ?4, ?5, 0, ?6, ?7, ?8)`,
      )
      .bind(userId, g.card.problemId, g.sessionId, g.attemptedAt, g.grade, g.streakAfter, g.nextReviewAt, g.note),
    db
      .prepare(
        "UPDATE session_items SET problem_id = ?2, card_id = (SELECT id FROM cards WHERE user_id = ?1 AND problem_id = ?2) WHERE user_id = ?1 AND session_id = ?3 AND position = ?4",
      )
      .bind(userId, g.card.problemId, g.sessionId, g.position),
    closeIfDone(db, userId, g.sessionId, g.attemptedAt),
  ]);
}

/** 全項目に申告があればセッションを閉じる */
function closeIfDone(db: D1Database, userId: number, sessionId: number, at: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE sessions SET closed_at = ?2 WHERE user_id = ?1 AND id = ?3 AND closed_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM session_items si WHERE si.user_id = ?1 AND si.session_id = ?3
         AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.user_id = ?1 AND a.session_id = si.session_id AND a.card_id = si.card_id)
       )`,
    )
    .bind(userId, at, sessionId);
}

export async function isClosed(db: D1Database, userId: number, sessionId: number): Promise<boolean> {
  const row = await db.prepare("SELECT closed_at FROM sessions WHERE user_id = ? AND id = ?").bind(userId, sessionId).first<{ closed_at: string | null }>();
  return row?.closed_at != null;
}
