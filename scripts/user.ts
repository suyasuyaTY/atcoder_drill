import { formatJstDateTime } from "../src/lib/format";
import { now } from "../src/worker/clock";
import { confirmAction, positiveId, targetFlag, withAdmin } from "./admin";
import { changeUser, listUsers } from "./users";

const actions = { disable: "利用停止", enable: "利用再開", "logout-all": "全端末のログアウト" };

async function main() {
  const [command, target, id, ...extra] = process.argv.slice(2);
  if (!targetFlag(target) || extra.length || (command !== "list" && command !== "disable" &&
    command !== "enable" && command !== "logout-all") || (command === "list" ? id !== undefined : !positiveId(id))) {
    console.error("npm run user:list -- --local\nnpm run user:<disable|enable|logout-all> -- --local <利用者番号>");
    process.exitCode = 1;
    return;
  }
  const action = command === "list" ? "利用者一覧" : actions[command];
  await withAdmin(target, action, async ({ env, label }) => {
    const rows = await listUsers(env.DB, await now(env, "auth"));
    if (command === "list") {
      console.log("利用者番号\t招待番号\t連携日時（日本時間）\t状態\t有効なログイン数");
      for (const u of rows) {
        console.log([u.id, u.invitationId ?? "設置者", formatJstDateTime(u.linkedAt),
          u.disabledAt ? "停止中" : "有効", u.loginCount].join("\t\t"));
      }
      if (!rows.length) console.log("連携済みの利用者はいません。");
      return;
    }
    const user = rows.find((u) => u.id === Number(id));
    if (!user || (user.id === 1 && command !== "logout-all") ||
      (command === "disable" && user.disabledAt) || (command === "enable" && !user.disabledAt)) {
      console.error("対象の利用者がいないか、指定の操作ができません。利用者一覧を確認してください。");
      process.exitCode = 1;
      return;
    }
    const invitation = user.invitationId === null ? "設置者" : `招待 ${user.invitationId}`;
    const description = `${label}の利用者 ${user.id}（${invitation}、有効なログイン ${user.loginCount} 件）に対して${action}を行います。`;
    if (!await confirmAction(description, String(user.id))) {
      console.error("操作を中止しました。");
      process.exitCode = 1;
      return;
    }
    if (!await changeUser(env.DB, user, command, await now(env, "auth"))) {
      console.error("変更はありません。対象の状態とログインの有無を確認してください。");
      process.exitCode = 1;
      return;
    }
    console.log(`${action}が完了しました。`);
  });
}

main().catch(() => {
  console.error("利用者の操作に失敗しました。接続先と利用者一覧を確認してください。");
  process.exitCode = 1;
});
