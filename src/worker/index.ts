import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { auth, requestChecks } from "./auth";
import { apiError, codeForStatus } from "./errors";
import { authRoutes } from "./routes/auth";
import { cardRoutes } from "./routes/cards";
import { debugRoutes } from "./routes/debug";
import { homeRoutes } from "./routes/home";
import { meRoutes } from "./routes/me";
import { contestRoutes, profileRoutes } from "./routes/profile";
import { registerRoutes } from "./routes/register";
import { sessionRoutes } from "./routes/sessions";
import { tableRoutes } from "./routes/table";
import { transferRoutes } from "./routes/transfer";
import type { AppEnv } from "./types";

// Worker に来るのは /api/* だけ（wrangler.jsonc の run_worker_first）。画面のパスは静的アセットが返す
// RPC の型（AppType）にルートが載るよう、つないで書く
const app = new Hono<AppEnv>()
  .basePath("/api")
  .use(requestChecks)
  .use(csrf())
  .use(auth)
  .route("/auth", authRoutes)
  .route("/me", meRoutes)
  .route("/register", registerRoutes)
  .route("/table", tableRoutes)
  .route("/home", homeRoutes)
  .route("/sessions", sessionRoutes)
  .route("/profile", profileRoutes)
  .route("/transfer", transferRoutes)
  .route("/contests", contestRoutes)
  .route("/cards", cardRoutes)
  .route("/debug", debugRoutes);

app.notFound((c) => apiError(c, 404, "not_found", "見つかりません"));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    const status = err.status as ContentfulStatusCode;
    return apiError(c, status, codeForStatus(status), err.message || "リクエストを処理できません");
  }
  // 認証情報・入力値・D1 の例外詳細をログに残さない。
  console.error("API で予期しないエラーが発生しました");
  return apiError(c, 500, "internal", "サーバーでエラーが起きました");
});

export type AppType = typeof app;
export default app;
