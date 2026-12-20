import { createRemoteJWKSet, errors, jwtVerify } from "jose";

// 取得先は固定。鍵の入れ替えとキャッシュは jose が扱う。設置者用のローカルツールでも共用。
const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export async function verifyGoogle(credential: string, clientId: string, currentDate: Date) {
  try {
    const { payload } = await jwtVerify(credential, keys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId,
      requiredClaims: ["sub", "exp", "iat", "nonce"],
      currentDate,
    });
    const { sub, nonce, aud, azp, iat, email } = payload;
    if (aud !== clientId || (azp !== undefined && azp !== clientId) ||
      typeof iat !== "number" || iat > currentDate.getTime() / 1000 + 30 ||
      typeof sub !== "string" || !sub || sub.length > 255 || typeof nonce !== "string" || !nonce) return null;
    // メールは設置者の連携と招待の登録確認での一時表示専用。
    return { sub, nonce, email: typeof email === "string" ? email : undefined };
  } catch (e) {
    if (e instanceof errors.JWTInvalid || e instanceof errors.JWTClaimValidationFailed ||
      e instanceof errors.JWTExpired || e instanceof errors.JWSInvalid ||
      e instanceof errors.JOSEAlgNotAllowed || e instanceof errors.JWSSignatureVerificationFailed ||
      e instanceof errors.JWKSNoMatchingKey || e instanceof errors.JOSENotSupported) return null;
    // 公開鍵の取得障害を「登録されていない」として扱わない。例外に含まれ得る個人情報を捨てる。
    throw new Error("Google の本人確認を利用できません");
  }
}
