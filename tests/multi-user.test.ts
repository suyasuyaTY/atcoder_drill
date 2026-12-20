import { readdirSync, readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../src/worker/types";
import app from "../src/worker/index";
import * as sessions from "../src/worker/db/sessions";
import * as problems from "../src/worker/db/problems";
import { studyArchive } from "../src/shared/schema";

// テストだけで認証後のIDを差し替える。HTTPの入力では利用者を選べない。
vi.mock("../src/worker/auth", async (load) => {
  const actual = await load<typeof import("../src/worker/auth")>();
  const auth: MiddlewareHandler<AppEnv> = (c, next) => actual.auth(c, async () => {
    if ((c.env as TestEnv).testUserId === 2) c.set("userId", 2);
    await next();
  });
  return { ...actual, auth };
});

type TestEnv = Env & { testUserId: number };
let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;

beforeAll(async () => {
  platform = await getPlatformProxy<Env>({ persist: false, remoteBindings: false });
  const db = platform.env.DB;
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    const statements = unstable_splitSqlQuery(readFileSync(new URL(name, dir), "utf8"));
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
  await db.prepare("INSERT INTO users (id) VALUES (2)").run();
  for (const [id, kind] of [["abc306", "ABC"], ["dp", "OTHER"]] as const) {
    await db.prepare("INSERT INTO contests VALUES (?, ?, 1, 1, ?, 't')").bind(id, id, kind).run();
    await db.prepare(`INSERT INTO problems (id, contest_id, problem_index, index_norm, kind, title, synced_at)
      VALUES (?, ?, 'F', 'F', ?, ?, 't')`).bind(id + "_f", id, kind, id).run();
  }
}, 15_000);

beforeEach(async () => {
  vi.restoreAllMocks();
  const db = platform.env.DB;
  await db.batch([
    db.prepare("DELETE FROM cards"),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM reg_sessions"),
    db.prepare("DELETE FROM profile"),
    db.prepare("DELETE FROM study_transfers"),
  ]);
});

afterAll(async () => platform?.dispose());

function asUser(testUserId: number) {
  return async (path: string, method = "GET", body?: object, status = 200) => {
    const env: TestEnv = { ...platform.env, AUTH_MODE: "none", DEBUG_TOOLS: "1", testUserId };
    const res = await app.request("/api/" + path, {
      method, headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    }, env);
    const data = await res.json();
    expect(res.status, method + " " + path + " " + JSON.stringify(data)).toBe(status);
    return data;
  };
}
const a = asUser(1);
const b = asUser(2);

it("登録の検索はコンテスト、問題の略記、ID、URLで同じ登録状態を返す", async () => {
  const lookup = (q: string) => a("register/lookup?q=" + encodeURIComponent(q));
  await a("register", "POST", { items: [{ problemId: "abc306_f", grade: "easy" }] });
  const problem = { id: "abc306_f", cardId: expect.any(Number) };
  expect(await lookup("aBc306")).toMatchObject({ target: "contest", problems: [problem] });
  for (const q of ["ABC306 F", "abc306f", "abc306-F", "AbC306_F", "https://atcoder.jp/contests/ABC306/tasks/ABC306_F"]) {
    expect(await lookup(q)).toMatchObject({ target: "problem", problems: [problem], manual: null });
  }
  expect(await b("register/lookup?q=ABC306f")).toMatchObject({ problems: [{ cardId: null }] });
  expect(await lookup("ABC999 Z")).toMatchObject({ target: "problem", problems: [], manual: null });
  expect(await lookup("https://atcoder.jp/contests/abc999/tasks/abc999_z")).toMatchObject({
    manual: { problemId: "abc999_z", contestId: "abc999" },
  });
});

it("記号と問題 ID が異なるときも実際の問題を使う", async () => {
  const db = platform.env.DB;
  await db.prepare(`INSERT INTO problems (id,contest_id,problem_index,index_norm,kind,title,synced_at)
    VALUES ('abc306_h','abc306','Ex','H','ABC','Extra','t')`).run();
  try {
    expect(await a("register/lookup?q=ABC306+eX")).toMatchObject({
      target: "problem", problems: [{ id: "abc306_h", problemIndex: "Ex" }], manual: null,
    });
  } finally {
    await db.prepare("DELETE FROM problems WHERE id='abc306_h'").run();
  }
});

it("同じ問題を別々に登録し、一覧・履歴・集計・編集・削除は本人だけに作用する", async () => {
  const add = (note: string) => ({ items: [{ problemId: "dp_f", grade: "hard", note }] });
  const result = z.object({ registered: z.tuple([z.object({ cardId: z.int() })]) });
  const ca = result.parse(await a("register", "POST", add("A"))).registered[0].cardId;
  expect(await b("table?kind=OTHER")).toMatchObject({ rows: [] });
  expect(await b("register/recent")).toMatchObject({ items: [] });
  expect(await b("home")).toMatchObject({ grass: { total: 0 } });
  const cb = result.parse(await b("register", "POST", add("B"))).registered[0].cardId;
  expect(cb).not.toBe(ca);
  expect(await b("table?kind=OTHER")).toMatchObject({ rows: [{ problems: [{ cardId: cb }] }] });
  await b("cards/" + ca, "GET", undefined, 404);
  await b("cards/" + ca + "/graduate", "POST", {}, 404);
  await b("cards/" + ca, "DELETE", undefined, 404);
  await b("register/items/" + ca, "DELETE", undefined, 404);
  await b("register/items/" + ca, "PUT", { grade: "failed" }, 404);
  await b("register/items/" + cb, "PUT", { grade: "easy" });
  expect(await b("cards/" + cb)).toMatchObject({ attempts: [{ grade: "easy", note: "B" }] });
  await b("register/items/" + cb, "DELETE");
  expect(await a("cards/" + ca)).toMatchObject({ attempts: [{ grade: "hard", note: "A" }] });
  await a("cards/" + ca + "/graduate", "POST", {});
  expect(await a("home")).toMatchObject({ stats: { graduated: 1 } });
  await a("cards/" + ca, "DELETE");
});

it("プロフィール未設定でも抽選でき、他人の出題・申告や古いタブの再送は影響しない", async () => {
  const draw = async (user: typeof a) => {
    const response = await user("sessions", "POST", { kind: "ABC" }, 201);
    return z.object({ session: z.object({ id: z.int() }) }).parse(response).session;
  };
  const grade = "sessions/current/items/1/grade";
  const first = await draw(a);
  await a("sessions", "POST", { kind: "ABC" }, 409);
  await a(grade, "POST", { grade: "easy" }, 400);
  expect(await b("register/lookup?q=abc306_f")).toMatchObject({ problems: [{ inSession: false, freshTarget: true }] });
  expect(await b("sessions/current")).toMatchObject({ session: null });
  const other = await draw(b);
  expect(other.id).not.toBe(first.id);
  await b(grade, "POST", { sessionId: first.id, grade: "hard" }, 404);
  await a(grade, "POST", { sessionId: first.id, grade: "easy", note: "A" });
  expect(await b("home")).toMatchObject({ openSession: { id: other.id, graded: 0 } });
  expect(await b("home")).toMatchObject({ stats: { freshCandidates: 1 } });
  await b(grade, "POST", { sessionId: other.id, grade: "hard", note: "B" });
  await b(grade, "POST", { sessionId: first.id, grade: "easy" }, 404);
  await a("debug/unlock", "POST", { target: "abc306_f" });
  expect(await b("home")).toMatchObject({ stats: { unlocked: 0 } });
  const next = await draw(a);
  const retry = await a(grade, "POST", { sessionId: first.id, grade: "easy", note: "A" });
  expect(retry).toMatchObject({ result: { note: "A" } });
  expect(await a("sessions/current")).toMatchObject({ session: { items: [{ result: null }] } });
  await a(grade, "POST", { sessionId: next.id, grade: "easy" });
  expect(await a("home")).toMatchObject({ stats: { graduated: 1 } });
  expect(await b("home")).toMatchObject({ stats: { graduated: 0 } });
});

it("プロフィールと表示名を利用者ごとに保存する", async () => {
  const settings = { targets: { ABC: [], ARC: [], AGC: [], OTHER: [] }, minDifficulty: null, maxDifficulty: null };
  await a("profile", "PUT", { ...settings, freshQuota: 0, atcoderUserId: "alice" });
  expect(await b("profile")).toMatchObject({ freshQuota: 2 });
  await b("profile", "PUT", { ...settings, freshQuota: 1, atcoderUserId: "bob" });
  await a("profile", "PUT", { ...settings, freshQuota: 3, atcoderUserId: "alice" });
  expect(await a("profile")).toMatchObject({ freshQuota: 3 });
  expect(await a("me?userId=2")).toMatchObject({ atcoderUserId: "alice" });
  expect(await b("me")).toMatchObject({ atcoderUserId: "bob" });
});

it("デバッグのサンプル登録も本人に限定し、同じ問題を両者に追加できる", async () => {
  expect(await a("debug/sample", "POST", {})).toMatchObject({ inserted: 1 });
  expect(await b("register/recent")).toMatchObject({ items: [] });
  expect(await b("debug/sample", "POST", {})).toMatchObject({ inserted: 1 });
  expect(await a("register/recent")).toMatchObject({ items: [{ problemId: "abc306_f" }] });
});

const addF = { items: [{ problemId: "abc306_f", grade: "hard", note: "最初のメモ" }] };
const gradePath = "sessions/current/items/1/grade";
const drawABC = async () => z.object({ session: z.object({ id: z.int() }) })
  .parse(await a("sessions", "POST", { kind: "ABC" }, 201)).session.id;

// 候補を読んだ後、出題を書き込む直前に別のリクエストを確定させる。
function beforeDrawSaved(run: () => Promise<unknown>) {
  const save = sessions.createSession;
  vi.spyOn(sessions, "createSession").mockImplementationOnce(async (...args) => {
    await run();
    return save(...args);
  });
}

it("抽選中に初見が登録されたら、同時に選ばれた復習も含めて出題を残さない", async () => {
  await a("register", "POST", { items: [{ problemId: "abc305_f", contestId: "abc305", title: "F", grade: "hard" }] });
  await a("debug/unlock", "POST", { target: "abc305_f" });
  beforeDrawSaved(() => a("register", "POST", addF));
  await a("sessions", "POST", { kind: "ABC" }, 409);
  expect(await a("sessions/current")).toEqual({ session: null });
  const file = studyArchive.parse(await a("transfer/export", "POST"));
  expect(file.attempts[1]?.note).toBe("最初のメモ");
  expect(file.sessions).toEqual([]);
  await b("transfer/preview", "POST", file);
  const sessionId = await drawABC();
  expect(await a(gradePath, "POST", { sessionId, grade: "easy" })).toMatchObject({ sessionClosed: true });
});

it("登録可否の確認後に初見を引いても、登録の一部や空の登録履歴を残さない", async () => {
  const read = problems.problemIdsInOpenSession;
  let sessionId = 0;
  vi.spyOn(problems, "problemIdsInOpenSession").mockImplementationOnce(async (...args) => {
    const previous = await read(...args);
    sessionId = await drawABC();
    return previous;
  });
  await a("register", "POST", { items: [{ problemId: "dp_f", grade: "easy" }, ...addF.items] }, 409);
  expect(await a("transfer/export", "POST")).toMatchObject({ cards: [], regSessions: [], attempts: [] });
  expect(await a(gradePath, "POST", { sessionId, grade: "hard" })).toMatchObject({ sessionClosed: true });
});

it("復習の抽選後に卒業したカードを出題に含めない", async () => {
  const { registered } = z.object({ registered: z.tuple([z.object({ cardId: z.int() })]) })
    .parse(await a("register", "POST", addF));
  await a("debug/unlock", "POST", { target: "abc306_f" });
  beforeDrawSaved(() => a("cards/" + registered[0].cardId + "/graduate", "POST"));
  await a("sessions", "POST", { kind: "ABC" }, 409);
  expect(await a("sessions/current")).toEqual({ session: null });
  const file = studyArchive.parse(await a("transfer/export", "POST"));
  expect(file.attempts).toMatchObject([{ note: "最初のメモ" }, { kind: "manual" }]);
  await b("transfer/preview", "POST", file);
});

it("最後の申告を読み取った直後に別の申告が確定しても、両方に保存済みの結果を返す", async () => {
  const sessionId = await drawABC();
  const read = sessions.sessionItems;
  let first: unknown;
  vi.spyOn(sessions, "sessionItems").mockImplementationOnce(async (...args) => {
    const previous = await read(...args);
    first = await a(gradePath, "POST", { sessionId, grade: "easy", note: "保存済み" });
    return previous;
  });
  const retry = await a(gradePath, "POST", { sessionId, grade: "hard" });
  expect(retry).toEqual(first);
  expect(retry).toMatchObject({ result: { note: "保存済み" }, sessionClosed: true });
  expect(await a("transfer/export", "POST")).toMatchObject({ attempts: [{ grade: "easy" }] });
});

it("表記の違う手入力カードも同期後は登録済み。正式な URL と利用者ごとの履歴を保つ", async () => {
  const db = platform.env.DB;
  const item = { problemId: "abc995_f", title: "手入力", contestId: "abc995", grade: "easy" };
  await a("register", "POST", { items: [item] });
  await db.prepare(`INSERT INTO problems (id,contest_id,problem_index,index_norm,kind,title,synced_at)
    VALUES ('ABC995_F','abc306','G','G','ABC','同期済み','t')`).run();
  try {
    expect(await a("home")).toMatchObject({ stats: { freshCandidates: 1 } });
    expect(await b("home")).toMatchObject({ stats: { freshCandidates: 2 } });
    const lookup = await a("register/lookup?q=abc995_f");
    expect(lookup).toMatchObject({ problems: [{ id: "ABC995_F", cardId: expect.any(Number), freshTarget: false }] });
    expect(await a("table?kind=ABC")).toMatchObject({ rows: [{ problems: expect.arrayContaining([
      expect.objectContaining({ id: "ABC995_F", cardId: expect.any(Number) }),
    ]) }] });
    expect(await a("register/recent")).toMatchObject({ items: [{ problemId: "ABC995_F", title: "同期済み" }] });
    await a("debug/unlock", "POST", { target: "ABC995_F" });
    const sessionId = await drawABC();
    expect(await a("sessions/current")).toMatchObject({ session: { items: [
      { problemId: "abc306_f" }, { problemId: "ABC995_F", source: "review" },
    ] } });
    await a(gradePath, "POST", { sessionId, grade: "easy" });
    await a("sessions/current/items/2/grade", "POST", { sessionId, grade: "easy" });
    const file = studyArchive.parse(await a("transfer/export", "POST"));
    expect(file.cards).toHaveLength(2);
    await b("transfer/import", "POST", file, 201);
    expect(await b("home")).toMatchObject({ stats: { freshCandidates: 0 } });
  } finally {
    await db.prepare("DELETE FROM problems WHERE id='ABC995_F'").run();
  }
});

it("コンテストの検索は50文字までの部分一致。英字の大小を区別せず記号もそのまま扱う", async () => {
  const db = platform.env.DB;
  const search = (q: string) => a("contests?q=" + encodeURIComponent(q));
  await db.prepare("UPDATE contests SET title=? WHERE id='dp'").bind("あ".repeat(50) + "_100%").run();
  try {
    for (const q of ["あ".repeat(50), "DP", "_100%"]) {
      expect(await search(q)).toMatchObject({ contests: [{ id: "dp" }] });
    }
    for (const q of ["a".repeat(50), "_".repeat(25), "0%0"]) expect(await search(q)).toEqual({ contests: [] });
  } finally {
    await db.prepare("UPDATE contests SET title='dp' WHERE id='dp'").run();
  }
});

it("抽選中に初回申告を直して解禁日が先に延びたカードは出題しない", async () => {
  const { registered } = z.object({ registered: z.tuple([z.object({ cardId: z.int() })]) })
    .parse(await a("register", "POST", addF));
  await a("debug/unlock", "POST", { target: "abc306_f" });
  beforeDrawSaved(() => a("register/items/" + registered[0].cardId, "PUT", { grade: "easy" }));
  await a("sessions", "POST", { kind: "ABC" }, 409);
  expect(await a("sessions/current")).toEqual({ session: null });
  expect(await a("transfer/export", "POST")).toMatchObject({ attempts: [{ grade: "easy", note: "最初のメモ" }] });
});

it("その他のコンテストでも、正式な表記と大小だけ違うカードを問題表に表示する", async () => {
  const db = platform.env.DB;
  await db.prepare("UPDATE problems SET id='DP_F' WHERE id='dp_f'").run();
  try {
    const result = await a("register", "POST", { items: [{ problemId: "dp_f", grade: "hard" }] });
    expect(result).toMatchObject({ registered: [{ problemId: "DP_F" }] });
    await db.prepare("UPDATE cards SET contest_id='DP', problem_id='dp_f' WHERE user_id=1").run();
    expect(await a("table?kind=OTHER")).toMatchObject({ rows: [
      { contestId: "dp", problems: [{ id: "DP_F", cardId: expect.any(Number) }] },
    ] });
    expect(await b("table?kind=OTHER")).toMatchObject({ rows: [] });
  } finally {
    await db.prepare("UPDATE problems SET id='dp_f' WHERE id='DP_F'").run();
  }
});
