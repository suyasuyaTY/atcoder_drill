/** 設置者向けコマンド専用。公開 Worker からは参照しない。 */
export async function ownerAvailable(db: D1Database) {
  const row = await db.prepare(
    "SELECT id FROM users WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM google_accounts WHERE user_id = 1)",
  ).first();
  return row !== null;
}

export async function linkOwner(db: D1Database, verifiedSub: string, at: Date) {
  // 確認中の競合でも置き換えない。既存の sub と利用者1の重複は一意制約でも拒否する。
  const result = await db.prepare(
    `INSERT INTO google_accounts (user_id, sub, linked_at)
     SELECT id, ?, ? FROM users WHERE id = 1
       AND NOT EXISTS (SELECT 1 FROM google_accounts WHERE user_id = 1)`,
  ).bind(verifiedSub, at.toISOString()).run();
  return result.meta.changes === 1;
}
