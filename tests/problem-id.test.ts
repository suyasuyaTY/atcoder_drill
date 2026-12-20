import { describe, expect, it } from "vitest";
import { contestQuery, guessProblemIndex, parseProblemInput, problemUrl } from "../src/lib/problem-id";

describe("parseProblemInput", () => {
  it.each([
    "https://atcoder.jp/contests/abc306",
    "https://atcoder.jp/contests/abc306/",
    "https://atcoder.jp/contests/abc306/tasks",
    "https://atcoder.jp/contests/abc306/submissions/me",
    "https://atcoder.jp/contests/abc306?lang=ja",
    "http://atcoder.jp/contests/abc306",
    "  https://atcoder.jp/contests/abc306  ",
    "atcoder.jp/contests/abc306",
    "ABC306",
    "abc306",
  ])("コンテスト: %s", (input) => {
    expect(parseProblemInput(input)).toEqual({ type: "contest", contestId: "abc306" });
  });

  it.each([
    "https://atcoder.jp/contests/abc306/tasks/abc306_d",
    "https://atcoder.jp/contests/abc306/tasks/abc306_d?lang=en",
    "https://atcoder.jp/contests/abc306/tasks/abc306_d#editorial",
    "HTTPS://ATCODER.JP/CONTESTS/abc306/TASKS/abc306_d",
  ])("問題（URL）: %s", (input) => {
    expect(parseProblemInput(input)).toEqual({
      type: "problem",
      contestId: "abc306",
      problemId: "abc306_d",
    });
  });

  it("URL のコンテストと問題 ID の接頭辞が違ってもよい（ARC と同時開催の ABC など）", () => {
    expect(parseProblemInput("https://atcoder.jp/contests/abc042/tasks/arc058_a")).toEqual({
      type: "problem",
      contestId: "abc042",
      problemId: "arc058_a",
    });
  });

  it("短縮形の問題 ID は、コンテストを決めずに返す（問題表から引く）", () => {
    expect(parseProblemInput("abc306_d")).toEqual({ type: "problem", contestId: null, problemId: "abc306_d" });
    expect(parseProblemInput("ABC306_D")).toEqual({ type: "problem", contestId: null, problemId: "abc306_d" });
    expect(parseProblemInput("typical90_a")).toEqual({
      type: "problem",
      contestId: null,
      problemId: "typical90_a",
    });
  });

  it.each([
    ["ABC216 F", "abc216_f"],
    ["  aBc216　f  ", "abc216_f"],
    ["abc216f", "abc216_f"],
    ["ABC216-F", "abc216_f"],
    ["ABC216_F", "abc216_f"],
    ["arc058A", "arc058_a"],
    ["AGC028 F2", "agc028_f2"],
    ["ABC306Ex", "abc306_ex"],
    ["dp A", "dp_a"],
  ])("問題の略記 %s を %s として検索する", (input, problemId) => {
    expect(parseProblemInput(input)).toEqual({ type: "problem", contestId: null, problemId });
  });

  it("数字と英字が続く他のコンテスト ID を問題と誤認しない", () => {
    expect(parseProblemInput("APG4b")).toEqual({ type: "contest", contestId: "apg4b" });
  });

  it("URL の ID は大文字小文字をそのまま残す（APG4b など大文字を含むコンテストがある）", () => {
    expect(parseProblemInput("https://atcoder.jp/contests/APG4b")).toEqual({ type: "contest", contestId: "APG4b" });
    expect(parseProblemInput("https://atcoder.jp/contests/DEGwer2023/tasks/1202Contest_a")).toEqual({
      type: "problem",
      contestId: "DEGwer2023",
      problemId: "1202Contest_a",
    });
  });

  it("ハイフンを含むコンテスト", () => {
    expect(parseProblemInput("https://atcoder.jp/contests/jsc2019-qual/tasks/jsc2019_qual_a")).toEqual({
      type: "problem",
      contestId: "jsc2019-qual",
      problemId: "jsc2019_qual_a",
    });
  });

  it.each([
    "",
    "   ",
    "https://example.com/contests/abc306",
    "https://atcoder.jp/",
    "https://atcoder.jp/contests/",
    "https://atcoder.jp/users/someone",
    "https://atcoder.jp/contests/abc306/tasks/",
    "https://atcoder.jp/contests/abc306/TASKS/",
    "abc 306",
    "abc306;drop",
    "https://atcoder.jp.evil.example/contests/abc306",
  ])("解釈できない: %j", (input) => {
    expect(parseProblemInput(input)).toBeNull();
  });
});

describe("guessProblemIndex（未同期の問題を手入力で登録するときの記号）", () => {
  it.each([
    ["abc999_d", "D"],
    ["abc999_ex", "EX"],
    ["typical90_a", "A"],
    ["jsc2019_qual_a", "A"],
    ["nounderscore", "NOUNDERSCORE"],
  ])("%s → %s", (id, index) => {
    expect(guessProblemIndex(id)).toBe(index);
  });
});

describe("問題表からコンテスト全体を検索する", () => {
  it.each(["ABC216", "ARC058", "AGC028", "dp", "APG4b"])("検索欄に表示名をそのまま入れる（%s）", (label) => {
    expect(contestQuery(label)).toBe(label);
    expect(parseProblemInput(contestQuery(label))).toEqual({ type: "contest", contestId: label.toLowerCase() });
  });

  it("問題 ID と解釈されるコンテストでも全問を開く", () => {
    expect(parseProblemInput(contestQuery("chokudai_S001"))).toEqual({ type: "contest", contestId: "chokudai_S001" });
  });
});

describe("problemUrl", () => {
  it("問題のページの URL", () => {
    expect(problemUrl("abc306", "abc306_d")).toBe("https://atcoder.jp/contests/abc306/tasks/abc306_d");
  });

  it("parseProblemInput で読み戻せる", () => {
    expect(parseProblemInput(problemUrl("DEGwer2023", "1202Contest_a"))).toEqual({
      type: "problem",
      contestId: "DEGwer2023",
      problemId: "1202Contest_a",
    });
  });
});
