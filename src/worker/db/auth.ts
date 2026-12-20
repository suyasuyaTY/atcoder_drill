/** ログインと手続きの Cookie はハッシュだけを受け取る。日時は認証用の実時刻。 */
export function getLogin(db: D1Database, hash: string, at: string) {
  return db.prepare(
    `SELECT s.user_id AS userId, s.context_id AS contextId
       FROM auth_sessions s JOIN google_accounts g ON g.user_id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND g.disabled_at IS NULL`,
  ).bind(hash, at).first<{ userId: number; contextId: string }>();
}

export async function createFlow(db: D1Database, flow: string, nonce: string, at: string, expires: string) {
  // 認証開始のたびに少量ずつ掃除する。期限判定は削除のタイミングに依存しない。
  await db.batch([
    db.prepare(`DELETE FROM auth_flows WHERE flow_hash IN
      (SELECT flow_hash FROM auth_flows WHERE expires_at <= ? ORDER BY expires_at LIMIT 100)`).bind(at),
    db.prepare(`DELETE FROM auth_sessions WHERE token_hash IN
      (SELECT token_hash FROM auth_sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 100)`).bind(at),
    db.prepare("INSERT INTO auth_flows (flow_hash, nonce_hash, expires_at) VALUES (?, ?, ?)")
      .bind(flow, nonce, expires),
  ]);
}

interface SessionInput {
  flowHash: string;
  tokenHash: string;
  contextId: string;
  at: string;
  expires: string;
}

interface LoginInput extends SessionInput {
  nonceHash: string;
  sub: string;
  invitation?: { tokenHash: string; pendingHash: string; expires: string };
}

/** 手続き・連携を同じトランザクションで再確認。未登録・停止中でも照合済みの手続きは消費する。 */
export async function completeLogin(db: D1Database, input: LoginInput) {
  const { flowHash, nonceHash, sub, tokenHash, contextId, at, expires, invitation } = input;
  const statements = [
    db.prepare(
      `INSERT INTO auth_sessions (token_hash, user_id, context_id, created_at, expires_at)
       SELECT ?1, g.user_id, ?2, ?3, ?4
         FROM google_accounts g JOIN auth_flows f ON f.flow_hash = ?5
        WHERE g.sub = ?6 AND g.disabled_at IS NULL AND f.nonce_hash = ?7 AND f.expires_at > ?3`,
    ).bind(tokenHash, contextId, at, expires, flowHash, sub, nonceHash),
  ];
  if (invitation) {
    // 停止中を含め連携済みなら、確認待ちを作らない。招待はまだ消費しない。
    statements.push(db.prepare(
      `INSERT INTO auth_flows (flow_hash, invitation_id, google_sub, expires_at)
       SELECT ?1, i.id, ?2, ?3
         FROM auth_flows f JOIN invitations i ON i.token_hash = ?4
        WHERE f.flow_hash = ?5 AND f.nonce_hash = ?6 AND f.expires_at > ?7
          AND i.revoked_at IS NULL AND i.expires_at > ?7
          AND NOT EXISTS (SELECT 1 FROM google_accounts WHERE sub = ?2 OR invitation_id = i.id)`,
    ).bind(invitation.pendingHash, sub, invitation.expires, invitation.tokenHash, flowHash, nonceHash, at));
  }
  statements.push(db.prepare("DELETE FROM auth_flows WHERE flow_hash = ? AND nonce_hash = ? AND expires_at > ?")
    .bind(flowHash, nonceHash, at));
  const results = await db.batch(statements);
  if (results.at(-1)?.meta.changes !== 1) return "expired";
  if (results[0]?.meta.changes === 1) return "ok";
  if (invitation && results[1]?.meta.changes === 1) return "pending";
  return "forbidden";
}

/** 有効な確認待ちだけを残し、利用者・連携・ログインをまとめて作る。 */
export async function completeJoin(db: D1Database, input: SessionInput) {
  const { flowHash, tokenHash, contextId, at, expires } = input;
  const results = await db.batch([
    // 期限・取消・先に確定した招待または Google 連携を同じ batch 内で再検査。
    // 無効なら確認待ちをここで消し、後続の INSERT はすべて0件にする。
    db.prepare(
      `DELETE FROM auth_flows WHERE flow_hash = ?1 AND nonce_hash IS NULL AND (
         expires_at <= ?2
         OR NOT EXISTS (SELECT 1 FROM invitations i WHERE i.id = auth_flows.invitation_id
                          AND i.revoked_at IS NULL AND i.expires_at > ?2)
         OR EXISTS (SELECT 1 FROM google_accounts g WHERE g.sub = auth_flows.google_sub
                      OR g.invitation_id = auth_flows.invitation_id))`,
    ).bind(flowHash, at),
    db.prepare("INSERT INTO users (id) SELECT NULL FROM auth_flows WHERE flow_hash = ? AND nonce_hash IS NULL")
      .bind(flowHash),
    db.prepare(
      `INSERT INTO google_accounts (user_id, sub, invitation_id, linked_at)
       SELECT last_insert_rowid(), google_sub, invitation_id, ?
         FROM auth_flows WHERE flow_hash = ? AND nonce_hash IS NULL`,
    ).bind(at, flowHash),
    db.prepare(
      `INSERT INTO auth_sessions (token_hash, user_id, context_id, created_at, expires_at)
       SELECT ?, g.user_id, ?, ?, ?
         FROM auth_flows f JOIN google_accounts g ON g.invitation_id = f.invitation_id AND g.sub = f.google_sub
        WHERE f.flow_hash = ? AND f.nonce_hash IS NULL`,
    ).bind(tokenHash, contextId, at, expires, flowHash),
    db.prepare("DELETE FROM auth_flows WHERE flow_hash = ? AND nonce_hash IS NULL").bind(flowHash),
  ]);
  return results.slice(1).every((r) => r.meta.changes === 1);
}

export async function logout(db: D1Database, hash: string, contextId: string) {
  await db.prepare("DELETE FROM auth_sessions WHERE token_hash = ? AND context_id = ?").bind(hash, contextId).run();
}

/** 全端末からのログアウト。削除時にも操作元のログインが有効なことを照合する。 */
export async function logoutAll(db: D1Database, userId: number, hash: string, contextId: string, at: string) {
  const result = await db.prepare(
    `DELETE FROM auth_sessions WHERE user_id = (
       SELECT user_id FROM auth_sessions
        WHERE user_id = ? AND token_hash = ? AND context_id = ? AND expires_at > ?)`,
  ).bind(userId, hash, contextId, at).run();
  return result.meta.changes > 0;
}
