import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../components/AppLayout';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { usePeriodMonth } from '../lib/usePeriodMonth';
import { api, ApiError } from '../lib/api';
import { logCopy } from '../lib/copyLog';
import { useMe } from '../hooks/useApi';
import { useIsPhone } from '../lib/useIsPhone';

/**
 * 役割別数値(旧「サマリー」。要望: 名称変更)。
 * 1画面に CLサマリー → 部署ごとの APサマリー だけを並べる(要望: 前確・旧アポインター・旧クローザーの表は消した)。集計の定義は API department-summary.module.ts を参照。
 */

/** AP/CLサマリー用の数(並びは [総数, 訪問, オンライン, 電気]。toss が null=トスアップしない(CL)) */
interface RoleStats {
  toss: number[] | null;
  pre: number[];
  resch: number[];
  zen: number[];
  nt: number[];
  done: number[];
  remain: number;
  corp: number[];
  site: number[];
  match: number[];
}

interface Row {
  rs: RoleStats;
  clRs?: RoleStats;
  userId: string;
  name: string;
  roles: string[];
  workHours: number;
  calls: number;
  tossCount: number;
  preOk: number;
  validPreOk: number;
  meetingDone: number;
  et: number;
  reschedule: number;
  zenrenLost: number;
  remainingVisit: number;
  points: number;
  /** 有効商談数=取次不可を除く、商談を実施できた数 */
  validMeetings: number;
  closedCorps: number;
  closedSites: number;
  holdA: number;
  holdB: number;
  noTransferCorps: number;
  lostCorps: number;
  budget: Record<string, string>;
}

interface SummaryResponse {
  period: string;
  preConfirmers: { id: string; name: string; departmentName: string; tossCount: number; preOk: number; reschedule: number; zenrenLost: number; noTransfer: number; appointment: number; holdA: number; holdB: number; closedCorps: number; closedSites: number; rs: RoleStats }[];
  departments: { id: string; name: string; rows: Row[] }[];
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'システム管理者',
  GENERAL_RESPONSIBLE: '統括責任者',
  RESPONSIBLE: '部署責任者',
  AP_LEADER: 'APリーダー',
  CL: 'CL',
  AP: 'AP',
};
const ROLE_ORDER = ['SUPER_ADMIN', 'GENERAL_RESPONSIBLE', 'RESPONSIBLE', 'AP_LEADER', 'CL', 'AP'];
const roleLabel = (roles: string[]) => {
  const r = ROLE_ORDER.find((c) => roles.includes(c));
  return r ? ROLE_LABELS[r] : '';
};

const BUDGETS: { key: string; label: string }[] = [
  { key: 'tossUp', label: 'トスアップ予算' },
  { key: 'preOk', label: '前確OK予算' },
  { key: 'meeting', label: '商談実施数予算' },
  { key: 'contractSites', label: '成約拠点数予算' },
  { key: 'et', label: 'ET数予算' },
];

const fixed = (n: number, d: number) => (Number.isFinite(n) ? n.toFixed(d) : '');
const div = (a: number, b: number) => (b ? a / b : NaN);
const num = (v: string | undefined) => (v ? Number(v) : 0);
const fmtHours = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

/** 表示する列(要望の並び順)。totalOnly=合計行の計算用に値を足し合わせられるもの */
type Metric = { key: string; label: string; value: (r: Row) => string; width?: number };

function metricsFor(): Metric[] {
  return [
    { key: 'workHours', label: '稼働時間', value: (r) => fmtHours(r.workHours) },
    { key: 'headcount', label: '稼働人数', value: (r) => fixed(r.workHours / 8, 2) },
    { key: 'seats', label: '席数', value: (r) => fixed(r.workHours / 176, 2) },
    ...BUDGETS.map((b) => ({ key: `budget.${b.key}`, label: b.label, value: (r: Row) => r.budget[b.key] ?? '', width: 74 })),
    { key: 'callSf', label: 'SFコール数', value: () => '' },
    { key: 'callBlank', label: '白地コール数', value: () => '' },
    { key: 'calls', label: '合計コール数', value: (r) => String(r.calls) },
    { key: 'dph', label: 'DPH※1時間あたり', value: (r) => fixed(div(r.calls, r.workHours), 1), width: 84 },
    { key: 'tossUp', label: 'トスアップ', value: (r) => String(r.tossCount) },
    { key: 'preOk', label: '前確OK', value: (r) => String(r.preOk) },
    { key: 'preOkRate', label: '前確OK通過率', value: (r) => (r.tossCount ? `${fixed(div(r.preOk, r.tossCount) * 100, 1)}%` : ''), width: 78 },
    { key: 'appo', label: 'アポ', value: () => '' },
    { key: 'meetingDone', label: '商談実施数', value: (r) => String(r.meetingDone) },
    { key: 'contractSites', label: '成約拠点数', value: () => '' },
    { key: 'et', label: 'ET数', value: (r) => String(r.et) },
    { key: 'reschedule', label: 'リスケ', value: (r) => String(r.reschedule) },
    { key: 'zenrenLost', label: '前連失注', value: (r) => String(r.zenrenLost) },
    { key: 'remainingVisit', label: '残訪問', value: (r) => String(r.remainingVisit) },
    { key: 'points', label: 'pt数', value: (r) => String(r.points) },
  ];
}

/** 部署の合計行(件数・時間は合計、率・人数・席数は合計値から計算し直す) */
function totalRow(rows: Row[]): Row {
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const budget: Record<string, string> = {};
  for (const b of BUDGETS) {
    const has = rows.some((r) => r.budget[b.key]);
    if (has) budget[b.key] = String(sum((r) => num(r.budget[b.key])));
  }
  return {
    rs: { toss: null, pre: [0, 0, 0, 0], resch: [0, 0, 0, 0], zen: [0, 0, 0, 0], nt: [0, 0, 0, 0], done: [0, 0, 0, 0], remain: 0, corp: [0, 0, 0, 0], site: [0, 0, 0, 0], match: [0, 0, 0, 0] },
    userId: 'total',
    name: '合計',
    roles: [],
    workHours: sum((r) => r.workHours),
    calls: sum((r) => r.calls),
    tossCount: sum((r) => r.tossCount),
    preOk: sum((r) => r.preOk),
    validPreOk: sum((r) => r.validPreOk),
    meetingDone: sum((r) => r.meetingDone),
    et: sum((r) => r.et),
    reschedule: sum((r) => r.reschedule),
    zenrenLost: sum((r) => r.zenrenLost),
    remainingVisit: sum((r) => r.remainingVisit),
    points: sum((r) => r.points),
    validMeetings: sum((r) => r.validMeetings),
    closedCorps: sum((r) => r.closedCorps),
    closedSites: sum((r) => r.closedSites),
    holdA: sum((r) => r.holdA),
    holdB: sum((r) => r.holdB),
    noTransferCorps: sum((r) => r.noTransferCorps),
    lostCorps: sum((r) => r.lostCorps),
    budget,
  };
}

/** AP として部署別サマリーに載せる役職 */
type ClRow = Row & { deptName: string };

const AP_ROLES = ['AP', 'AP_LEADER'];

export function SummarySheetsPage() {
  const [period] = usePeriodMonth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['department-summary', period],
    queryFn: () => api.get<SummaryResponse>(`/department-summary?period=${period}`),
  });
  const [toast, setToast] = useState<string | null>(null);

  // 部署ごとのサマリーは各部署のAPだけ(要望)
  // APがまだいない部署も枠を出す(要望: CHのAPサマリーが無い)
  const apDepartments = (data?.departments ?? [])
    .map((d) => ({ ...d, rows: d.rows.filter((r) => r.roles.some((c) => AP_ROLES.includes(c))) }))
    .filter((d) => d.id !== 'none' || d.rows.length > 0);
  // CLだけのサマリー(全部署)
  const { data: me } = useMe();
  // 登録しているアカウント全員(該当者の選択に出す)
  const accounts = (data?.departments ?? []).flatMap((d) => d.rows.map((r) => ({ ...r, deptName: d.name })));
  const normName = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
  // クローザーに出すアカウントの選択(要望: 変更するまではその表示のまま。見る人ごとにこの端末へ保存)。未選択のうちは役職CL
  const clDefault = accounts.filter((a) => a.roles.includes('CL')).map((a) => a.userId);
  const [clPick, setClPick] = useStoredPick(`roleStats.pick.cl:${me?.id ?? ''}`);
  const clIds = clPick ?? clDefault;
  const clRows: ClRow[] = accounts.filter((a) => clIds.includes(a.userId));
  // 前確者に出す人の選択(要望: CLと同じ「該当者の選択」。未選択のうちはマスタの前確担当者の全員)
  const preAll = (data?.preConfirmers ?? []).map((p) => ({ userId: p.id, name: p.name, deptName: p.departmentName ?? '' }));
  const [prePick, setPrePick] = useStoredPick(`roleStats.pick.pre:${me?.id ?? ''}`);
  const preIds = prePick ?? preAll.map((a) => a.userId);

  return (
    <AppLayout>
      <div className="page" style={{ maxWidth: 'none' }}>
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="page-title">役割別数値</h1>
            <MonthSwitcher />
          </div>
        </div>

        {isLoading && <p style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>読み込み中...</p>}
        {error && <p style={{ fontSize: 12, color: 'var(--color-danger)' }}>{error instanceof ApiError ? error.message : '読み込めませんでした'}</p>}

        {data && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* APサマリー・CLサマリーだけを出す(要望: ほかのサマリーは消した) */}
            <SummarySection title="■前確者サマリー">
              <PickButton title="前確者の該当者の選択" accounts={preAll} selected={preIds} onConfirm={setPrePick} />
              <RoleSummaryTable rows={(data.preConfirmers ?? []).filter((p) => preIds.includes(p.id)).map((p) => ({ userId: p.id, name: p.name, rs: p.rs }))} mode="pre" />
            </SummarySection>

            <SummarySection title="■CLサマリー(クローザー)">
              <PickButton title="クローザーの該当者の選択" accounts={accounts} selected={clIds} onConfirm={setClPick} />
              <RoleSummaryTable rows={clRows.map((r) => ({ userId: r.userId, name: r.name, rs: r.clRs ?? r.rs }))} mode="cl" />
            </SummarySection>

            {apDepartments.length === 0 && (
              <SummarySection title="■APサマリー">
                <p style={{ fontSize: 12, color: 'var(--color-text-faint)', margin: 0 }}>役職がAPのアカウントがありません</p>
              </SummarySection>
            )}
            {apDepartments.map((d) => (
              <SummarySection
                key={d.id}
                title={`■${d.name} APサマリー`}
              >
                {d.rows.length > 0 ? (
                  <RoleSummaryTable rows={d.rows} mode="ap" />
                ) : (
                  <p style={{ fontSize: 12, color: 'var(--color-text-faint)', margin: 0, padding: '8px 10px', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                    この部署に所属する役職AP(APリーダー)のアカウントがまだありません。ユーザー管理で「所属」と「役職」を設定すると表示されます。
                  </p>
                )}
              </SummarySection>
            ))}
          </div>
        )}
        {toast && <div className="chat-toast">{toast}</div>}
      </div>
    </AppLayout>
  );
}

function SummarySection({ title, note, actions, children }: { title: string; note?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 900 }}>{title}</h2>
        {note && <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>{note}</span>}
        <span style={{ flex: 1 }} />
        {actions}
      </div>
      {children}
    </section>
  );
}

type Col<T> = { label: string; get: (r: T) => string; left?: boolean };

/** 画像の表の形(濃紺の見出し・ALL行は黄色)で出す共通の表。値が決まっていない列は get が '' を返す */
function FlatTable<T>({ cols, rows, total, totalLabel, empty }: { cols: Col<T>[]; rows: { key: string; row: T }[]; total: T; totalLabel: string; empty: string }) {
  if (rows.length === 0) return <p style={{ fontSize: 12, color: 'var(--color-text-faint)', margin: 0 }}>{empty}</p>;
  const th: React.CSSProperties = { background: '#1f3864', color: '#fff', fontSize: 10.5, padding: '5px 6px', borderRight: '1px solid #4a5f8c', lineHeight: 1.25, textAlign: 'center', whiteSpace: 'normal', minWidth: 54 };
  const td: React.CSSProperties = { fontSize: 12, padding: '4px 6px', borderBottom: '1px solid var(--color-sunken)', borderRight: '1px solid var(--color-sunken)', whiteSpace: 'nowrap', textAlign: 'center' };
  const yellow = '#fff94d';
  return (
    <div style={{ overflowX: 'auto', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.label} style={th}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {cols.map((c) => (
                <td key={c.label} style={td}>
                  {c.get(r.row)}
                </td>
              ))}
            </tr>
          ))}
          <tr style={{ fontWeight: 900 }}>
            {cols.map((c, i) => (
              <td key={c.label} style={{ ...td, background: yellow }}>
                {i === 1 ? totalLabel : i < 3 ? '' : c.get(total)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const pct = (a: number, b: number) => (b ? `${fixed((a / b) * 100, 1)}%` : '');


/** 選んだアカウントの保存(この端末。null=未選択でそのまま既定の表示) */
function useStoredPick(key: string): [string[] | null, (ids: string[]) => void] {
  const read = () => {
    try {
      const v = localStorage.getItem(key);
      return v ? (JSON.parse(v) as string[]) : null;
    } catch {
      return null;
    }
  };
  const [ids, setIds] = useState<string[] | null>(read);
  useEffect(() => setIds(read()), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [
    ids,
    (next) => {
      setIds(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* 保存できなくても表示は切り替わる */
      }
    },
  ];
}

/** 「該当者の選択」ボタン: 押すと登録しているアカウントをチェックボックスで出し、確定で表示を切り替える */
function PickButton({ title, accounts, selected, onConfirm }: { title: string; accounts: { userId: string; name: string; deptName: string }[]; selected: string[]; onConfirm: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  const [q, setQ] = useState('');
  const shown = accounts.filter((a) => !q.trim() || a.name.includes(q.trim()) || a.deptName.includes(q.trim()));
  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  return (
    <>
      <div style={{ marginBottom: 6 }}>
        <button
          type="button"
          onClick={() => {
            setDraft(selected);
            setQ('');
            setOpen(true);
          }}
          style={{ fontSize: 12, padding: '3px 12px' }}
        >
          該当者の選択({selected.length}人)
        </button>
      </div>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, width: '92vw', maxHeight: '86vh', display: 'flex', flexDirection: 'column' }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{title}</h3>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前・部署で絞り込み" style={{ flex: 1, fontSize: 12 }} />
              <button type="button" style={{ fontSize: 11 }} onClick={() => setDraft((d) => [...new Set([...d, ...shown.map((a) => a.userId)])])}>
                全て選ぶ
              </button>
              <button type="button" style={{ fontSize: 11 }} onClick={() => setDraft((d) => d.filter((id) => !shown.some((a) => a.userId === id)))}>
                全て外す
              </button>
            </div>
            <div style={{ overflowY: 'auto', flex: 1, border: '1px solid var(--color-border)', borderRadius: 8 }}>
              {shown.map((a) => (
                <label key={a.userId} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontSize: 13, borderBottom: '1px solid var(--color-sunken)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={draft.includes(a.userId)} onChange={() => toggle(a.userId)} />
                  <span style={{ flex: 1 }}>{a.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>{a.deptName}</span>
                </label>
              ))}
              {shown.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-faint)', padding: 10, margin: 0 }}>該当するアカウントがありません</p>}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
              <button type="button" onClick={() => setOpen(false)}>
                キャンセル
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  onConfirm(accounts.filter((a) => draft.includes(a.userId)).map((a) => a.userId));
                  setOpen(false);
                }}
              >
                確定({draft.length}人)
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * APサマリー/CLサマリー(要望)。トスアップ・前確OK(総数/訪問/オンライン/電気)、リスケ・前連失注・取次不可・商談実施(総数/訪問/オンライン)、
 * 残訪問、成約法人数・成約拠点数・当月マッチング数(総数/訪問/オンライン)。
 * 率: 前確OK=トスアップに対して / リスケ・前連失注・取次不可・商談実施=同じ種別の前確OKに対して(電気の前確OKも総数に含む) / 成約法人・成約拠点・マッチング=同じ種別の商談実施に対して。
 * CLはトスアップ・前確OKの率を出さず「-」(前確OKは担当アポ詳細の件数)
 */
const pc = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : '-');

/** 表示している人の合計(ALL行) */
type SumRow = { userId: string; name: string; rs: RoleStats };
type SumMode = 'ap' | 'cl' | 'pre';

function totalStats(rows: SumRow[]): RoleStats {
  const add = (a: number[], b: number[]) => a.map((x, i) => x + (b[i] ?? 0));
  const zero = (n: number) => Array.from({ length: n }, () => 0);
  const keys = ['pre', 'resch', 'zen', 'nt', 'done', 'corp', 'site', 'match'] as const;
  return rows.reduce<RoleStats>(
    (t, r) => {
      const n = { ...t, remain: t.remain + r.rs.remain, toss: r.rs.toss ? add(t.toss ?? zero(4), r.rs.toss) : t.toss };
      for (const k of keys) n[k] = add(t[k], r.rs[k]);
      return n;
    },
    { toss: null, pre: zero(4), resch: zero(4), zen: zero(4), nt: zero(4), done: zero(4), remain: 0, corp: zero(4), site: zero(4), match: zero(4) },
  );
}

/** スマホとPCで見せ方を分ける(要望: それぞれの画面サイズに合うように)。PC=全部の列が見える横長の表、スマホ=種別を切り替える表+名前を押すとカード */
function RoleSummaryTable({ rows, mode }: { rows: SumRow[]; mode: SumMode }) {
  const phone = useIsPhone();
  if (rows.length === 0) return <p style={{ fontSize: 12, color: 'var(--color-text-faint)', margin: 0 }}>該当者がいません</p>;
  return phone ? <RoleSummaryPhone rows={rows} mode={mode} /> : <RoleSummaryWide rows={rows} mode={mode} />;
}

/** PC用の項目の色(要望: 前確までの流れ=青、失注系=赤、商談・成約=緑。見出しの濃い色は表の見出しと同じく直書き) */
const WIDE_COLORS = { flow: '#1c5fa8', lost: '#b3402f', deal: '#2e7d4f' } as const;

/** PC用(要望): 項目ごとに「件数」と「率(〇〇比)」を並べ、見出しを色分け。上のボタンで 総数/訪問/オンライン/電気 を切り替え(最初は総数)。中央揃え */
function RoleSummaryWide({ rows, mode }: { rows: SumRow[]; mode: SumMode }) {
  const isCl = mode === 'cl';
  const tossLabel = mode === 'pre' ? '前確対応数' : 'トスアップ';
  // 電気はトスアップ・前確OKだけの種別なので、クローザー(その列なし)では出さない
  const KINDS = isCl ? ['総数', '訪問', 'オンライン'] : ['総数', '訪問', 'オンライン', '電気'];
  const [kind, setKind] = useState(0);
  const all = totalStats(rows);
  type Key = 'toss' | 'pre' | 'resch' | 'zen' | 'nt' | 'done' | 'corp' | 'site' | 'match';
  // [表示名, キー, 率の分母, 分母の呼び名, 色]
  const ALL_ITEMS: [string, Key, Key | null, string, string][] = [
    [tossLabel, 'toss', null, '', WIDE_COLORS.flow],
    ['前確OK', 'pre', 'toss', `${tossLabel}比`, WIDE_COLORS.flow],
    ['リスケ', 'resch', 'pre', '前確OK比', WIDE_COLORS.lost],
    ['前連失注', 'zen', 'pre', '前確OK比', WIDE_COLORS.lost],
    ['取次不可', 'nt', 'pre', '前確OK比', WIDE_COLORS.lost],
    ['商談実施', 'done', 'pre', '前確OK比', WIDE_COLORS.deal],
    ['成約法人数', 'corp', 'done', '商談実施比', WIDE_COLORS.deal],
    ['成約拠点数', 'site', 'done', '商談実施比', WIDE_COLORS.deal],
    ['当月マッチング数', 'match', 'done', '商談実施比', WIDE_COLORS.deal],
  ];
  // クローザーはトスアップ・前確OKの列を出さず、リスケ以降だけ(要望。率の分母の前確OKは裏で数える)
  const ITEMS = isCl ? ALL_ITEMS.filter((it) => it[1] !== 'toss' && it[1] !== 'pre') : ALL_ITEMS;
  // クローザーは赤の項目(リスケ・前連失注・取次不可)を残訪問の後ろへ(要望)。ほかは今までどおり残訪問が最後
  const isLostItem = (it: (typeof ITEMS)[number]) => isCl && it[4] === WIDE_COLORS.lost;
  const FRONT = ITEMS.filter((it) => !isLostItem(it));
  const BACK = ITEMS.filter(isLostItem);
  // 電気は トスアップ・前確OK だけ数える(リスケ以降は訪問・オンラインのみ。総数には含む)
  const val = (s: RoleStats, k: Key, i: number): number | null => {
    if (k === 'toss') return s.toss ? s.toss[i] : null;
    if (i === 3 && k !== 'pre') return null;
    return s[k][i];
  };
  const th: React.CSSProperties = { color: '#fff', fontSize: 11, padding: '5px 8px', borderRight: '1px solid rgba(255,255,255,.35)', lineHeight: 1.25, textAlign: 'center', verticalAlign: 'middle', whiteSpace: 'nowrap', fontWeight: 600 };
  const td: React.CSSProperties = { padding: '5px 8px', borderBottom: '1px solid var(--color-sunken)', whiteSpace: 'nowrap', textAlign: 'center', verticalAlign: 'middle', lineHeight: 1.2 };
  const line = (key: string, label: string, s: RoleStats, bg?: string) => (
    <tr key={key} style={bg ? { background: bg } : undefined}>
      <td style={{ ...td, position: 'sticky', left: 0, zIndex: 1, background: bg ?? 'var(--color-surface)', fontSize: 13, fontWeight: 700, minWidth: 80 }}>{label}</td>
      {FRONT.flatMap((it) => bodyCells(it, s, bg))}
      <td style={{ ...td, borderLeft: '2px solid var(--color-border-strong)', background: bg ?? `color-mix(in srgb, ${WIDE_COLORS.deal} 14%, transparent)`, fontSize: 15, fontWeight: 800, minWidth: 52 }}>{kind <= 1 ? s.remain : '-'}</td>
      {BACK.flatMap((it) => bodyCells(it, s, bg))}
    </tr>
  );
  const bodyCells = (it: (typeof ITEMS)[number], s: RoleStats, bg?: string) => {
        const v = val(s, it[1], kind);
        const den = it[2] ? val(s, it[2], kind) : null;
        const cells = [
          <td key={`${it[0]}n`} style={{ ...td, borderLeft: '2px solid var(--color-border-strong)', background: bg ?? `color-mix(in srgb, ${it[4]} 14%, transparent)`, fontSize: 15, fontWeight: 800, minWidth: 52 }}>
            {v === null ? <span style={{ color: 'var(--color-text-faint)', fontWeight: 400 }}>-</span> : v}
          </td>,
        ];
        if (it[2]) {
          cells.push(
            <td key={`${it[0]}r`} style={{ ...td, fontSize: 12, color: 'var(--color-text-secondary)', minWidth: 52 }}>
              {v === null || den === null ? '-' : pc(v, den)}
            </td>,
          );
        }
        return cells;
  };
  const head1 = (it: (typeof ITEMS)[number]) => (
    <th key={it[0]} colSpan={it[2] ? 2 : 1} style={{ ...th, background: it[4], borderLeft: '2px solid #fff' }}>
      {it[0]}
    </th>
  );
  const head2 = (it: (typeof ITEMS)[number]) => [
    <th key={`${it[0]}n`} style={{ ...th, background: it[4], fontWeight: 400, borderLeft: '2px solid #fff' }}>件数</th>,
    ...(it[2] ? [<th key={`${it[0]}r`} style={{ ...th, background: it[4], fontWeight: 400, fontSize: 10 }}>{it[3]}</th>] : []),
  ];
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        {KINDS.map((k, i) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(i)}
            style={{ padding: '4px 16px', fontSize: 12, fontWeight: kind === i ? 800 : 400, background: kind === i ? 'var(--color-primary-soft)' : undefined, borderColor: kind === i ? 'var(--color-primary-border)' : undefined, color: kind === i ? 'var(--color-primary)' : undefined }}
          >
            {k}
          </button>
        ))}
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...th, background: '#073763', position: 'sticky', left: 0, zIndex: 2, minWidth: 80 }}>
                {isCl ? 'CL' : mode === 'pre' ? '前確' : 'AP'}
              </th>
              {FRONT.map(head1)}
              <th style={{ ...th, background: WIDE_COLORS.deal, borderLeft: '2px solid #fff' }}>残訪問</th>
              {BACK.map(head1)}
            </tr>
            <tr>
              {FRONT.flatMap(head2)}
              <th style={{ ...th, background: WIDE_COLORS.deal, fontWeight: 400, borderLeft: '2px solid #fff' }}>件数</th>
              {BACK.flatMap(head2)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => line(r.userId, r.name, r.rs))}
            {line('all', 'ALL', all, '#fff94d')}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** スマホ用(要望): 上のボタンで 総数/訪問/オンライン/電気 を切り替え、1種別ぶんだけ並べる。名前を押すとその人のカード(全種別)を下に出す */
function RoleSummaryPhone({ rows, mode }: { rows: SumRow[]; mode: SumMode }) {
  const isCl = mode === 'cl';
  const tossLabel = mode === 'pre' ? '前確対応数' : 'トスアップ';
  const KINDS = isCl ? ['総数', '訪問', 'オンライン'] : ['総数', '訪問', 'オンライン', '電気'];
  const [kind, setKind] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const all = totalStats(rows);
  // [表示名, キー, 率の分母(null=率なし)]
  const ALL_ITEMS: [string, 'toss' | 'pre' | 'resch' | 'zen' | 'nt' | 'done' | 'corp' | 'site' | 'match', 'toss' | 'pre' | 'done' | null][] = [
    [tossLabel, 'toss', null],
    ['前確OK', 'pre', 'toss'],
    ['リスケ', 'resch', 'pre'],
    ['前連失注', 'zen', 'pre'],
    ['取次不可', 'nt', 'pre'],
    ['商談実施', 'done', 'pre'],
    ['成約法人', 'corp', 'done'],
    ['成約拠点', 'site', 'done'],
    ['マッチング', 'match', 'done'],
  ];
  const ITEMS = isCl ? ALL_ITEMS.filter((it) => it[1] !== 'toss' && it[1] !== 'pre') : ALL_ITEMS;
  // クローザーは リスケ・前連失注・取次不可 を残訪問の後ろへ(要望)
  const isLostItem = (it: (typeof ITEMS)[number]) => isCl && (it[1] === 'resch' || it[1] === 'zen' || it[1] === 'nt');
  const FRONT = ITEMS.filter((it) => !isLostItem(it));
  const BACK = ITEMS.filter(isLostItem);
  // 電気は トスアップ・前確OK だけ数える(リスケ以降は訪問・オンラインのみ)
  const val = (s: RoleStats, k: (typeof ITEMS)[number][1], i: number): number | null => {
    if (k === 'toss') return s.toss ? s.toss[i] : null;
    if (i === 3 && k !== 'pre') return null;
    return s[k][i];
  };
  const th: React.CSSProperties = { background: '#073763', color: '#fff', fontSize: 11, padding: '5px 8px', whiteSpace: 'nowrap', textAlign: 'center', borderRight: '1px solid #4a5f8c' };
  const td: React.CSSProperties = { padding: '5px 8px', borderBottom: '1px solid var(--color-sunken)', borderRight: '1px solid var(--color-sunken)', textAlign: 'center', whiteSpace: 'nowrap', lineHeight: 1.25, minWidth: 56 };
  const cell = (s: RoleStats, it: (typeof ITEMS)[number], i: number) => {
    const v = val(s, it[1], i);
    if (v === null) return <span style={{ color: 'var(--color-text-faint)' }}>-</span>;
    const den = it[2] ? val(s, it[2], i) : null;
    return (
      <>
        <div style={{ fontSize: 14, fontWeight: 900 }}>{v}</div>
        {it[2] && <div style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{den === null ? '-' : pc(v, den)}</div>}
      </>
    );
  };
  const line = (key: string, label: string, s: RoleStats, bg?: string) => (
    <tr key={key} style={bg ? { background: bg } : undefined}>
      <td
        onClick={key === 'all' ? undefined : () => setOpenId(openId === key ? null : key)}
        style={{ ...td, textAlign: 'left', position: 'sticky', left: 0, zIndex: 1, background: bg ?? 'var(--color-surface)', fontWeight: 900, fontSize: 13, color: key === 'all' ? undefined : 'var(--color-primary)', minWidth: 72 }}
      >
        {label}
      </td>
      {FRONT.map((it) => (
        <td key={it[0]} style={td}>
          {cell(s, it, kind)}
        </td>
      ))}
      <td style={{ ...td, fontWeight: 900, fontSize: 14 }}>{kind <= 1 ? s.remain : '-'}</td>
      {BACK.map((it) => (
        <td key={it[0]} style={td}>
          {cell(s, it, kind)}
        </td>
      ))}
    </tr>
  );
  const opened = rows.find((r) => r.userId === openId);
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        {KINDS.map((k, i) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(i)}
            style={{ flex: 1, padding: '6px 0', fontSize: 12, fontWeight: kind === i ? 900 : 400, background: kind === i ? 'var(--color-primary-soft)' : undefined, borderColor: kind === i ? 'var(--color-primary-border)' : undefined, color: kind === i ? 'var(--color-primary)' : undefined }}
          >
            {k}
          </button>
        ))}
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...th, position: 'sticky', left: 0, zIndex: 2, textAlign: 'left' }}>{mode === 'cl' ? 'CL' : mode === 'pre' ? '前確' : 'AP'}</th>
              {FRONT.map((it) => (
                <th key={it[0]} style={th}>
                  {it[0]}
                </th>
              ))}
              <th style={th}>残訪問</th>
              {BACK.map((it) => (
                <th key={it[0]} style={th}>
                  {it[0]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => line(r.userId, r.name.split(/\s+/)[0], r.rs))}
            {line('all', 'ALL', all, '#fff94d')}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 10, color: 'var(--color-text-faint)', margin: '4px 0 0' }}>
        数字の下の%=前確OKはトスアップ比、リスケ〜商談実施は前確OK比、成約・マッチングは商談実施比。名前を押すと全種別のカードが開きます。
      </p>
      {opened && (
        <div style={{ marginTop: 8, border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', overflow: 'hidden' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: 'var(--color-primary-soft)', fontWeight: 900, fontSize: 13 }}>
            <span>{opened.name}</span>
            <span style={{ fontSize: 11 }}>残訪問 {opened.rs.remain}</span>
          </div>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>
                <th style={{ ...th, borderRight: 'none' }} />
                {KINDS.map((k) => (
                  <th key={k} style={{ ...th, borderRight: 'none' }}>
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ITEMS.map((it) => (
                <tr key={it[0]}>
                  <td style={{ ...td, textAlign: 'left', fontSize: 12 }}>{it[0]}</td>
                  {KINDS.map((_, i) => (
                    <td key={i} style={td}>
                      {cell(opened.rs, it, i)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
