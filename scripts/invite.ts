import { positiveId, targetFlag, withAdmin } from "./admin";
import { formatJstDateTime } from "../src/lib/format";
import { now } from "../src/worker/clock";
import { createInvitation, listInvitations, revokeInvitation } from "./invitations";

async function main() {
  const [command, target, id, ...extra] = process.argv.slice(2);
  if (!targetFlag(target) || extra.length ||
    (command === "revoke" ? !positiveId(id)
      : (command !== "create" && command !== "list") || id !== undefined)) {
    console.error("npm run invite:create -- --local\nnpm run invite:list -- --local\nnpm run invite:revoke -- --local <番号>");
    process.exitCode = 1;
    return;
  }
  if (command === "create" && !process.stdout.isTTY) {
    console.error("招待リンクは端末にだけ表示できます。出力の転送を外してください。");
    process.exitCode = 1;
    return;
  }

  const action = command === "create" ? "招待の発行" : command === "list" ? "招待一覧" : `招待 ${id} の取消`;
  await withAdmin(target, action, async ({ env, origin, label }) => {
    const db = env.DB;
    const at = await now(env, "auth");
    if (command === "create") {
      const invitation = await createInvitation(db, at);
      process.stdout.write(
        `招待 ${invitation.id}  期限 ${formatJstDateTime(invitation.expiresAt)}（日本時間）\n` +
        `${label}用のリンクは今回だけ表示します。取り扱いに注意してください。\n` +
        `${origin}/join#${invitation.token}\n`,
      );
    } else if (command === "list") {
      const rows = await listInvitations(db, at);
      console.log("番号\t発行（日本時間）\t期限（日本時間）\t状態");
      for (const row of rows) {
        console.log(`${row.id}\t${formatJstDateTime(row.createdAt)}\t\t${formatJstDateTime(row.expiresAt)}\t\t${row.status}`);
      }
      if (!rows.length) console.log("招待はありません。");
    } else if (await revokeInvitation(db, Number(id), at)) {
      console.log(`招待 ${id} を取り消しました。`);
    } else {
      console.error("指定された番号の有効な未使用の招待がありません。");
      process.exitCode = 1;
    }
  });
}

main().catch(() => {
  console.error("招待の操作に失敗しました。接続先とマイグレーションを確認してください。");
  process.exitCode = 1;
});
