import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deploymentIssue, positiveId, productionTarget, targetFlag, withAdmin } from "../scripts/admin";

// 本番の分岐もネットワーク接続せずに試す。設定・端末・Wrangler はすべてテスト用。
const mocks = vi.hoisted(() => ({
  proxy: vi.fn(), config: vi.fn(), answer: vi.fn(), dispose: vi.fn(), close: vi.fn(),
}));
vi.mock("wrangler", () => ({ getPlatformProxy: mocks.proxy, unstable_readConfig: mocks.config }));
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({ question: mocks.answer, close: mocks.close }),
}));

const origin = "https://drill.example.test";
const id = "00000000-0000-4000-a000-000000000001";
const env = {
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), DRILL_PRODUCTION_ORIGIN: origin, DRILL_PRODUCTION_DATABASE_ID: id,
};
const config = {
  routes: [{ pattern: "drill.example.test", custom_domain: true }],
  d1_databases: [{ binding: "DB", database_name: "drill", database_id: id }],
  vars: { AUTH_MODE: "google" }, workers_dev: false, preview_urls: false,
};

const streams = [process.stdin, process.stdout];
const original = streams.map((s) => Object.getOwnPropertyDescriptor(s, "isTTY"));
const exitCode = process.exitCode;
beforeEach(() => {
  for (const stream of streams) Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.config.mockReturnValue(config);
  mocks.proxy.mockResolvedValue({ env: {}, dispose: mocks.dispose });
});

afterEach(() => {
  streams.forEach((stream, i) => {
    if (original[i]) Object.defineProperty(stream, "isTTY", original[i]);
    else Reflect.deleteProperty(stream, "isTTY");
  });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  process.exitCode = exitCode;
});

it("接続先の省略・不明な指定・不正な番号を受け付けない", () => {
  expect(targetFlag("--local")).toBe(true);
  expect(targetFlag("--remote")).toBe(true);
  for (const x of [undefined, "", "local", "--production", "--remote "]) expect(targetFlag(x)).toBe(false);
  expect(positiveId("2")).toBe(true);
  for (const x of [undefined, "", "0", "02", "1.0", "-1", "1e2", "9007199254740992"]) expect(positiveId(x)).toBe(false);
});

it("本番の環境変数があってもローカル実行ならリモート接続を無効にする", async () => {
  const run = vi.fn();
  await withAdmin("--local", "一覧", run);
  expect(mocks.proxy).toHaveBeenCalledWith({ remoteBindings: false });
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ origin: "http://localhost:5173" }));
  expect(mocks.config).not.toHaveBeenCalled();
  expect(mocks.dispose).toHaveBeenCalledOnce();
});

it("本番の独自ドメイン・DB・アカウント・認証設定を照合する", () => {
  expect(productionTarget(env, config)).toMatchObject({ id, origin });
  for (const invalid of [{}, { ...env, CLOUDFLARE_ACCOUNT_ID: "" }, { ...env, DRILL_PRODUCTION_ORIGIN: origin + "/path" },
    { ...env, DRILL_PRODUCTION_ORIGIN: "http://localhost" }, { ...env, DRILL_PRODUCTION_DATABASE_ID: id.slice(0, -1) + "2" }]) {
    expect(productionTarget(invalid, config)).toBeNull();
  }
  for (const invalid of [{ workers_dev: true }, { preview_urls: true }, { account_id: "b".repeat(32) },
    { vars: { AUTH_MODE: "none" } }, { vars: { AUTH_MODE: "google", DEBUG_TOOLS: "1" } }, { d1_databases: [] },
    { routes: [{ pattern: "drill.example.test", custom_domain: false }] }, { routes: ["other.example.test"] }]) {
    expect(productionTarget(env, { ...config, ...invalid })).toBeNull();
  }
});

it("配信設定で Google ログインが使えない場合はアップロード前に止める", () => {
  const vars = { AUTH_MODE: "google", GOOGLE_CLIENT_ID: "123-public.apps.googleusercontent.com" };
  const build = { ...config, vars, assets: { run_worker_first: ["/api/*"] }, ratelimits: [{ name: "AUTH_LIMITER" }] };
  expect(deploymentIssue(build)).toBeNull();
  for (const invalid of [
    { vars: config.vars }, { vars: { ...vars, GOOGLE_CLIENT_ID: "invalid" } },
    { vars: { ...vars, AUTH_MODE: "none" } }, { vars: { ...vars, DEBUG_TOOLS: "1" } },
    { workers_dev: true }, { preview_urls: true }, { d1_databases: [] }, { routes: [] },
    { ratelimits: [{ name: "OTHER" }] }, { assets: { run_worker_first: [] } },
  ]) expect(deploymentIssue({ ...build, ...invalid })).toBeTruthy();
});

it("対話端末・対象の確認が揃うまで接続を始めない", async () => {
  const run = vi.fn();
  mocks.answer.mockResolvedValue("yes");
  await withAdmin("--remote", "確認", run);
  expect(mocks.answer).toHaveBeenCalledOnce();
  mocks.answer.mockResolvedValue(origin);
  mocks.config.mockReturnValueOnce({});
  await withAdmin("--remote", "確認", run);
  Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
  await withAdmin("--remote", "確認", run);
  expect(mocks.proxy).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("本番の確認後は対象 DB だけの一時設定を使い、例外時にも削除する", async () => {
  mocks.answer.mockResolvedValue(origin);
  let file = "";
  mocks.proxy.mockImplementationOnce(async (options) => {
    file = options.configPath;
    expect(options).toMatchObject({ envFiles: [], persist: false, remoteBindings: true });
    expect(JSON.parse(readFileSync(file, "utf8")).d1_databases).toEqual([
      { binding: "DB", database_name: "drill", database_id: id, remote: true },
    ]);
    return { env: {}, dispose: mocks.dispose };
  });
  await expect(withAdmin("--remote", "確認", async (admin) => {
    expect(admin.origin).toBe(origin);
    throw new Error("test failure");
  })).rejects.toThrow("test failure");
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(file).not.toBe("");
  expect(existsSync(file)).toBe(false);
});
