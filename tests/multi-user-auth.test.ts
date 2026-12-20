import { readdirSync, readFileSync } from "node:fs";
import { URL } from "node:url";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { z } from "zod";
import { createInvitation, listInvitations, revokeInvitation } from "../scripts/invitations";
import { DEFAULT_PROFILE } from "../src/lib/eligibility";
import { linkOwner, ownerAvailable } from "../scripts/owner";
import { changeUser, listUsers } from "../scripts/users";
import { logoutAll } from "../src/worker/db/auth";
import app from "../src/worker/index";
import { FLOW_PREFIX, SESSION_COOKIE, tokenHash } from "../src/worker/auth";

const clientId = "123-local.apps.googleusercontent.com";
const origin = "http://localhost";
const keys = await generateKeyPair("RS256");
let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
let db: D1Database;
const time = () => Math.floor(Date.now() / 1000);

beforeAll(async () => {
  platform = await getPlatformProxy<Env>({ persist: false, remoteBindings: false });
  db = platform.env.DB;
  env = {
    ...platform.env, AUTH_MODE: "google", DEBUG_TOOLS: "1", GOOGLE_CLIENT_ID: clientId,
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
  };
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const statements = unstable_splitSqlQuery(readFileSync(new URL(name, dir), "utf8"));
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
  // テスト用の署名鍵。差し替えるのは公開鍵の取得先の応答だけ。JWT 検証・認証ミドルウェアは実物。
  const jwk = await exportJWK(keys.publicKey);
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url) === "https://www.googleapis.com/oauth2/v3/certs") {
      return Promise.resolve(Response.json({ keys: [{ ...jwk, kid: "test" }] }));
    }
    return original(url, options);
  });
}, 15000);

beforeEach(async () => {
  await db.batch(["DELETE FROM auth_flows", "DELETE FROM auth_sessions", "DELETE FROM google_accounts",
    "DELETE FROM invitations", "DELETE FROM cards", "DELETE FROM sessions", "DELETE FROM reg_sessions",
    "DELETE FROM profile", "DELETE FROM users WHERE id != 1", "DELETE FROM app_meta"].map((sql) => db.prepare(sql)));
});

afterAll(async () => {
  vi.restoreAllMocks();
  await platform?.dispose();
});

function request(path: string, method = "GET", body?: object, cookie = "", context = "", config = env) {
  const headers = new Headers({ Origin: origin, "Content-Type": "application/json", Cookie: cookie });
  if (context) headers.set("X-Drill-Context", context);
  return app.request(origin + "/api/" + path, {
    method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  }, config);
}

function cookieOf(res: Response, name: string, age: number) {
  const header = res.headers.getSetCookie().find((v) => v.startsWith(name === FLOW_PREFIX ? name : name + "=")) ?? "";
  for (const flag of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=" + age]) {
    expect(header.includes(flag)).toBe(true);
  }
  expect(header.includes("Domain=")).toBe(false);
  return header.split(";")[0]!;
}

async function start() {
  const res = await request("auth/start", "POST");
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const { nonce } = z.object({ clientId: z.literal(clientId), nonce: z.string() }).parse(await res.json());
  return { nonce, cookie: cookieOf(res, FLOW_PREFIX, 300) };
}

function sign(nonce: string, claims: JWTPayload = {}, key = keys.privateKey) {
  return new SignJWT({
    nonce, sub: "owner", iss: "https://accounts.google.com", aud: clientId,
    iat: time(), exp: time() + 3600, ...claims,
  }).setProtectedHeader({ alg: "RS256", kid: "test" }).sign(key);
}

async function login(sub = "owner") {
  const flow = await start();
  const credential = await sign(flow.nonce, { sub });
  const res = await request("auth/google", "POST", { credential }, flow.cookie);
  expect(res.status).toBe(200);
  cookieOf(res, FLOW_PREFIX, 0);
  const cookie = cookieOf(res, SESSION_COOKIE, 2592000);
  const me = await request("me", "GET", undefined, cookie);
  const { contextId } = z.object({ contextId: z.string() }).parse(await me.json());
  return { cookie, contextId };
}

it("先着・旧認証・自己申告の ID では利用者1に入れず、新規利用者も増えない", async () => {
  const flow = await start();
  const credential = await sign(flow.nonce);
  expect((await request("auth/google", "POST", { credential, userId: 1 }, flow.cookie)).status).toBe(400);
  expect((await request("auth/google", "POST", { credential }, flow.cookie)).status).toBe(403);
  expect((await request("auth/google", "POST", { credential }, flow.cookie)).status).toBe(401);
  const old = await request("me?userId=1", "GET", undefined, "drill_auth=old");
  expect(old.status).toBe(401);
  expect(old.headers.get("Cache-Control")).toBe("no-store");
  expect((await request("login", "POST", { token: "old" })).status).toBe(404);
  for (const mode of ["token", "access", "invalid"]) {
    expect((await request("me", "GET", undefined, "", "", { ...env, AUTH_MODE: mode })).status).toBe(500);
  }
  expect((await request("auth/start", "POST", {}, "", "", { ...env, GOOGLE_CLIENT_ID: undefined })).status).toBe(500);
  expect((await request("debug/sample", "POST", {}, "", "", { ...env, DEBUG_TOOLS: "0" })).status).toBe(404);
  expect(await db.prepare("SELECT count(*) FROM users").first("count(*)")).toBe(1);
  expect(await db.prepare("SELECT * FROM auth_sessions").first()).toBeNull();
  expect(await ownerAvailable(db)).toBe(true);
});

it("設置者は一度だけ連携でき、元のカード・申告メモ・進行中の出題とプロフィールが同じ ID で戻る", async () => {
  const dev = { ...env, AUTH_MODE: "none" };
  const add = { items: [{ problemId: "abc123_f", title: "F", contestId: "abc123", grade: "hard", note: "前のメモ" }] };
  expect((await request("register", "POST", add, "", "", dev)).status).toBe(200);
  expect((await request("debug/unlock", "POST", { target: "abc123_f" }, "", "", dev)).status).toBe(200);
  const drawn = await request("sessions", "POST", { kind: "ABC" }, "", "", dev);
  expect(drawn.status).toBe(201);
  const original = await drawn.json();
  const { id } = z.object({ id: z.int() }).parse(await db.prepare("SELECT id FROM cards").first());
  await db.prepare("INSERT INTO profile (user_id, atcoder_user_id, fresh_targets, updated_at) VALUES (1,'owner_test','{}','t')").run();
  expect(await linkOwner(db, "owner", new Date())).toBe(true);
  expect(await ownerAvailable(db)).toBe(false);
  expect(await linkOwner(db, "stranger", new Date())).toBe(false);
  const { cookie } = await login();
  expect(await (await request("me", "GET", undefined, cookie)).json()).toMatchObject({ atcoderUserId: "owner_test" });
  expect(await (await request("sessions/current", "GET", undefined, cookie)).json()).toEqual(original);
  expect(await (await request("cards/" + id, "GET", undefined, cookie)).json()).toMatchObject({
    card: { id }, attempts: [{ note: "前のメモ" }],
  });
  const flow = await start();
  const credential = await sign(flow.nonce, { sub: "other", email: "owner@example.test" });
  expect((await request("auth/google", "POST", { credential }, flow.cookie)).status).toBe(403);
});

it("署名、発行元、宛先、期限、nonce、一時 Cookie を検証。同時に確定しても成功は1回だけ", async () => {
  await linkOwner(db, "owner", new Date());
  const flow = await start();
  const stored = JSON.stringify(await db.prepare("SELECT * FROM auth_flows").first());
  expect(stored.includes(flow.nonce)).toBe(false);
  expect(stored.includes(flow.cookie.split("=")[1]!)).toBe(false);
  for (const claims of [
    { iss: "example.org" }, { aud: "another" }, { azp: "other" }, { exp: time() - 1 },
    { exp: undefined }, { nonce: "other" }, { nonce: undefined }, { sub: "" },
  ]) {
    const credential = await sign(flow.nonce, claims);
    expect((await request("auth/google", "POST", { credential }, flow.cookie)).status).toBe(401);
  }
  const forged = await sign(flow.nonce, {}, (await generateKeyPair("RS256")).privateKey);
  expect((await request("auth/google", "POST", { credential: forged }, flow.cookie)).status).toBe(401);
  const credential = await sign(flow.nonce);
  expect((await request("auth/google", "POST", { credential })).status).toBe(401);
  expect((await request("auth/google", "POST", { credential }, (await start()).cookie)).status).toBe(401);
  const send = () => request("auth/google", "POST", { credential }, flow.cookie);
  const responses = await Promise.all([send(), send()]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
  expect(await db.prepare("SELECT count(*) AS n FROM auth_sessions").first("n")).toBe(1);
  const row = await db.prepare("SELECT token_hash, created_at, expires_at FROM auth_sessions").first<{
    token_hash: string; created_at: string; expires_at: string;
  }>();
  expect(Date.parse(row!.expires_at) - Date.parse(row!.created_at)).toBe(2592000000);
  expect(cookieOf(responses.find((r) => r.ok)!, SESSION_COOKIE, 2592000).includes(row!.token_hash)).toBe(false);
});

it("セッション単位の失効。古いタブは別人の保存やログアウトができない", async () => {
  await linkOwner(db, "owner", new Date());
  await db.batch([
    db.prepare("INSERT INTO users (id) VALUES (2)"),
    db.prepare("INSERT INTO invitations (id,token_hash,created_at,expires_at) VALUES (1,'h','a','b')"),
    db.prepare("INSERT INTO google_accounts (user_id,sub,invitation_id,linked_at) VALUES (2,'second',1,'t')"),
  ]);
  const a = await login();
  const b = await login();
  const other = await login("second");
  expect(a.contextId === b.contextId).toBe(false);
  expect((await request("auth/start", "POST", {}, a.cookie)).status).toBe(409);
  for (const context of ["", a.contextId]) {
    expect((await request("profile", "PUT", {}, other.cookie, context)).status).toBe(409);
    expect((await request("auth/logout", "POST", {}, other.cookie, context)).status).toBe(409);
  }
  expect((await request("home", "GET", undefined, other.cookie, a.contextId)).status).toBe(409);
  const res = await request("auth/logout", "POST", {}, a.cookie, a.contextId);
  expect(res.status).toBe(200);
  cookieOf(res, SESSION_COOKIE, 0);
  expect((await request("me", "GET", undefined, a.cookie)).status).toBe(401);
  expect((await request("me", "GET", undefined, b.cookie)).status).toBe(200);
  await db.prepare("UPDATE google_accounts SET disabled_at='t' WHERE user_id=1").run();
  expect((await request("me", "GET", undefined, b.cookie)).status).toBe(401);
  expect((await request("me", "GET", undefined, other.cookie)).status).toBe(200);
  const flow = await start();
  expect((await request("auth/google", "POST", { credential: await sign(flow.nonce) }, flow.cookie)).status).toBe(403);
});

it("認証の5分・30日はデバッグ時計から独立し、期限切れを拒否して後で掃除する", async () => {
  await linkOwner(db, "owner", new Date());
  const a = await login();
  const flow = await start();
  const expires = await db.prepare("SELECT expires_at FROM auth_flows").first<string>("expires_at");
  expect(Date.parse(expires!) - Date.now()).toBeGreaterThan(290000);
  expect(Date.parse(expires!) - Date.now()).toBeLessThanOrEqual(300000);
  expect((await request("debug/clock", "POST", { addDays: 90 }, a.cookie, a.contextId)).status).toBe(200);
  expect((await request("me", "GET", undefined, a.cookie)).status).toBe(200);
  const credential = await sign(flow.nonce);
  expect((await request("auth/google", "POST", { credential }, flow.cookie)).status).toBe(200);
  const stale = await start();
  await db.prepare("UPDATE auth_flows SET expires_at='2001'").run();
  await db.prepare("UPDATE auth_sessions SET created_at='2000', expires_at='2001'").run();
  expect((await request("auth/google", "POST", { credential: await sign(stale.nonce) }, stale.cookie)).status).toBe(401);
  expect((await request("me", "GET", undefined, a.cookie)).status).toBe(401);
  await start();
  expect(await db.prepare("SELECT * FROM auth_sessions").first()).toBeNull();
  expect(await db.prepare("SELECT count(*) AS n FROM auth_flows").first("n")).toBe(1);
});

it("認証を含む変更操作は Origin と JSON 形式を必須にして頻度超過を拒否する", async () => {
  for (const [method, path] of [["POST", "auth/start"], ["POST", "auth/google"], ["POST", "auth/join"],
    ["POST", "auth/logout-all"], ["PUT", "profile"], ["DELETE", "cards/1"]] as const) {
    for (const value of [null, "null", origin + ".example.org"]) {
      const headers = new Headers({ "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" });
      if (value) headers.set("Origin", value);
      expect((await app.request("/api/" + path, { method, headers, body: "{}" }, env)).status).toBe(403);
    }
    const res = await app.request("/api/" + path, { method, headers: { Origin: origin }, body: "{}" }, env);
    expect(res.status).toBe(415);
  }
  const limited = { ...env, AUTH_LIMITER: { limit: async () => ({ success: false }) } };
  for (const path of ["start", "google", "join"]) {
    expect((await request("auth/" + path, "POST", {}, "", "", limited)).status).toBe(429);
  }
});


it("同じブラウザの2タブで同時にログイン画面を開いても、手続きが上書きされない", async () => {
  await linkOwner(db, "owner", new Date());
  const [a, b] = await Promise.all([start(), start()]);
  expect(a.cookie.split("=")[0] === b.cookie.split("=")[0]).toBe(false);
  const credential = await sign(a.nonce);
  const res = await request("auth/google", "POST", { credential }, b.cookie + "; " + a.cookie);
  expect(res.status).toBe(200);
  expect(cookieOf(res, FLOW_PREFIX, 0).split("=")[0] === a.cookie.split("=")[0]).toBe(true);
});

it("設置者の初回連携が競合しても1件だけ成功し、利用者1がいなければ作成しない", async () => {
  const at = new Date();
  const results = await Promise.all([linkOwner(db, "first", at), linkOwner(db, "second", at)]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await db.prepare("SELECT sub FROM google_accounts WHERE user_id=1").first("sub"))
    .toBe(results[0] ? "first" : "second");
  await db.batch([db.prepare("DELETE FROM google_accounts"), db.prepare("DELETE FROM users WHERE id=1")]);
  try {
    expect(await linkOwner(db, "another", at)).toBe(false);
    expect(await db.prepare("SELECT * FROM users").first()).toBeNull();
  } finally {
    await db.prepare("INSERT INTO users (id) VALUES (1)").run();
  }
});

it("開発用 none では Google の入口を閉じ、Google 認証で旧 Cookie や Access ヘッダーを採用しない", async () => {
  const dev = { ...env, AUTH_MODE: "none" };
  for (const path of ["start", "google", "join", "logout", "logout-all"]) {
    expect((await request("auth/" + path, "POST", {}, "", "", dev)).status).toBe(404);
  }
  expect(await (await request("me", "GET", undefined, "", "", dev)).json()).toMatchObject({ contextId: null });
  await linkOwner(db, "owner", new Date());
  const res = await app.request("/api/home", {
    headers: { Cookie: "drill_auth=old", "Cf-Access-Jwt-Assertion": "old" },
  }, env);
  expect(res.status).toBe(401);
});

it("初回連携後もログインが別なら同じ人の古いタブから変更できない", async () => {
  await linkOwner(db, "owner", new Date());
  const old = await login();
  await request("auth/logout", "POST", {}, old.cookie, old.contextId);
  const fresh = await login();
  const body = { items: [{ problemId: "abc123_f", title: "F", contestId: "abc123", grade: "hard" }] };
  const stale = await request("register", "POST", body, fresh.cookie, old.contextId);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: { code: "context_changed" } });
  expect(await db.prepare("SELECT count(*) AS n FROM cards").first("n")).toBe(0);
  expect((await request("register", "POST", body, fresh.cookie, fresh.contextId)).status).toBe(200);
});

async function invited(token: string, sub: string, email = "test@example.test") {
  const flow = await start();
  const credential = await sign(flow.nonce, { sub, email });
  return request("auth/google", "POST", { credential, invitationToken: token }, flow.cookie);
}

async function pending(token: string, sub: string) {
  const res = await invited(token, sub);
  expect(res.status).toBe(202);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const { confirmationId } = z.strictObject({
    confirmationId: z.string().length(16), email: z.literal("test@example.test"),
  }).parse(await res.json());
  cookieOf(res, FLOW_PREFIX, 0);
  const cookie = cookieOf(res, FLOW_PREFIX + confirmationId, 300);
  return {
    cookie,
    confirm: (cookies = cookie) => request("auth/join", "POST", { confirmationId }, cookies),
  };
}

it("発行後はハッシュだけを保存し、7日ちょうどで失効。取消は有効な未使用分だけ", async () => {
  const at = new Date();
  const expiry = new Date(at.getTime() + 7 * 86400000);
  const a = await createInvitation(db, at);
  const b = await createInvitation(db, at);
  expect(a.token.length).toBe(43);
  expect(a.token === b.token).toBe(false);
  const saved = JSON.stringify(await db.prepare("SELECT * FROM invitations").all());
  expect(saved.includes(a.token)).toBe(false);
  expect(await revokeInvitation(db, b.id, at)).toBe(true);
  expect(await revokeInvitation(db, b.id, at)).toBe(false);
  expect(await listInvitations(db, new Date(expiry.getTime() - 1))).toEqual([
    { id: b.id, createdAt: at.toISOString(), expiresAt: expiry.toISOString(), status: "取消済み" },
    { id: a.id, createdAt: at.toISOString(), expiresAt: expiry.toISOString(), status: "未使用" },
  ]);
  expect((await listInvitations(db, expiry)).map((i) => i.status)).toEqual(["取消済み", "期限切れ"]);
  expect(await revokeInvitation(db, a.id, expiry)).toBe(false);
  expect((await invited(b.token, "other")).status).toBe(403);
});

it("確認中は未使用。利用者1を引き継がず、確定で空の記録と既定のプロフィールから始める", async () => {
  const dev = { ...env, AUTH_MODE: "none" };
  const add = { items: [{ problemId: "abc123_f", title: "F", contestId: "abc123", grade: "hard", note: "設置者のみ" }] };
  expect((await request("register", "POST", add, "", "", dev)).status).toBe(200);
  const id = await db.prepare("SELECT id FROM cards WHERE user_id=1").first<number>("id");
  const a = await createInvitation(db, new Date());
  const first = await pending(a.token, "wrong");
  const second = await pending(a.token, "new");
  expect((await second.confirm("")).status).toBe(401);
  expect((await second.confirm(first.cookie)).status).toBe(401);
  expect((await listInvitations(db, new Date()))[0]?.status).toBe("未使用");
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);
  expect(await db.prepare("SELECT * FROM auth_sessions").first()).toBeNull();
  const saved = JSON.stringify(await db.prepare("SELECT * FROM auth_flows").all());
  for (const value of [a.token, "test@example.test", second.cookie.split("=")[1]!]) {
    expect(saved.includes(value)).toBe(false);
  }
  const done = await second.confirm(first.cookie + "; " + second.cookie);
  expect(done.status).toBe(201);
  const cookie = cookieOf(done, SESSION_COOKIE, 2592000);
  cookieOf(done, FLOW_PREFIX, 0);
  expect((await request("cards/" + id, "GET", undefined, cookie)).status).toBe(404);
  expect(await (await request("profile", "GET", undefined, cookie)).json())
    .toMatchObject({ atcoderUserId: null, ...DEFAULT_PROFILE });
  expect(await ownerAvailable(db)).toBe(true);
  expect(await db.prepare("SELECT sub FROM google_accounts WHERE user_id != 1").first("sub")).toBe("new");
  expect((await listInvitations(db, new Date()))[0]?.status).toBe("使用済み");
  expect(await revokeInvitation(db, a.id, new Date())).toBe(false);
  expect((await invited(a.token, "other")).status).toBe(403);
  // 確定応答を受け取れなかった場合も、招待なしでログインできる。
  await login("new");
  expect((await invited(a.token, "new")).status).toBe(200);
});

it("ログイン済み・既存・停止中では招待を消費しない。未登録の確認にはメール表示が必要", async () => {
  await linkOwner(db, "owner", new Date());
  const a = await createInvitation(db, new Date());
  const p = await pending(a.token, "other");
  const { cookie } = await login();
  expect((await p.confirm(cookie + "; " + p.cookie)).status).toBe(409);
  expect((await invited(a.token, "owner")).status).toBe(200);
  await db.prepare("UPDATE google_accounts SET disabled_at='t' WHERE user_id=1").run();
  expect((await invited(a.token, "owner")).status).toBe(403);
  expect((await invited(a.token, "new", "")).status).toBe(403);
  expect((await invited("x".repeat(43), "new")).status).toBe(403);
  expect((await listInvitations(db, new Date()))[0]?.status).toBe("未使用");
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);
});

it.each(["取消", "招待の期限切れ", "確認の期限切れ"])("確認後の%sを確定時に再検査する", async (state) => {
  const a = await createInvitation(db, new Date());
  const p = await pending(a.token, "other");
  const expires = await db.prepare("SELECT expires_at FROM auth_flows").first<string>("expires_at");
  expect(Date.parse(expires!) - Date.now()).toBeGreaterThan(290000);
  expect(Date.parse(expires!) - Date.now()).toBeLessThanOrEqual(300000);
  if (state === "取消") await revokeInvitation(db, a.id, new Date());
  if (state === "招待の期限切れ") await db.prepare("UPDATE invitations SET created_at='2000',expires_at='2001'").run();
  if (state === "確認の期限切れ") await db.prepare("UPDATE auth_flows SET expires_at='2001'").run();
  expect((await p.confirm()).status).toBe(403);
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);
  expect(await db.prepare("SELECT * FROM google_accounts").first()).toBeNull();
  expect(await db.prepare("SELECT * FROM auth_sessions").first()).toBeNull();
  expect(await db.prepare("SELECT * FROM auth_flows").first()).toBeNull();
});

it.each(["同一招待", "同一Google", "二重送信"])("%sの同時確定で利用者・連携・ログインは1件だけ", async (race) => {
  const a = await createInvitation(db, new Date());
  const b = race === "同一Google" ? await createInvitation(db, new Date()) : a;
  const left = await pending(a.token, "left");
  const right = race === "二重送信" ? left : await pending(b.token, race === "同一Google" ? "left" : "right");
  const results = await Promise.all([left.confirm(), right.confirm()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
  expect(results.find((r) => !r.ok)!.headers.getSetCookie().some((v) => v.startsWith(SESSION_COOKIE))).toBe(false);
  expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(2);
  expect(await db.prepare("SELECT count(*) AS n FROM google_accounts").first("n")).toBe(1);
  expect(await db.prepare("SELECT count(*) AS n FROM auth_sessions").first("n")).toBe(1);
  expect(await db.prepare("SELECT * FROM auth_flows").first()).toBeNull();
  const invitations = await listInvitations(db, new Date());
  expect(invitations.filter((i) => i.status === "使用済み")).toHaveLength(1);
  if (race === "同一Google") expect(invitations.filter((i) => i.status === "未使用")).toHaveLength(1);
});

it("最終的なログイン行の作成が失敗しても利用者や連携を残さず、同じ確認からやり直せる", async () => {
  const a = await createInvitation(db, new Date());
  const p = await pending(a.token, "new");
  // セッション書き込みだけをテスト用の制約で失敗させ、実際の batch の巻き戻しを確認する。
  await db.prepare(`CREATE TRIGGER fail_join BEFORE INSERT ON auth_sessions
    BEGIN SELECT RAISE(ABORT, 'test failure'); END`).run();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const failed = await p.confirm();
    expect(failed.status).toBe(500);
    expect(failed.headers.getSetCookie()).toHaveLength(0);
    expect(await db.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);
    expect(await db.prepare("SELECT * FROM google_accounts").first()).toBeNull();
    expect((await listInvitations(db, new Date()))[0]?.status).toBe("未使用");
  } finally {
    logged.mockRestore();
    await db.prepare("DROP TRIGGER fail_join").run();
  }
  expect((await p.confirm()).status).toBe(201);
});

it("確認用 Cookie は認証前と分離し、確認待ちからは Google の応答を再利用できない", async () => {
  const a = await createInvitation(db, new Date());
  const flow = await start();
  const body = { credential: await sign(flow.nonce, { sub: "new", email: "a@example.test" }), invitationToken: a.token };
  const response = await request("auth/google", "POST", body, flow.cookie);
  expect(response.status).toBe(202);
  const { confirmationId } = z.object({ confirmationId: z.string() }).parse(await response.json());
  const pendingCookie = cookieOf(response, FLOW_PREFIX + confirmationId, 300);
  expect(pendingCookie.split("=")[1] === flow.cookie.split("=")[1]).toBe(false);
  for (const cookie of [flow.cookie, pendingCookie]) {
    expect((await request("auth/google", "POST", body, cookie)).status).toBe(401);
  }
  const wrong = FLOW_PREFIX + confirmationId + "=" + flow.cookie.split("=")[1];
  expect((await request("auth/join", "POST", { confirmationId }, wrong)).status).toBe(401);
  expect((await request("auth/join", "POST", { confirmationId }, pendingCookie)).status).toBe(201);
});

async function registerGuest(sub: string) {
  const invitation = await createInvitation(db, new Date());
  const p = await pending(invitation.token, sub);
  expect((await p.confirm()).status).toBe(201);
  return (await listUsers(db, new Date())).find((u) => u.invitationId === invitation.id)!;
}

it("全端末のログアウトは現在の本人だけ。別の利用者・古いタブ・無効化済みのログインから操作できない", async () => {
  await linkOwner(db, "owner", new Date());
  const a = await login();
  const b = await login();
  await registerGuest("guest");
  const other = await login("guest");
  const path = "auth/logout-all";
  expect((await request(path, "POST")).status).toBe(401);
  expect((await request(path, "POST", { userId: 1 }, other.cookie, other.contextId)).status).toBe(400);
  expect((await request(path, "POST", {}, other.cookie, a.contextId)).status).toBe(409);
  expect((await request(path, "POST", {}, a.cookie)).status).toBe(409);
  const res = await request(path, "POST", {}, a.cookie, a.contextId);
  expect(res.status).toBe(200);
  cookieOf(res, SESSION_COOKIE, 0);
  for (const { cookie } of [a, b]) expect((await request("me", "GET", {}, cookie)).status).toBe(401);
  expect((await request("me", "GET", {}, other.cookie)).status).toBe(200);
  const fresh = await login();
  // ミドルウェアで照合した直後に別の操作が失効させた場合も、再ログインを巻き込まない。
  const hash = await tokenHash(a.cookie.split("=")[1]!);
  expect(await logoutAll(db, 1, hash, a.contextId, new Date().toISOString())).toBe(false);
  expect((await request("me", "GET", {}, fresh.cookie)).status).toBe(200);
});

it("利用停止で全端末が失効する。再開後に使用済み招待や古いログインは復活せず、学習の続きに戻れる", async () => {
  await linkOwner(db, "owner", new Date());
  const owner = await login();
  const guest = await registerGuest("guest");
  const a = await login("guest");
  const b = await login("guest");
  const post = (path: string, body: object) => request(path, "POST", body, a.cookie, a.contextId);
  const add = { items: [{ problemId: "abc123_f", title: "F", contestId: "abc123", grade: "hard", note: "継続" }] };
  expect((await post("register", add)).status).toBe(200);
  expect((await post("debug/unlock", { target: "abc123_f" })).status).toBe(200);
  const drawn = await post("sessions", { kind: "ABC" });
  expect(drawn.status).toBe(201);
  const original = await drawn.json();
  const before = await start();
  expect(await changeUser(db, guest, "disable", new Date())).toBe(true);
  expect(await changeUser(db, guest, "disable", new Date())).toBe(false);
  for (const { cookie } of [a, b]) expect((await request("me", "GET", {}, cookie)).status).toBe(401);
  expect((await post("register", add)).status).toBe(401);
  expect((await request("me", "GET", {}, owner.cookie)).status).toBe(200);
  const credential = await sign(before.nonce, { sub: "guest" });
  expect((await request("auth/google", "POST", { credential }, before.cookie)).status).toBe(403);
  const extra = await createInvitation(db, new Date());
  expect((await invited(extra.token, "guest")).status).toBe(403);
  expect((await listInvitations(db, new Date())).map((i) => i.status)).toEqual(["未使用", "使用済み"]);
  expect(await db.prepare("SELECT count(*) AS n FROM auth_sessions WHERE user_id=?").bind(guest.id).first("n")).toBe(0);
  const disabled = (await listUsers(db, new Date()))[1]!;
  expect(disabled.disabledAt).toBeTruthy();
  expect(await changeUser(db, disabled, "enable", new Date())).toBe(true);
  expect(await changeUser(db, disabled, "enable", new Date())).toBe(false);
  expect((await request("me", "GET", {}, a.cookie)).status).toBe(401);
  const fresh = await login("guest");
  expect(await (await request("sessions/current", "GET", {}, fresh.cookie)).json()).toEqual(original);
  expect(await db.prepare("SELECT note FROM attempts WHERE user_id=?").bind(guest.id).first("note")).toBe("継続");
});

it("管理一覧は連携済みの番号と状態だけ。設置者は停止不可、全端末のログアウトは可能", async () => {
  const at = new Date();
  await linkOwner(db, "owner", at);
  const a = await login();
  const b = await login();
  const guest = await registerGuest("guest");
  const [owner] = await listUsers(db, at);
  expect(owner).toEqual({ id: 1, invitationId: null, linkedAt: at.toISOString(), disabledAt: null, loginCount: 2 });
  expect(guest.loginCount).toBe(1);
  expect((await listUsers(db, new Date(at.getTime() + 31 * 86400000))).map((u) => u.loginCount)).toEqual([0, 0]);
  expect(await changeUser(db, owner!, "disable", at)).toBe(false);
  expect(await changeUser(db, { ...guest, invitationId: -1 }, "disable", at)).toBe(false);
  expect((await request("me", "GET", {}, a.cookie)).status).toBe(200);
  expect(await changeUser(db, owner!, "logout-all", at)).toBe(true);
  expect((await request("me", "GET", {}, b.cookie)).status).toBe(401);
  expect((await listUsers(db, at)).map((u) => u.loginCount)).toEqual([0, 1]);
  await login();
});

it("停止とログインの削除は同時に成功するか、どちらも変更されない", async () => {
  const guest = await registerGuest("guest");
  await db.prepare(`CREATE TRIGGER fail_suspension BEFORE UPDATE OF disabled_at ON google_accounts
    BEGIN SELECT RAISE(ABORT, 'test failure'); END`).run();
  try {
    await expect(changeUser(db, guest, "disable", new Date())).rejects.toThrow();
    expect(await listUsers(db, new Date())).toEqual([guest]);
  } finally {
    await db.prepare("DROP TRIGGER fail_suspension").run();
  }
});

it("利用停止とログインが競合しても、停止完了時に使えるログインを残さない", async () => {
  const guest = await registerGuest("guest");
  const flow = await start();
  const credential = await sign(flow.nonce, { sub: "guest" });
  const [response, disabled] = await Promise.all([
    request("auth/google", "POST", { credential }, flow.cookie),
    changeUser(db, guest, "disable", new Date()),
  ]);
  expect(disabled).toBe(true);
  expect([200, 403]).toContain(response.status);
  if (response.status === 200) {
    const cookie = cookieOf(response, SESSION_COOKIE, 2592000);
    expect((await request("me", "GET", {}, cookie)).status).toBe(401);
  }
  expect(await db.prepare("SELECT count(*) AS n FROM auth_sessions").first("n")).toBe(0);
});

it("古い停止操作で無効になったログイン行が残っていても再開のときに消す", async () => {
  const guest = await registerGuest("guest");
  const old = await login("guest");
  await db.prepare("UPDATE google_accounts SET disabled_at = ? WHERE user_id = ?")
    .bind(new Date().toISOString(), guest.id).run();
  const disabled = (await listUsers(db, new Date()))[0]!;
  expect(disabled.loginCount).toBe(0);
  expect(await changeUser(db, disabled, "enable", new Date())).toBe(true);
  expect((await request("me", "GET", {}, old.cookie)).status).toBe(401);
  await login("guest");
});
