import { useId, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { formatJstTimestamp } from "../../lib/format";
import { ApiError, queryKeys, useExportStudy, useImportStudy, usePreviewStudy, useTransferStatus } from "../api";
import { Button } from "./Button";
import { Panel, PanelSkeleton } from "./Layout";
import { Notice } from "./Notice";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

const blocked = {
  cards: "カードが登録されているため、取り込めません。",
  profile: "プロフィールが保存されているため、取り込めません。",
  sessions: "完了した出題の履歴が残っているため、取り込めません。",
  registrations: "カードを削除した後も問題の登録履歴が残っているため、取り込めません。",
};

export function StudyTransfer() {
  const fileId = useId();
  const status = useTransferStatus();
  const download = useExportStudy();
  const preview = usePreviewStudy();
  const restore = useImportStudy();
  const [discardId, setDiscardId] = useState<number | null>(null);
  const pendingId = preview.data?.pendingSessionId ?? null;
  const saving = useIsMutating({ mutationKey: queryKeys.profile }) > 0;
  const busy = saving || preview.isPending || restore.isPending || download.isPending;
  const cancel = () => {
    setDiscardId(null);
    preview.reset();
    restore.reset();
  };

  if (status.isPending && restore.isIdle) return <PanelSkeleton className="mt-4 h-40" />;
  if (status.isPending || (restore.isPending && status.data?.importBlockedBy)) return (
    <Notice role="status">{status.isPaused ? "接続が戻り次第、取り込み結果を確認します。" : "取り込み結果を確認しています…"}</Notice>
  );
  if (status.isError) return (
    <Panel className="mt-4 flex flex-col items-start gap-3">
      <Notice role="alert">書き出しと取り込みの利用状況を確認できませんでした。</Notice>
      <Button variant="outline" onClick={() => void status.refetch()}>再試行</Button>
    </Panel>
  );
  const { exportedAt, nextExportAt, retries, retryUntil, canExport, importBlockedBy } = status.data;

  return (
    <Panel className="mt-4 flex flex-col gap-5" aria-label="学習データの移行">
      <div className="flex flex-col items-start gap-3">
        <h2>学習データの書き出し</h2>
        <p>メモを含む学習記録とプロフィールを JSON で保存します。書き出しは7日に1回、再試行は10分以内に2回までです。</p>
        <p className="text-ink-muted">ファイルは暗号化されません。安全な場所に保管してください。</p>
        {exportedAt && nextExportAt && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt>前回の書き出し</dt><dd>{formatJstTimestamp(exportedAt)}</dd>
            <dt>次回の書き出し</dt><dd>{canExport && !retries ? "今すぐ書き出せます" : formatJstTimestamp(nextExportAt) + " 以降"}</dd>
          </dl>
        )}
        {retryUntil && <p>{formatJstTimestamp(retryUntil)}まで、あと{retries}回ダウンロードできます。</p>}
        <Button variant="outline" disabled={busy || !canExport} onClick={() => download.mutate()}>
          {download.isPending ? "書き出しています…" : retries ? "ダウンロードを再試行" : "学習データをダウンロード"}
        </Button>
        {download.isSuccess && <p role="status">ダウンロードを開始しました。保存先を確認してください。</p>}
        {download.isError && <Notice role="alert">{download.error.message}</Notice>}
      </div>

      <div className="flex flex-col gap-3 border-t border-line pt-5">
        <h2>学習データの取り込み</h2>
        {restore.isSuccess && <Notice>学習データを取り込みました。</Notice>}
        {importBlockedBy ? (
          restore.isIdle && <p className="text-ink-muted">{blocked[importBlockedBy]}</p>
        ) : preview.isSuccess ? (
          <div className="flex flex-col gap-3">
            <p role="status">{formatJstTimestamp(preview.data.exportedAt)}に書き出したデータです。</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt>カード</dt><dd>{preview.data.cards}枚</dd>
              <dt>申告履歴</dt><dd>{preview.data.attempts}件</dd>
              <dt>出題回数</dt><dd>{preview.data.sessions}回{preview.data.inProgress && "（進行中の出題あり）"}</dd>
              <dt>問題の登録履歴</dt><dd>{preview.data.regSessions}回</dd>
              <dt>プロフィール</dt><dd>{preview.data.hasProfile ? "あり" : "なし"}</dd>
            </dl>
            {preview.data.regSessions > 0 && !preview.data.cards && !preview.data.sessions && !preview.data.hasProfile && (
              <Notice>このファイルには登録履歴しかありません。取り込むと、ほかのファイルを取り込めなくなります。</Notice>
            )}
            {pendingId !== null && (
              <Notice>
                <p>取り込みが完了すると、今の出題は再開できません。</p>
                <Label className="mt-2 min-h-10 cursor-pointer leading-normal">
                  <input type="checkbox" className="size-4 shrink-0 accent-ink" disabled={busy}
                    checked={discardId === pendingId}
                    onChange={(event) => setDiscardId(event.target.checked ? pendingId : null)} />
                  今の出題を取り消して取り込むことに同意します
                </Label>
              </Notice>
            )}
            <p>取り込むと、プロフィールの未保存の変更は失われます。</p>
            <div className="flex flex-wrap gap-3">
              <Button disabled={busy || discardId !== pendingId} onClick={() => restore.mutate({ file: preview.variables, discardId }, {
                onSettled: (_data, error) => {
                  if (!error || (error instanceof ApiError && error.code === "import_unconfirmed")) {
                    setDiscardId(null);
                    preview.reset();
                  }
                },
              })}>{restore.isPending ? "取り込んでいます…" : "このデータを取り込む"}</Button>
              <Button variant="secondary" disabled={busy} onClick={cancel}>やめる</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-ink-muted">
              ファイルを選ぶとサーバーで内容を確認し、取り込み前に件数を表示します。
              {status.data.pendingSessionId !== null && "取り込むには、確認画面で今の出題の取り消しに同意してください。"}
            </p>
            <Label htmlFor={fileId}>復習ドリルの JSON ファイル（8 MiB 以下）</Label>
            <Input id={fileId} type="file" accept=".json,application/json" disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) {
                  restore.reset();
                  preview.mutate(file);
                }
              }} />
            {preview.isPending && <p role="status">ファイルを確認しています…</p>}
            {preview.isError && <Notice role="alert">{preview.error.message}</Notice>}
          </>
        )}
        {restore.isError && <Notice role="alert">{restore.error.message}</Notice>}
      </div>
    </Panel>
  );
}
