/**
 * 登録（SPEC §7、§11.2）
 */

import { Hono, type Context } from "hono";
import { contestKind, normalizeIndex } from "../../lib/contest";
import { isFreshTarget } from "../../lib/eligibility";
import { guessProblemIndex, parseProblemInput, problemKey } from "../../lib/problem-id";
import { register } from "../../lib/scheduler";
import { emptyBody, cardIdParam, lookupQuery, regradeBody, registerBody } from "../../shared/schema";
import { now } from "../clock";
import { cardExists, cardsByProblemIds, insertCard, type NewCard } from "../db/cards";
import {
  findContest,
  findProblem,
  findProblemByIndex,
  problemIdsInOpenSession,
  problemsByIds,
  problemsOfContest,
  type ProblemWithCard,
} from "../db/problems";
import { getProfile, type Profile } from "../db/profile";
import { initialAttempt, recentCards, regradeInitial, undoInitial } from "../db/recent";
import { closeStale, insertRegisterAttempt, openIfNone, type RegisterAttempt } from "../db/reg-sessions";
import { apiError } from "../errors";
import type { AppEnv } from "../types";
import { validate } from "../validate";

/** 未同期の問題を手入力で登録するときに、画面に渡す既定値 */
type Manual = { problemId: string; contestId: string; problemIndex: string };

/** 画面に渡す問題。初見の対象か（SPEC §7.2）と、出題中か（出題中は登録できない）を付ける */
const view = (p: ProblemWithCard, profile: Profile) => ({
  id: p.id,
  contestId: p.contestId,
  problemIndex: p.problemIndex,
  title: p.title,
  difficulty: p.difficulty,
  cardId: p.cardId,
  freshTarget: isFreshTarget(p, profile.fresh, { hasCard: p.cardId !== null }),
  inSession: p.inSession === 1,
});

export const registerRoutes = new Hono<AppEnv>()
  .get("/lookup", validate("query", lookupQuery), async (c) => {
    const parsed = parseProblemInput(c.req.valid("query").q);
    if (!parsed) {
      return apiError(c, 400, "invalid_url", "「ABC216 F」「ABC216」などの形式か、AtCoder の問題・コンテストの URL を入力してください。");
    }
    const db = c.env.DB;
    const userId = c.get("userId");
    const profile = await getProfile(db, userId);

    if (parsed.type === "contest") {
      const contest = await findContest(db, parsed.contestId);
      const problems = contest ? await problemsOfContest(db, userId, contest.id) : [];
      return c.json(
        { target: "contest" as const, contest, problems: problems.map((p) => view(p, profile)), manual: null as Manual | null },
        200,
      );
    }

    let problem = await findProblem(db, userId, parsed.problemId);
    if (!problem && parsed.contestId === null) {
      problem = await findProblemByIndex(db, userId, parsed.problemId);
    }
    if (problem) {
      return c.json(
        {
          target: "problem" as const,
          contest: await findContest(db, problem.contestId),
          problems: [view(problem, profile)],
          manual: null,
        },
        200,
      );
    }

    // 問題データが未同期。以前に手入力で登録していればそのカードを出す
    const [card] = await cardsByProblemIds(db, userId, [parsed.problemId]);
    if (card) {
      const fromCard: ProblemWithCard = {
        ...card,
        id: card.problemId,
        kind: contestKind(card.contestId),
        indexNorm: normalizeIndex(card.problemIndex),
        difficulty: null,
        cardId: card.id,
        inSession: 0,
      };
      return c.json({ target: "problem" as const, contest: null, problems: [view(fromCard, profile)], manual: null }, 200);
    }
    const manual: Manual | null = parsed.contestId
      ? { problemId: parsed.problemId, contestId: parsed.contestId, problemIndex: guessProblemIndex(parsed.problemId) }
      : null;
    return c.json({ target: "problem" as const, contest: null, problems: [] as ReturnType<typeof view>[], manual }, 200);
  })

  .post("/", validate("json", registerBody), async (c) => {
    const { items } = c.req.valid("json");
    const db = c.env.DB;
    const userId = c.get("userId");
    const t = await now(c.env);
    const at = t.toISOString();

    const ids = items.map((i) => i.problemId);
    const [problems, existing, inSessionIds] = await Promise.all([
      problemsByIds(db, ids),
      cardsByProblemIds(db, userId, ids),
      problemIdsInOpenSession(db, userId),
    ]);
    const existingIds = new Set(existing.map((e) => problemKey(e.problemId)));
    const skipped = items.filter((i) => existingIds.has(problemKey(i.problemId))).map((i) => i.problemId);
    // 初見で出題中の問題は、セッションで申告するとカードができるので、ここでは登録しない
    const inSession = items
      .filter((i) => !existingIds.has(problemKey(i.problemId)) && inSessionIds.has(problemKey(i.problemId)))
      .map((i) => i.problemId);
    const todo = items.filter(
      (i) => !existingIds.has(problemKey(i.problemId)) && !inSessionIds.has(problemKey(i.problemId)),
    );

    const unknown = todo.filter((i) => !problems.has(problemKey(i.problemId)) && i.title === undefined).map((i) => i.problemId);
    if (unknown.length > 0) {
      return apiError(c, 400, "unknown_problem", `問題データにない問題です: ${unknown.join(", ")}`);
    }
    if (todo.length === 0) return c.json({ registered: [] as Registered[], skipped, inSession }, 200);

    const statements: D1PreparedStatement[] = [closeStale(db, userId, t), openIfNone(db, userId, t)];
    for (const item of todo) {
      const r = register(item.grade, t);
      const p = problems.get(problemKey(item.problemId));
      const contestId = p?.contestId ?? item.contestId!;
      const card: NewCard = {
        problemId: p?.id ?? item.problemId,
        contestId,
        problemIndex: p?.problemIndex ?? guessProblemIndex(item.problemId),
        kind: p?.kind ?? contestKind(contestId),
        title: p?.title ?? item.title!,
        difficulty: p?.difficulty ?? null,
        streak: r.streak,
        nextReviewAt: r.nextReviewAt?.toISOString() ?? null,
        graduatedAt: r.graduated ? at : null,
        firstGrade: item.grade,
        origin: "register",
        createdAt: at,
      };
      const attempt: RegisterAttempt = {
        problemId: card.problemId,
        attemptedAt: at,
        grade: item.grade,
        streakAfter: r.streak,
        nextReviewAt: card.nextReviewAt,
        note: item.note?.trim() || null,
      };
      statements.push(insertCard(db, userId, card), insertRegisterAttempt(db, userId, attempt));
    }

    try {
      await db.batch(statements);
    } catch (e) {
      if (e instanceof Error && e.message.includes("drill_problem_in_session")) {
        return apiError(c, 409, "conflict", "別の画面で出題された問題があります。登録する問題を選び直してください。");
      }
      // 同じ問題の登録が同時に届いた（二重送信など）。どれも書き込まれていない
      if (e instanceof Error && e.message.includes("UNIQUE constraint failed: cards.user_id, cards.problem_id")) {
        return apiError(c, 409, "conflict", "ほかの登録と重なりました。読み込み直してください");
      }
      throw e;
    }

    const created = await cardsByProblemIds(
      db,
      userId,
      todo.map((i) => i.problemId),
    );
    const registered: Registered[] = created.map((card) => ({ cardId: card.id, problemId: card.problemId }));
    return c.json({ registered, skipped, inSession }, 200);
  })

  .get("/recent", async (c) => c.json({ items: await recentCards(c.env.DB, c.get("userId")) }, 200))

  .put("/items/:cardId", validate("param", cardIdParam), validate("json", regradeBody), async (c) => {
    const { cardId } = c.req.valid("param");
    const { grade } = c.req.valid("json");
    const db = c.env.DB;
    const userId = c.get("userId");
    const initial = await initialAttempt(db, userId, cardId);
    if (!initial) return apiError(c, 404, "not_found", "カードが見つかりません");
    if (initial.editable !== 1) return cannotEdit(c);
    if (initial.grade === grade) return c.json({ ok: true as const }, 200);
    // 直した申告で、最初の申告の時刻から計算し直す
    const r = register(grade, new Date(initial.attemptedAt));
    const written = await regradeInitial(db, userId, {
      cardId,
      from: initial.grade,
      to: grade,
      streak: r.streak,
      nextReviewAt: r.nextReviewAt?.toISOString() ?? null,
      graduatedAt: r.graduated ? initial.attemptedAt : null,
    });
    if (!written) return apiError(c, 409, "conflict", "カードの状態が変わりました。読み込み直してください");
    return c.json({ ok: true as const }, 200);
  })

  .delete("/items/:cardId", validate("param", cardIdParam), validate("json", emptyBody), async (c) => {
    const { cardId } = c.req.valid("param");
    const userId = c.get("userId");
    if (await undoInitial(c.env.DB, userId, cardId)) return c.json({ ok: true as const }, 200);
    const exists = await cardExists(c.env.DB, userId, cardId);
    return exists ? cannotEdit(c) : apiError(c, 404, "not_found", "カードが見つかりません");
  });

const cannotEdit = (c: Context<AppEnv>) =>
  apiError(c, 409, "cannot_edit", "復習済み・出題中の問題は変更できません。");

type Registered = { cardId: number; problemId: string };
