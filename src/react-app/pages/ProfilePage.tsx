import { useId, useState, type FormEvent } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { FRESH_INDEX_OPTIONS, KIND_LABELS, indexOptionLabel } from "../../lib/contest";
import type { ProfileBody } from "../../shared/schema";
import { queryKeys, useLogout, useMe, useProfile, useSaveProfile } from "../api";
import { Button } from "../components/Button";
import { ContestPicker, type PickedContest } from "../components/ContestPicker";
import { StudyTransfer } from "../components/StudyTransfer";
import { Notice } from "../components/Notice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Page, Panel, PanelSkeleton } from "../components/Layout";
import { usePageTitle } from "../hooks/usePageTitle";

type Saved = NonNullable<ReturnType<typeof useProfile>["data"]>;
type IndexKind = keyof typeof FRESH_INDEX_OPTIONS;
const INDEX_KINDS: IndexKind[] = ["ABC", "ARC", "AGC"];

/** 40px 四方のトグル（DESIGN §6 プロフィール）。オンは黒地に白文字、オフは白地に点線の枠と薄い文字 */
const TOGGLE =
  "inline-flex h-10 min-w-10 cursor-pointer items-center justify-center rounded-md border border-dashed border-line-strong bg-surface px-2 font-bold text-ink-muted peer-checked:border-solid peer-checked:border-primary peer-checked:bg-primary peer-checked:text-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link";
/** 0〜3 のセグメント */
const SEGMENT =
  "inline-flex h-9 min-w-12 cursor-pointer items-center justify-center rounded-full font-bold text-ink-muted peer-checked:bg-surface peer-checked:text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link";

/** 入力欄の下書き。保存するまではサーバーに送らない（DESIGN §6 プロフィール） */
interface Draft {
  atcoderUserId: string;
  targets: Record<IndexKind, string[]>;
  others: PickedContest[];
  minDifficulty: string;
  maxDifficulty: string;
  freshQuota: number;
}

const toDraft = (p: Saved): Draft => ({
  atcoderUserId: p.atcoderUserId ?? "",
  targets: { ABC: p.targets.ABC, ARC: p.targets.ARC, AGC: p.targets.AGC },
  others: p.otherContests,
  minDifficulty: p.minDifficulty === null ? "" : String(p.minDifficulty),
  maxDifficulty: p.maxDifficulty === null ? "" : String(p.maxDifficulty),
  freshQuota: p.freshQuota,
});

const toBody = (d: Draft): ProfileBody => ({
  atcoderUserId: d.atcoderUserId.trim() === "" ? null : d.atcoderUserId.trim(),
  targets: {
    // 選択肢の順にそろえる（未保存の判定と表示のため）
    ABC: FRESH_INDEX_OPTIONS.ABC.filter((i) => d.targets.ABC.includes(i)),
    ARC: FRESH_INDEX_OPTIONS.ARC.filter((i) => d.targets.ARC.includes(i)),
    AGC: FRESH_INDEX_OPTIONS.AGC.filter((i) => d.targets.AGC.includes(i)),
    OTHER: d.others.map((c) => c.id),
  },
  minDifficulty: d.minDifficulty === "" ? null : Number(d.minDifficulty),
  maxDifficulty: d.maxDifficulty === "" ? null : Number(d.maxDifficulty),
  freshQuota: d.freshQuota,
});

/** プロフィール（SPEC §5、DESIGN §6 プロフィール） */
export function ProfilePage() {
  usePageTitle("プロフィール");
  const profile = useProfile();
  const importing = useIsMutating({ mutationKey: queryKeys.transfer }) > 0;
  const me = useMe();

  return (
    <Page width="profile">
      <h1>プロフィール</h1>
      {profile.isError ? (
        <Notice role="alert">
          <p>{profile.error.message}</p>
          <Button variant="outline" onClick={() => void profile.refetch()}>プロフィールを再読み込み</Button>
        </Notice>
      ) : profile.isPending ? (
        <PanelSkeleton className="h-[480px]" />
      ) : (
        <fieldset className="min-w-0" disabled={importing}>
          <ProfileForm saved={profile.data} />
        </fieldset>
      )}
      <StudyTransfer />
      {me.data?.contextId && <LogoutPanel />}
    </Page>
  );
}

function LogoutPanel() {
  const logout = useLogout();
  const [confirming, setConfirming] = useState(false);

  return (
    <Panel className="mt-4 flex flex-col gap-4" aria-labelledby="logout-heading">
      <div className="flex flex-col items-start gap-3">
        <h2 id="logout-heading">ログアウト</h2>
        <p className="text-ink-muted">このブラウザだけログアウトします。</p>
        <Button variant="secondary" disabled={logout.isPending || confirming} onClick={() => logout.mutate("current")}>
          ログアウト
        </Button>
      </div>
      <div className="flex flex-col items-start gap-3 border-t border-line pt-4">
        <h2>すべての端末からログアウト</h2>
        <p className="text-ink-muted">次回はどの端末でもログインが必要です。</p>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-3">
            <span role="status">すべての端末からログアウトしますか？</span>
            <Button disabled={logout.isPending} onClick={() => logout.mutate("all")}>
              {logout.isPending ? "ログアウトしています…" : "ログアウトする"}
            </Button>
            <Button variant="secondary" disabled={logout.isPending} onClick={() => {
              logout.reset();
              setConfirming(false);
            }}>やめる</Button>
          </div>
        ) : (
          <Button variant="outline" disabled={logout.isPending} onClick={() => {
            logout.reset();
            setConfirming(true);
          }}>すべての端末からログアウト</Button>
        )}
      </div>
      {logout.isError && <Notice role="alert">{logout.error.message}</Notice>}
    </Panel>
  );
}

function ProfileForm({ saved }: { saved: Saved }) {
  const save = useSaveProfile();
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved));
  const ids = { atcoder: useId(), min: useId(), max: useId(), quota: useId() };

  const body = toBody(draft);
  const dirty = JSON.stringify(body) !== JSON.stringify(toBody(toDraft(saved)));
  const num = (s: string) => s === "" || (/^\d{1,4}$/.test(s) && Number(s) <= 5000);
  const rangeError =
    !num(draft.minDifficulty) || !num(draft.maxDifficulty)
      ? "difficulty は0〜5000の整数で入力してください。"
      : body.minDifficulty !== null && body.maxDifficulty !== null && body.minDifficulty >= body.maxDifficulty
        ? "上限は下限より大きい値にしてください。"
        : null;
  const idError =
    body.atcoderUserId !== null && !/^[A-Za-z0-9_]{3,16}$/.test(body.atcoderUserId)
      ? "AtCoder ID は半角英数字と _ で3〜16文字にしてください。"
      : null;

  const toggleIndex = (kind: IndexKind, index: string) =>
    setDraft((d) => {
      const cur = d.targets[kind];
      const next = cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index];
      return { ...d, targets: { ...d.targets, [kind]: next } };
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(body);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Panel aria-labelledby="fresh-heading" className="flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="fresh-heading" className="mb-1">初見の出題設定</h2>
            <p className="text-ink-muted">
              未登録の問題だけが対象です。復習予定は変わりません。
            </p>
          </div>
          <p className="shrink-0 whitespace-nowrap text-ink-muted">
            候補 <span className="text-[26px] font-black text-ink">{saved.freshCandidates}</span>問
          </p>
        </div>

        {INDEX_KINDS.map((kind) => {
          const picked = FRESH_INDEX_OPTIONS[kind].filter((i) => draft.targets[kind].includes(i));
          return (
            <fieldset key={kind} className="flex min-w-0 flex-wrap items-center gap-4">
              <legend className="float-left w-14 text-sm font-bold">{KIND_LABELS[kind]}</legend>
              <div className="flex flex-wrap gap-1.5">
                {FRESH_INDEX_OPTIONS[kind].map((index) => {
                  const id = `${ids.quota}-${kind}-${index}`;
                  return (
                    <span key={index}>
                      <input
                        id={id}
                        type="checkbox"
                        className="peer sr-only"
                        checked={draft.targets[kind].includes(index)}
                        onChange={() => toggleIndex(kind, index)}
                      />
                      <label htmlFor={id} className={TOGGLE}>
                        {indexOptionLabel(kind, index)}
                      </label>
                    </span>
                  );
                })}
              </div>
              <span className="text-[13px] text-ink-muted">
                {picked.length === 0 ? "出さない" : picked.map((i) => indexOptionLabel(kind, i)).join("・")}
              </span>
            </fieldset>
          );
        })}

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-bold">その他のコンテスト</h3>
          <p className="text-ink-muted">コンテスト単位で選べます。</p>
          <ContestPicker value={draft.others} onChange={(others) => setDraft((d) => ({ ...d, others }))} />
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-bold">difficulty の範囲</h3>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Label htmlFor={ids.min}>下限（以上）</Label>
            <Input
              id={ids.min}
              type="number"
              min={0}
              max={5000}
              step={1}
              className="w-36"
              placeholder="なし"
              value={draft.minDifficulty}
              onChange={(e) => setDraft((d) => ({ ...d, minDifficulty: e.target.value }))}
            />
            <Label htmlFor={ids.max}>上限（未満）</Label>
            <Input
              id={ids.max}
              type="number"
              min={0}
              max={5000}
              step={1}
              className="w-36"
              placeholder="なし"
              value={draft.maxDifficulty}
              onChange={(e) => setDraft((d) => ({ ...d, maxDifficulty: e.target.value }))}
            />
          </div>
          <p className="text-ink-muted">
            AtCoder Problems の推定値を補正して使います。推定値のない問題も候補に含めます。
          </p>
          {rangeError && <p className="text-danger">{rangeError}</p>}
        </div>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">初見の問題数（3問中の目安）</legend>
          <div className="inline-flex gap-1 self-start rounded-full bg-chip p-1">
            {[0, 1, 2, 3].map((n) => {
              const id = `${ids.quota}-q${n}`;
              return (
                <span key={n}>
                  <input
                    id={id}
                    type="radio"
                    name="freshQuota"
                    className="peer sr-only"
                    checked={draft.freshQuota === n}
                    onChange={() => setDraft((d) => ({ ...d, freshQuota: n }))}
                  />
                  <label htmlFor={id} className={SEGMENT}>
                    {n}問
                  </label>
                </span>
              );
            })}
          </div>
          <p className="text-ink-muted">
            初見と復習のどちらかが足りないときは、もう一方から補います。
          </p>
        </fieldset>
      </Panel>

      <Panel aria-labelledby="account-heading" className="flex flex-col gap-4">
        <h2 id="account-heading">表示名</h2>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.atcoder} className="leading-normal">AtCoder ID（任意）</Label>
          <Input
            id={ids.atcoder}
            className="w-60 max-w-full"
            autoComplete="username"
            value={draft.atcoderUserId}
            onChange={(e) => setDraft((d) => ({ ...d, atcoderUserId: e.target.value }))}
          />
          <p className="text-ink-muted">提出履歴は取得しません。</p>
          {idError && <p className="text-danger">{idError}</p>}
        </div>
      </Panel>

      <div className="flex flex-wrap items-center justify-end gap-4">
        {save.isError && (
          <p className="text-danger" role="alert">
            {save.error.message}
          </p>
        )}
        {dirty && <span className="text-ink-muted">未保存の変更があります</span>}
        {!dirty && save.isSuccess && <span className="text-ink-muted">保存しました</span>}
        <Button type="submit" disabled={!dirty || rangeError !== null || idError !== null || save.isPending}>
          保存
        </Button>
      </div>
    </form>
  );
}
