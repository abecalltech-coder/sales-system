import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { DataTable, Column } from '../../components/DataTable';
import { api, ApiError } from '../../lib/api';
import { MonthSwitcher } from '../../components/MonthSwitcher';
import { usePeriodMonth } from '../../lib/usePeriodMonth';
import { parseDelimited } from '../../lib/csvParse';
import { todayKeyJst } from '../personal-stats/apStats';

/**
 * マッチング実績(要望): ET実績の地点ごとに、毎日貼るCSVと突き合わせてマッチング状況を見る。
 * 並びは エラー → マッチング待ち(CSVに無しも含む) → マッチング済み(グレー・一番下)。
 * CSVは貼るたびに全件入れ直し。見出し行ごと貼る(Excelから貼ったタブ区切りも、CSVファイルも可)。
 */
type State = 'error' | 'wait' | 'none' | 'done';
interface MatchRow {
  id: string;
  month: string;
  /** ET日の月(YYYY-MM)。月ごとに見る区分。ET日が無い・読めないときは空 */
  etMonth: string;
  state: State;
  ambiguous: boolean;
  shop: string;
  dept: string;
  cl: string;
  appNo: string;
  pointNo: string;
  etDay: string;
  status: string;
  error: string;
  /** エラーだった履歴があり、いまはエラー無し・OK日無し(修正して再申請した後の待ち) */
  fixed?: boolean;
  lastError?: string;
  abolishDay: string;
  switchDay: string;
  matchDay: string;
}
interface MatchResponse {
  importedAt: string | null;
  csvCount: number;
  /** 突き合わせの内訳(ET実績の地点数・どのキーで見つかったか) */
  diag?: { total: number; byCode: number; byPoint: number; byApp: number; none: number; noneWithEc: number; noneWithPoint: number; noneWithApp: number; okDay: number };
  rows: MatchRow[];
}

/** キャンセル・解約系(初期は隠す。マッチングを待つ案件ではないため) */
const DEAD_STATUS = ['契約キャンセル', '通常解約', '強制解約', '契約確認コールNG'];

const STATE_LABEL: Record<State, string> = { error: 'エラー', wait: '待ち', none: 'CSVに無し', done: '済み' };
/**
 * 廃止申請の前後(要望: エラーを「廃止申請日が入っているか」で分ける)。
 * 実データでは、エラーの案件の廃止申請日はエラーになった日と同じか少し前(最初に申請した日)で、修正後の再申請日ではなかった。
 * 申請前=廃止申請日が空(獲得後、まだ申請していない/申請前に止まっているエラー)、申請後=廃止申請日あり。
 */
const phaseOf = (r: MatchRow): 'pre' | 'filed' | 'fixed' => (r.state === 'wait' && r.fixed ? 'fixed' : r.abolishDay ? 'filed' : 'pre');
/** 修正後の再申請待ち=前に貼ったCSVでエラーだった案件が、いまはエラー無し・OK日無し(要望。履歴は貼るたびに残す) */
const stateLabel = (r: MatchRow) =>
  r.state === 'error'
    ? phaseOf(r) === 'pre' ? 'エラー(申請前)' : 'エラー(申請後)'
    : r.state === 'wait'
      ? phaseOf(r) === 'fixed' ? '修正後の再申請待ち' : phaseOf(r) === 'pre' ? '申請前' : '申請済み待ち'
      : STATE_LABEL[r.state];

/** マッチングOK日の文字から日付(YYYY-MM-DD)を取り出す。「 / 」でつないだ複数日付は一番新しい日を使う */
function matchDayKey(v: string): string {
  const keys = [...v.normalize('NFKC').matchAll(/(\d{4})\D(\d{1,2})\D(\d{1,2})/g)].map((m) => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
  return keys.length ? keys.sort()[keys.length - 1] : '';
}
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
/** 「12/28(日)」と「昨日」などの表示 */
function dayLabel(key: string, today: string) {
  const [y, m, d] = key.split('-').map(Number);
  const wd = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const [ty, tm, td] = today.split('-').map(Number);
  const diff = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86400000);
  const rel = diff === 0 ? '今日' : diff === 1 ? '昨日' : diff > 1 ? `${diff}日前` : '';
  return { short: `${m}/${d}`, full: `${m}/${d}(${wd})`, rel };
}

/** マッチング済みを、マッチングOK日の新しい順に日付ごとにまとめて見せる(要望: どの案件がいつマッチングしたか直感的に) */
function DoneByDate({ rows }: { rows: MatchRow[] }) {
  const [pick, setPick] = useState('');
  const today = todayKeyJst();
  const groups = useMemo(() => {
    const m = new Map<string, MatchRow[]>();
    for (const r of rows) {
      const k = matchDayKey(r.matchDay);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    // 日付不明(空のキー)は一番下
    return [...m.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[0].localeCompare(a[0])));
  }, [rows]);
  const strip = groups.filter(([k]) => k).slice(0, 14);
  const shown = pick ? groups.filter(([k]) => k === pick) : groups;
  return (
    <div>
      {strip.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>直近のマッチング日(押すとその日だけ表示)</div>
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6, marginBottom: 10 }}>
            {strip.map(([k, list]) => {
              const on = pick === k;
              return (
                <button
                  key={k}
                  onClick={() => setPick(on ? '' : k)}
                  style={{ flex: '0 0 auto', minWidth: 58, padding: '6px 8px', textAlign: 'center', borderRadius: 8, background: 'var(--color-surface)', border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-border-strong)' }}
                >
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{dayLabel(k, today).short}</div>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{list.length}</div>
                </button>
              );
            })}
          </div>
        </>
      )}
      {shown.length === 0 && <p style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>マッチング済みの案件はありません</p>}
      {shown.map(([k, list]) => {
        const lb = k ? dayLabel(k, today) : null;
        return (
          <section key={k || 'none'} style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, margin: '0 0 6px' }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>{lb ? lb.full : '日付不明'}</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                {list.length}件{lb?.rel ? ` ・ ${lb.rel}` : ''}
              </span>
            </div>
            <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden' }}>
              {list.map((r, i) => (
                <div key={r.id} style={{ padding: '8px 12px', borderTop: i ? '1px solid var(--color-border)' : undefined }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>{r.shop || '(店舗名なし)'}</span>
                    <span style={{ fontSize: 11, padding: '1px 8px', borderRadius: 999, background: 'var(--color-success-soft)', color: 'var(--color-success)', whiteSpace: 'nowrap' }}>
                      {lb ? `${lb.short} 済` : '済'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                    {[r.dept, r.cl, r.appNo, r.switchDay ? `スイッチング ${r.switchDay}` : ''].filter(Boolean).join(' ・ ')}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** 日ごとのマッチング件数(要望: いつ何件マッチングしたかを、いつでも上に出す)。日を押すとその日の案件名を下に出す */
function DailyMatches({ rows }: { rows: MatchRow[] }) {
  const [pick, setPick] = useState('');
  const today = todayKeyJst();
  const groups = useMemo(() => {
    const m = new Map<string, MatchRow[]>();
    for (const r of rows) {
      const k = matchDayKey(r.matchDay);
      if (k) m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14);
  }, [rows]);
  if (groups.length === 0) return null;
  const sel = groups.find(([k]) => k === pick);
  return (
    <div style={{ margin: '4px 0 12px' }}>
      <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>日ごとのマッチング件数(日を押すと案件名を表示)</div>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
        {groups.map(([k, list]) => {
          const on = pick === k;
          const lb = dayLabel(k, today);
          return (
            <button
              key={k}
              onClick={() => setPick(on ? '' : k)}
              aria-pressed={on}
              style={{ flex: '0 0 auto', minWidth: 62, padding: '6px 8px', textAlign: 'center', borderRadius: 8, background: 'var(--color-surface)', border: on ? '2px solid var(--color-primary)' : '1px solid var(--color-border-strong)' }}
            >
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{lb.full}</div>
              <div style={{ fontSize: 16, fontWeight: 600 }}>{list.length}</div>
            </button>
          );
        })}
      </div>
      {sel && (
        <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden', maxWidth: 560, marginTop: 6 }}>
          <div style={{ padding: '6px 12px', fontSize: 13, fontWeight: 600, borderBottom: '1px solid var(--color-border)' }}>
            {dayLabel(sel[0], today).full} {sel[1].length}件{dayLabel(sel[0], today).rel ? ` ・ ${dayLabel(sel[0], today).rel}` : ''}
          </div>
          {sel[1].map((r, i) => (
            <div key={r.id} style={{ padding: '7px 12px', borderTop: i ? '1px solid var(--color-border)' : undefined }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{r.shop || '(店舗名なし)'}</div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{[r.dept, r.cl, r.appNo].filter(Boolean).join(' ・ ')}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MatchingPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['matching'], queryFn: () => api.get<MatchResponse>('/matching') });
  const [filter, setFilter] = useState<'all' | State>('all');
  const [showDead, setShowDead] = useState(false);
  // 月ごとに見る(要望: 区分はET日の月)。全月にするとET日が無い案件も出る
  const [periodMonth] = usePeriodMonth();
  const [allMonths, setAllMonths] = useState(false);
  const [dept, setDept] = useState('');
  const [phase, setPhase] = useState<'' | 'pre' | 'filed' | 'fixed'>('');
  const [keyword, setKeyword] = useState('');
  const [importOpen, setImportOpen] = useState(false);

  const all = useMemo(() => data?.rows ?? [], [data]);
  const visible = useMemo(
    () => all.filter((r) => (showDead || !DEAD_STATUS.includes(r.status)) && (allMonths || r.etMonth === periodMonth)),
    [all, showDead, allMonths, periodMonth],
  );
  // 部署を選んだら、上のチップの件数もその部署だけの数にする(要望: エラー・待ちの数字を部署ごとにも見たい)
  const scoped = useMemo(() => visible.filter((r) => !dept || r.dept === dept), [visible, dept]);
  const count = (s: State | 'wait+none') => scoped.filter((r) => (s === 'wait+none' ? r.state === 'wait' || r.state === 'none' : r.state === s)).length;
  const matchedAll = useMemo(
    () => all.filter((r) => r.state === 'done' && (showDead || !DEAD_STATUS.includes(r.status)) && (!dept || r.dept === dept)),
    [all, showDead, dept],
  );
  const depts = useMemo(() => [...new Set(all.map((r) => r.dept).filter(Boolean))].sort(), [all]);
  const rows = useMemo(() => {
    const kw = keyword.normalize('NFKC').toLowerCase().trim();
    return visible.filter(
      (r) =>
        (filter === 'all' || r.state === filter || (filter === 'wait' && r.state === 'none')) &&
        (!dept || r.dept === dept) &&
        (!phase || r.state === 'done' || r.state === 'none' || phaseOf(r) === phase) &&
        (!kw || [r.shop, r.cl, r.appNo, r.pointNo, r.status, r.error].some((v) => v.normalize('NFKC').toLowerCase().includes(kw))),
    );
  }, [visible, filter, dept, phase, keyword]);

  // 部署ごとの件数(エラー・待ち・済み)。行を押すとその部署で絞り込む
  const byDept = useMemo(() => {
    const m = new Map<string, { error: number; wait: number; done: number }>();
    for (const r of visible) {
      const k = r.dept || '(部署なし)';
      const c = m.get(k) ?? { error: 0, wait: 0, done: 0 };
      if (r.state === 'error') c.error++;
      else if (r.state === 'done') c.done++;
      else c.wait++;
      m.set(k, c);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ja'));
  }, [visible]);
  const deptTotal = byDept.reduce((a, [, c]) => ({ error: a.error + c.error, wait: a.wait + c.wait, done: a.done + c.done }), { error: 0, wait: 0, done: 0 });

  const stateStyle = (r: MatchRow) =>
    r.state === 'error'
      ? { background: 'var(--color-danger-soft)', color: 'var(--color-danger)' }
      : r.state === 'done'
        ? { background: 'var(--color-subtle)', color: 'var(--color-text-faint)' }
        : r.state === 'none'
          ? { background: 'var(--color-subtle)', color: 'var(--color-text-muted)' }
          : { background: 'var(--color-warning-soft)', color: 'var(--color-warning)' };

  const text = (k: keyof MatchRow, label: string, width: number): Column<MatchRow> => ({
    key: k,
    label,
    width,
    render: (r) => <span>{String(r[k] ?? '')}</span>,
    copyValue: (r) => String(r[k] ?? ''),
    headerColor: '#fff',
    headerBackground: '#073763',
  });
  const columns: Column<MatchRow>[] = [
    {
      key: 'state',
      label: '状態',
      width: 120,
      render: (r) => (
        <span style={{ ...stateStyle(r), padding: '1px 8px', borderRadius: 999, fontWeight: 600, whiteSpace: 'nowrap' }}>{stateLabel(r)}</span>
      ),
      copyValue: (r) => stateLabel(r),
      headerColor: '#fff',
      headerBackground: '#073763',
    },
    text('shop', '店舗名', 180),
    {
      key: 'matchDay',
      label: 'マッチングOK日',
      width: 110,
      render: (r) => (r.matchDay ? <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>{r.matchDay}</span> : <span />),
      copyValue: (r) => r.matchDay,
      headerColor: '#fff',
      headerBackground: '#073763',
    },
    text('dept', '部署', 90),
    text('cl', 'CL', 90),
    text('appNo', '申込番号', 130),
    text('pointNo', '地点番号', 170),
    text('etDay', 'ET日', 70),
    text('status', '申込ステイタス', 140),
    {
      key: 'error',
      label: 'エラー内容',
      width: 170,
      // 修正後の再申請待ちは、直す前のエラー内容を「前回:」で薄く出す
      render: (r) => (r.error ? <span>{r.error}</span> : r.fixed && r.lastError ? <span style={{ color: 'var(--color-text-faint)' }}>前回: {r.lastError}</span> : <span />),
      copyValue: (r) => r.error || (r.fixed && r.lastError ? `前回: ${r.lastError}` : ''),
      headerColor: '#fff',
      headerBackground: '#073763',
    },
    text('abolishDay', '廃止申請日', 100),
    text('switchDay', 'スイッチング予定日', 120),
  ];

  const chip = (key: 'all' | State, label: string, n?: number, color?: { bg: string; fg: string }) => (
    <button
      key={key}
      onClick={() => setFilter(key)}
      style={{
        fontSize: 12,
        padding: '3px 12px',
        border: filter === key ? '1px solid var(--color-primary)' : '1px solid var(--color-border-strong)',
        borderRadius: 999,
        fontWeight: filter === key ? 700 : 500,
        background: color?.bg ?? 'var(--color-surface)',
        color: color?.fg ?? 'var(--color-text-muted)',
      }}
    >
      {label}
      {n !== undefined ? ` ${n}` : ''}
    </button>
  );

  return (
    <AppLayout>
      <div className="page" style={{ maxWidth: 'none' }}>
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="page-title">マッチング実績</h1>
            {!allMonths && <MonthSwitcher />}
            <span style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>
              {data?.importedAt ? `CSV更新: ${new Date(data.importedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}(${data.csvCount.toLocaleString()}件)` : 'CSVはまだ貼られていません'}
            </span>
            {data?.diag && (
              <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>
                ET{data.diag.total}地点 → 契約コード{data.diag.byCode}/地点番号{data.diag.byPoint}/申込番号{data.diag.byApp}で一致、CSVに無し{data.diag.none}(EC番号あり{data.diag.noneWithEc}・地点番号あり{data.diag.noneWithPoint}・申込番号あり{data.diag.noneWithApp})、マッチングOK日あり{data.diag.okDay}
              </span>
            )}
          </div>
          <button className="btn-primary" onClick={() => setImportOpen(true)} style={{ fontSize: 13 }}>
            CSVを貼り付けて更新
          </button>
        </div>

        <DailyMatches rows={matchedAll} />

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {chip('all', 'すべて', scoped.length)}
          {chip('error', 'エラー', count('error'), { bg: 'var(--color-danger-soft)', fg: 'var(--color-danger)' })}
          {chip('wait', 'マッチング待ち', count('wait+none'), { bg: 'var(--color-warning-soft)', fg: 'var(--color-warning)' })}
          {chip('done', 'マッチング済み', count('done'), { bg: 'var(--color-subtle)', fg: 'var(--color-text-muted)' })}
          <select value={dept} onChange={(e) => setDept(e.target.value)} style={{ fontSize: 12 }}>
            <option value="">部署: すべて</option>
            {depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select value={phase} onChange={(e) => setPhase(e.target.value as '' | 'pre' | 'filed' | 'fixed')} style={{ fontSize: 12 }}>
            <option value="">廃止申請: すべて</option>
            <option value="pre">申請前(廃止申請日なし)</option>
            <option value="filed">申請後(廃止申請日あり)</option>
            <option value="fixed">修正後の再申請待ち</option>
          </select>
          <input placeholder="店舗名・申込番号などで検索" value={keyword} onChange={(e) => setKeyword(e.target.value)} style={{ padding: 6, fontSize: 13, width: 220 }} />
          <label style={{ fontSize: 12, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={allMonths} onChange={(e) => setAllMonths(e.target.checked)} />
            全月(ET日なしも)
          </label>
          <label style={{ fontSize: 12, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={showDead} onChange={(e) => setShowDead(e.target.checked)} />
            キャンセル・解約も表示
          </label>
        </div>

        {byDept.length > 0 && (
          <div style={{ overflowX: 'auto', margin: '8px 0' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, minWidth: 340 }}>
              <thead>
                <tr style={{ color: 'var(--color-text-muted)' }}>
                  <th style={{ textAlign: 'left', padding: '3px 12px 3px 0', fontWeight: 600 }}>部署</th>
                  <th style={{ padding: '3px 10px', fontWeight: 600, color: 'var(--color-danger)' }}>エラー</th>
                  <th style={{ padding: '3px 10px', fontWeight: 600, color: 'var(--color-warning)' }}>待ち</th>
                  <th style={{ padding: '3px 10px', fontWeight: 600 }}>済み</th>
                  <th style={{ padding: '3px 10px', fontWeight: 600 }}>合計</th>
                </tr>
              </thead>
              <tbody>
                {byDept.map(([name, c]) => (
                  <tr
                    key={name}
                    onClick={() => setDept((cur) => (cur === name ? '' : name))}
                    style={{ cursor: 'pointer', background: dept === name ? 'var(--color-primary-soft)' : undefined, borderTop: '1px solid var(--color-border)' }}
                  >
                    <td style={{ padding: '3px 12px 3px 0' }}>{name}</td>
                    <td style={{ textAlign: 'center', padding: '3px 10px', color: c.error ? 'var(--color-danger)' : 'var(--color-text-faint)', fontWeight: c.error ? 700 : 400 }}>{c.error}</td>
                    <td style={{ textAlign: 'center', padding: '3px 10px' }}>{c.wait}</td>
                    <td style={{ textAlign: 'center', padding: '3px 10px', color: 'var(--color-text-muted)' }}>{c.done}</td>
                    <td style={{ textAlign: 'center', padding: '3px 10px', fontWeight: 600 }}>{c.error + c.wait + c.done}</td>
                  </tr>
                ))}
                <tr style={{ borderTop: '2px solid var(--color-text)', fontWeight: 700 }}>
                  <td style={{ padding: '3px 12px 3px 0' }}>合計</td>
                  <td style={{ textAlign: 'center', padding: '3px 10px' }}>{deptTotal.error}</td>
                  <td style={{ textAlign: 'center', padding: '3px 10px' }}>{deptTotal.wait}</td>
                  <td style={{ textAlign: 'center', padding: '3px 10px' }}>{deptTotal.done}</td>
                  <td style={{ textAlign: 'center', padding: '3px 10px' }}>{deptTotal.error + deptTotal.wait + deptTotal.done}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {filter === 'done' ? (
          <DoneByDate rows={rows} />
        ) : (
        <DataTable
          roomy
          tableKey="matching"
          columns={columns}
          rows={rows}
          total={rows.length}
          page={1}
          pageSize={20000}
          loading={isLoading}
          onPageChange={() => undefined}
          getRowId={(r) => r.id}
          plainGutter
          rowStyle={(r) => (r.state === 'done' ? { background: 'var(--color-subtle)', color: 'var(--color-text-faint)' } : r.state === 'error' ? { background: 'var(--color-danger-soft)' } : undefined)}
          mobileCard={{ title: 'shop', badge: 'state', meta: ['matchDay', 'appNo', 'status', 'error', 'switchDay'] }}
        />
        )}
      </div>
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} onDone={() => queryClient.invalidateQueries({ queryKey: ['matching'] })} />}
    </AppLayout>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const parsed = useMemo(() => (text.trim() ? parseDelimited(text) : []), [text]);
  const save = useMutation({
    mutationFn: () => api.post<{ count: number }>('/matching/import', { rows: parsed }),
    onSuccess: (r) => {
      onDone();
      setMsg(`${r.count.toLocaleString()}件に入れ替えました`);
      setText('');
    },
    onError: (e) => setMsg(e instanceof ApiError ? e.message : '取り込めませんでした'),
  });
  // CSVファイルはShift_JISで出てくることが多いので、文字化けしない方で読む
  const readFile = async (f: File) => {
    const buf = await f.arrayBuffer();
    const utf8 = new TextDecoder('utf-8').decode(buf);
    setText(utf8.includes('\uFFFD') ? new TextDecoder('shift_jis').decode(buf) : utf8);
  };
  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ width: 520, maxWidth: '94vw' }}>
        <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>CSVを貼り付けて更新</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 8px', lineHeight: 1.6 }}>
          見出し行ごと貼るか、CSVファイルを選んでください。貼るたびに今あるCSVの内容は全件入れ替わります。
        </p>
        <input type="file" accept=".csv,.txt,.tsv" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} style={{ fontSize: 12, marginBottom: 8 }} />
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="ここにCSVを貼り付け" rows={8} style={{ width: '100%', fontSize: 12, boxSizing: 'border-box' }} />
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '6px 0' }}>{parsed.length ? `${parsed.length.toLocaleString()}行を読み取りました` : ''}</p>
        {msg && <p style={{ fontSize: 12, color: 'var(--color-text)', margin: '0 0 8px' }}>{msg}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ fontSize: 13 }}>
            閉じる
          </button>
          <button
            className="btn-primary"
            style={{ fontSize: 13 }}
            onClick={() => {
              if (!parsed.length) return setMsg('CSVを貼り付けてください');
              if (window.confirm(`今あるCSVの内容を、貼った${parsed.length.toLocaleString()}件に全て入れ替えます。よろしいですか?`)) save.mutate();
            }}
          >
            入れ替える
          </button>
        </div>
      </div>
    </div>
  );
}
