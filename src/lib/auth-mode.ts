/** 旧方式や設定不備から設置者の記録に入れないよう、明示した組だけ許可する。 */
export type AuthModeResult =
  | { ok: true; mode: "google"; clientId: string }
  | { ok: true; mode: "none" }
  | { ok: false };

export function resolveAuthMode(
  env: { AUTH_MODE?: string; DEBUG_TOOLS?: string; GOOGLE_CLIENT_ID?: string },
  hostname: string,
): AuthModeResult {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (env.DEBUG_TOOLS === "1" && !local) return { ok: false };
  if (env.AUTH_MODE === "google" && env.GOOGLE_CLIENT_ID &&
    /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID)) {
    return { ok: true, mode: "google", clientId: env.GOOGLE_CLIENT_ID };
  }
  if (env.AUTH_MODE === "none" && env.DEBUG_TOOLS === "1" && local) {
    return { ok: true, mode: "none" };
  }
  return { ok: false };
}
