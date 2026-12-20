/**
 * 登録画面の入力（AtCoder の URL か短縮形）の解析（SPEC §7.1）。
 */

import { contestKind } from "./contest";

export type ParsedInput =
  | { type: "contest"; contestId: string }
  /** 短縮形の問題 ID ではコンテストが分からないので null（problems.contest_id から引く） */
  | { type: "problem"; contestId: string | null; problemId: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const URL_PATH = /^\/contests\/([^/]+)(?:\/tasks\/([^/]+))?(?:\/.*)?$/i;

export function parseProblemInput(input: string): ParsedInput | null {
  const text = input.trim();
  if (text === "") return null;

  if (/^(https?:\/\/)?atcoder\.jp\//i.test(text)) return parseUrl(text);

  // 短縮形: `ABC306`（コンテスト）、`abc306_d`（問題）。小文字にそろえるので、引くときは大文字小文字を区別しない
  const id = shorthand(text.toLowerCase());
  if (!ID.test(id)) return null;
  return id.includes("_") ? { type: "problem", contestId: null, problemId: id } : { type: "contest", contestId: id };
}

function shorthand(input: string): string {
  const spaced = /^([a-z0-9][a-z0-9_-]*)\s+([a-z]\d*|ex)$/.exec(input);
  if (spaced) return spaced[1] + "_" + spaced[2];

  // APG4b などのコンテスト名を分割しないよう、連結形とハイフン区切りは ABC・ARC・AGC に限る。
  const compact = /^([a-z]+\d+)-?([a-z]\d*|ex)$/.exec(input);
  if (compact && contestKind(compact[1]!) !== "OTHER") return compact[1] + "_" + compact[2];
  return input;
}

function parseUrl(text: string): ParsedInput | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.hostname !== "atcoder.jp") return null;

  const m = URL_PATH.exec(url.pathname);
  if (!m) return null;
  // AtCoder の ID は大文字を含むことがある（APG4b）ので、URL の値はそのまま使う
  const contestId = m[1]!;
  const task = m[2];
  if (!ID.test(contestId)) return null;
  if (task === undefined) {
    // `/contests/abc306/tasks/` のように問題 ID が空なら解釈しない
    return /\/tasks\/$/i.test(url.pathname) ? null : { type: "contest", contestId };
  }
  if (!ID.test(task)) return null;
  return { type: "problem", contestId, problemId: task };
}

/** 比較用のキー。問題 ID は ASCII のみ。URL には元の表記を使う。 */
export const problemKey = (id: string) => id.toLowerCase();

const contestUrl = (contestId: string) => `https://atcoder.jp/contests/${encodeURIComponent(contestId)}`;

/** 問題表から登録画面に渡す検索語。問題の略記と紛らわしい ID だけ URL で指定する。 */
export function contestQuery(label: string): string {
  return parseProblemInput(label)?.type === "contest" ? label : contestUrl(label);
}

/** 問題のページの URL */
export function problemUrl(contestId: string, problemId: string): string {
  return `${contestUrl(contestId)}/tasks/${encodeURIComponent(problemId)}`;
}

/** 未同期の問題を手入力で登録するときの記号。最後の `_` より後ろを大文字にする（`abc999_d` → `D`） */
export function guessProblemIndex(problemId: string): string {
  return problemId.slice(problemId.lastIndexOf("_") + 1).toUpperCase();
}
