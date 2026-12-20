import type { StudyArchive } from "../shared/schema";
import { contestKind } from "./contest";
import { problemKey } from "./problem-id";
import { apply, DAY_MS, isActiveStreak } from "./scheduler";

export const EXPORT_INTERVAL_MS = 7 * DAY_MS;
export const RETRY_WINDOW_MS = 10 * 60 * 1000;
export const MAX_EXPORTS = 3;

export function exportWindow(exportedAt: string | null, count: number, now: Date) {
  const start = exportedAt ? Date.parse(exportedAt) : null;
  const age = start === null ? Infinity : now.getTime() - start;
  const retries = age < RETRY_WINDOW_MS ? Math.max(0, MAX_EXPORTS - count) : 0;
  return {
    exportedAt,
    nextExportAt: start === null ? null : new Date(start + EXPORT_INTERVAL_MS).toISOString(),
    retryUntil: retries ? new Date(start! + RETRY_WINDOW_MS).toISOString() : null,
    retries,
    canExport: age >= EXPORT_INTERVAL_MS || retries > 0,
  };
}

type Attempt = StudyArchive["attempts"][number];

/** 形式検証後、ファイル内だけの参照と申告順の整合性を検査する。 */
export function validateArchive(data: StudyArchive): string | null {
  const { cards, sessions, regSessions, attempts } = data;
  if (sessions.filter((s) => !s.closedAt).length > 1 || regSessions.filter((s) => !s.closedAt).length > 1) {
    return "進行中のセッションが複数あります。";
  }
  const problems = new Set(cards.map((card) => problemKey(card.problemId)));
  if (problems.size !== cards.length) return "同じ問題のカードが複数あります。";

  const results = new Map<string, Attempt>();
  const latest = new Map<number, Attempt>();
  for (const a of attempts) {
    const card = cards[a.cardRef - 1];
    const previous = latest.get(a.cardRef);
    if (!card || (a.regSessionRef !== null && !regSessions[a.regSessionRef - 1])) return "申告の参照先がありません。";
    if (!previous) {
      if (a.kind !== card.origin || a.grade !== card.firstGrade || a.attemptedAt !== card.createdAt) {
        return "最初の申告とカードが一致しません。";
      }
    } else if (a.kind !== "manual" && a.kind !== "review") return "初回の申告が重複しています。";
    if ((a.kind !== "register" && a.regSessionRef !== null) ||
        (a.kind === "manual" && a.grade !== "trivial") || (a.kind === "fresh" && a.sessionRef === null)) {
      return "申告の種類と内容が一致しません。";
    }
    if (a.sessionRef !== null) {
      const key = `${a.sessionRef}:${a.cardRef}`;
      if ((a.kind !== "fresh" && a.kind !== "review") || results.has(key) ||
        !sessions[a.sessionRef - 1]?.items.some((item) => item.cardRef === a.cardRef)) {
        return "出題と申告の対応が正しくありません。";
      }
      results.set(key, a);
    }
    if (a.streakBefore !== (previous?.streakAfter ?? 0) || !isActiveStreak(a.streakBefore)) return "申告の順序が正しくありません。";
    const expected = apply(a.streakBefore, a.grade, new Date(a.attemptedAt));
    if (a.streakAfter !== expected.streak || a.nextReviewAt !== (expected.nextReviewAt?.toISOString() ?? null)) {
      return "申告と復習予定が一致しません。";
    }
    latest.set(a.cardRef, a);
  }
  for (const [index, card] of cards.entries()) {
    const last = latest.get(index + 1);
    // /debug の解禁でカード側の予定だけが変わることがある。履歴の予定は保持する。
    if (!last || card.kind !== contestKind(card.contestId) || last.streakAfter !== card.streak ||
        (card.nextReviewAt === null) !== (last.nextReviewAt === null) ||
        card.graduatedAt !== (last.nextReviewAt === null ? last.attemptedAt : null)) {
      return "カードの状態と申告履歴が一致しません。";
    }
  }
  for (const [index, session] of sessions.entries()) {
    const positions = new Set<number>();
    const ids = new Set<string>();
    let pending = false;
    for (const item of session.items) {
      const problem = problemKey(item.problemId);
      if (positions.has(item.position) || ids.has(problem)) return "同じ位置または問題が重複しています。";
      positions.add(item.position);
      ids.add(problem);
      if (item.cardRef === null) {
        // 閉じた出題には、最初の申告を取り消した問題も残る。
        if (!session.closedAt && problems.has(problem)) return "出題中の初見問題にカードがあります。";
        pending = true;
        continue;
      }
      const card = cards[item.cardRef - 1];
      if (!card || problemKey(card.problemId) !== problem) return "出題とカードの対応が正しくありません。";
      const result = results.get(`${index + 1}:${item.cardRef}`);
      if (!result) {
        if (session.closedAt || card.graduatedAt) return "未申告の復習問題の状態が正しくありません。";
        pending = true;
      } else if (!session.closedAt && latest.get(item.cardRef) !== result) return "進行中の申告が最新ではありません。";
    }
    if (!session.closedAt && (!pending || session.items.some((item) => item.position > session.items.length))) {
      return "進行中の出題を再開できません。";
    }
  }
  return null;
}
