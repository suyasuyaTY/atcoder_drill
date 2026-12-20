/** 管理コマンドの接続先。通常の開発設定でリモート接続を有効にしない。 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { z } from "zod";
import { resolveAuthMode } from "../src/lib/auth-mode";

export type Target = "--local" | "--remote";
export interface Admin {
  env: Env;
  origin: string;
  label: string;
}

export function targetFlag(value: string | undefined): value is Target {
  return value === "--local" || value === "--remote";
}

export function positiveId(value: string | undefined): value is string {
  return !!value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

export async function confirmAction(message: string, expected: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(`${message}\n続行するには「${expected}」を入力してください > `) === expected;
  } finally {
    terminal.close();
  }
}

const production = z.object({
  CLOUDFLARE_ACCOUNT_ID: z.string().regex(/^[a-f0-9]{32}$/),
  DRILL_PRODUCTION_DATABASE_ID: z.uuid(),
  DRILL_PRODUCTION_ORIGIN: z.string().regex(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/),
});

const workerConfig = z.object({
  account_id: z.string().optional(),
  routes: z.array(z.union([z.string(), z.object({ pattern: z.string(), custom_domain: z.boolean().optional() })])),
  d1_databases: z.array(z.object({ binding: z.string(), database_name: z.string().regex(/^[a-zA-Z0-9_-]+$/), database_id: z.string() })),
  vars: z.object({ AUTH_MODE: z.literal("google"), DEBUG_TOOLS: z.undefined().optional() }),
  workers_dev: z.literal(false),
  preview_urls: z.literal(false),
});

const deployment = workerConfig.extend({
  vars: workerConfig.shape.vars.extend({ GOOGLE_CLIENT_ID: z.string().optional() }),
  ratelimits: z.array(z.object({ name: z.string() })),
  assets: z.object({ run_worker_first: z.array(z.string()) }),
});

/** 管理端末の設定や .dev.vars で、配信する Worker の設定不足を補わない。 */
export function deploymentIssue(config: unknown): string | null {
  const parsed = deployment.safeParse(config);
  if (!parsed.success) return "公開範囲・認証・API の配信設定を確認してください。";
  const worker = parsed.data;
  const domain = worker.routes.find((r) => typeof r !== "string" && r.custom_domain);
  if (!domain || typeof domain === "string" || !worker.d1_databases.some((d) => d.binding === "DB")) {
    return "独自ドメインと D1 の DB バインディングを確認してください。";
  }
  if (!resolveAuthMode(worker.vars, domain.pattern).ok) {
    return "配信用の vars に本番アプリ用の GOOGLE_CLIENT_ID を設定してください。";
  }
  if (!worker.ratelimits.some((r) => r.name === "AUTH_LIMITER") || !worker.assets.run_worker_first.includes("/api/*")) {
    return "AUTH_LIMITER と /api/* の run_worker_first を確認してください。";
  }
  return null;
}

export function productionTarget(values: Record<string, string | undefined>, config: unknown) {
  const parsed = production.safeParse(values);
  const worker = workerConfig.safeParse(config);
  if (!parsed.success || !worker.success) return null;
  const { CLOUDFLARE_ACCOUNT_ID: account, DRILL_PRODUCTION_DATABASE_ID: id, DRILL_PRODUCTION_ORIGIN: origin } = parsed.data;
  const database = worker.data.d1_databases.find((d) => d.binding === "DB");
  const matches = worker.data.routes.some((r) => typeof r !== "string" && r.custom_domain && "https://" + r.pattern === origin);
  if (!matches || database?.database_id !== id || (worker.data.account_id && worker.data.account_id !== account)) return null;
  return { account, id, name: database.database_name, origin };
}

export async function withAdmin(target: Target, action: string, run: (admin: Admin) => Promise<void>) {
  if (target === "--local") {
    const platform = await getPlatformProxy<Env>({ remoteBindings: false });
    try {
      await run({ env: platform.env, origin: "http://localhost:5173", label: "ローカル" });
    } finally {
      await platform.dispose();
    }
    return;
  }
  if (target !== "--remote" || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("本番の操作には対話端末と接続先の明示が必要です。");
    process.exitCode = 1;
    return;
  }

  const destination = productionTarget(process.env, unstable_readConfig({ config: "wrangler.jsonc" }));
  if (!destination) {
    console.error("本番のアカウント・D1・公開先の設定を確認してください。接続を中止しました。");
    process.exitCode = 1;
    return;
  }
  const { account, id, name, origin } = destination;
  if (!await confirmAction(`【本番】${action}\n${origin}\nアカウント ${account}\nD1 ${name} (${id})`, origin)) {
    console.error("本番への接続を中止しました。");
    process.exitCode = 1;
    return;
  }

  // プロジェクトの .dev.vars・ローカル D1 と切り離す。確認した DB 以外の binding は渡さない。
  const dir = await mkdtemp(join(tmpdir(), "drill-admin-"));
  try {
    const configPath = join(dir, "wrangler.json");
    await writeFile(configPath, JSON.stringify({
      name: "drill-admin", account_id: account, compatibility_date: "2026-09-29",
      d1_databases: [{ binding: "DB", database_name: name, database_id: id, remote: true }],
    }), { mode: 0o600 });
    const platform = await getPlatformProxy<Env>({ configPath, envFiles: [], persist: false, remoteBindings: true });
    try {
      await run({ env: platform.env, origin, label: "本番" });
    } finally {
      await platform.dispose();
    }
  } finally {
    await rm(dir, { recursive: true });
  }
}
