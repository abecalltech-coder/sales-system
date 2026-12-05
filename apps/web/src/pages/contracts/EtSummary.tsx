import { useMemo } from 'react';
import { useDeals, useDealFields } from '../../hooks/useApi';
import { isoToDateKey } from '../../lib/dateInput';
import { usePeriodMonth } from '../../lib/usePeriodMonth';
import { splitNumbers } from '../deals/BulkImportDealsModal';

/**
 * ET実績の集計表(要望: アポ実績の上の表をET実績へ移した)。
 * ET実績は同じ店舗名でも重複して存在するため、数は店舗名ではなく「地点番号」ごとに数える
 * (同じ地点番号は1件。地点番号が無い案件は地点数の分だけ数える)。
 * ET=ET日が開いている月の案件、重説OK=成約日(重説OK日)が開いている月の案件。部署ごと+直販ALL。
 */
export function EtSummary() {
  const [periodMonth] = usePeriodMonth();
  const { data } = useDeals({ page: 1, pageSize: 20000 });
  const { data: fields } = useDealFields();

  const lines = useMemo(() => {
    const keyOf = (fieldKey: string) => fields?.find((f) => f.fieldKey === fieldKey);
    const dept = keyOf('department');
    const deptLabel = (v: unknown) => dept?.options.find((o) => o.id === v)?.label ?? (typeof v === 'string' && v ? v : '(部署なし)');
    const inMonth = (v: unknown) => (typeof v === 'string' && v ? (isoToDateKey(v) ?? '').startsWith(periodMonth) : false);
    // 部署ごとに、数える地点の集合(同じ地点番号は1つ)
    const make = () => ({ et: new Set<string>(), ok: new Set<string>() });
    const byDept = new Map<string, ReturnType<typeof make>>();
    for (const o of dept?.options ?? []) byDept.set(o.label, make());
    const all = make();
    for (const d of data?.items ?? []) {
      const v = d.values;
      const label = deptLabel(v.department);
      const nums = splitNumbers(String(v.point_number ?? ''));
      const cnt = Math.max(1, Number(v.point_count) || 0);
      // 地点番号が無い案件は、案件ごとに地点数ぶんの別の地点として数える
      const points = nums.length > 0 ? nums.map((n) => `p:${n}`) : Array.from({ length: cnt }, (_, i) => `d:${d.id}:${i}`);
      const g = byDept.get(label) ?? byDept.set(label, make()).get(label)!;
      if (inMonth(v.entry_date)) for (const p of points) { g.et.add(p); all.et.add(p); }
      if (inMonth(v.contract_date)) for (const p of points) { g.ok.add(p); all.ok.add(p); }
    }
    const rows = [...byDept.entries()].filter(([, g]) => g.et.size > 0 || g.ok.size > 0 || true).map(([label, g]) => ({ label, et: g.et.size, ok: g.ok.size }));
    return [...rows, { label: '直販ALL', et: all.et.size, ok: all.ok.size }];
  }, [data, fields, periodMonth]);

  const cell = { padding: '2px 12px', border: '1px solid var(--color-border)' } as const;
  return (
    <div style={{ marginBottom: 10 }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 12, textAlign: 'center' }}>
        <thead>
          <tr>
            {['ET実績', 'ET(地点)', '重説OK(地点)'].map((h) => (
              <th key={h} style={{ background: '#073763', color: '#fff', padding: '2px 12px', border: '1px solid var(--color-border)' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label} style={l.label === '直販ALL' ? { background: '#ffff00', fontWeight: 600 } : undefined}>
              <td style={cell}>{l.label}</td>
              <td style={cell}>{l.et}</td>
              <td style={cell}>{l.ok}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: 11, color: 'var(--color-text-faint)', margin: '4px 0 0' }}>同じ店舗名でも地点番号が違えば別に数えます(案件管理のデータから集計)</p>
    </div>
  );
}
