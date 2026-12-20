import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { FLOW_ID_PATTERN } from "../../shared/auth";
import { emptyBody, googleBody, joinBody } from "../../shared/schema";
import { cookieOptions, FLOW_PREFIX, randomToken, SESSION_COOKIE, tokenHash } from "../auth";
import { now } from "../clock";
import { completeJoin, completeLogin, createFlow, logout, logoutAll } from "../db/auth";
import { apiError } from "../errors";
import { verifyGoogle } from "../google";
import type { AppEnv } from "../types";
import { validate } from "../validate";

const FLOW_SECONDS = 5 * 60;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const expires = (t: Date, seconds: number) => new Date(t.getTime() + seconds * 1000).toISOString();

// ログアウト通知を受けた複数タブが同時に /start しても上書きしない。
const flowName = (hash: string) => FLOW_PREFIX + hash.slice(0, 16);
const flowCookies = (c: Context<AppEnv>) =>
  Object.keys(getCookie(c)).filter((name) => name.startsWith(FLOW_PREFIX) && FLOW_ID_PATTERN.test(name.slice(FLOW_PREFIX.length)));

async function newSession(t: Date, flowHash: string) {
  const token = randomToken();
  const input = {
    flowHash,
    tokenHash: await tokenHash(token),
    contextId: randomToken(),
    at: t.toISOString(),
    expires: expires(t, SESSION_SECONDS),
  };
  return { token, input };
}

function clearLogin(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, cookieOptions);
  for (const name of flowCookies(c)) deleteCookie(c, name, cookieOptions);
  return c.json({ ok: true }, 200);
}

export const authRoutes = new Hono<AppEnv>()
  .post("/start", validate("json", emptyBody), async (c) => {
    const t = await now(c.env, "auth");
    const flow = randomToken();
    const nonce = randomToken();
    const nonceHash = await tokenHash(nonce);
    await createFlow(c.env.DB, await tokenHash(flow), nonceHash, t.toISOString(), expires(t, FLOW_SECONDS));
    // 放棄した手続きで Cookie が増え続けないよう、同時に最大8件まで残す。
    for (const name of flowCookies(c).slice(0, -7)) deleteCookie(c, name, cookieOptions);
    setCookie(c, flowName(nonceHash), flow, { ...cookieOptions, maxAge: FLOW_SECONDS });
    return c.json({ clientId: c.get("googleClientId"), nonce }, 200);
  })
  .post("/google", validate("json", googleBody), async (c) => {
    const invalid = () => apiError(c, 401, "invalid_flow", "ログイン手続きを最初からやり直してください");
    if (flowCookies(c).length === 0) return invalid();
    const { credential, invitationToken } = c.req.valid("json");
    const identity = await verifyGoogle(
      credential, c.get("googleClientId"), await now(c.env, "auth"),
    ).catch(() => undefined);
    if (identity === undefined) return apiError(c, 503, "google_unavailable", "Google と通信できません。再試行してください");
    if (!identity) return invalid();
    const nonceHash = await tokenHash(identity.nonce);
    const flow = getCookie(c, flowName(nonceHash));
    if (!flow) return invalid();

    const t = await now(c.env, "auth");
    const { token, input } = await newSession(t, await tokenHash(flow));
    const pending = invitationToken && identity.email?.trim() ? randomToken() : undefined;
    const invitation = pending && invitationToken ? {
      tokenHash: await tokenHash(invitationToken),
      pendingHash: await tokenHash(pending),
      expires: expires(t, FLOW_SECONDS),
    } : undefined;
    const outcome = await completeLogin(c.env.DB, { ...input, nonceHash, sub: identity.sub, invitation });
    if (outcome === "expired") return invalid();
    deleteCookie(c, flowName(nonceHash), cookieOptions);
    if (outcome === "pending" && pending && invitation && identity.email) {
      // Google 認証前の Cookie を引き継がず、タブごとに別の確認用 Cookie を発行する。
      const confirmationId = invitation.pendingHash.slice(0, 16);
      setCookie(c, flowName(confirmationId), pending, { ...cookieOptions, maxAge: FLOW_SECONDS });
      return c.json({ confirmationId, email: identity.email }, 202);
    }
    if (outcome !== "ok") {
      if (invitationToken) return apiError(c, 403, "invitation_unavailable", "この招待とアカウントでは登録できません。");
      return apiError(c, 403, "account_unavailable", "このアカウントでは利用できません。初回は招待が必要です。");
    }
    setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS });
    return c.json({ ok: true }, 200);
  })
  .post("/join", validate("json", joinBody), async (c) => {
    const { confirmationId } = c.req.valid("json");
    const name = flowName(confirmationId);
    const flow = getCookie(c, name);
    const flowHash = flow && await tokenHash(flow);
    if (!flowHash || !flowHash.startsWith(confirmationId)) {
      return apiError(c, 401, "invalid_flow", "確認の有効期限が切れました。もう一度アカウントを選んでください。");
    }
    const { token, input } = await newSession(await now(c.env, "auth"), flowHash);
    const joined = await completeJoin(c.env.DB, input);
    deleteCookie(c, name, cookieOptions);
    if (!joined) return apiError(c, 403, "invitation_unavailable", "この招待または登録手続きはもう使えません。");
    setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS });
    return c.json({ ok: true }, 201);
  })
  .post("/logout", validate("json", emptyBody), async (c) => {
    const contextId = c.get("contextId");
    if (!contextId) return apiError(c, 401, "unauthorized", "ログインしてください");
    await logout(c.env.DB, c.get("sessionHash"), contextId);
    return clearLogin(c);
  })
  .post("/logout-all", validate("json", emptyBody), async (c) => {
    const contextId = c.get("contextId");
    if (!contextId || !await logoutAll(c.env.DB, c.get("userId"), c.get("sessionHash"), contextId,
      (await now(c.env, "auth")).toISOString())) {
      return apiError(c, 401, "unauthorized", "ログインしてください");
    }
    return clearLogin(c);
  });
