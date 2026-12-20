/** 管理コマンド専用。招待の発行・一覧・取消は公開 API に置かない。 */
import { randomToken, tokenHash } from "../src/worker/auth";

export async function createInvitation(db: D1Database, at: Date) {
  const token = randomToken();
  const expiresAt = new Date(at.getTime() + 7 * 86400000).toISOString();
  const result = await db.prepare(
    "INSERT INTO invitations (token_hash, created_at, expires_at) VALUES (?, ?, ?)",
  ).bind(await tokenHash(token), at.toISOString(), expiresAt).run();
  return { id: result.meta.last_row_id, token, expiresAt };
}

export async function listInvitations(db: D1Database, at: Date) {
  const { results } = await db.prepare(
    `SELECT i.id, i.created_at AS createdAt, i.expires_at AS expiresAt,
            CASE WHEN g.user_id IS NOT NULL THEN '使用済み'
                 WHEN i.revoked_at IS NOT NULL THEN '取消済み'
                 WHEN i.expires_at <= ? THEN '期限切れ'
                 ELSE '未使用' END AS status
       FROM invitations i LEFT JOIN google_accounts g ON g.invitation_id = i.id
      ORDER BY i.id DESC`,
  ).bind(at.toISOString()).all<{ id: number; createdAt: string; expiresAt: string; status: string }>();
  return results;
}

export async function revokeInvitation(db: D1Database, id: number, at: Date) {
  const result = await db.prepare(
    `UPDATE invitations SET revoked_at = ?1
      WHERE id = ?2 AND revoked_at IS NULL AND expires_at > ?1
        AND NOT EXISTS (SELECT 1 FROM google_accounts WHERE invitation_id = ?2)`,
  ).bind(at.toISOString(), id).run();
  return result.meta.changes === 1;
}
