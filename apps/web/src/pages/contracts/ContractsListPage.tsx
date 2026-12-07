import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { DataTable, Column } from '../../components/DataTable';
import { InlineText } from '../../components/InlineEdit';
import { MonthSwitcher } from '../../components/MonthSwitcher';
import { useMasterRowColors } from '../../hooks/useMasterRowColors';
import { api, ApiError } from '../../lib/api';
import { ET_COLUMNS, etWidth } from '../../lib/etColumns';
import { usePeriodMonth } from '../../lib/usePeriodMonth';
import { useBatchedRowSave } from '../../lib/useBatchedRowSave';
import { EtImportModal } from './EtImportModal';
import { EtSummary } from './EtSummary';

export interface EtRow {
  id: string;
  values: Record<string, string>;
  version: number;
  periodMonth: string;
}

export function useEtEntries(periodMonth: string) {
  return useQuery({
    queryKey: ['et-entries', periodMonth],
    queryFn: () => api.get<{ items: EtRow[]; total: number }>(`/et-entries?periodMonth=${periodMonth}`),
  });
}

/** ET実績(要望): 月ごとのシート。列は元シートの見出しのまま、貼り付けた表の1行=1地点 */
export function ContractsListPage() {
  const [periodMonth] = usePeriodMonth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const { data, isLoading } = useEtEntries(periodMonth);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['et-entries'] });
  // 進捗の色はマスタ管理「ET実績」の設定(塗りつぶしだけ。文字は黒)
  const masterRowColors = useMasterRowColors<EtRow>('ET実績', { ET_PROGRESS: (r) => r.values['進捗'] });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; version: number; values: Record<string, string> }) => api.patch(`/et-entries/${vars.id}`, { version: vars.version, values: vars.values }),
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : '更新に失敗しました');
      invalidate();
    },
  });
  const save = useBatchedRowSave<EtRow, Record<string, string>>(
    (row) => row.id,
    (row, values) => updateMutation.mutate({ id: row.id, version: row.version, values }),
  );
  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => api.post('/et-entries/bulk-delete', { ids }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof ApiError ? e.message : '削除に失敗しました'),
  });
  const addMutation = useMutation({
    mutationFn: () => api.post('/et-entries', { periodMonth }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof ApiError ? e.message : '追加に失敗しました'),
  });

  const columns: Column<EtRow>[] = useMemo(
    () =>
      ET_COLUMNS.map((c) => ({
        key: c.key,
        label: c.key,
        width: etWidth(c.key),
        headerBackground: '#073763',
        headerColor: '#ffffff',
        copyValue: (r) => r.values[c.key] ?? '',
        pasteValue: (r, text) => save(r, { [c.key]: text.trim() }),
        render: (r) => (
          <InlineText
            value={r.values[c.key] ?? ''}
            expand={c.key === '備考'}
            onSave={(next) => {
              if (next.trim() !== (r.values[c.key] ?? '')) save(r, { [c.key]: next.trim() });
            }}
          />
        ),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [save],
  );

  const rows = useMemo(() => {
    const items = data?.items ?? [];
    const k = keyword.trim().toLowerCase();
    return k ? items.filter((r) => Object.values(r.values).some((v) => v.toLowerCase().includes(k))) : items;
  }, [data, keyword]);

  return (
    <AppLayout>
      <div className="page">
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="page-title">ET実績</h1>
            <MonthSwitcher />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => addMutation.mutate()} style={{ fontSize: 13 }}>
              ＋ 行を追加
            </button>
            <button className="btn-primary" onClick={() => setImportOpen(true)} style={{ fontSize: 13 }}>
              一括投入
            </button>
          </div>
        </div>

        <EtSummary />

        {error && <p style={{ color: 'var(--color-danger)', fontSize: 13, marginBottom: 12 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input placeholder="キーワードで検索" value={keyword} onChange={(e) => setKeyword(e.target.value)} style={{ padding: 6, fontSize: 13, width: 240 }} />
        </div>

        <DataTable
          roomy
          tableKey="et-entries"
          columns={columns}
          rowStyle={(r) => {
            const st = masterRowColors(r);
            return st ? { ...st, color: '#000' } : st;
          }}
          plainGutter
          mobileCard={{
            title: '店舗名',
            badge: '進捗',
            badgeColor: (r) => masterRowColors(r)?.background as string | undefined,
            meta: ['アポ日', '訪問日', '部署', 'AP', 'CL', '重説OK日'],
          }}
          rows={rows}
          total={rows.length}
          page={1}
          pageSize={20000}
          loading={isLoading}
          onPageChange={() => undefined}
          getRowId={(r) => r.id}
          onDeleteRows={(ids) => deleteMutation.mutate(ids)}
        />
      </div>
      {importOpen && <EtImportModal initialMonth={periodMonth} onClose={() => setImportOpen(false)} onImported={invalidate} />}
    </AppLayout>
  );
}
