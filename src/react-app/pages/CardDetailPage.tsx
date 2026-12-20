import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { DIFFICULTY_SOURCE } from "../../lib/difficulty";
import { formatJstDate, formatJstDateTime } from "../../lib/format";
import { problemUrl } from "../../lib/problem-id";
import { ApiError, useCard, useDeleteCard, useGraduateCard } from "../api";
import { Button } from "../components/Button";
import { DifficultyDot } from "../components/DifficultyDot";
import { ExternalLink } from "../components/ExternalLink";
import { GradeChip } from "../components/GradeChip";
import { Notice } from "../components/Notice";
import { StreakDots } from "../components/StreakDots";
import { Page, Panel, PanelSkeleton } from "../components/Layout";
import { usePageTitle } from "../hooks/usePageTitle";
import { NotFoundPage } from "./NotFoundPage";

type Data = NonNullable<ReturnType<typeof useCard>["data"]>;

const ATTEMPT_KIND = { register: "登録", fresh: "初見", review: "復習", manual: "手動で卒業" } as const;

/** カード詳細と申告履歴（SPEC §8.1 /cards/:id） */
export function CardDetailPage() {
  const { id } = useParams();
  const cardId = Number(id);
  if (!Number.isInteger(cardId) || cardId <= 0) return <NotFoundPage />;
  return <CardDetail key={cardId} cardId={cardId} />;
}

function CardDetail({ cardId }: { cardId: number }) {
  const card = useCard(cardId);
  usePageTitle(card.data ? `${card.data.card.contestId.toUpperCase()} ${card.data.card.problemIndex}` : "カード");

  if (card.isError) {
    if (card.error instanceof ApiError && card.error.status === 404) return <NotFoundPage />;
    return (
      <Page width="narrow">
        <Notice role="alert">{card.error.message}</Notice>
      </Page>
    );
  }
  if (card.isPending) {
    return (
      <Page width="narrow">
        <PanelSkeleton className="h-80" />
      </Page>
    );
  }
  return <CardView data={card.data} />;
}

function statusText(s: Data["card"]["status"], nextReviewAt: string | null): string {
  switch (s.state) {
    case "waiting":
      return `次の復習は${formatJstDate(nextReviewAt!)}から（あと${s.days}日）`;
    case "unlocked":
      return `${formatJstDate(nextReviewAt!)}から復習の候補です`;
    case "graduated":
      return "この問題はもう出題されません";
    default:
      return "";
  }
}

function CardView({ data }: { data: Data }) {
  const { card, attempts } = data;
  const navigate = useNavigate();
  const del = useDeleteCard();
  const graduate = useGraduateCard();
  const [confirming, setConfirming] = useState(false);
  const [confirmingGraduate, setConfirmingGraduate] = useState(false);

  const remove = () =>
    del.mutate(card.id, { onSuccess: () => navigate(`/table?kind=${card.kind}&page=1`, { replace: true }) });

  return (
    <Page width="narrow" className="flex flex-col gap-4">
      <p className="text-[13px]">
        <Link to={`/table?kind=${card.kind}&page=1`}>問題表</Link>
      </p>
      <Panel aria-labelledby="card-title" className="flex flex-col gap-3">
        <div className="flex items-center gap-2.5 text-[13px] font-bold text-ink-muted">
          {card.contestId.toUpperCase()} {card.problemIndex}
          <DifficultyDot value={card.difficulty} />
        </div>
        <h1 id="card-title" className="mb-0 text-[26px] font-black">
          {card.title}
        </h1>
        <div className="flex flex-wrap items-center gap-4">
          <ExternalLink href={problemUrl(card.contestId, card.problemId)}>問題を開く</ExternalLink>
          <span className="text-ink-muted">
            {formatJstDate(card.createdAt)}{card.origin === "fresh" ? "に初見で登録" : "に登録"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <StreakDots streak={card.streak} size="large" />
          <span>{statusText(card.status, card.nextReviewAt)}</span>
        </div>
        <p className="text-xs text-ink-muted">difficulty は {DIFFICULTY_SOURCE}です。</p>
      </Panel>

      <Panel aria-labelledby="history-heading" className="flex flex-col gap-3">
        <h2 id="history-heading">申告履歴</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px] [&_td]:border-b [&_td]:border-line-row [&_td]:p-2.5 [&_td]:whitespace-nowrap [&_th]:border-b [&_th]:border-line [&_th]:bg-surface-sub [&_th]:px-2.5 [&_th]:py-2 [&_th]:text-left [&_th]:font-bold [&_th]:whitespace-nowrap [&_th]:text-ink-muted">
            <thead>
              <tr>
                <th scope="col">日時</th>
                <th scope="col">種類</th>
                <th scope="col">申告</th>
                <th scope="col">習熟度</th>
                <th scope="col">復習開始日</th>
                <th scope="col">メモ</th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((a) => (
                <tr key={a.id}>
                  <td>{formatJstDateTime(a.attemptedAt)}</td>
                  <td>{ATTEMPT_KIND[a.kind]}</td>
                  <td>
                    <GradeChip grade={a.grade} />
                  </td>
                  <td>
                    {a.streakBefore} → {a.streakAfter}
                  </td>
                  <td>{a.nextReviewAt ? formatJstDate(a.nextReviewAt) : "卒業"}</td>
                  <td className="min-w-40 whitespace-normal!">{a.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {card.graduatedAt === null && (
        <Panel aria-labelledby="graduate-heading" className="flex flex-col gap-3">
          <h2 id="graduate-heading">卒業させる</h2>
          <p className="text-ink-muted">
            卒業すると、この問題はもう出題されません。取り消しはできません。履歴に残りますが、ホームのグラフには含まれません。
          </p>
          {card.inSession ? (
            <p className="text-danger">出題中はここから卒業できません。未申告なら、解答画面で「卒業」を選べます。</p>
          ) : confirmingGraduate ? (
            <div className="flex flex-wrap items-center gap-3">
              <span>卒業させますか？</span>
              <Button
                onClick={() => graduate.mutate(card.id, { onSuccess: () => setConfirmingGraduate(false) })}
                disabled={graduate.isPending}
              >
                卒業させる
              </Button>
              <Button variant="secondary" onClick={() => setConfirmingGraduate(false)} disabled={graduate.isPending}>
                やめる
              </Button>
            </div>
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setConfirmingGraduate(true)}>
                卒業させる
              </Button>
            </div>
          )}
          {graduate.isError && (
            <p className="text-danger" role="alert">
              {graduate.error.message}
            </p>
          )}
        </Panel>
      )}

      <Panel aria-labelledby="delete-heading" className="flex flex-col gap-3">
        <h2 id="delete-heading">カードを削除</h2>
        <p className="text-ink-muted">
          この問題のカードと申告履歴、メモを削除します。元に戻せません。設定によっては再び初見で出題されます。
        </p>
        {card.inSession ? (
          <p className="text-danger">今回の問題をすべて申告すると削除できます。</p>
        ) : confirming ? (
          <div className="flex flex-wrap items-center gap-3">
            <span>このカードと申告履歴を削除しますか？</span>
            <Button variant="danger" onClick={remove} disabled={del.isPending}>
              削除する
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={del.isPending}>
              やめる
            </Button>
          </div>
        ) : (
          <div>
            <Button variant="danger" onClick={() => setConfirming(true)}>
              カードを削除
            </Button>
          </div>
        )}
        {del.isError && (
          <p className="text-danger" role="alert">
            {del.error.message}
          </p>
        )}
      </Panel>
    </Page>
  );
}
