import { describe, expect, it } from "vitest";
import {
  cardIdParam,
  contestsQuery,
  createSessionBody,
  debugClockBody,
  debugUnlockBody,
  gradeBody,
  homeQuery,
  googleBody,
  joinBody,
  emptyBody,
  positionParam,
  profileBody,
  regradeBody,
  registerBody,
  tableQuery,
} from "../src/shared/schema";

describe("認証の入力", () => {
  it("Google の credential と任意の招待だけを受け付ける", () => {
    expect(googleBody.parse({ credential: "abc" })).toEqual({ credential: "abc" });
    for (const body of [{}, { token: "abc" }, { credential: "" }, { credential: "x".repeat(8193) },
      { credential: 1 }, { credential: "abc", userId: 1 }, { credential: "abc", sub: "other" }]) {
      expect(googleBody.safeParse(body).success).toBe(false);
    }
  });

  it("招待と確認の形式を区別し、確定時に本人や招待を指定できない", () => {
    const invitationToken = "a".repeat(43);
    const confirmationId = "B_1-".repeat(4);
    expect(googleBody.safeParse({ credential: "x", invitationToken }).success).toBe(true);
    expect(joinBody.safeParse({ confirmationId }).success).toBe(true);
    for (const bad of ["", "a".repeat(44), "a".repeat(42), "!".repeat(43), confirmationId, null]) {
      expect(googleBody.safeParse({ credential: "x", invitationToken: bad }).success).toBe(false);
    }
    for (const body of [{}, { confirmationId: invitationToken }, { confirmationId: "/".repeat(16) },
      { confirmationId, sub: "x" }, { confirmationId, invitationToken }, { confirmationId, userId: 1 }]) {
      expect(joinBody.safeParse(body).success).toBe(false);
    }
  });

  it("引数なしの変更操作は空の JSON オブジェクトだけ", () => {
    expect(emptyBody.parse({})).toEqual({});
    for (const body of [null, [], { userId: 1 }]) expect(emptyBody.safeParse(body).success).toBe(false);
  });
});

describe("registerBody", () => {
  const item = { problemId: "abc306_d", grade: "easy" };

  it("最小の形と、任意の項目", () => {
    expect(registerBody.parse({ items: [item] })).toEqual({ items: [item] });
    const full = { ...item, note: "メモ", title: "新しい問題", contestId: "abc999" };
    expect(registerBody.parse({ items: [full] })).toEqual({ items: [full] });
  });

  it("空・多すぎる・重複は拒否", () => {
    expect(registerBody.safeParse({ items: [] }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => ({ problemId: `x_${i}`, grade: "hard" }));
    expect(registerBody.safeParse({ items: many }).success).toBe(false);
    expect(registerBody.safeParse({ items: [item, { ...item, grade: "failed" }] }).success).toBe(false);
    expect(registerBody.safeParse({ items: [item, { ...item, problemId: "ABC306_D" }] }).success).toBe(false);
  });

  it("不正な grade・ID・時間・メモ", () => {
    const bad = (patch: object) => registerBody.safeParse({ items: [{ ...item, ...patch }] }).success;
    expect(bad({ grade: "perfect" })).toBe(false);
    expect(bad({ problemId: "abc 306" })).toBe(false);
    expect(bad({ problemId: "../x" })).toBe(false);
    // かかった時間は記録しない（SPEC §15）
    expect(bad({ elapsedSec: 600 })).toBe(false);
    expect(bad({ note: "x".repeat(1001) })).toBe(false);
    expect(bad({ extra: 1 })).toBe(false);
  });

  it("手入力のタイトルは、コンテストと組で渡す", () => {
    const bad = (patch: object) => registerBody.safeParse({ items: [{ ...item, ...patch }] }).success;
    expect(bad({ title: "新しい問題" })).toBe(false);
    expect(bad({ contestId: "abc999" })).toBe(false);
    expect(bad({ title: "   ", contestId: "abc999" })).toBe(false);
  });
});

describe("tableQuery", () => {
  it("既定は ABC の1ページ目", () => {
    expect(tableQuery.parse({})).toEqual({ kind: "ABC", page: 1 });
    expect(tableQuery.parse({ kind: "OTHER", page: "3" })).toEqual({ kind: "OTHER", page: 3 });
  });

  it("ALL や不正なページは拒否", () => {
    expect(tableQuery.safeParse({ kind: "ALL" }).success).toBe(false);
    expect(tableQuery.safeParse({ page: "0" }).success).toBe(false);
    expect(tableQuery.safeParse({ page: "1.5" }).success).toBe(false);
  });
});

describe("cardIdParam", () => {
  it("正の整数だけ", () => {
    expect(cardIdParam.parse({ cardId: "12" })).toEqual({ cardId: 12 });
    expect(cardIdParam.safeParse({ cardId: "0" }).success).toBe(false);
    expect(cardIdParam.safeParse({ cardId: "abc" }).success).toBe(false);
  });
});

describe("homeQuery / createSessionBody", () => {
  it("種類は ALL を含む。ホームの既定は ALL", () => {
    expect(homeQuery.parse({})).toEqual({ kind: "ALL" });
    expect(homeQuery.parse({ kind: "ARC" })).toEqual({ kind: "ARC" });
    expect(homeQuery.safeParse({ kind: "abc" }).success).toBe(false);
    expect(createSessionBody.parse({ kind: "ALL" })).toEqual({ kind: "ALL" });
    expect(createSessionBody.safeParse({}).success).toBe(false);
  });
});

describe("gradeBody / positionParam", () => {
  it("申告", () => {
    expect(gradeBody.parse({ sessionId: 7, grade: "hard" })).toEqual({ sessionId: 7, grade: "hard" });
    expect(gradeBody.parse({ sessionId: 7, grade: "easy", note: "x" })).toEqual({ sessionId: 7, grade: "easy", note: "x" });
    expect(gradeBody.parse({ sessionId: 7, grade: "trivial" })).toEqual({ sessionId: 7, grade: "trivial" });
    expect(gradeBody.safeParse({ sessionId: 7, grade: "easy", elapsedSec: 300 }).success).toBe(false);
    expect(gradeBody.safeParse({ sessionId: 7, grade: "ok" }).success).toBe(false);
    expect(gradeBody.safeParse({ sessionId: 7, grade: "easy", streak: 1 }).success).toBe(false);
  });

  it("申告先のセッションIDは正の整数で必須。利用者は指定できない", () => {
    expect(gradeBody.safeParse({ grade: "hard" }).success).toBe(false);
    for (const sessionId of [0, -1, 1.1, "1", Number.MAX_SAFE_INTEGER + 1]) {
      expect(gradeBody.safeParse({ sessionId, grade: "hard" }).success).toBe(false);
    }
    expect(gradeBody.safeParse({ sessionId: 7, grade: "hard", userId: 2 }).success).toBe(false);
  });

  it("位置は 1〜3", () => {
    expect(positionParam.parse({ position: "1" })).toEqual({ position: 1 });
    expect(positionParam.parse({ position: "3" })).toEqual({ position: 3 });
    expect(positionParam.safeParse({ position: "0" }).success).toBe(false);
    expect(positionParam.safeParse({ position: "4" }).success).toBe(false);
  });
});

describe("デバッグツール", () => {
  it("時計は ±3650日の整数（0 は意味がないので拒否）", () => {
    expect(debugClockBody.parse({ addDays: -7 })).toEqual({ addDays: -7 });
    expect(debugClockBody.safeParse({ addDays: 0 }).success).toBe(false);
    expect(debugClockBody.safeParse({ addDays: 1.5 }).success).toBe(false);
    expect(debugClockBody.safeParse({ addDays: 3651 }).success).toBe(false);
  });

  it("解禁するカードは ID か問題 ID", () => {
    expect(debugUnlockBody.parse({ target: " abc306_d " })).toEqual({ target: "abc306_d" });
    expect(debugUnlockBody.safeParse({ target: "" }).success).toBe(false);
  });
});

describe("profileBody", () => {
  const base = {
    atcoderUserId: "suyasuyaty",
    targets: { ABC: ["F", "G"], ARC: [], AGC: ["A"], OTHER: ["typical90", "APG4b"] },
    minDifficulty: 800,
    maxDifficulty: 2000,
    freshQuota: 2,
  };

  it("受け付ける", () => {
    expect(profileBody.parse(base)).toEqual(base);
    expect(profileBody.parse({ ...base, atcoderUserId: null, minDifficulty: null, maxDifficulty: null, freshQuota: 0 })).toMatchObject({
      atcoderUserId: null,
    });
  });

  it("選べない記号・重複・種類の欠けは拒否", () => {
    const bad = (targets: object) => profileBody.safeParse({ ...base, targets }).success;
    expect(bad({ ...base.targets, ABC: ["I"] })).toBe(false);
    expect(bad({ ...base.targets, ARC: ["G"] })).toBe(false);
    expect(bad({ ...base.targets, ABC: ["F", "F"] })).toBe(false);
    expect(bad({ ABC: [], ARC: [], AGC: [] })).toBe(false);
    expect(bad({ ...base.targets, OTHER: ["../x"] })).toBe(false);
  });

  it("difficulty は 0〜5000 の整数で、下限 < 上限", () => {
    const bad = (patch: object) => profileBody.safeParse({ ...base, ...patch }).success;
    expect(bad({ minDifficulty: -1 })).toBe(false);
    expect(bad({ maxDifficulty: 5001 })).toBe(false);
    expect(bad({ minDifficulty: 1.5 })).toBe(false);
    expect(bad({ minDifficulty: 2000, maxDifficulty: 2000 })).toBe(false);
    expect(bad({ minDifficulty: 2400, maxDifficulty: 2000 })).toBe(false);
  });

  it("初見の枠は 0〜3、AtCoder ID は英数字と _ の 3〜16 文字", () => {
    const bad = (patch: object) => profileBody.safeParse({ ...base, ...patch }).success;
    expect(bad({ freshQuota: 4 })).toBe(false);
    expect(bad({ atcoderUserId: "ab" })).toBe(false);
    expect(bad({ atcoderUserId: "has space" })).toBe(false);
  });
});

describe("contestsQuery", () => {
  it("検索語は 1〜50 文字", () => {
    expect(contestsQuery.parse({ q: "typical" })).toEqual({ q: "typical" });
    expect(contestsQuery.safeParse({ q: "" }).success).toBe(false);
    expect(contestsQuery.safeParse({ q: "x".repeat(51) }).success).toBe(false);
  });
});

describe("regradeBody", () => {
  it("grade だけを受け付ける", () => {
    expect(regradeBody.parse({ grade: "trivial" })).toEqual({ grade: "trivial" });
    expect(regradeBody.safeParse({ grade: "ok" }).success).toBe(false);
    expect(regradeBody.safeParse({ grade: "easy", note: "x" }).success).toBe(false);
    expect(regradeBody.safeParse({}).success).toBe(false);
  });
});
