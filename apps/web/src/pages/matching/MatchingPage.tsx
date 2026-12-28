import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { DataTable, Column } from '../../components/DataTable';
import { api, ApiError } from '../../lib/api';
import { parseDelimited } from '../../lib/csvParse';

/**
 * マッチング実績(要望): ET実績の地点ごとに、毎日貼るCSVと突き合わせてマッチング状況を見る。
 * 並びは エラー → マッチング待ち(CSVに無しも含む) → マッチング済み(グレー・一番下)。
 * CSVは貼るたびに全件入れ直し。見出し行ごと貼る(Excelから貼ったタブ区切りも、CSVファイルも可)。
 */
type State = 'error' | 'wait' | 'none' | 'done';
interface MatchRow {
  id: string;
  month: string;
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

export function MatchingPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['matching'], queryFn: () => api.get<MatchResponse>('/matching') });
  const [filter, setFilter] = useState<'all' | State>('all');
  const [showDead, setShowDead] = useState(false);
  const [dept, setDept] = useState('');
  const [keyword, setKeyword] = useState('');
  const [importOpen, setImportOpen] = useState(false);

  const all = useMemo(() => data?.rows ?? [], [data]);
  const visible = useMemo(() => all.filter((r) => showDead || !DEAD_STATUS.includes(r.status)), [all, showDead]);
  const count = (s: State | 'wait+none') => visible.filter((r) => (s === 'wait+none' ? r.state === 'wait' || r.state === 'none' : r.state === s)).length;
  const depts = useMemo(() => [...new Set(all.map((r) => r.dept).filter(Boolean))].sort(), [all]);
  const rows = useMemo(() => {
    const kw = keyword.normalize('NFKC').toLowerCase().trim();
    return visible.filter(
      (r) =>
        (filter === 'all' || r.state === filter || (filter === 'wait' && r.state === 'none')) &&
        (!dept || r.dept === dept) &&
        (!kw || [r.shop, r.cl, r.appNo, r.pointNo, r.status, r.error].some((v) => v.normalize('NFKC').toLowerCase().includes(kw))),
    );
  }, [visible, filter, dept, keyword]);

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
      width: 80,
      render: (r) => (
        <span style={{ ...stateStyle(r), padding: '1px 8px', borderRadius: 999, fontWeight: 600 }}>{STATE_LABEL[r.state]}</span>
      ),
      copyValue: (r) => STATE_LABEL[r.state],
      headerColor: '#fff',
      headerBackground: '#073763',
    },
    text('shop', '店舗名', 180),
    text('dept', '部署', 90),
    text('cl', 'CL', 90),
    text('appNo', '申込番号', 130),
    text('pointNo', '地点番号', 170),
    text('etDay', 'ET日', 70),
    text('status', '申込ステイタス', 140),
    text('error', 'エラー内容', 170),
    text('abolishDay', '廃止申請日', 100),
    text('matchDay', 'マッチングOK日', 110),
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

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {chip('all', 'すべて', visible.length)}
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
          <input placeholder="店舗名・申込番号などで検索" value={keyword} onChange={(e) => setKeyword(e.target.value)} style={{ padding: 6, fontSize: 13, width: 220 }} />
          <label style={{ fontSize: 12, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={showDead} onChange={(e) => setShowDead(e.target.checked)} />
            キャンセル・解約も表示
          </label>
        </div>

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
          mobileCard={{ title: 'shop', badge: 'state', meta: ['appNo', 'status', 'error', 'switchDay', 'matchDay'] }}
        />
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
