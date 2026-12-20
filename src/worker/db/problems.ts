import type { ContestKind } from "../../lib/contest";
import { problemKey } from "../../lib/problem-id";

export interface ContestRow {
  id: string;
  title: string;
  kind: ContestKind;
}

/** 問題と、その問題のカードの ID（なければ null） */
export interface ProblemWithCard {
  id: string;
  contestId: string;
  kind: ContestKind;
  problemIndex: string;
  indexNorm: string;
  title: string;
  /** 補正後の値（SPEC §10.1） */
  difficulty: number | null;
  cardId: number | null;
  /** 開いているセッションに出題中か（0 / 1） */
  inSession: number;
}

const PROBLEM_WITH_CARD = `
  SELECT p.id, p.contest_id AS contestId, p.kind, p.problem_index AS problemIndex, p.index_norm AS indexNorm, p.title,
         p.difficulty_disp AS difficulty, c.id AS cardId,
         EXISTS (SELECT 1 FROM session_items si JOIN sessions s ON s.user_id = si.user_id AND s.id = si.session_id
                 WHERE s.user_id = ?1 AND s.closed_at IS NULL AND si.problem_id = p.id COLLATE NOCASE) AS inSession
  FROM problems p LEFT JOIN cards c ON c.user_id = ?1 AND c.problem_id = p.id COLLATE NOCASE`;

/** 開いているセッションに出題中の問題 */
export async function problemIdsInOpenSession(db: D1Database, userId: number): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      "SELECT si.problem_id AS id FROM session_items si JOIN sessions s ON s.user_id = si.user_id AND s.id = si.session_id WHERE s.user_id = ? AND s.closed_at IS NULL",
    )
    .bind(userId)
    .all<{ id: string }>();
  return new Set(results.map((r) => problemKey(r.id)));
}

/** 問題記号順（`B` < `AA`、`G` < `Ex`） */
export const ORDER_BY_INDEX = "ORDER BY length(p.problem_index), p.problem_index";

/** ID は大文字小文字を区別せずに引く（短縮形は小文字にそろえて渡ってくる。SPEC §7.1） */
export async function findContest(db: D1Database, id: string): Promise<ContestRow | null> {
  return db.prepare("SELECT id, title, kind FROM contests WHERE id = ? COLLATE NOCASE").bind(id).first<ContestRow>();
}

export async function problemsOfContest(db: D1Database, userId: number, contestId: string): Promise<ProblemWithCard[]> {
  const { results } = await db
    .prepare(`${PROBLEM_WITH_CARD} WHERE p.contest_id = ?2 ${ORDER_BY_INDEX}`)
    .bind(userId, contestId)
    .all<ProblemWithCard>();
  return results;
}

export async function findProblem(db: D1Database, userId: number, id: string): Promise<ProblemWithCard | null> {
  return db.prepare(`${PROBLEM_WITH_CARD} WHERE p.id = ?2 COLLATE NOCASE`).bind(userId, id).first<ProblemWithCard>();
}

/** 略記に一致する問題 ID がないときだけ、コンテスト内の表示記号で照合する（Ex と _h など）。 */
export async function findProblemByIndex(db: D1Database, userId: number, shorthand: string): Promise<ProblemWithCard | null> {
  const separator = shorthand.lastIndexOf("_");
  if (separator < 1) return null;
  const { results } = await db.prepare(
    `${PROBLEM_WITH_CARD}
     WHERE p.contest_id = (SELECT id FROM contests WHERE id = ?2 COLLATE NOCASE)
       AND p.problem_index = ?3 COLLATE NOCASE LIMIT 2`,
  ).bind(userId, shorthand.slice(0, separator), shorthand.slice(separator + 1)).all<ProblemWithCard>();
  return results.length === 1 ? results[0]! : null;
}

export interface ProblemForCard {
  id: string;
  contestId: string;
  problemIndex: string;
  kind: ContestKind;
  title: string;
  /** 生の値（cards.difficulty のスナップショット用） */
  difficulty: number | null;
}

export async function problemsByIds(db: D1Database, ids: readonly string[]): Promise<Map<string, ProblemForCard>> {
  const { results } = await db
    .prepare(
      `SELECT id, contest_id AS contestId, problem_index AS problemIndex, kind, title, difficulty
       FROM problems WHERE id COLLATE NOCASE IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<ProblemForCard>();
  return new Map(results.map((p) => [problemKey(p.id), p]));
}
