import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { ApiError, isUnauthorized, useJoin, useLogin, useLoginStart, useMe } from "../api";
import { Button, LinkButton } from "../components/Button";
import { ExternalLink } from "../components/ExternalLink";
import { Page, Panel, PanelSkeleton } from "../components/Layout";
import { Notice } from "../components/Notice";
import { usePageTitle } from "../hooks/usePageTitle";

interface GoogleIdentity {
  initialize(options: { client_id: string; nonce: string; callback: (response: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: { locale: string; size: string; type: string }): void;
}

let loading: Promise<GoogleIdentity> | undefined;

// Google のスクリプトは未ログインのときだけ読み込む。成功時にはページごと切り替える。
function loadGoogle() {
  return loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    const fail = () => {
      script.remove();
      loading = undefined;
      reject();
    };
    script.onload = () => {
      const google = (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google;
      if (google?.accounts.id) resolve(google.accounts.id);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
}

function returnPath(state: unknown) {
  if (typeof state !== "object" || !state || !("from" in state) || typeof state.from !== "string") return "/";
  if (!/^\/(?![\\/])/.test(state.from)) return "/";
  const url = new URL(state.from, window.location.origin);
  return url.origin === window.location.origin && !url.pathname.startsWith("//") && url.pathname !== "/login"
    ? url.pathname + url.search : "/";
}

export function LoginPage({ invitation }: { invitation?: string | null }) {
  const joining = invitation !== undefined;
  const title = joining ? "復習ドリルへの招待" : "ログイン";
  usePageTitle(title);
  const me = useMe();
  const destination = returnPath(useLocation().state);
  const [attempt, setAttempt] = useState(0);
  if (me.isSuccess && !joining) return <Navigate to={destination} replace />;

  return (
    <>
      <header className="flex h-[60px] items-center border-b border-line bg-surface px-4 md:px-10">
        <span className="text-[17px] font-black">復習ドリル</span>
      </header>
      <Page width="profile">
        <h1>{title}</h1>
        {me.isSuccess ? (
          <Panel className="flex flex-col gap-4">
            <p>すでにログインしています。招待を使わずにホームへ進めます。</p>
            <p>別のアカウントで登録する場合は、ログアウトしてから招待リンクを開き直してください。</p>
            <div className="flex flex-wrap gap-3">
              <LinkButton reloadDocument to="/">ホームへ</LinkButton>
              <LinkButton reloadDocument variant="outline" to="/profile">プロフィールへ</LinkButton>
            </div>
          </Panel>
        ) : invitation === null ? (
          <Panel className="flex flex-col items-start gap-4">
            <Notice role="alert">招待リンクを確認できませんでした。元のリンクを開き直してください。</Notice>
            <LinkButton reloadDocument variant="outline" to="/login">登録済みの方はログイン</LinkButton>
          </Panel>
        ) : me.isPending ? (
          <PanelSkeleton className="h-40" />
        ) : !isUnauthorized(me.error) ? (
          <Panel className="flex flex-col items-start gap-4">
            <Notice role="alert">{me.error.message}</Notice>
            <Button onClick={() => void me.refetch()}>再試行</Button>
          </Panel>
        ) : (
          <LoginForm key={attempt} invitation={invitation} destination={destination}
            retry={() => setAttempt((n) => n + 1)} />
        )}
        {!joining && (
          <Panel className="mt-5">
            <h2>初めての方へ</h2>
            <p className="mt-2">Cloudflare の無料枠内で運営するため、新規登録は招待制です。</p>
            <p>対面や X（旧Twitter）で交流のある方には、招待リンクをお送りします。</p>
            <ExternalLink className="mt-1" href="https://x.com/suyasuyaTY">
              X で @suyasuyaTY に連絡する
            </ExternalLink>
          </Panel>
        )}
      </Page>
    </>
  );
}

function LoginForm({ invitation, destination, retry }: {
  invitation?: string; destination: string; retry: () => void;
}) {
  const start = useLoginStart();
  const { login, isPending, error, confirmation } = useLogin(destination, invitation);
  const join = useJoin();
  const button = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const flow = start.data;
    const target = button.current;
    if (!flow || !target) return;
    let active = true;
    loadGoogle().then((id) => {
      if (!active) return;
      id.initialize({
        client_id: flow.clientId,
        nonce: flow.nonce,
        callback: ({ credential }) => {
          if (!active) return;
          active = false;
          login(credential);
        },
      });
      id.renderButton(target, { type: "standard", size: "large", locale: "ja" });
    }).catch(() => {
      if (active) setUnavailable(true);
    });
    return () => {
      active = false;
      target.replaceChildren();
    };
  }, [start.data, login]);

  const failure = join.error ?? error ?? start.error;
  if (failure || unavailable) {
    const invalid = failure instanceof ApiError && failure.code === "invitation_unavailable";
    return (
      <Panel className="flex flex-col gap-4">
        <Notice role="alert">{failure?.message ?? "Google のログインボタンを読み込めませんでした。"}</Notice>
        {invalid && <p>招待リンクは7日間有効で、使えるのは1回です。新しいリンクが必要な場合は招待した人にご連絡ください。</p>}
        {join.error && <p>登録済みなら、同じ Google アカウントでログインできます。</p>}
        <div className="flex flex-wrap gap-3">
          <Button onClick={retry}>{invitation ? "アカウントを選び直す" : "ログインをやり直す"}</Button>
          {invitation && <LinkButton reloadDocument variant="outline" to="/login">ログインへ</LinkButton>}
        </div>
      </Panel>
    );
  }
  if (start.isPending) return <PanelSkeleton className="h-40" />;
  if (confirmation) {
    return (
      <Panel className="flex flex-col gap-4">
        <div role="status">
          <p>登録する Google アカウントをご確認ください。</p>
          <p className="mt-2 text-base font-bold break-all">{confirmation.email}</p>
        </div>
        <p>次回からはこのアカウントでログインできます。</p>
        <p className="text-ink-muted">5分以内に登録を確定してください。登録後はこの招待リンクを使えません。</p>
        <div className="flex flex-wrap gap-3">
          <Button disabled={join.isPending} onClick={() => join.mutate(confirmation.confirmationId)}>
            {join.isPending ? "登録しています…" : "このアカウントで登録"}
          </Button>
          <Button variant="outline" disabled={join.isPending} onClick={retry}>別のアカウントを選ぶ</Button>
        </div>
      </Panel>
    );
  }

  return (
    <Panel className="flex flex-col gap-4">
      <p>{invitation ? "Google アカウントを選び、次の画面で登録を確定してください。"
        : "登録した Google アカウントでログインしてください。"}</p>
      <div ref={button} hidden={isPending} />
      {isPending && <p role="status">アカウントを確認しています…</p>}
      <p className="text-ink-muted">{invitation ? "登録済みの場合は、招待を使わずにログインできます。"
        : "招待リンクをお持ちの方は、リンクを開いて登録してください。"}</p>
    </Panel>
  );
}
