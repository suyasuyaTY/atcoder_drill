import type { ContestKind, SessionKind } from "../../lib/contest";
import type { Grade } from "../../lib/scheduler";

/** 種類ごとの、解禁中の復習の数 */
export async function unlockedCountsByKind(db: D1Database, userId: number, now: Date): Promise<Partial<Record<ContestKind, number>>> {
  const { results } = await db
    .prepare(
      "SELECT kind, count(*) AS n FROM cards WHERE user_id = ? AND graduated_at IS NULL AND next_review_at <= ? GROUP BY kind",
    )
    .bind(userId, now.toISOString())
    .all<{ kind: ContestKind; n: number }>();
  return Object.fromEntries(results.map((r) => [r.kind, r.n]));
}

export interface CardStats {
  active: number;
  unlocked: number;
  graduated: number;
}

export async function cardStats(db: D1Database, userId: number, now: Date): Promise<CardStats> {
  const row = await db
    .prepare(
      `SELECT count(*) FILTER (WHERE graduated_at IS NULL) AS active,
              count(*) FILTER (WHERE graduated_at IS NULL AND next_review_at <= ?) AS unlocked,
              count(*) FILTER (WHERE graduated_at IS NOT NULL) AS graduated
       FROM cards WHERE user_id = ?`,
    )
    .bind(now.toISOString(), userId)
    .first<CardStats>();
  return row ?? { active: 0, unlocked: 0, graduated: 0 };
}

/** その種類で、次に解禁される日時（解禁中のものは除く） */
export async function nextUnlockAt(db: D1Database, userId: number, kind: SessionKind, now: Date): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT min(next_review_at) AS at FROM cards
       WHERE user_id = ?3 AND graduated_at IS NULL AND next_review_at > ?1 AND (?2 = 'ALL' OR kind = ?2)`,
    )
    .bind(now.toISOString(), kind, userId)
    .first<{ at: string | null }>();
  return row?.at ?? null;
}

export async function sessionProgress(db: D1Database, userId: number, sessionId: number): Promise<{ total: number; graded: number }> {
  const row = await db
    .prepare(
      `SELECT count(*) AS total,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM attempts a WHERE a.user_id = si.user_id AND a.session_id = si.session_id AND a.card_id = si.card_id)) AS graded
       FROM session_items si WHERE si.user_id = ? AND si.session_id = ?`,
    )
    .bind(userId, sessionId)
    .first<{ total: number; graded: number }>();
  return row ?? { total: 0, graded: 0 };
}

export interface RecentAttempt {
  attemptedAt: string;
  grade: Grade;
  /** problems の補正後の値。未同期なら null */
  problemDifficulty: number | null;
  /** カードのスナップショット（生の値） */
  cardDifficulty: number | null;
}

/** since 以降の申告（グラフと草の集計用）。カード詳細から卒業させた行（manual）は解いていないので除く */
export async function attemptsSince(db: D1Database, userId: number, since: Date): Promise<RecentAttempt[]> {
  const { results } = await db
    .prepare(
      `SELECT a.attempted_at AS attemptedAt, a.grade, p.difficulty_disp AS problemDifficulty, c.difficulty AS cardDifficulty
       FROM attempts a JOIN cards c ON c.user_id = a.user_id AND c.id = a.card_id LEFT JOIN problems p ON p.id = c.problem_id COLLATE NOCASE
       WHERE a.user_id = ? AND a.attempted_at >= ? AND a.kind <> 'manual'`,
    )
    .bind(userId, since.toISOString())
    .all<RecentAttempt>();
  return results;
}
