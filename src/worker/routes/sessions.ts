/**
 * 抽選・セッション・申告（SPEC §6、§11.1）
 */

import { Hono, type Context } from "hono";
import { problemKey } from "../../lib/problem-id";
import { apply, draw, isActiveStreak, pickDistinct, planSlots, register } from "../../lib/scheduler";
import { createSessionBody, gradeBody, positionParam } from "../../shared/schema";
import { now } from "../clock";
import { countFresh, freshAt } from "../db/fresh";
import { problemsByIds } from "../db/problems";
import { getProfile } from "../db/profile";
import { createSession, gradeFresh, gradeReview, isClosed, openSession, reviewPool, sessionItems } from "../db/sessions";
import { apiError } from "../errors";
import { cryptoRng } from "../random";
import type { AppEnv } from "../types";
import { validate } from "../validate";
import { SESSION_SIZE } from "./home";

async function currentSession(c: Context<AppEnv>) {
  const userId = c.get("userId");
  const s = await openSession(c.env.DB, userId);
  return s ? { ...s, items: await sessionItems(c.env.DB, userId, s.id) } : null;
}

const isUniqueError = (e: unknown, index: string) => e instanceof Error && e.message.includes("UNIQUE constraint failed") && e.message.includes(index);

export const sessionRoutes = new Hono<AppEnv>()
  .post("/", validate("json", createSessionBody), async (c) => {
    const { kind } = c.req.valid("json");
    const db = c.env.DB;
    const userId = c.get("userId");

    const open = await currentSession(c);
    if (open) {
      return c.json({ error: { code: "session_open", message: "開いているセッションがあります" }, session: open }, 409);
    }

    const t = await now(c.env);
    const { fresh: profile } = await getProfile(db, userId);
    const [pool, freshCount] = await Promise.all([reviewPool(db, userId, kind, t), countFresh(db, userId, profile, kind)]);
    const plan = planSlots(pool.length, freshCount, SESSION_SIZE, profile.freshQuota);
    const picked = draw(
      pool.map((p) => ({ ...p, nextReviewAt: new Date(p.nextReviewAt), graduatedAt: null })),
      t,
      plan.review,
      cryptoRng,
    );
    // 初見は候補が多いので、重複のない OFFSET を選んで1問ずつ取る（SPEC §6.2）
    const offsets = pickDistinct(freshCount, plan.fresh, cryptoRng);
    const fresh = (await Promise.all(offsets.map((o) => freshAt(db, userId, profile, kind, o)))).filter((p) => p !== null);
    if (plan.review + plan.fresh === 0) {
      return c.json({ error: { code: "empty_pool", message: "出せる問題がありません" }, session: null }, 409);
    }

    // OFFSET ごとの読み取りの間に候補が減った場合も、不完全な出題を保存しない。
    const items = [
      ...fresh.map((p) => ({ problemId: p.id, cardId: null })),
      ...picked.map((p) => ({ problemId: p.problemId, cardId: p.id })),
    ];
    const changed = () => apiError(c, 409, "conflict", "出題できる問題が変わりました。もう一度引いてください。");
    if (fresh.length !== plan.fresh || new Set(items.map((i) => problemKey(i.problemId))).size !== items.length) {
      return changed();
    }
    try {
      if (!await createSession(db, userId, kind, t, items)) return changed();
    } catch (e) {
      if (isUniqueError(e, "sessions")) {
        return c.json(
          { error: { code: "session_open", message: "開いているセッションがあります" }, session: await currentSession(c) },
          409,
        );
      }
      throw e;
    }
    return c.json({ session: (await currentSession(c))! }, 201);
  })

  .get("/current", async (c) => c.json({ session: await currentSession(c) }, 200))

  .post("/current/items/:position/grade", validate("param", positionParam), validate("json", gradeBody), async (c) => {
    const { position } = c.req.valid("param");
    const body = c.req.valid("json");
    const db = c.env.DB;
    const userId = c.get("userId");

    // 表示した3問に固定する。閉じたあとでも同じ問題への再送には記録済みの結果を返す。
    const { sessionId } = body;
    const items = await sessionItems(db, userId, sessionId);
    const item = items.find((i) => i.position === position);
    if (!item) return apiError(c, 404, "not_found", "開いているセッションにその問題がありません");
    const sessionClosed = await isClosed(db, userId, sessionId);
    if (item.result) return c.json({ position, result: item.result, sessionClosed }, 200);

    const recorded = async () => {
      const again = (await sessionItems(db, userId, sessionId)).find((i) => i.position === position);
      return again?.result ? c.json({ position, result: again.result, sessionClosed: await isClosed(db, userId, sessionId) }, 200) : null;
    };

    // 項目を読んだ直後に別の申告が最後の1問を確定した場合も、保存済みの結果を返す。
    if (sessionClosed) {
      return (await recorded()) ?? apiError(c, 404, "not_found", "開いているセッションにその問題がありません");
    }

    const t = await now(c.env);
    const at = t.toISOString();
    const note = body.note?.trim() || null;

    // 初見: register() でカードを作る（SPEC §11.1 の 3）
    if (item.cardId === null) {
      const problem = (await problemsByIds(db, [item.problemId])).get(problemKey(item.problemId));
      if (!problem) return apiError(c, 409, "conflict", "問題データが見つかりません");
      const r = register(body.grade, t);
      try {
        await gradeFresh(db, userId, {
          sessionId,
          position,
          card: {
            problemId: problem.id,
            contestId: problem.contestId,
            problemIndex: problem.problemIndex,
            kind: problem.kind,
            title: problem.title,
            difficulty: problem.difficulty,
            streak: r.streak,
            nextReviewAt: r.nextReviewAt?.toISOString() ?? null,
            graduatedAt: r.graduated ? at : null,
            firstGrade: body.grade,
            origin: "fresh",
            createdAt: at,
          },
          attemptedAt: at,
          grade: body.grade,
          note,
          streakAfter: r.streak,
          nextReviewAt: r.nextReviewAt?.toISOString() ?? null,
        });
      } catch (e) {
        // 二重送信なら最初の申告の結果を返す。登録画面では出題中の問題を登録しないので、ほかの理由では起きない
        if (isUniqueError(e, "cards") || isUniqueError(e, "attempts")) {
          const res = await recorded();
          if (res) return res;
          return apiError(c, 409, "conflict", "この問題はすでに登録されています");
        }
        throw e;
      }
      return (await recorded())!;
    }

    if (!isActiveStreak(item.streak)) return apiError(c, 409, "conflict", "このカードはもう卒業しています");
    const r = apply(item.streak, body.grade, t);
    let outcome: { written: boolean };
    try {
      outcome = await gradeReview(db, userId, {
        sessionId,
        cardId: item.cardId,
        attemptedAt: at,
        grade: body.grade,
        note,
        streakBefore: item.streak,
        streakAfter: r.streak,
        nextReviewAt: r.nextReviewAt?.toISOString() ?? null,
        graduatedAt: r.graduated ? at : null,
      });
    } catch (e) {
      if (isUniqueError(e, "attempts")) {
        const res = await recorded();
        if (res) return res;
      }
      throw e;
    }
    if (!outcome.written) {
      return (await recorded()) ?? apiError(c, 409, "conflict", "カードの状態が変わりました。読み込み直してください");
    }
    return (await recorded())!;
  });
