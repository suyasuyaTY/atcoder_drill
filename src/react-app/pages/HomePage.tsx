import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { isSessionKind, type SessionKind } from "../../lib/contest";
import { formatJstDate } from "../../lib/format";
import { ApiError, useCreateSession, useHome } from "../api";
import { Button, LinkButton } from "../components/Button";
import { DailyBars } from "../components/DailyBars";
import { Grass } from "../components/Grass";
import { KindPicker } from "../components/KindPicker";
import { Page, Panel, PanelSkeleton } from "../components/Layout";
import { Notice } from "../components/Notice";
import { Stat } from "../components/Stat";
import { usePageTitle } from "../hooks/usePageTitle";

/** セッション画面から戻るときに渡す、申告の内訳（SPEC §8.4） */
export type CompletedSummary = { trivial: number; easy: number; hard: number; failed: number };

function readCompleted(state: unknown): CompletedSummary | null {
  if (typeof state !== "object" || state === null || !("completed" in state)) return null;
  return state.completed as CompletedSummary;
}

/** ホーム（SPEC §6.1、§8.3、§10）。選んだ種類は ?kind= に持たせる */
export function HomePage() {
  usePageTitle(null);
  const [params] = useSearchParams();
  const rawKind = params.get("kind");
  const kind: SessionKind = isSessionKind(rawKind) ? rawKind : "ALL";
  const home = useHome(kind);
  const count = home.data ? home.data.plan.review + home.data.plan.fresh : 0;
  const create = useCreateSession();
  const navigate = useNavigate();
  const location = useLocation();

  // 完了時の内訳は1回だけ出す。履歴の state は消しておく（リロードや戻るで出し直さない）
  const [completed] = useState(() => readCompleted(location.state));
  useEffect(() => {
    if (location.state) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location, navigate]);

  const start = () =>
    create.mutate(kind, {
      onSuccess: () => navigate("/session"),
      onError: (e) => {
        if (e instanceof ApiError && e.code === "session_open") navigate("/session");
      },
    });

  return (
    <Page width="wide">
      <h1>ホーム</h1>
      {completed && (
        <div className="mb-4">
          <Notice>
            <p>全問の申告が完了しました。</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 text-sm">
              {completed.trivial > 0 && <li>卒業 {completed.trivial}問</li>}
              <li>余裕 {completed.easy}問</li>
              <li>苦戦 {completed.hard}問</li>
              <li>解けず {completed.failed}問</li>
            </ul>
          </Notice>
        </div>
      )}

      {home.isError ? (
        <Notice role="alert">{home.error.message}</Notice>
      ) : home.isPending ? (
        <PanelSkeleton className="h-[220px]" />
      ) : (
        <div className="flex flex-col gap-4">
          <Panel aria-label="出題" className="flex flex-wrap justify-between gap-8">
            {home.data.openSession ? (
              <div className="flex w-full flex-wrap items-center justify-between gap-4">
                <p>残り{home.data.openSession.total - home.data.openSession.graded}問を申告すると、次の問題を引けます。</p>
                <LinkButton to="/session" size="lg">
                  続きから解く（{home.data.openSession.graded} / {home.data.openSession.total}）
                </LinkButton>
              </div>
            ) : (
              <>
                <div className="flex min-w-0 flex-1 flex-col gap-3 max-md:basis-full">
                  <h2>コンテストの種類</h2>
                  <KindPicker value={kind} counts={home.data.kinds} />
                  <Link to="/profile" className="self-start text-[13px]">初見の範囲と問題数を変更</Link>
                </div>
                <div className="flex min-w-[220px] flex-col items-start gap-2">
                  <h2>今回の出題</h2>
                  {home.isPlaceholderData ? (
                    <p role="status">問題数を確認しています…</p>
                  ) : count > 0 ? (
                    <p>
                      初見 <span className="text-[28px] font-black">{home.data.plan.fresh}</span>問 ＋{" "}
                      復習 <span className="text-[28px] font-black">{home.data.plan.review}</span>問
                    </p>
                  ) : (
                    <p>今は出題できる問題がありません。</p>
                  )}
                  {!home.isPlaceholderData && home.data.kinds[kind].review === 0 && home.data.nextUnlockAt && (
                    <p className="text-ink-muted">次の復習は{formatJstDate(home.data.nextUnlockAt)}から</p>
                  )}
                  {(home.isPlaceholderData || count > 0) && (
                    <Button size="lg" onClick={start} disabled={home.isPlaceholderData || create.isPending}>
                      {home.isPlaceholderData ? "問題を引く" : `${count}問を引く`}
                    </Button>
                  )}
                  {create.isError && !(create.error instanceof ApiError && create.error.code === "session_open") && (
                    <p className="text-danger" role="alert">
                      {create.error.message}
                    </p>
                  )}
                </div>
              </>
            )}
          </Panel>

          <Panel aria-label="統計" className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="復習の対象" value={home.data.stats.active} />
            <Stat label="今すぐ復習できる問題" value={home.data.stats.unlocked} />
            <Stat label="卒業" value={home.data.stats.graduated} />
            <Stat label="初見の候補" value={home.data.stats.freshCandidates} />
          </Panel>

          <DailyBars days={home.data.daily} />
          <Grass weeks={home.data.grass.weeks} total={home.data.grass.total} />
        </div>
      )}
    </Page>
  );
}
