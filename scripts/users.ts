/** 設置者用。Google の sub、メール、AtCoder ID は一覧にも操作の指定にも使わない。 */
interface ManagedUser {
  id: number;
  invitationId: number | null;
  linkedAt: string;
  disabledAt: string | null;
  loginCount: number;
}

export async function listUsers(db: D1Database, at: Date) {
  const { results } = await db.prepare(
    `SELECT g.user_id AS id, g.invitation_id AS invitationId, g.linked_at AS linkedAt,
            g.disabled_at AS disabledAt, count(s.user_id) AS loginCount
       FROM google_accounts g LEFT JOIN auth_sessions s
         ON s.user_id = g.user_id AND g.disabled_at IS NULL AND s.expires_at > ?
      GROUP BY g.user_id ORDER BY g.user_id`,
  ).bind(at.toISOString()).all<ManagedUser>();
  return results;
}

export type UserAction = "disable" | "enable" | "logout-all";

export async function changeUser(db: D1Database, user: ManagedUser, action: UserAction, at: Date) {
  // 確認した番号・招待・連携日時に限定し、確認中に対象や停止状態が変わったら中止する。
  const identity = [user.id, user.invitationId, user.linkedAt, user.disabledAt];
  const target = `user_id = ?1 AND invitation_id IS ?2 AND linked_at = ?3 AND disabled_at IS ?4`;
  if (action === "logout-all") {
    const result = await db.prepare(
      `DELETE FROM auth_sessions WHERE user_id = (SELECT user_id FROM google_accounts WHERE ${target})`,
    ).bind(...identity).run();
    return result.meta.changes > 0;
  }
  if (user.id === 1 || (action === "disable") !== (user.disabledAt === null)) return false;
  const [, update] = await db.batch([
    // 旧版などで残ったログインも再開時に復活させない。
    db.prepare(`DELETE FROM auth_sessions WHERE user_id = (
      SELECT user_id FROM google_accounts WHERE user_id > 1 AND ${target})`).bind(...identity),
    db.prepare(`UPDATE google_accounts SET disabled_at = ?5 WHERE user_id > 1 AND ${target}`)
      .bind(...identity, action === "disable" ? at.toISOString() : null),
  ]);
  return update?.meta.changes === 1;
}
