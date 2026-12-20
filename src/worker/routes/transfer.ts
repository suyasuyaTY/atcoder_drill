import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { validateArchive } from "../../lib/transfer";
import { emptyBody, importHeaders, studyArchive, type StudyArchive } from "../../shared/schema";
import { MAX_TRANSFER_BYTES } from "../../shared/transfer";
import { now } from "../clock";
import { problemsByIds } from "../db/problems";
import { otherContestsByIds } from "../db/profile";
import { importArchive, readArchive, reserveExport, transferStatus } from "../db/transfer";
import { apiError } from "../errors";
import type { AppEnv } from "../types";
import { validate } from "../validate";

const changed = (c: Context<AppEnv>) =>
  apiError(c, 409, "destination_changed", "取り込み先の出題や記録を確認し、ファイルを選び直してください。");
const tooLarge = (c: Context<AppEnv>) => apiError(c, 413, "too_large", "学習データの上限は8 MiBです。");
const limit = bodyLimit({ maxSize: MAX_TRANSFER_BYTES, onError: tooLarge });
const archive = zValidator("json", studyArchive, (result, c) => {
  if (!result.success) return apiError(c, 400, "invalid_archive", "復習ドリルの移行ファイル（バージョン1）を選んでください。");
});

async function checkImport(c: Context<AppEnv>, data: StudyArchive) {
  const invalid = validateArchive(data);
  if (invalid) return apiError(c, 400, "invalid_archive", invalid);
  const db = c.env.DB;
  const status = await transferStatus(db, c.get("userId"), await now(c.env, "auth"));
  if (!status.canImport) {
    return apiError(c, 409, "not_empty", "学習記録または保存済みのプロフィールがあるため、取り込めません。");
  }
  if (status.pendingSessionId !== null && !data.profile && !data.cards.length && !data.sessions.length) {
    const reason = data.regSessions.length ? "登録履歴しかないファイルです。" : "ファイルに取り込める記録がありません。";
    return apiError(c, 400, "invalid_archive", reason + "現在の出題は取り消せません。");
  }
  const open = data.sessions.find((s) => !s.closedAt);
  const fresh = open?.items.filter((i) => i.cardRef === null).map((i) => i.problemId) ?? [];
  const other = data.profile?.targets.OTHER ?? [];
  if ((fresh.length && (await problemsByIds(db, fresh)).size !== fresh.length) ||
      (other.length && (await otherContestsByIds(db, other)).length !== other.length)) {
    return apiError(c, 409, "missing_problems", "未同期の問題やコンテストがあります。移行先の問題データを同期してからお試しください。");
  }
  return { pendingSessionId: status.pendingSessionId };
}

export const transferRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await transferStatus(c.env.DB, c.get("userId"), await now(c.env, "auth")), 200))
  .post("/export", validate("json", emptyBody), async (c) => {
    // 学習用のデバッグ時計を動かしても、書き出しの間隔は変わらない。
    const at = await now(c.env, "auth");
    const userId = c.get("userId");
    if (!await reserveExport(c.env.DB, userId, at)) {
      return apiError(c, 429, "export_limit", "書き出しの上限に達しました。次回の書き出し日時をご確認ください。");
    }
    const data = await readArchive(c.env.DB, userId, at);
    const json = JSON.stringify(data);
    if (new TextEncoder().encode(json).length > MAX_TRANSFER_BYTES) return tooLarge(c);
    return c.body(json, 200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="atcoder-drill.json"',
      "X-Content-Type-Options": "nosniff",
    });
  })
  .post("/preview", limit, archive, async (c) => {
    const data = c.req.valid("json");
    const destination = await checkImport(c, data);
    if (destination instanceof Response) return destination;
    return c.json({
      exportedAt: data.exportedAt, cards: data.cards.length, attempts: data.attempts.length,
      sessions: data.sessions.length, regSessions: data.regSessions.length, hasProfile: data.profile !== null,
      inProgress: data.sessions.some((s) => s.closedAt === null),
      pendingSessionId: destination.pendingSessionId,
    }, 200);
  })
  .post("/import", limit, validate("header", importHeaders), archive, async (c) => {
    const data = c.req.valid("json");
    const destination = await checkImport(c, data);
    if (destination instanceof Response) return destination;
    const discardId = c.req.valid("header")["x-drill-discard-session"] ?? null;
    if (discardId !== destination.pendingSessionId) return changed(c);
    if (!await importArchive(c.env.DB, c.get("userId"), data, discardId)) return changed(c);
    return c.json({ ok: true }, 201);
  });
