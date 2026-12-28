import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../components/AppLayout';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { usePeriodMonth } from '../lib/usePeriodMonth';
import { api, ApiError } from '../lib/api';
import { STORY_COLORS } from './SummaryStory';

/**
 * 部署別数値(数値管理): 直販ALL・CH東・CH西・CT東ごとに、項目×予算×実績の表。
 * - 予算は件数の行だけ手打ち(または「=」で始まる関数。R3=3行目の予算、A3=3行目の実績)。率の行は予算同士・実績同士から自動計算。
 * - 実績はトス・アポ・ET実績の「部署」列で部署ごとに数える。直販ALLは3部署の合計。見出しの色はストーリーの部署色。
 */

type Counts = Record<string, number>;
interface MetricsResponse {
  period: string;
  departments: { id: string; name: string; actuals: Counts; targets: Record<string, string> }[];
}

/** 行の定義。n=件数(予算は手打ち)、r=率(分子÷分母。自動)、sum=合計(自動) */
type RowDef =
  | { key: string; label: string; kind: 'n' }
  | { key: string; label: string; kind: 'r'; num: string; den: string; note: string }
  | { key: string; label: string; kind: 'sum'; parts: string[] };
const ROWS: RowDef[] = [
  { key: 'tossUp', label: 'トスアップ', kind: 'n' },
  { key: 'preOk', label: '前確OK', kind: 'n' },
  { key: 'preOkRate', label: '率', kind: 'r', num: 'preOk', den: 'tossUp', note: 'トスアップに対して' },
  { key: 'rescheduleN', label: 'リスケ', kind: 'n' },
  { key: 'rescheduleRate', label: '率', kind: 'r', num: 'rescheduleN', den: 'preOk', note: '前確OKに対して' },
  { key: 'zenrenN', label: '前連失注', kind: 'n' },
  { key: 'zenrenRate', label: '率', kind: 'r', num: 'zenrenN', den: 'preOk', note: '前確OKに対して' },
  { key: 'noTransferN', label: '取次不可', kind: 'n' },
  { key: 'noTransferRate', label: '率', kind: 'r', num: 'noTransferN', den: 'preOk', note: '前確OKに対して' },
  { key: 'lossTotal', label: 'リスケ/前失/取次不可合計', kind: 'sum', parts: ['rescheduleN', 'zenrenN', 'noTransferN'] },
  { key: 'lossRate', label: '率', kind: 'r', num: 'lossTotal', den: 'preOk', note: '前確OKに対して' },
  { key: 'validMeetings', label: '有効商談数', kind: 'n' },
  { key: 'validRate', label: '率', kind: 'r', num: 'validMeetings', den: 'preOk', note: '前確OKに対して' },
  { key: 'corps', label: '成約法人数', kind: 'n' },
  { key: 'corpRate', label: '率', kind: 'r', num: 'corps', den: 'preOk', note: '前確OKに対して' },
  { key: 'multiRate', label: '複数拠点比率', kind: 'r', num: 'entries', den: 'corps', note: '成約法人数に対してエントリー数が何％か(同数で100%)' },
  { key: 'entries', label: 'エントリー', kind: 'n' },
  { key: 'matching', label: 'マッチング', kind: 'n' },
  { key: 'matchRate', label: '率', kind: 'r', num: 'matching', den: 'entries', note: 'エントリーに対して' },
];
const INPUT_KEYS = ROWS.filter((r) => r.kind === 'n').map((r) => r.key);
const RED = '2px solid var(--color-danger)';

/** 件数(null=未入力あり)から全行の値を出す。率は分母が0/未入力なら、実績は0%・予算は空欄 */
function fillRows(base: Record<string, number | null>, zeroRate: boolean): Record<string, number | null> {
  const out: Record<string, number | null> = { ...base };
  for (const r of ROWS) {
    if (r.kind === 'sum') {
      const vs = r.parts.map((k) => out[k]);
      out[r.key] = vs.every((v) => v === null || v === undefined) ? null : vs.reduce<number>((a, v) => a + (v ?? 0), 0);
    } else if (r.kind === 'r') {
      const n = out[r.num];
      const d = out[r.den];
      out[r.key] = n === null || n === undefined || d === null || d === undefined ? (zeroRate ? 0 : null) : d ? n / d : zeroRate ? 0 : null;
    }
  }
  return out;
}

/** 小さな式の計算(eval は使わない)。R<n>/A<n> は n行目の指標/実績。失敗は null */
function evalExpr(src: string, ref: (kind: 'R' | 'A', n: number) => number | null): number | null {
  const s = src.replace(/[\s,]/g, '').replace(/[（）]/g, (c) => (c === '（' ? '(' : ')')).toUpperCase();
  let i = 0;
  let bad = false;
  const peek = () => s[i];
  const factor = (): number => {
    if (peek() === '-') {
      i++;
      return -factor();
    }
    if (peek() === '+') {
      i++;
      return factor();
    }
    if (peek() === '(') {
      i++;
      const v = expr();
      if (peek() === ')') i++;
      else bad = true;
      return v;
    }
    const m = /^(?:(\d+\.?\d*|\.\d+)(%?)|([RA])(\d+))/.exec(s.slice(i));
    if (!m) {
      bad = true;
      return 0;
    }
    i += m[0].length;
    if (m[1] !== undefined) return m[2] ? Number(m[1]) / 100 : Number(m[1]);
    const v = ref(m[3] as 'R' | 'A', Number(m[4]));
    if (v === null) bad = true;
    return v ?? 0;
  };
  const term = (): number => {
    let v = factor();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const w = factor();
      v = op === '*' ? v * w : w === 0 ? (bad = true, 0) : v / w;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const w = term();
      v = op === '+' ? v + w : v - w;
    }
    return v;
  };
  const v = expr();
  return bad || i < s.length || !Number.isFinite(v) ? null : v;
}

const fmt = (v: number | null | undefined, kind: 'n' | 'r' | 'sum') =>
  v === null || v === undefined ? '' : kind === 'r' ? `${(v * 100).toFixed(1)}%` : Math.round(v * 100) / 100 === Math.round(v) ? Math.round(v).toLocaleString('ja-JP') : v.toLocaleString('ja-JP', { maximumFractionDigits: 2 });

/** 部署の予算(手打ち・関数)を数字にそろえる。R<n>=n行目の予算(件数の行だけ)、A<n>=n行目の実績 */
function resolveBudget(targets: Record<string, string>, actualRows: Record<string, number | null>): Record<string, number | null> {
  const rowNo = (n: number) => ROWS[n - 1];
  const at = (key: string, stack: string[] = []): number | null => {
    if (stack.includes(key)) return null;
    const raw = (targets[key] ?? '').trim();
    if (!raw) return null;
    if (raw.startsWith('=')) {
      return evalExpr(raw.slice(1), (kind, m) => {
        const row = rowNo(m);
        if (!row) return null;
        return kind === 'A' ? actualRows[row.key] ?? null : row.kind === 'n' ? at(row.key, [...stack, key]) : null;
      });
    }
    const v = Number(raw.replace(/[,%]/g, ''));
    return Number.isFinite(v) ? v : null;
  };
  return Object.fromEntries(INPUT_KEYS.map((k) => [k, at(k)]));
}

export function DeptMetricsPage() {
  const [period] = usePeriodMonth();
  const { data, isLoading, error } = useQuery({
    queryKey: ['department-summary', 'metrics', period],
    queryFn: () => api.get<MetricsResponse>(`/department-summary/metrics?period=${period}`),
  });
  const depts = ['CH東', 'CH西', 'CT東'].map((n) => data?.departments.find((d) => d.name === n)).filter((d): d is NonNullable<typeof d> => !!d);
  // 各部署の実績と予算(直販ALL=3部署の合計。予算は1つでも入っていれば合計)
  const cols = depts.map((d) => {
    const act = fillRows(Object.fromEntries(INPUT_KEYS.map((k) => [k, d.actuals[k] ?? 0])), true);
    const bud = fillRows(resolveBudget(d.targets, act), false);
    return { d, act, bud };
  });
  const sumOf = (pick: (c: (typeof cols)[number]) => Record<string, number | null>, zero: boolean) =>
    fillRows(
      Object.fromEntries(INPUT_KEYS.map((k) => {
        const vs = cols.map((c) => pick(c)[k]);
        return [k, vs.every((v) => v === null) ? null : vs.reduce<number>((a, v) => a + (v ?? 0), 0)];
      })),
      zero,
    );
  const allAct = sumOf((c) => c.act, true);
  const allBud = sumOf((c) => c.bud, false);

  return (
    <AppLayout>
      <div className="page" style={{ maxWidth: 'none' }}>
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="page-title">部署別数値</h1>
            <MonthSwitcher />
          </div>
        </div>
        <p style={{ fontSize: 11, color: 'var(--color-text-faint)', margin: '0 0 10px', lineHeight: 1.6 }}>
          予算は件数の行だけ手打ち(または「=」で始まる関数 例 =R1*0.5。R3=3行目の予算、A3=3行目の実績)。率の行は自動計算です。実績はトス・アポ・ET実績の「部署」列で数えます。直販ALLは3部署の合計です。
        </p>
        {isLoading && <p style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>読み込み中...</p>}
        {error && <p style={{ fontSize: 12, color: 'var(--color-danger)' }}>{error instanceof ApiError ? error.message : '読み込めませんでした'}</p>}
        {data && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
            <MetricTable title="直販ALL" deptKey="ALL" period={period} targets={null} budget={allBud} actual={allAct} />
            {cols.map((c) => (
              <MetricTable key={c.d.id} title={c.d.name} deptKey={c.d.id} period={period} targets={c.d.targets} budget={c.bud} actual={c.act} />
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}

function MetricTable({ title, deptKey, period, targets, budget, actual }: { title: string; deptKey: string; period: string; targets: Record<string, string> | null; budget: Record<string, number | null>; actual: Record<string, number | null> }) {
  const color = STORY_COLORS[title];
  const th: React.CSSProperties = { background: color.mid, fontSize: 14, fontWeight: 800, padding: '8px 10px', border: '1px solid var(--color-border-strong)', textAlign: 'center' };
  const td: React.CSSProperties = { fontSize: 13, fontWeight: 700, padding: 0, border: '1px solid var(--color-border-strong)', textAlign: 'center', height: 30 };
  return (
    <table style={{ borderCollapse: 'collapse', width: 400, tableLayout: 'fixed', background: 'var(--color-surface)' }}>
      <colgroup>
        <col style={{ width: 200 }} />
        <col style={{ width: 100 }} />
        <col style={{ width: 100 }} />
      </colgroup>
      <thead>
        <tr>
          <th style={{ ...th, textAlign: 'left' }}>{title === '直販ALL' ? '直販ALL' : `${title}部署`}</th>
          <th style={th}>予算</th>
          <th style={{ ...th, borderTop: RED, borderLeft: RED, borderRight: RED }}>実績</th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map((r, i) => {
          const last = i === ROWS.length - 1;
          const isRate = r.kind === 'r';
          const bg = isRate ? 'var(--color-subtle)' : undefined;
          const small = isRate && r.label === '率';
          return (
            <tr key={r.key}>
              <td style={{ ...td, textAlign: 'left', padding: '0 8px', background: bg, fontWeight: small ? 400 : 700, fontSize: small ? 11 : 13 }} title={isRate ? r.note : undefined}>
                <span style={{ fontSize: 10, color: 'var(--color-text-faint)', marginRight: 4, fontWeight: 400 }}>{i + 1}</span>
                {r.kind === 'r' && r.label === '率' ? `率(${r.note})` : r.label}
              </td>
              <td style={{ ...td, background: bg }}>
                {r.kind === 'n' && targets ? (
                  <TargetCell period={period} deptKey={deptKey} rowKey={r.key} raw={targets[r.key] ?? ''} shown={fmt(budget[r.key], 'n')} bg={bg} />
                ) : (
                  fmt(budget[r.key], r.kind)
                )}
              </td>
              <td style={{ ...td, background: bg, borderLeft: RED, borderRight: RED, ...(last ? { borderBottom: RED } : {}) }}>{fmt(actual[r.key], r.kind)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** 指標のセル: 打っている間は入力そのまま(関数も)、離れたら保存して計算結果を出す */
function TargetCell({ period, deptKey, rowKey, raw, shown, bg }: { period: string; deptKey: string; rowKey: string; raw: string; shown: string; bg?: string }) {
  const [draft, setDraft] = useState(raw);
  const [focus, setFocus] = useState(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!focus) setDraft(raw);
  }, [raw, focus]);
  const save = useMutation({
    mutationFn: (v: string) => api.put('/department-summary/metric-target', { period, departmentId: deptKey, key: rowKey, value: v }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['department-summary', 'metrics', period] }),
    onError: (err) => {
      window.alert(err instanceof ApiError ? err.message : '保存できませんでした');
      setDraft(raw);
    },
  });
  return (
    <input
      value={focus ? draft : shown || draft}
      onFocus={() => {
        setFocus(true);
        setDraft(raw);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocus(false);
        if (draft.trim() !== raw) save.mutate(draft.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      title={raw.startsWith('=') ? raw : undefined}
      style={{ width: '100%', height: '100%', boxSizing: 'border-box', border: 'none', background: bg ?? 'transparent', textAlign: 'center', fontSize: 13, fontWeight: 700, boxShadow: 'none', borderRadius: 0 }}
    />
  );
}
