import { useId, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { DIFFICULTY_SOURCE } from "../../lib/difficulty";
import { formatJstDate } from "../../lib/format";
import { problemUrl } from "../../lib/problem-id";
import type { Grade } from "../../lib/scheduler";
import type { RegisterItem } from "../../shared/schema";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLookup, useRecentRegistrations, useRegister, useRegrade, useUndoRegistration } from "../api";
import { Button } from "../components/Button";
import { DifficultyDot } from "../components/DifficultyDot";
import { ExternalLink } from "../components/ExternalLink";
import { FreshTag } from "../components/FreshTag";
import { GradeBar } from "../components/GradeBar";
import { GradeChip } from "../components/GradeChip";
import { Page, Panel, PanelSkeleton } from "../components/Layout";
import { Notice } from "../components/Notice";
import { SourceTag } from "../components/SourceTag";
import { GRADE_CRITERION } from "../grades";
import { usePageTitle } from "../hooks/usePageTitle";

/** 一覧の1行。720px 以下では申告を問題の下に回す */
const ROW =
  "flex min-h-[60px] items-center justify-between gap-4 border-line-row py-2 not-first:border-t max-md:flex-col max-md:items-stretch";
const PROBLEM = "flex min-w-0 items-center gap-3";
const INDEX = "min-w-6 shrink-0 text-[13px] font-bold text-ink-muted";

/** 登録（SPEC §7、DESIGN §6 登録）。検索語は ?q= に持たせる */
export function RegisterPage() {
  usePageTitle("登録");
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";

  return (
    <Page width="wide" className="flex flex-col gap-4">
      <h1 className="mb-1">登録</h1>
      <SearchForm key={`search:${q}`} initial={q} onSubmit={(next) => setParams(next ? { q: next } : {})} />
      {q !== "" && <LookupResult key={`lookup:${q}`} q={q} />}
      <RecentRegistrations />
    </Page>
  );
}

function SearchForm({ initial, onSubmit }: { initial: string; onSubmit: (q: string) => void }) {
  const id = useId();
  const [value, setValue] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(value.trim());
  };
  return (
    <Panel>
      <form className="flex flex-col gap-2" onSubmit={submit}>
        <Label htmlFor={id} className="font-bold leading-normal">
          AtCoder の問題・コンテストを検索
        </Label>
        <div className="flex gap-2">
          <Input
            id={id}
            type="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={`${id}-examples`}
            placeholder="例：ABC216 F"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={value.trim() === ""}>
            検索
          </Button>
        </div>
        <div id={`${id}-examples`} className="flex flex-col gap-1 text-[13px] text-ink-muted">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span>1問だけ<strong className="ml-2 text-ink">ABC216 F</strong> / abc216f / abc216_f</span>
            <span>コンテスト全体<strong className="ml-2 text-ink">ABC216</strong></span>
          </div>
          <p>大文字・小文字は区別しません。URLも使えます。</p>
        </div>
      </form>
    </Panel>
  );
}

function LookupResult({ q }: { q: string }) {
  const lookup = useLookup(q);
  const reg = useRegister();
  const [grades, setGrades] = useState<Record<string, Grade>>({});
  const [note, setNote] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const noteId = useId();
  const titleId = useId();

  if (lookup.isPending) return <PanelSkeleton className="h-40" />;
  if (lookup.isError) {
    return (
      <p className="text-danger" role="alert">
        {lookup.error.message}
      </p>
    );
  }

  const { contest, problems, manual, target } = lookup.data;
  const single = target === "problem";
  const setGrade = (problemId: string, g: Grade | null) =>
    setGrades((prev) => {
      const next = { ...prev };
      if (g === null) delete next[problemId];
      else next[problemId] = g;
      return next;
    });

  if (problems.length === 0 && manual === null) {
    return (
      <Notice>
        {target === "contest"
          ? "コンテストの問題が見つかりません。未同期の問題は、問題の URL から1問ずつ登録できます。"
          : "問題が見つかりません。入力内容を確認してください。未同期の問題は、問題の URL とタイトルで登録できます。"}
      </Notice>
    );
  }

  const selected = Object.entries(grades);
  const extras = () => (note.trim() !== "" ? { note: note.trim() } : {});
  const items: RegisterItem[] = manual
    ? selected.map(([problemId, grade]) => ({
        problemId,
        grade,
        title: manualTitle.trim(),
        contestId: manual.contestId,
        ...extras(),
      }))
    : selected.map(([problemId, grade]) => ({ problemId, grade, ...(single ? extras() : {}) }));
  const canSubmit = items.length > 0 && (manual === null || manualTitle.trim() !== "") && !reg.isPending;

  const submit = () =>
    reg.mutate(
      { items },
      {
        onSuccess: () => {
          setGrades({});
          setNote("");
        },
      },
    );

  return (
    <Panel aria-label="読み込んだ問題" className="flex flex-col gap-4">
      {manual ? (
        <>
          <Notice>この問題はまだ同期されていません。タイトルを入力して登録してください。</Notice>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={titleId} className="font-bold">
              タイトル（{manual.contestId} {manual.problemIndex}）
            </Label>
            <Input id={titleId} value={manualTitle} onChange={(e) => setManualTitle(e.target.value)} />
          </div>
          <div className={ROW}>
            <div className={PROBLEM}>
              <span className={INDEX}>{manual.problemIndex}</span>
              <ExternalLink href={problemUrl(manual.contestId, manual.problemId)}>{manual.problemId}</ExternalLink>
            </div>
            <GradeBar
              label={`${manual.problemId} の申告`}
              value={grades[manual.problemId] ?? null}
              onChange={(g) => setGrade(manual.problemId, g)}
            />
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2>{contest ? contest.title : "問題"}</h2>
            <span className="text-xs text-ink-muted">difficulty は {DIFFICULTY_SOURCE}です。</span>
          </div>
          <ul>
            {problems.map((p) => (
              <li key={p.id} className={ROW}>
                <div className={PROBLEM}>
                  <span className={INDEX}>{p.problemIndex}</span>
                  <ExternalLink href={problemUrl(p.contestId, p.id)} className="truncate">
                    {p.title}
                  </ExternalLink>
                  <DifficultyDot value={p.difficulty} />
                  {p.freshTarget && <FreshTag />}
                </div>
                {p.cardId !== null ? (
                  <span className="shrink-0 text-[13px] text-ink-muted">
                    登録済み ・ <Link to={`/cards/${p.cardId}`}>カードを開く</Link>
                  </span>
                ) : p.inSession ? (
                  <span className="shrink-0 text-[13px] text-ink-muted">
                    出題中 ・ <Link to="/session">申告する</Link>
                  </span>
                ) : (
                  <GradeBar
                    label={`${p.problemIndex} ${p.title} の申告`}
                    value={grades[p.id] ?? null}
                    onChange={(g) => setGrade(p.id, g)}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {(single || manual) && problems.every((p) => p.cardId === null && !p.inSession) && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={noteId} className="font-bold">
            メモ（任意）
          </Label>
          <Input id={noteId} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}

      <p className="text-[13px] text-ink-muted">{GRADE_CRITERION}</p>

      {reg.isError && (
        <p className="text-danger" role="alert">
          {reg.error.message}
        </p>
      )}
      {reg.isSuccess && (
        <Notice>
          {reg.data.registered.length > 0 && `${reg.data.registered.length}問を登録しました。`}
          {reg.data.skipped.length > 0 && `${reg.data.skipped.join("、")} は登録済みです。`}
          {reg.data.inSession.length > 0 && `${reg.data.inSession.join("、")} は出題中のため登録できません。`}
        </Notice>
      )}

      <div className="flex items-center justify-between gap-4 border-t border-line pt-4 max-md:flex-col max-md:items-stretch">
        <p className="text-[13px] text-ink-muted">
          結果を選んだ問題だけを登録します。
        </p>
        <Button onClick={submit} disabled={!canSubmit}>
          {items.length ? `${items.length}問を登録` : "登録する"}
        </Button>
      </div>
    </Panel>
  );
}

/** 最近の登録（SPEC §7.4）。直近10件の最初の申告を直したり、登録を取り消したりする */
function RecentRegistrations() {
  const recent = useRecentRegistrations();
  const regrade = useRegrade();
  const undo = useUndoRegistration();
  const busy = regrade.isPending || undo.isPending;
  const error = regrade.error ?? undo.error;

  if (!recent.data || recent.data.items.length === 0) return null;

  return (
    <Panel aria-labelledby="recent-registrations" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="recent-registrations">最近の登録</h2>
        <p className="text-[13px] text-ink-muted">
          申告を選び直すとすぐに保存されます。復習済み・出題中の問題は変更できません。
        </p>
      </div>
      {error && (
        <p className="text-danger" role="alert">
          {error.message}
        </p>
      )}
      <ul>
        {recent.data.items.map((i) => (
          <li key={i.cardId} className={ROW}>
            <div className={PROBLEM}>
              <span className={INDEX}>
                {i.contestId.toUpperCase()} {i.problemIndex}
              </span>
              <Link to={`/cards/${i.cardId}`} className="truncate">
                {i.title}
              </Link>
              {i.origin === "fresh" && <SourceTag source="fresh" />}
              <span className="shrink-0 text-[13px] text-ink-muted">{formatJstDate(i.createdAt)}</span>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3 text-[13px]">
              <span className="text-ink-muted">{i.nextReviewAt ? `${formatJstDate(i.nextReviewAt)}から復習可` : "卒業"}</span>
              {i.locked === null ? (
                <>
                  <GradeBar
                    label={`${i.problemIndex} ${i.title} の申告を直す`}
                    value={i.grade}
                    disabled={busy}
                    onChange={(g) => g !== null && g !== i.grade && regrade.mutate({ cardId: i.cardId, grade: g })}
                  />
                  <Button variant="link" size="sm" className="px-1" onClick={() => undo.mutate(i.cardId)} disabled={busy}>
                    取り消す
                  </Button>
                </>
              ) : (
                <>
                  <GradeChip grade={i.grade} />
                  <span className="text-ink-muted">{i.locked === "reviewed" ? "復習済み" : "出題中"}</span>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
