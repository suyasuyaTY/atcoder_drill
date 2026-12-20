import { EXPORT_INTERVAL_MS, exportWindow, MAX_EXPORTS, RETRY_WINDOW_MS } from "../../lib/transfer";
import type { StudyArchive } from "../../shared/schema";

// 申告には必ず本人のカードがある。カードがなく出題が開いている場合は未申告の初見だけ。
// 確認時に示す理由と、書き込み時の空判定に同じ条件を使う。
const IMPORT_BLOCKER = `CASE
  WHEN EXISTS (SELECT 1 FROM cards WHERE user_id = ?1) THEN 'cards'
  WHEN EXISTS (SELECT 1 FROM profile WHERE user_id = ?1) THEN 'profile'
  WHEN EXISTS (SELECT 1 FROM sessions WHERE user_id = ?1 AND closed_at IS NOT NULL) THEN 'sessions'
  WHEN EXISTS (SELECT 1 FROM reg_sessions WHERE user_id = ?1) THEN 'registrations'
END`;
type ImportBlocker = "cards" | "profile" | "sessions" | "registrations";
const OPEN_SESSION = "(SELECT id FROM sessions WHERE user_id = ?1 AND closed_at IS NULL)";

export async function transferStatus(db: D1Database, userId: number, at: Date) {
  const row = await db.prepare(
    `SELECT exported_at, export_count, ${IMPORT_BLOCKER} AS blocker, ${OPEN_SESSION} AS pending
       FROM users u LEFT JOIN study_transfers t ON t.user_id = u.id WHERE u.id = ?1`,
  ).bind(userId).first<{ exported_at: string | null; export_count: number | null; blocker: ImportBlocker | null; pending: number | null }>();
  if (!row) throw new Error("利用者が見つかりません");
  const canImport = row.blocker === null;
  return {
    ...exportWindow(row.exported_at, row.export_count ?? 0, at),
    canImport, importBlockedBy: row.blocker, pendingSessionId: canImport ? row.pending : null, now: at.toISOString(),
  };
}

/** 同時リクエストでも枠を超えないよう、判定とカウントを1文で行う。再試行で起点は延ばさない。 */
export async function reserveExport(db: D1Database, userId: number, at: Date) {
  const reset = "exported_at IS NULL OR exported_at <= ?3";
  const result = await db.prepare(
    `INSERT INTO study_transfers (user_id, exported_at, export_count) VALUES (?1, ?2, 1)
     ON CONFLICT(user_id) DO UPDATE SET
       exported_at = CASE WHEN ${reset} THEN ?2 ELSE exported_at END,
       export_count = CASE WHEN ${reset} THEN 1 ELSE export_count + 1 END
     WHERE ${reset} OR (exported_at > ?4 AND export_count < ?5)`,
  ).bind(userId, at.toISOString(), new Date(at.getTime() - EXPORT_INTERVAL_MS).toISOString(),
    new Date(at.getTime() - RETRY_WINDOW_MS).toISOString(), MAX_EXPORTS).run();
  return result.meta.changes === 1;
}

type Session = StudyArchive["sessions"][number];
type StoredCard = StudyArchive["cards"][number] & { id: number };
type StoredSession = Omit<Session, "items"> & { id: number };
type StoredReg = StudyArchive["regSessions"][number] & { id: number };
type StoredItem = Omit<Session["items"][number], "cardRef"> & { cardId: number | null; sessionId: number };
type StoredAttempt = Omit<StudyArchive["attempts"][number], "cardRef" | "sessionRef" | "regSessionRef"> &
  { cardId: number; sessionId: number | null; regSessionId: number | null };

function references<T extends { id: number }>(rows: T[]) {
  const refs = new Map<number, number>();
  const records = rows.map(({ id, ...record }, index) => {
    refs.set(id, index + 1);
    return record;
  });
  const lookup = (id: number) => {
    const ref = refs.get(id);
    if (!ref) throw new Error("学習記録の参照先がありません");
    return ref;
  };
  return { records, lookup };
}

/** 6表を同じ時点で読む。列を明示し、環境固有の ID はファイル内の通し番号に置き換える。 */
export async function readArchive(db: D1Database, userId: number, at: Date): Promise<StudyArchive> {
  const select = (sql: string) => db.prepare(sql).bind(userId);
  const rows = await db.batch([
    select(`SELECT atcoder_user_id AS atcoderUserId, fresh_targets AS targets, min_difficulty AS minDifficulty,
                   max_difficulty AS maxDifficulty, fresh_quota AS freshQuota, updated_at AS updatedAt
              FROM profile WHERE user_id = ?`),
    select(`SELECT id, problem_id AS problemId, contest_id AS contestId, problem_index AS problemIndex, kind,
                   title, difficulty, streak, next_review_at AS nextReviewAt, graduated_at AS graduatedAt,
                   first_grade AS firstGrade, origin, created_at AS createdAt FROM cards WHERE user_id = ? ORDER BY id`),
    select("SELECT id, started_at AS startedAt, closed_at AS closedAt FROM reg_sessions WHERE user_id = ? ORDER BY id"),
    select("SELECT id, kind, drawn_at AS drawnAt, closed_at AS closedAt FROM sessions WHERE user_id = ? ORDER BY id"),
    select(`SELECT session_id AS sessionId, position, problem_id AS problemId, card_id AS cardId
              FROM session_items WHERE user_id = ? ORDER BY session_id, position`),
    select(`SELECT card_id AS cardId, kind, session_id AS sessionId, reg_session_id AS regSessionId,
                   attempted_at AS attemptedAt, grade, streak_before AS streakBefore, streak_after AS streakAfter,
                   next_review_at AS nextReviewAt, note FROM attempts WHERE user_id = ? ORDER BY id`),
  ]);
  const profile = rows[0]!.results[0] as (Omit<NonNullable<StudyArchive["profile"]>, "targets"> & { targets: string }) | undefined;
  const { records: cards, lookup: cardRef } = references(rows[1]!.results as StoredCard[]);
  const { records: regSessions, lookup: regRef } = references(rows[2]!.results as StoredReg[]);
  const { records: drawn, lookup: sessionRef } = references(rows[3]!.results as StoredSession[]);
  const sessions = drawn.map((s): Session => ({ ...s, items: [] }));
  for (const { sessionId, cardId, ...item } of rows[4]!.results as StoredItem[]) {
    sessions[sessionRef(sessionId) - 1]!.items.push({ ...item, cardRef: cardId === null ? null : cardRef(cardId) });
  }
  return {
    format: "atcoder-drill", version: 1, exportedAt: at.toISOString(),
    profile: profile ? { ...profile, targets: JSON.parse(profile.targets) } : null,
    cards, regSessions, sessions,
    attempts: (rows[5]!.results as StoredAttempt[]).map(({ cardId, sessionId, regSessionId, ...attempt }) => ({
      ...attempt, cardRef: cardRef(cardId),
      sessionRef: sessionId === null ? null : sessionRef(sessionId),
      regSessionRef: regSessionId === null ? null : regRef(regSessionId),
    })),
  };
}

// 1つのバインド値が D1 の 2 MB 制限を超えないよう分割する。行の順序はファイルと同じ。
function chunks(rows: readonly unknown[]): string[] {
  if (!rows.length) return [];
  const json = JSON.stringify(rows);
  if (json.length < 600000 || new TextEncoder().encode(json).length < 1900000) return [json];
  const mid = Math.floor(rows.length / 2);
  return [...chunks(rows.slice(0, mid)), ...chunks(rows.slice(mid))];
}

/** 空判定から全表への書き込みまで1回の batch。別の取り込み・登録が先に確定したら何も追加しない。 */
export async function importArchive(db: D1Database, userId: number, data: StudyArchive, discardSessionId: number | null) {
  // IS は両方 NULL（出題なし・同意なし）のときも一致する。
  const statements = [db.prepare(
    `INSERT INTO study_transfers (user_id, importing) SELECT ?1, 1 WHERE (${IMPORT_BLOCKER}) IS NULL AND ${OPEN_SESSION} IS ?2
     ON CONFLICT(user_id) DO UPDATE SET importing = 1`,
  ).bind(userId, discardSessionId)];
  const allowed = "(SELECT importing FROM study_transfers WHERE user_id = ?1) = 1";
  if (discardSessionId !== null) {
    statements.push(db.prepare(
      `DELETE FROM sessions WHERE user_id = ?1 AND id = ?2 AND closed_at IS NULL AND ${allowed}`,
    ).bind(userId, discardSessionId));
  }
  const bulk = (rows: readonly unknown[], sql: string) => {
    for (const json of chunks(rows)) {
      statements.push(db.prepare(`${sql} WHERE ${allowed} ORDER BY j.key`).bind(userId, json));
    }
  };
  if (data.profile) {
    const p = data.profile;
    statements.push(db.prepare(
      `INSERT INTO profile (user_id, atcoder_user_id, fresh_targets, min_difficulty, max_difficulty, fresh_quota, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${allowed}`,
    ).bind(userId, p.atcoderUserId, JSON.stringify(p.targets), p.minDifficulty, p.maxDifficulty, p.freshQuota, p.updatedAt));
  }
  bulk(data.cards, `INSERT INTO cards (user_id, problem_id, contest_id, problem_index, kind, title, difficulty,
    streak, next_review_at, graduated_at, first_grade, origin, created_at)
    SELECT ?1, j.value->>'problemId', j.value->>'contestId', j.value->>'problemIndex', j.value->>'kind',
           j.value->>'title', j.value->>'difficulty', j.value->>'streak', j.value->>'nextReviewAt',
           j.value->>'graduatedAt', j.value->>'firstGrade', j.value->>'origin', j.value->>'createdAt' FROM json_each(?2) j`);
  bulk(data.regSessions, `INSERT INTO reg_sessions (user_id, started_at, closed_at)
    SELECT ?1, j.value->>'startedAt', j.value->>'closedAt' FROM json_each(?2) j`);
  bulk(data.sessions.map(({ kind, drawnAt, closedAt }) => ({ kind, drawnAt, closedAt })),
    `INSERT INTO sessions (user_id, kind, drawn_at, closed_at)
     SELECT ?1, j.value->>'kind', j.value->>'drawnAt', j.value->>'closedAt' FROM json_each(?2) j`);

  // 連番の欠番や他人の ID に依存せず、この利用者に新しく採番された行だけで参照を解決する。
  const refs = `card_refs AS (SELECT id, row_number() OVER (ORDER BY id) AS ref FROM cards WHERE user_id = ?1),
    session_refs AS (SELECT id, row_number() OVER (ORDER BY id) AS ref FROM sessions WHERE user_id = ?1)`;
  bulk(data.sessions.flatMap((s, index) => s.items.map((item) => ({ ...item, sessionRef: index + 1 }))),
    `WITH ${refs}
     INSERT INTO session_items (user_id, session_id, position, problem_id, card_id)
     SELECT ?1, s.id, j.value->>'position', j.value->>'problemId', c.id FROM json_each(?2) j
       LEFT JOIN session_refs s ON s.ref = (j.value->>'sessionRef')
       LEFT JOIN card_refs c ON c.ref = (j.value->>'cardRef')`);
  bulk(data.attempts, `WITH ${refs},
     reg_refs AS (SELECT id, row_number() OVER (ORDER BY id) AS ref FROM reg_sessions WHERE user_id = ?1)
     INSERT INTO attempts (user_id, card_id, kind, session_id, reg_session_id, attempted_at, grade,
                            streak_before, streak_after, next_review_at, note)
     SELECT ?1, c.id, j.value->>'kind', s.id, r.id, j.value->>'attemptedAt', j.value->>'grade',
            j.value->>'streakBefore', j.value->>'streakAfter', j.value->>'nextReviewAt', j.value->>'note'
       FROM json_each(?2) j
       LEFT JOIN card_refs c ON c.ref = (j.value->>'cardRef')
       LEFT JOIN session_refs s ON s.ref = (j.value->>'sessionRef')
       LEFT JOIN reg_refs r ON r.ref = (j.value->>'regSessionRef')`);
  statements.push(db.prepare("UPDATE study_transfers SET importing = 0 WHERE user_id = ? AND importing = 1").bind(userId));
  const [claim] = await db.batch(statements);
  return claim?.meta.changes === 1;
}
