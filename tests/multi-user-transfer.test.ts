import { readdirSync, readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { DEFAULT_PROFILE } from "../src/lib/eligibility";
import { studyArchive } from "../src/shared/schema";
import { MAX_TRANSFER_BYTES } from "../src/shared/transfer";
import { SESSION_COOKIE, tokenHash } from "../src/worker/auth";
import { importArchive, reserveExport } from "../src/worker/db/transfer";
import app from "../src/worker/index";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
let db: D1Database;

beforeAll(async () => {
  platform = await getPlatformProxy<Env>({ persist: false, remoteBindings: false });
  env = { ...platform.env, AUTH_MODE: "google", GOOGLE_CLIENT_ID: "123-test.apps.googleusercontent.com", DEBUG_TOOLS: "1" };
  db = env.DB;
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const statements = unstable_splitSqlQuery(readFileSync(new URL(name, dir), "utf8"));
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
  await db.batch([
    db.prepare("INSERT INTO users (id) VALUES (2)"),
    db.prepare("INSERT INTO invitations (token_hash, created_at, expires_at) VALUES ('test-invite','2025','2026')"),
    db.prepare("INSERT INTO google_accounts (user_id,sub,invitation_id,linked_at) VALUES (1,'s1',null,'t'),(2,'s2',1,'t')"),
    db.prepare("INSERT INTO auth_sessions VALUES (?,1,'ctx1','2020','2099'),(?,1,'other','2020','2099'),(?,2,'ctx2','2020','2099')")
      .bind(await tokenHash("ctx1"), await tokenHash("other"), await tokenHash("ctx2")),
    db.prepare("INSERT INTO contests VALUES ('abc306','test',1,1,'ABC','t')"),
    db.prepare("INSERT INTO problems (id,contest_id,problem_index,index_norm,kind,title,synced_at) VALUES ('abc306_f','abc306','F','F','ABC','F','t')"),
  ]);
}, 15000);

beforeEach(async () => {
  await db.batch(["cards", "sessions", "reg_sessions", "profile", "study_transfers", "app_meta"]
    .map((table) => db.prepare("DELETE FROM " + table)));
});
afterAll(async () => platform?.dispose());

function request(context: string, path: string, body?: object, cookie = context, headers: Record<string, string> = {}) {
  return app.request("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Origin: "http://localhost",
      Cookie: SESSION_COOKIE + "=" + cookie, "X-Drill-Context": context, ...headers },
    body: body && JSON.stringify(body),
  }, env);
}
const a = (path: string, body?: object) => request("ctx1", path, body);
const b = (path: string, body?: object) => request("ctx2", path, body);
const confirmImport = (file: object, id: number) =>
  request("ctx2", "transfer/import", file, "ctx2", { "X-Drill-Discard-Session": String(id) });
const register = { items: [{ problemId: "abc123_d", title: "D", contestId: "abc123", note: "復習のメモ", grade: "hard" }] };
const sample = studyArchive.parse(JSON.parse(readFileSync(new URL("../docs/atcoder-drill-sample.json", import.meta.url), "utf8")));

async function drawForB() {
  const response = await b("sessions", { kind: "ABC" });
  expect(response.status).toBe(201);
  return (await response.json() as { session: { id: number } }).session.id;
}

async function archive() {
  const res = await a("transfer/export", {});
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Content-Disposition")).toContain("attachment");
  return studyArchive.parse(await res.json());
}

it("出題中の初見・復習、申告、メモとプロフィールを別の利用者に新しい ID で復元できる", async () => {
  expect((await a("register", register)).status).toBe(200);
  await a("debug/unlock", { target: "abc123_d" });
  await db.prepare(`INSERT INTO profile (user_id, atcoder_user_id, fresh_targets, updated_at)
    VALUES (1, 'owner_id', ?, ?)`).bind(JSON.stringify(DEFAULT_PROFILE.targets), new Date().toISOString()).run();
  const { session } = await (await a("sessions", { kind: "ABC" })).json() as { session: { id: number } };
  const file = await archive();
  expect(file.sessions[0]?.items).toMatchObject([{ cardRef: null }, { cardRef: 1 }]);
  expect((await b("transfer/preview", file)).status).toBe(200);
  expect(await (await b("transfer")).json()).toMatchObject({ canImport: true });
  expect((await b("transfer/import", file)).status).toBe(201);
  const copy = studyArchive.parse(await (await b("transfer/export", {})).json());
  expect({ ...copy, exportedAt: file.exportedAt }).toEqual(file);
  const current = await (await b("sessions/current")).json() as { session: { id: number } };
  expect(current.session.id).not.toBe(session.id);
  expect((await b("sessions/current/items/1/grade", { sessionId: session.id, grade: "hard" })).status).toBe(404);
  for (const position of [1, 2]) {
    expect((await b("sessions/current/items/" + position + "/grade", { sessionId: current.session.id, grade: "easy" })).status).toBe(200);
  }
  expect(await (await b("sessions/current")).json()).toEqual({ session: null });
  expect(await (await a("sessions/current")).json()).toMatchObject({ session: { id: session.id } });
  expect(await db.prepare("PRAGMA foreign_key_check").all().then((r) => r.results)).toEqual([]);
});

it("出力に他人の情報やログインは含めない。本人以外の Cookie・古いタブから操作できない", async () => {
  await b("register", register);
  const file = await archive();
  expect(file).toEqual({ format: "atcoder-drill", version: 1, exportedAt: expect.any(String),
    cards: [], sessions: [], regSessions: [], attempts: [], profile: null });
  for (const path of ["transfer/export", "transfer/preview", "transfer/import"]) {
    expect((await request("ctx1", path, {}, "ctx2")).status).toBe(409);
    expect((await request("ctx1", path, {}, "missing")).status).toBe(401);
  }
  expect((await a("transfer/export", { userId: 2 })).status).toBe(400);
});

it("進行中の申告済みの初見と卒業状態を保持し、移行後の再送でも重複しない", async () => {
  await a("register", register);
  await a("debug/unlock", { target: "abc123_d" });
  const { session } = await (await a("sessions", { kind: "ABC" })).json() as { session: { id: number } };
  const path = "sessions/current/items/1/grade";
  expect((await a(path, { sessionId: session.id, grade: "trivial", note: "卒業" })).status).toBe(200);
  const file = await archive();
  expect(file.attempts[1]).toMatchObject({ kind: "fresh", sessionRef: 1, cardRef: 2, note: "卒業" });
  expect((await b("transfer/import", file)).status).toBe(201);
  const current = await (await b("sessions/current")).json() as { session: { id: number } };
  expect((await b(path, { sessionId: current.session.id, grade: "failed" })).status).toBe(200);
  const copy = studyArchive.parse(await (await b("transfer/export", {})).json());
  expect({ ...copy, exportedAt: file.exportedAt }).toEqual(file);
});

it("2 MB を超える日本語メモ付きの履歴を分割して取り込み、順序と内容を保つ", async () => {
  await a("register", register);
  const file = await archive();
  const first = file.attempts[0]!;
  for (let i = 0; i < 750; i++) {
    file.attempts.push({ ...first, kind: "review", regSessionRef: null, note: String(i).padEnd(1000, "あ") });
  }
  expect((await b("transfer/import", file)).status).toBe(201);
  const copy = studyArchive.parse(await (await b("transfer/export", {})).json());
  expect(copy.attempts).toEqual(file.attempts);
});

it("複数端末で書き出しを同時実行しても合計3回。学習時計ではリセットできない", async () => {
  const responses = await Promise.all(["ctx1", "other", "ctx1", "other", "ctx1"].map((ctx) => request(ctx, "transfer/export", {})));
  expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 429, 429]);
  await a("debug/clock", { addDays: 30 });
  expect((await a("transfer/export", {})).status).toBe(429);
  expect(await (await a("transfer")).json()).toMatchObject({ canExport: false, retries: 0 });
  expect((await b("transfer/export", {})).status).toBe(200);
});

it("D1 の枠は最初の時刻に固定。10分・168時間のちょうど境界で判定が変わる", async () => {
  const at = Date.parse("2026-05-01T00:00:00.000Z");
  const claim = (ms: number) => reserveExport(db, 1, new Date(at + ms));
  expect(await claim(0)).toBe(true);
  expect(await claim(599999)).toBe(true);
  expect(await claim(600000)).toBe(false);
  expect(await claim(604799999)).toBe(false);
  expect(await claim(604800000)).toBe(true);
  expect(await db.prepare("SELECT export_count FROM study_transfers WHERE user_id=1").first("export_count")).toBe(1);
});

it("不正なファイル、未同期の初見問題、確認後に作ったプロフィールの上書きを拒否する", async () => {
  await a("sessions", { kind: "ABC" });
  const file = await archive();
  expect((await b("transfer/preview", file)).status).toBe(200);
  for (const invalid of [{ ...file, version: 2 }, { ...file, userId: 1 }, { ...file, sessions: [...file.sessions, ...file.sessions] }]) {
    expect((await b("transfer/import", invalid)).status).toBe(400);
  }
  file.sessions[0]!.items[0]!.problemId = "absent";
  expect((await b("transfer/import", file)).status).toBe(409);
  file.sessions[0]!.items[0]!.problemId = "abc306_f";
  await db.prepare("INSERT INTO profile (user_id, fresh_targets, updated_at) VALUES (2, '{}','t')").run();
  expect((await b("transfer/import", file)).status).toBe(409);
  expect(await (await b("sessions/current")).json()).toEqual({ session: null });
  expect((await b("transfer/preview", { large: "x".repeat(MAX_TRANSFER_BYTES) })).status).toBe(413);
});

it("同時取り込みで2つのファイルが混ざらず、既存の書き出し枠も変えない", async () => {
  await a("register", register);
  const one = await archive();
  const two = structuredClone(one);
  two.cards[0]!.problemId = "abc123_e";
  await b("transfer/export", {});
  const result = await Promise.all([b("transfer/import", one), b("transfer/import", two)]);
  expect(result.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await db.prepare("SELECT count(*) AS n FROM cards WHERE user_id=2").first("n")).toBe(1);
  expect(await (await b("transfer")).json()).toMatchObject({ retries: 2, canImport: false });
});

it("未申告の出題だけなら確認可能。本人が同意した出題だけを取り消し、docs の見本を復元する", async () => {
  const id = await drawForB();
  expect(await (await b("transfer")).json()).toMatchObject({ canImport: true, pendingSessionId: id });
  expect(await (await b("transfer/preview", sample)).json()).toMatchObject({
    cards: 2, attempts: 3, inProgress: false, pendingSessionId: id,
  });
  expect((await b("transfer/import", sample)).status).toBe(409);
  expect((await confirmImport(sample, id + 1)).status).toBe(409);
  expect((await confirmImport(sample, 0)).status).toBe(400);
  expect((await b("transfer/import", { ...sample, discardSessionId: id })).status).toBe(400);
  expect((await confirmImport({ ...sample, cards: [], attempts: [] }, id)).status).toBe(400);
  expect(await (await b("sessions/current")).json()).toMatchObject({ session: { id } });
  expect((await confirmImport(sample, id)).status).toBe(201);
  expect(await (await b("sessions/current")).json()).toEqual({ session: null });
  const copy = studyArchive.parse(await (await b("transfer/export", {})).json());
  expect({ ...copy, exportedAt: sample.exportedAt }).toEqual(sample);
});

it("取り込み元の出題を復元し、前の同意では新しい出題を取り消せない", async () => {
  await a("sessions", { kind: "ABC" });
  const file = await archive();
  const id = await drawForB();
  expect((await confirmImport(file, id)).status).toBe(201);
  const current = await (await b("sessions/current")).json() as { session: { id: number } };
  expect(current.session.id).not.toBe(id);
  expect((await confirmImport(sample, id)).status).toBe(409);
  // API の事前確認を通過した直後に別の取り込みが確定しても、batch 内で再検査する。
  expect(await importArchive(db, 2, sample, id)).toBe(false);
  expect(await importArchive(db, 2, sample, null)).toBe(false);
  expect(await (await b("sessions/current")).json()).toMatchObject({ session: { id: current.session.id } });
  expect(await (await b("transfer")).json()).toMatchObject({ canImport: true, pendingSessionId: current.session.id });
});

it("未申告の出題に加え、保存済みのプロフィールや登録セッションがある場合は同意しても取り込めない", async () => {
  const id = await drawForB();
  await db.prepare("INSERT INTO profile (user_id, fresh_targets, updated_at) VALUES (2, '{}','t')").run();
  expect((await confirmImport(sample, id)).status).toBe(409);
  await db.prepare("DELETE FROM profile WHERE user_id=2").run();
  await db.prepare("INSERT INTO reg_sessions (user_id, started_at) VALUES (2,'t')").run();
  expect((await confirmImport(sample, id)).status).toBe(409);
  expect(await (await b("sessions/current")).json()).toMatchObject({ session: { id } });
});

it("プレビュー後に申告した記録や、カードを削除した後の完了済み出題を残す", async () => {
  const id = await drawForB();
  expect((await b("transfer/preview", sample)).status).toBe(200);
  expect((await b("sessions/current/items/1/grade", { sessionId: id, grade: "easy" })).status).toBe(200);
  expect((await confirmImport(sample, id)).status).toBe(409);
  expect(await db.prepare("SELECT count(*) AS n FROM attempts WHERE user_id=2").first("n")).toBe(1);
  await db.prepare("DELETE FROM cards WHERE user_id=2").run();
  expect((await b("transfer/preview", sample)).status).toBe(409);
});

it("申告の挿入失敗で全体が巻き戻り、同じデータを改めて取り込める", async () => {
  await a("register", register);
  const file = await archive();
  const id = await drawForB();
  await db.prepare(`CREATE TRIGGER fail_transfer BEFORE INSERT ON attempts
    BEGIN SELECT RAISE(ABORT, 'test failure'); END`).run();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await confirmImport(file, id)).status).toBe(500);
    expect(await (await b("transfer")).json()).toMatchObject({ canImport: true, pendingSessionId: id });
    expect(await (await b("sessions/current")).json()).toMatchObject({ session: { id, items: [{ problemId: "abc306_f" }] } });
  } finally {
    log.mockRestore();
    await db.prepare("DROP TRIGGER fail_transfer").run();
  }
  expect((await confirmImport(file, id)).status).toBe(201);
});

it("カードを削除しても残る登録履歴を区別し、履歴だけのファイルで出題を消せない", async () => {
  await a("register", register);
  await db.prepare("DELETE FROM cards WHERE user_id=1").run();
  const file = await archive();
  expect(file.regSessions).toHaveLength(1);
  expect(await (await a("transfer")).json()).toMatchObject({ canImport: false, importBlockedBy: "registrations" });
  expect(await (await b("transfer/preview", file)).json()).toMatchObject({ cards: 0, regSessions: 1 });
  const id = await drawForB();
  expect((await b("transfer/preview", file)).status).toBe(400);
  expect((await confirmImport(file, id)).status).toBe(400);
  expect(await (await b("sessions/current")).json()).toMatchObject({ session: { id } });
  expect(await (await b("transfer")).json()).toMatchObject({ canImport: true, importBlockedBy: null });
});

it("未申告の初見を大小違いの問題 ID で復元しても正式な URL で申告できる", async () => {
  await a("sessions", { kind: "ABC" });
  const file = await archive();
  file.sessions[0]!.items[0]!.problemId = "ABC306_F";
  expect((await b("transfer/import", file)).status).toBe(201);
  const { session } = await (await b("sessions/current")).json() as { session: { id: number } };
  expect(session).toMatchObject({ items: [{ problemId: "abc306_f" }] });
  expect((await b("sessions/current/items/1/grade", { sessionId: session.id, grade: "easy" })).status).toBe(200);
  const copy = studyArchive.parse(await (await b("transfer/export", {})).json());
  expect(copy.cards).toMatchObject([{ problemId: "abc306_f" }]);
  expect(copy.sessions[0]?.items[0]).toMatchObject({ problemId: "abc306_f", cardRef: 1 });
});
