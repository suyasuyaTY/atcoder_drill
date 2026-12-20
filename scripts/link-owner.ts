/** npm run auth:link-owner -- --local。ブラウザで確認し、このプロセスの端末からだけ確定する。 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { createInterface } from "node:readline/promises";
import { targetFlag, withAdmin } from "./admin";
import { resolveAuthMode } from "../src/lib/auth-mode";
import { googleCredentialBody } from "../src/shared/schema";
import { now } from "../src/worker/clock";
import { verifyGoogle } from "../src/worker/google";
import { linkOwner, ownerAvailable } from "./owner";

const PORT = 8789;
const HOST = `localhost:${PORT}`;
const ORIGIN = `http://${HOST}`;
const TTL = 5 * 60 * 1000;

function page(clientId: string, nonce: string, scriptNonce: string, label: string) {
  // clientId は resolveAuthMode、nonce は base64url に限定。メールは textContent で表示する。
  return `<!doctype html><html lang="ja"><meta charset="utf-8">
<title>設置者の連携 ・ 復習ドリル</title>
<h1>設置者の Google 連携</h1>
<p>${label}の利用者1に結び付けるアカウントを選んでください。</p>
<div id="button"></div><p id="status" role="status"></p>
<script nonce="${scriptNonce}">
const message = document.getElementById("status");
const button = document.getElementById("button");
async function verify({ credential }) {
  button.hidden = true;
  try {
    const response = await fetch("/api/verify", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential })
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    message.textContent = result.email + " を確認しました。確認番号 " + result.number
      + " が端末と同じであれば、端末で連携を確定してください。違う場合は中止してください。";
  } catch {
    message.textContent = "確認できませんでした。端末で中止してからやり直してください。";
  }
}
function ready() {
  google.accounts.id.initialize({client_id:"${clientId}", nonce:"${nonce}", callback:verify});
  google.accounts.id.renderButton(button, {type:"standard", size:"large", locale:"ja"});
}
const script = document.createElement("script");
script.onload = ready;
script.onerror = () => { message.textContent = "Google を読み込めませんでした。"; };
script.src = "https://accounts.google.com/gsi/client";
document.head.append(script);
</script></html>`;
}

async function readCredential(req: IncomingMessage) {
  let body = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) return null;
  }
  return googleCredentialBody.parse(JSON.parse(body)).credential;
}

async function run(env: Env, clientId: string, label: string) {
  if (!(await ownerAvailable(env.DB))) {
    console.error("未連携の利用者1が見つかりません。既存の連携は変更しません。");
    process.exitCode = 1;
    return;
  }
  const nonce = randomBytes(32).toString("base64url");
  const scriptNonce = randomBytes(24).toString("base64url");
  const deadline = (await now(env, "auth")).getTime() + TTL;
  const signal = AbortSignal.timeout(TTL);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const server = createServer();
  try {
    const sub = await new Promise<string | null>((resolve, reject) => {
      let pending = false;
      server.once("error", reject);
      terminal.once("close", () => resolve(null));
      signal.addEventListener("abort", () => resolve(null), { once: true });
      server.on("request", async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Security-Policy", `frame-ancestors 'none'; script-src 'nonce-${scriptNonce}' https://accounts.google.com/gsi/client`);
        if (req.headers.host !== HOST || pending || signal.aborted) return res.writeHead(403).end();
        if (req.method === "GET" && req.url === "/") {
          return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(clientId, nonce, scriptNonce, label));
        }
        if (req.method !== "POST" || req.url !== "/api/verify" || req.headers.origin !== ORIGIN ||
          req.headers["content-type"] !== "application/json") return res.writeHead(403).end();

        pending = true;
        try {
          const token = await readCredential(req);
          const account = token && await verifyGoogle(token, clientId, await now(env, "auth"));
          if (!account || account.nonce !== nonce || !account.email || signal.aborted) throw new Error();
          const number = randomInt(100000, 1000000);
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ email: account.email, number }));
          const answer = await terminal.question(
            `ブラウザの確認番号が ${number} で、選んだアカウントを${label}の利用者1に連携しますか？ [yes/No] `, { signal },
          );
          resolve(answer === "yes" ? account.sub : null);
        } catch {
          if (!res.headersSent) res.writeHead(403).end();
          resolve(null);
        }
      });
      server.listen(PORT, "127.0.0.1", () => console.log(`5分以内に ${ORIGIN} をブラウザで開いてください。`));
    });
    const at = await now(env, "auth");
    if (!sub || at.getTime() >= deadline || !(await linkOwner(env.DB, sub, at))) {
      console.error("連携を中止しました。");
      process.exitCode = 1;
      return;
    }
    console.log(`${label}の利用者1に連携しました。確認画面を閉じてください。`);
  } finally {
    terminal.close();
    server.close();
    server.closeAllConnections();
  }
}

async function main() {
  const [target, ...extra] = process.argv.slice(2);
  if (!targetFlag(target) || extra.length || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("対話端末で接続先を指定してください。ローカルは npm run auth:link-owner -- --local です。");
    process.exitCode = 1;
    return;
  }
  // 本番用の設置者連携には、ループバック専用のクライアントを明示する。
  const bootstrap = resolveAuthMode({ AUTH_MODE: "google", GOOGLE_CLIENT_ID: process.env.DRILL_OWNER_CLIENT_ID }, "localhost");
  if (target === "--remote" && !bootstrap.ok) {
    console.error("DRILL_OWNER_CLIENT_ID を確認してください。");
    process.exitCode = 1;
    return;
  }
  await withAdmin(target, "設置者の初回連携", async ({ env, label }) => {
    const config = target === "--remote" ? bootstrap : resolveAuthMode(env, "localhost");
    if (!config.ok || config.mode !== "google") {
      console.error("Google の認証設定とクライアント ID を確認してください。");
      process.exitCode = 1;
      return;
    }
    await run(env, config.clientId, label);
  });
}

main().catch(() => {
  console.error("連携できませんでした。接続先の移行状況、既存の連携、ポートを確認してください。");
  process.exitCode = 1;
});
