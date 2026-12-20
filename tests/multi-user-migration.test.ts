import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";

const sql = (name: string) => readFileSync(new URL("../migrations/" + name + ".sql", import.meta.url), "utf8");

it("0003 は既存ID・プロフィール・未申告の初見・申告履歴を引き継ぎ、所有者をまたぐ参照を拒否する", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(sql("0001_init"));
  db.exec(sql("0002_trivial_grade"));
  db.exec(`
    INSERT INTO profile (id, atcoder_user_id, fresh_targets, updated_at) VALUES (1,'abc','{}','t');
    INSERT INTO cards (id, problem_id, contest_id, problem_index, kind, title, streak, next_review_at, first_grade, origin, created_at)
      VALUES (7,'p','c','F','ABC','title',1,'t','easy','register','t');
    INSERT INTO reg_sessions (id, started_at) VALUES (8,'t');
    INSERT INTO sessions (id, kind, drawn_at) VALUES (9,'ABC','t');
    INSERT INTO session_items VALUES (9,1,'p',7),(9,2,'q',NULL);
    INSERT INTO attempts (id, card_id, kind, reg_session_id, attempted_at, grade, streak_before, streak_after, note)
      VALUES (10,7,'register',8,'t','easy',0,1,'メモ');
    INSERT INTO attempts (id, card_id, kind, session_id, attempted_at, grade, streak_before, streak_after)
      VALUES (11,7,'review',9,'t','hard',1,1);
  `);
  db.exec(sql("0003_multi_user"));
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("SELECT * FROM profile").get()).toMatchObject({ user_id: 1, atcoder_user_id: "abc" });
  expect(db.prepare("SELECT * FROM attempts ORDER BY id").all()).toMatchObject([
    { id: 10, user_id: 1, card_id: 7, reg_session_id: 8, note: "メモ" },
    { id: 11, user_id: 1, card_id: 7, session_id: 9 },
  ]);
  expect(db.prepare("SELECT * FROM session_items ORDER BY position").all()).toMatchObject([
    { user_id: 1, session_id: 9, card_id: 7 }, { user_id: 1, session_id: 9, card_id: null },
  ]);
  db.exec(`
    INSERT INTO users (id) VALUES (2);
    INSERT INTO sessions (id,user_id,kind,drawn_at) VALUES (12,2,'ABC','t');
    INSERT INTO reg_sessions (id,user_id,started_at) VALUES (13,2,'t');
  `);
  for (const invalid of [
    "UPDATE attempts SET session_id=12 WHERE id=11",
    "UPDATE attempts SET reg_session_id=13 WHERE id=10",
    "UPDATE session_items SET session_id=12 WHERE position=2",
    "UPDATE session_items SET user_id=2, session_id=12 WHERE position=1",
    "UPDATE attempts SET user_id=2, session_id=12 WHERE id=11",
  ]) expect(() => db.exec(invalid)).toThrow(/FOREIGN KEY/);
  db.close();
});

it("0005 は元の10表と記録を保持し、Google 連携と手続きの整合性を強制する", () => {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_init", "0002_trivial_grade", "0003_multi_user", "0004_drop_user_ac"]) db.exec(sql(name));
  db.exec("INSERT INTO sessions (user_id,kind,drawn_at) VALUES (1,'ABC','t')");
  db.exec(sql("0005_auth"));
  expect(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()).toEqual({ n: 14 });
  expect(db.prepare("SELECT * FROM sessions").get()).toMatchObject({ user_id: 1, closed_at: null });
  expect(db.prepare("SELECT * FROM google_accounts").all()).toEqual([]);
  db.exec(`
    INSERT INTO users (id) VALUES (2),(3);
    INSERT INTO invitations (token_hash,created_at,expires_at) VALUES ('i','a','b'),('j','a','b');
  `);
  const link = db.prepare("INSERT INTO google_accounts (user_id,sub,invitation_id,linked_at) VALUES (?,?,?,'a')");
  expect(() => link.run(1, "a", 1)).toThrow(/CHECK/);
  expect(() => link.run(2, "a", null)).toThrow(/CHECK/);
  expect(() => link.run(2, "a", 42)).toThrow(/FOREIGN KEY/);
  link.run(1, "a", null);
  expect(() => link.run(1, "b", null)).toThrow(/UNIQUE/);
  expect(() => link.run(2, "a", 1)).toThrow(/UNIQUE/);
  link.run(2, "A", 1);
  expect(() => link.run(3, "c", 1)).toThrow(/UNIQUE/);
  const flow = db.prepare("INSERT INTO auth_flows (flow_hash,nonce_hash,google_sub,invitation_id,expires_at) VALUES (?,?,?,?,'b')");
  flow.run("1", "n", null, null);
  flow.run("2", null, "c", 2);
  expect(() => flow.run("3", "n", "a", 1)).toThrow(/CHECK/);
  expect(() => flow.run("4", null, null, null)).toThrow(/CHECK/);
  expect(() => flow.run("5", null, "a", null)).toThrow(/CHECK/);
  const session = db.prepare("INSERT INTO auth_sessions (token_hash,user_id,context_id,created_at,expires_at) VALUES (?,?,?,'a','b')");
  session.run("s", 1, "ctx");
  expect(() => session.run("t", 3, "other")).toThrow(/FOREIGN KEY/);
  expect(() => session.run("t", 2, "ctx")).toThrow(/UNIQUE/);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  db.close();
});

it("0007 は既存の大小違いの重複を黙って消さず、移行後も1人1問1枚を保証する", () => {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_init", "0002_trivial_grade", "0003_multi_user", "0004_drop_user_ac", "0005_auth", "0006_study_transfers"]) {
    db.exec(sql(name));
  }
  const insert = db.prepare(`INSERT INTO cards
    (user_id, problem_id, contest_id, problem_index, kind, title, streak, next_review_at, first_grade, origin, created_at)
    VALUES (?, ?, 'abc306', 'F', 'ABC', 'F', 0, 't', 'hard', 'register', 't')`);
  insert.run(1, "abc306_f");
  insert.run(1, "ABC306_F");
  expect(() => db.exec(sql("0007_problem_identity"))).toThrow(/UNIQUE/);
  expect(db.prepare("SELECT count(*) n FROM cards").get()).toEqual({ n: 2 });
  db.exec("DELETE FROM cards WHERE problem_id='ABC306_F'");
  db.exec(sql("0007_problem_identity"));
  expect(() => insert.run(1, "ABC306_F")).toThrow(/UNIQUE/);
  db.exec("INSERT INTO users (id) VALUES (2)");
  insert.run(2, "ABC306_F");
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  db.close();
});
