/**
 * API のクライアント（Hono RPC）と、TanStack Query のフック。
 * レスポンスの型は worker の AppType から来るので、ここで手書きしない。
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, useRef } from "react";
import { hc, type ClientResponse, type parseResponse } from "hono/client";
import type { ContestKind, SessionKind } from "../lib/contest";
import type { Grade } from "../lib/scheduler";
import type { ErrorBody, GradeBody, ProfileBody, RegisterBody, StudyArchive } from "../shared/schema";
import { MAX_TRANSFER_BYTES } from "../shared/transfer";
import type { AppType } from "../worker/index";
import { bindSession, checkSessionError, sessionChanged, sessionFetch } from "./auth-session";

const client = hc<AppType>(window.location.origin, { fetch: sessionFetch });

/** API が返したエラー（`{ error: { code, message } }`） */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export const isUnauthorized = (e: unknown) => e instanceof ApiError && e.status === 401;

/** 2xx なら応答を返し、それ以外は ApiError を投げる。 */
async function checked<T extends ClientResponse<unknown>>(req: T | Promise<T>): Promise<T> {
  let res: T;
  try {
    res = await req;
  } catch {
    throw new ApiError(0, "network", "サーバーに接続できません");
  }
  if (res.ok) return res;

  const body = (await res.json().catch(() => null)) as Partial<ErrorBody> | null;
  checkSessionError(res.status, body?.error?.code);
  throw new ApiError(
    res.status,
    body?.error?.code ?? "error",
    body?.error?.message ?? `エラーが起きました（HTTP ${res.status}）`,
  );
}

async function call<T extends ClientResponse<unknown>>(req: T | Promise<T>): ReturnType<typeof parseResponse<T>> {
  const res = await checked(req);
  return res.json() as ReturnType<typeof parseResponse<T>>;
}

export const queryKeys = {
  transfer: ["transfer"] as const,
  me: ["me"] as const,
  lookup: (q: string) => ["register", "lookup", q] as const,
  lookupAll: ["register", "lookup"] as const,
  recentRegistrations: ["register", "recent"] as const,
  tableAll: ["table"] as const,
  table: (kind: ContestKind, page: number) => ["table", kind, page] as const,
  homeAll: ["home"] as const,
  home: (kind: SessionKind) => ["home", kind] as const,
  session: ["session", "current"] as const,
  profile: ["profile"] as const,
  contests: (q: string) => ["contests", q] as const,
  cardAll: ["card"] as const,
  card: (id: number) => ["card", id] as const,
};

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: async () => {
      const me = await call(client.api.me.$get());
      bindSession(me.contextId);
      return me;
    },
    // Google のポップアップから戻ったときに未ログイン画面を作り直さない。
    refetchOnWindowFocus: (query) => query.state.data !== undefined,
  });
}

// 画面を開いたときだけ開始。同じページの再描画で一時 Cookie を上書きしない。
export function useLoginStart() {
  const formId = useId();
  return useQuery({
    queryKey: ["auth", "start", formId],
    queryFn: () => call(client.api.auth.start.$post({ json: {} })),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

export function useLogin(destination: string, invitationToken?: string) {
  // 確認画面を表示している間も、ID トークンを mutation の引数や結果に残さない。
  const credential = useRef("");
  const { mutate, data, isPending, error } = useMutation({
    mutationFn: () => {
      const value = credential.current;
      credential.current = "";
      return call(client.api.auth.google.$post({ json: { credential: value, invitationToken } }));
    },
    onSuccess: (result) => {
      if ("ok" in result) sessionChanged(destination);
    },
    networkMode: "always",
    gcTime: 0,
  });
  const login = useCallback((value: string) => {
    credential.current = value;
    mutate();
  }, [mutate]);
  return { login, isPending, error, confirmation: data && "confirmationId" in data ? data : undefined };
}

export function useJoin() {
  return useMutation({
    mutationFn: (confirmationId: string) => call(client.api.auth.join.$post({ json: { confirmationId } })),
    onSuccess: () => sessionChanged("/"),
    networkMode: "always",
    gcTime: 0,
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: (scope: "current" | "all") => scope === "all"
      ? call(client.api.auth["logout-all"].$post({ json: {} }))
      : call(client.api.auth.logout.$post({ json: {} })),
    onSuccess: () => sessionChanged("/login"),
    networkMode: "always",
  });
}

export function useLookup(q: string) {
  return useQuery({
    queryKey: queryKeys.lookup(q),
    queryFn: () => call(client.api.register.lookup.$get({ query: { q } })),
    enabled: q !== "",
  });
}

/** 最近の登録（直近10件。SPEC §7.4） */
export function useRecentRegistrations() {
  return useQuery({
    queryKey: queryKeys.recentRegistrations,
    queryFn: () => call(client.api.register.recent.$get()),
  });
}

/** 登録・申告の直し・取り消しのあとに取り直すもの */
function invalidateRegistration(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.lookupAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.recentRegistrations }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tableAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.cardAll }),
  ]);
}

export function useRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterBody) => call(client.api.register.$post({ json: body })),
    onSettled: () => invalidateRegistration(queryClient),
  });
}

export function useUndoRegistration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (cardId: number) =>
      call(client.api.register.items[":cardId"].$delete({ json: {}, param: { cardId: String(cardId) } })),
    onSettled: () => invalidateRegistration(queryClient),
  });
}

export function useRegrade() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, grade }: { cardId: number; grade: Grade }) =>
      call(client.api.register.items[":cardId"].$put({ param: { cardId: String(cardId) }, json: { grade } })),
    onSettled: () => invalidateRegistration(queryClient),
  });
}

export function useTable(kind: ContestKind, page: number) {
  return useQuery({
    queryKey: queryKeys.table(kind, page),
    queryFn: () => call(client.api.table.$get({ query: { kind, page: String(page) } })),
    placeholderData: (prev) => prev,
  });
}

export function useHome(kind: SessionKind) {
  return useQuery({
    queryKey: queryKeys.home(kind),
    queryFn: () => call(client.api.home.$get({ query: { kind } })),
    placeholderData: (prev) => prev,
  });
}

export function useCurrentSession() {
  return useQuery({
    queryKey: queryKeys.session,
    queryFn: () => call(client.api.sessions.current.$get()),
  });
}

export function useCreateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kind: SessionKind) => call(client.api.sessions.$post({ json: { kind } })),
    // 引いたセッションをそのまま入れておく。前のセッションが閉じたときの「なし」が残っていると、
    // /session に移った直後にそれで描いてホームへ戻してしまう
    onSuccess: (data) => queryClient.setQueryData(queryKeys.session, data),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.session }),
      ]),
  });
}

export function useGrade() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ position, body }: { position: number; body: GradeBody }) =>
      call(
        client.api.sessions.current.items[":position"].grade.$post({ param: { position: String(position) }, json: body }),
      ),
    // 取り直しは待たない。待つと、最後の申告でセッションが null になって画面が外れ、
    // mutate に渡した onSuccess（ホームへ戻して内訳を出す）が呼ばれなくなる
    onSettled: () => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.session }),
        queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tableAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.recentRegistrations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.cardAll }),
      ]);
    },
  });
}

/** デバッグツール。時計やカードが変わるので、終わったら全部取り直す */
function useDebugMutation<T, V>(fn: (v: V) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => queryClient.invalidateQueries() });
}

export const useDebugClock = () =>
  useDebugMutation((addDays: number) => call(client.api.debug.clock.$post({ json: { addDays } })));
export const useDebugClockReset = () => useDebugMutation(() => call(client.api.debug.clock.reset.$post({ json: {} })));
export const useDebugUnlock = () =>
  useDebugMutation((target: string) => call(client.api.debug.unlock.$post({ json: { target } })));
export const useDebugSample = () => useDebugMutation(() => call(client.api.debug.sample.$post({ json: {} })));

export function useProfile() {
  return useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => call(client.api.profile.$get()),
  });
}

/** 保存すると、初見の候補が変わるので、ホーム・問題表・登録画面・ヘッダーの名前も取り直す */
export function useSaveProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: queryKeys.profile,
    mutationFn: (body: ProfileBody) => call(client.api.profile.$put({ json: body })),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.profile, data),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.profile }),
        queryClient.invalidateQueries({ queryKey: queryKeys.transfer }),
        queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tableAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lookupAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.me }),
      ]),
  });
}

export function useContestSearch(q: string) {
  return useQuery({
    queryKey: queryKeys.contests(q),
    queryFn: () => call(client.api.contests.$get({ query: { q } })),
    enabled: q !== "",
    placeholderData: (prev) => prev,
  });
}

export function useCard(id: number) {
  return useQuery({
    queryKey: queryKeys.card(id),
    queryFn: () => call(client.api.cards[":cardId"].$get({ param: { cardId: String(id) } })),
  });
}

/** 卒業させると、カード・ホーム・問題表・登録画面の件数と状態が変わるので取り直す */
export function useGraduateCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      call(client.api.cards[":cardId"].graduate.$post({ json: {}, param: { cardId: String(id) } })),
    onSettled: (_data, _error, id) => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.card(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tableAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lookupAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.recentRegistrations }),
      ]);
    },
  });
}

/** 削除すると、ホーム・問題表・登録画面の件数と状態が変わるので取り直す */
export function useDeleteCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(client.api.cards[":cardId"].$delete({ json: {}, param: { cardId: String(id) } })),
    onSuccess: (_data, id) => queryClient.removeQueries({ queryKey: queryKeys.card(id) }),
    onSettled: () => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.homeAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tableAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lookupAll }),
        queryClient.invalidateQueries({ queryKey: queryKeys.recentRegistrations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.profile }),
      ]);
    },
  });
}

export function useTransferStatus() {
  return useQuery({
    queryKey: queryKeys.transfer,
    queryFn: () => call(client.api.transfer.$get()),
    refetchOnWindowFocus: true,
    refetchInterval: ({ state: { data, error } }) => {
      if (!data || error) return false;
      const boundary = data.retryUntil ?? (!data.canExport ? data.nextExportAt : null);
      return boundary ? Math.max(1000, Date.parse(boundary) - Date.parse(data.now) + 100) : false;
    },
  });
}

export function useExportStudy() {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await checked(client.api.transfer.export.$post({ json: {} }));
      const blob = await response.blob().catch(() => { throw new Error("ダウンロードが中断されました。"); });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = "atcoder-drill.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    networkMode: "always",
    onSettled: () => queries.invalidateQueries({ queryKey: queryKeys.transfer }),
  });
}

async function readFile(file: File): Promise<unknown> {
  if (file.size > MAX_TRANSFER_BYTES) throw new Error("8 MiB 以下のファイルを選んでください。");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error("JSON ファイルを読み込めません。書き出したファイルを選んでください。");
  }
}

export function usePreviewStudy() {
  return useMutation({
    mutationFn: async (file: File) => {
      const json = await readFile(file);
      return call(client.api.transfer.preview.$post({ json: json as StudyArchive }));
    },
    networkMode: "always",
    gcTime: 0,
  });
}

export function useImportStudy() {
  const queries = useQueryClient();
  // 古い設定を編集できないように、一度取得結果を空にする。オフライン中は再接続まで待つ。
  const refresh = () => Promise.all([
    queries.resetQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.me[0] }),
    queries.invalidateQueries({ queryKey: queryKeys.me }),
  ]);
  return useMutation({
    mutationKey: queryKeys.transfer,
    mutationFn: async ({ file, discardId }: { file: File; discardId: number | null }) => {
      const json = await readFile(file);
      try {
        return await call(client.api.transfer.import.$post({
          json: json as StudyArchive,
          header: discardId === null ? {} : { "x-drill-discard-session": String(discardId) },
        }));
      } catch (error) {
        // 応答を失った後、ブラウザが再送して移行先の変更を検出することもある。
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 &&
            error.code !== "not_empty" && error.code !== "destination_changed") throw error;
        throw new ApiError(0, "import_unconfirmed", "取り込みの完了を確認できませんでした。プロフィールと学習記録をご確認ください。");
      }
    },
    networkMode: "always",
    gcTime: 0,
    onSuccess: refresh,
    onError: (error) => error instanceof ApiError && error.code === "import_unconfirmed"
      ? refresh()
      : queries.invalidateQueries({ queryKey: queryKeys.transfer }),
  });
}
