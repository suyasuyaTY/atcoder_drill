/**
 * カード詳細、卒業させる、カード削除（SPEC §8.2）
 */

import { Hono } from "hono";
import { displayDifficulty } from "../../lib/difficulty";
import { cardStatus } from "../../lib/eligibility";
import { apply, isActiveStreak } from "../../lib/scheduler";
import { cardIdParam, emptyBody } from "../../shared/schema";
import { now } from "../clock";
import { cardExists, cardAttempts, cardDetail, deleteCard, graduateCard } from "../db/cards";
import { getProfile } from "../db/profile";
import { apiError } from "../errors";
import type { AppEnv } from "../types";
import { validate } from "../validate";

export const cardRoutes = new Hono<AppEnv>()
  .get("/:cardId", validate("param", cardIdParam), async (c) => {
    const { cardId } = c.req.valid("param");
    const db = c.env.DB;
    const userId = c.get("userId");
    const card = await cardDetail(db, userId, cardId);
    if (!card) return apiError(c, 404, "not_found", "カードが見つかりません");

    const [attempts, profile, t] = await Promise.all([cardAttempts(db, userId, cardId), getProfile(db, userId), now(c.env)]);
    const difficulty = card.problemDifficulty ?? displayDifficulty(card.cardDifficulty);
    const status = cardStatus(
      { id: card.problemId, contestId: card.contestId, kind: card.kind, indexNorm: card.indexNorm, difficulty },
      card,
      profile.fresh,
      t,
    );
    return c.json(
      {
        card: {
          id: card.id,
          problemId: card.problemId,
          contestId: card.contestId,
          problemIndex: card.problemIndex,
          kind: card.kind,
          title: card.title,
          difficulty,
          streak: card.streak,
          nextReviewAt: card.nextReviewAt,
          graduatedAt: card.graduatedAt,
          origin: card.origin,
          createdAt: card.createdAt,
          inSession: card.inSession === 1,
          status,
        },
        attempts,
      },
      200,
    );
  })

  .post("/:cardId/graduate", validate("param", cardIdParam), validate("json", emptyBody), async (c) => {
    const { cardId } = c.req.valid("param");
    const db = c.env.DB;
    const userId = c.get("userId");
    const card = await cardDetail(db, userId, cardId);
    if (!card) return apiError(c, 404, "not_found", "カードが見つかりません");
    if (!isActiveStreak(card.streak)) return apiError(c, 409, "graduated", "このカードはもう卒業しています");
    if (card.inSession === 1) {
      return apiError(c, 409, "in_session", "出題中のため、カード詳細からは卒業できません。");
    }
    const t = await now(c.env);
    const r = apply(card.streak, "trivial", t);
    const written = await graduateCard(db, userId, {
      cardId,
      attemptedAt: t.toISOString(),
      streakBefore: card.streak,
      streakAfter: r.streak,
    });
    if (!written) return apiError(c, 409, "conflict", "カードの状態が変わりました。読み込み直してください");
    return c.json({ ok: true as const }, 200);
  })

  .delete("/:cardId", validate("param", cardIdParam), validate("json", emptyBody), async (c) => {
    const { cardId } = c.req.valid("param");
    const userId = c.get("userId");
    if (await deleteCard(c.env.DB, userId, cardId)) return c.json({ ok: true as const }, 200);
    const exists = await cardExists(c.env.DB, userId, cardId);
    return exists
      ? apiError(c, 409, "in_session", "出題中のカードは削除できません。今回の問題をすべて申告してください。")
      : apiError(c, 404, "not_found", "カードが見つかりません");
  });
