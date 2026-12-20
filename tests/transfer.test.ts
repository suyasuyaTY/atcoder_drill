import { expect, it } from "vitest";
import { exportWindow, validateArchive } from "../src/lib/transfer";
import { studyArchive, type StudyArchive } from "../src/shared/schema";

const date = "2026-01-01T00:00:00.000Z";
const next = "2026-01-31T00:00:00.000Z";

function sample(): StudyArchive {
  return {
    format: "atcoder-drill", version: 1, exportedAt: date, profile: null,
    cards: [{
      problemId: "abc100_f", contestId: "abc100", kind: "ABC", problemIndex: "F", title: "F", difficulty: null,
      origin: "register", firstGrade: "hard", createdAt: date, streak: 0, nextReviewAt: next, graduatedAt: null,
    }],
    regSessions: [{ startedAt: date, closedAt: null }],
    attempts: [{
      cardRef: 1, kind: "register", sessionRef: null, regSessionRef: 1, attemptedAt: date, grade: "hard",
      streakBefore: 0, streakAfter: 0, nextReviewAt: next, note: "メモ",
    }],
    sessions: [{ kind: "ABC", drawnAt: next, closedAt: null, items: [
      { position: 1, cardRef: null, problemId: "abc101_f" },
      { position: 2, cardRef: 1, problemId: "abc100_f" },
    ] }],
  };
}

it("再試行は10分未満で最大2回。168時間ちょうどで新しい枠になる", () => {
  const at = (ms: number, count = 1) => exportWindow(date, count, new Date(Date.parse(date) + ms));
  expect(exportWindow(null, 0, new Date(date)).canExport).toBe(true);
  expect(at(599999)).toMatchObject({ canExport: true, retries: 2, nextExportAt: "2026-01-08T00:00:00.000Z" });
  expect(at(1, 2).retries).toBe(1);
  expect(at(2, 3).canExport).toBe(false);
  expect(at(600000).canExport).toBe(false);
  expect(at(604799999).canExport).toBe(false);
  expect(at(604800000, 3)).toMatchObject({ canExport: true, retries: 0 });
});

it("移行ファイルのバージョン・日時・項目を厳密に検証する", () => {
  const file = sample();
  expect(studyArchive.safeParse(file).success).toBe(true);
  expect(validateArchive(file)).toBeNull();
  for (const extra of [{ version: 2 }, { userId: 1 }, { exportedAt: "x" }, { auth: {} },
    { cards: [{ ...file.cards[0], userId: 1 }] }, { attempts: [{ ...file.attempts[0], note: "あ".repeat(1001) }] }]) {
    expect(studyArchive.safeParse({ ...file, ...extra }).success).toBe(false);
  }
});

it("形式外の項目が大量にある場合もエラーを蓄積しない", () => {
  const result = studyArchive.safeParse({ ...sample(), cards: Array(1000).fill({}) });
  expect(result.success).toBe(false);
  expect(result.error?.issues).toHaveLength(1);
});

it("重複、参照の欠落、申告とカードの食い違い、継続不能な出題を拒否する", () => {
  const invalid: ((file: StudyArchive) => void)[] = [
    (a) => a.cards.push({ ...a.cards[0]!, problemId: "ABC100_F" }),
    (a) => { a.cards[0]!.streak = 1; },
    (a) => { a.cards[0]!.nextReviewAt = null; },
    (a) => { a.attempts[0]!.cardRef = 9; },
    (a) => { a.attempts[0]!.regSessionRef = 3; },
    (a) => { a.attempts[0]!.grade = "failed"; },
    (a) => { a.attempts[0]!.sessionRef = 1; },
    (a) => { a.attempts[0]!.streakAfter = 1; },
    (a) => { a.attempts = []; },
    (a) => { a.sessions[0]!.items[0]!.position = 2; },
    (a) => { a.sessions[0]!.items[1]!.problemId = "abc999_f"; },
    (a) => { a.sessions[0]!.items[1]!.cardRef = null; },
    (a) => { a.sessions[0]!.items = []; },
    (a) => a.sessions.push(a.sessions[0]!),
    (a) => a.regSessions.push(a.regSessions[0]!),
  ];
  for (const change of invalid) {
    const file = sample();
    change(file);
    expect(validateArchive(file)).toBeTruthy();
  }
});

it("問題の正式表記と手入力の表記が大小だけ異なる場合は同じカードを参照できる", () => {
  const file = sample();
  file.cards[0]!.problemId = "ABC100_F";
  expect(validateArchive(file)).toBeNull();
});
