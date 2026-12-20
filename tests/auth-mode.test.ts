import { describe, expect, it } from "vitest";
import { resolveAuthMode } from "../src/lib/auth-mode";

const GOOGLE_CLIENT_ID = "123-local.apps.googleusercontent.com";

describe("resolveAuthMode（fail closed）", () => {
  it("Google は環境専用の Web クライアント ID が必須", () => {
    expect(resolveAuthMode({ AUTH_MODE: "google", GOOGLE_CLIENT_ID }, "example.org"))
      .toEqual({ ok: true, mode: "google", clientId: GOOGLE_CLIENT_ID });
    for (const id of [undefined, "", "xxx", GOOGLE_CLIENT_ID + ".example.org"]) {
      expect(resolveAuthMode({ AUTH_MODE: "google", GOOGLE_CLIENT_ID: id }, "localhost").ok).toBe(false);
    }
  });

  it("none はローカルかつ DEBUG_TOOLS=1 の場合だけ", () => {
    const env = { AUTH_MODE: "none", DEBUG_TOOLS: "1" };
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(resolveAuthMode(env, host)).toEqual({ ok: true, mode: "none" });
    }
    for (const host of ["example.org", "localhost.example.org", ""]) {
      expect(resolveAuthMode(env, host).ok).toBe(false);
    }
    for (const DEBUG_TOOLS of [undefined, "0", "true"]) {
      expect(resolveAuthMode({ ...env, DEBUG_TOOLS }, "localhost").ok).toBe(false);
    }
  });

  it.each([undefined, "", "token", "access", "Google", " google"])("旧方式・未設定・未知の値は拒否 %j", (AUTH_MODE) => {
    expect(resolveAuthMode({ AUTH_MODE, GOOGLE_CLIENT_ID, DEBUG_TOOLS: "1" }, "localhost").ok).toBe(false);
  });
});

it("Google ログインでも公開ホストでは共有のデバッグ時計を有効にできない", () => {
  const env = { AUTH_MODE: "google", GOOGLE_CLIENT_ID, DEBUG_TOOLS: "1" };
  expect(resolveAuthMode(env, "localhost").ok).toBe(true);
  expect(resolveAuthMode(env, "example.org").ok).toBe(false);
});
