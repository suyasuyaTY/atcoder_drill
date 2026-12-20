/**
 * ホーム（SPEC §6.1、§8.3、§10）
 */

import { Hono } from "hono";
import { CONTEST_KINDS, SESSION_KINDS, type SessionKind } from "../../lib/contest";
import { displayDifficulty } from "../../lib/difficulty";
import { planSlots } from "../../lib/scheduler";
import { dailySolved, grass, grassStart } from "../../lib/stats";
import { homeQuery } from "../../shared/schema";
import { now } from "../clock";
import { countFresh } from "../db/fresh";
import { attemptsSince, cardStats, nextUnlockAt, sessionProgress, unlockedCountsByKind } from "../db/home";
import { getProfile } from "../db/profile";
import { openSession } from "../db/sessions";
import type { AppEnv } from "../types";
import { validate } from "../validate";

/** 1セッションの問題数 */
export const SESSION_SIZE = 3;

type Counts = { review: number; fresh: number };

export const homeRoutes = new Hono<AppEnv>().get("/", validate("query", homeQuery), async (c) => {
  const { kind } = c.req.valid("query");
  const db = c.env.DB;
  const userId = c.get("userId");
  const t = await now(c.env);

  const { fresh: profile } = await getProfile(db, userId);
  const [recent, unlocked, stats, next, session, ...freshCounts] = await Promise.all([
    // 草の範囲（直近53週）は30日グラフの範囲を含む
    attemptsSince(db, userId, grassStart(t)),
    unlockedCountsByKind(db, userId, t),
    cardStats(db, userId, t),
    nextUnlockAt(db, userId, kind, t),
    openSession(db, userId),
    ...CONTEST_KINDS.map((k) => countFresh(db, userId, profile, k)),
  ]);
  const freshOf = Object.fromEntries(CONTEST_KINDS.map((k, i) => [k, freshCounts[i] ?? 0])) as Record<
    (typeof CONTEST_KINDS)[number],
    number
  >;
  const sum = (f: (k: (typeof CONTEST_KINDS)[number]) => number) => CONTEST_KINDS.reduce((s, k) => s + f(k), 0);

  const kinds = Object.fromEntries(
    SESSION_KINDS.map((k): [SessionKind, Counts] => [
      k,
      {
        review: k === "ALL" ? sum((ck) => unlocked[ck] ?? 0) : (unlocked[k] ?? 0),
        fresh: k === "ALL" ? sum((ck) => freshOf[ck]) : freshOf[k],
      },
    ]),
  ) as Record<SessionKind, Counts>;
  const selected = kinds[kind];

  return c.json(
    {
      kind,
      kinds,
      plan: planSlots(selected.review, selected.fresh, SESSION_SIZE, profile.freshQuota),
      freshQuota: profile.freshQuota,
      stats: { ...stats, freshCandidates: kinds.ALL.fresh },
      nextUnlockAt: next,
      openSession: session ? { ...session, ...(await sessionProgress(db, userId, session.id)) } : null,
      daily: dailySolved(
        recent.map((a) => ({
          attemptedAt: a.attemptedAt,
          grade: a.grade,
          difficulty: a.problemDifficulty ?? displayDifficulty(a.cardDifficulty),
        })),
        t,
      ),
      grass: grass(recent, t),
    },
    200,
  );
});
