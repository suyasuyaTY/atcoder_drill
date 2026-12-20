/** 認証（SPEC §17）。ユーザー指定の ID は受け取らない。 */
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { base64url } from "jose";
import { resolveAuthMode } from "../lib/auth-mode";
import { isDebug, now } from "./clock";
import { getLogin } from "./db/auth";
import { apiError } from "./errors";
import type { AppEnv } from "./types";

export const FLOW_PREFIX = "__Host-drill_flow_";
export const SESSION_COOKIE = "__Host-drill_session";
export const cookieOptions = { secure: true, httpOnly: true, sameSite: "Lax", path: "/" } as const;

export function randomToken() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function tokenHash(value: string) {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

export const requestChecks = createMiddleware<AppEnv>(async (c, next) => {
  c.header("Cache-Control", "no-store");
  const { path, method } = c.req;
  if (path === "/api/login" || (!isDebug(c.env) && path.startsWith("/api/debug/"))) {
    return apiError(c, 404, "not_found", "見つかりません");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (c.req.header("Origin") !== new URL(c.req.url).origin) {
      return apiError(c, 403, "invalid_origin", "同じサイトから操作してください");
    }
    if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return apiError(c, 415, "invalid_content_type", "JSON 形式で送信してください");
    }
  }
  return next();
});

export const auth = createMiddleware<AppEnv>(async (c, next) => {
  const mode = resolveAuthMode(c.env, new URL(c.req.url).hostname);
  if (!mode.ok) return apiError(c, 500, "auth_misconfigured", "認証の設定が正しくありません");

  const { method, path } = c.req;
  if (mode.mode === "none") {
    if (path.startsWith("/api/auth/")) return apiError(c, 404, "not_found", "見つかりません");
    c.set("userId", 1);
    c.set("contextId", null);
    return next();
  }

  const login = method === "POST" && (path === "/api/auth/start" || path === "/api/auth/google" || path === "/api/auth/join");
  if (login) {
    const key = c.req.header("CF-Connecting-IP") ?? "local";
    if (!(await c.env.AUTH_LIMITER.limit({ key })).success) {
      return apiError(c, 429, "rate_limited", "しばらく待ってからやり直してください");
    }
  }
  const token = getCookie(c, SESSION_COOKIE);
  const hash = token ? await tokenHash(token) : null;
  const session = hash ? await getLogin(c.env.DB, hash, (await now(c.env, "auth")).toISOString()) : null;
  if (login) {
    if (session) return apiError(c, 409, "already_logged_in", "すでにログインしています");
    c.set("googleClientId", mode.clientId);
    return next();
  }
  if (!session || !hash) return apiError(c, 401, "unauthorized", "ログインしてください");

  // 初回の /me で取得した値を、このタブが開いている間は固定する。
  const context = c.req.header("X-Drill-Context");
  if ((context !== undefined || !["GET", "HEAD"].includes(method)) && context !== session.contextId) {
    return apiError(c, 409, "context_changed", "ログイン状態が変わりました。読み込み直してください");
  }
  c.set("userId", session.userId);
  c.set("contextId", session.contextId);
  c.set("sessionHash", hash);
  return next();
});
