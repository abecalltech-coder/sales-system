import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { PersonalDailyKey, PersonalMetricKey, PersonalStatsDepartment } from '../../hooks/useApi';
import { useIsPhone } from '../../lib/useIsPhone';
import { SegButtons } from './parts';
import { PassMode, isCounted, todayKeyJst } from './apStats';

/**
 * アポイント数ランキング(要望): 全部署のAP・APリーダーを、トス数・アポ数・平均値(アポ数÷稼働日数)で出し、平均値の高い順に並べる。
 * 稼働日数=稼働時間が入っている日(今日まで)。
 * デイリー(今日)/週間(今週=日曜〜今日)/累計(月初〜今日)で切り替え。同数は同じ順位。名前を押すとその人のシートを開く。
 */
export function ApRanking({ departments, month, onOpen }: { departments: { key: string; name: string }[]; month: string; onOpen: (userId: string, deptKey: string) => void }) {
  const isPhone = useIsPhone();
  const departmentKeys = departments.map((d) => d.key);
  const [mode, setMode] = useState<PassMode>('cum');
  const results = useQueries({
    queries: departmentKeys.map((key) => ({
      queryKey: ['personal-stats', 'department', key, month],
      queryFn: () => api.get<PersonalStatsDepartment>(`/personal-stats/department?departmentId=${key}&month=${month}`),
    })),
  });
  if (results.some((r) => r.isLoading)) return null;

  const today = todayKeyJst();
  const rows: { id: string; name: string; dept: string; count: number; toss: number; avg: number; workDays: number }[] = [];
  results.forEach((r, i) => {
    const data = r.data;
    if (!data) return;
    const counted = data.days.filter((d) => isCounted(d, today));
    const ref = data.days.includes(today) ? today : data.days[data.days.length - 1];
    let target = counted;
    if (mode === 'day') target = ref ? [ref] : [];
    if (mode === 'week' && ref) {
      const dow = new Date(`${ref}T00:00:00Z`).getUTCDay();
      const start = new Date(new Date(`${ref}T00:00:00Z`).getTime() - dow * 86400000).toISOString().slice(0, 10);
      target = counted.filter((d) => d >= start && d <= ref);
    }
    for (const m of data.members) {
      const count = target.reduce((a, d) => a + (m.values[d]?.APPOINTMENT?.value ?? m.auto[d]?.['APPOINTMENT' as PersonalMetricKey] ?? 0), 0);
      const toss = target.reduce((a, d) => a + (m.values[d]?.TOSS_UP?.value ?? m.auto[d]?.['TOSS_UP' as PersonalMetricKey] ?? 0), 0);
      const workDays = target.filter((d) => (m.values[d]?.WORK_MINUTES?.value ?? 0) > 0).length;
      rows.push({ id: m.user.id, name: m.user.name, dept: departmentKeys[i], count, toss, workDays, avg: workDays > 0 ? count / workDays : 0 });
    }
  });
  rows.sort((a, b) => b.avg - a.avg || b.count - a.count);
  let rank = 0;
  const ranked = rows.map((r, i) => {
    if (i === 0 || r.avg !== rows[i - 1].avg) rank = i + 1;
    return { ...r, rank };
  });
  const deptName = (key: string) => departments.find((d) => d.key === key)?.name;
  const border = '1px solid var(--color-border)';
  const medal = (n: number) => (n === 1 ? '🥇' : n === 2 ? '🥈' : n === 3 ? '🥉' : String(n));

  return (
    <div style={{ background: 'var(--color-surface)', border, borderRadius: 'var(--radius-md)', padding: isPhone ? '8px 10px' : '10px 12px', marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 13, color: 'var(--color-appo)' }}>アポイントランキング(平均値順)</b>
        <SegButtons
          options={[
            { value: 'day' as PassMode, label: 'デイリー' },
            { value: 'week' as PassMode, label: '週間' },
            { value: 'cum' as PassMode, label: '累計' },
          ]}
          value={mode}
          onChange={setMode}
          small={isPhone}
        />
      </div>
      {ranked.length === 0 ? (
        <span style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>データがありません</span>
      ) : (
        <div style={{ overflowX: 'auto', maxWidth: '100%', border, borderRadius: 'var(--radius-md)' }}>
          <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--color-subtle)', color: 'var(--color-text-muted)', fontSize: 11 }}>
                <th style={{ padding: '4px 12px' }}>順位</th>
                <th style={{ padding: '4px 12px' }}>名前</th>
                {!isPhone && <th style={{ padding: '4px 12px' }}>部署</th>}
                <th style={{ padding: '4px 12px' }}>出勤日数</th>
                <th style={{ padding: '4px 12px' }}>トス</th>
                <th style={{ padding: '4px 12px' }}>アポ</th>
                <th style={{ padding: '4px 12px', color: 'var(--color-appo)' }}>平均値</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((r) => (
                <tr key={r.id} style={{ textAlign: 'center' }}>
                  <td style={{ padding: '4px 12px', fontWeight: 700, borderTop: '1px solid var(--color-sunken)' }}>{medal(r.rank)}</td>
                  <td style={{ padding: '4px 12px', borderTop: '1px solid var(--color-sunken)' }}>
                    <button onClick={() => onOpen(r.id, r.dept)} style={{ border: 'none', background: 'transparent', boxShadow: 'none', padding: 0, fontWeight: 700, color: 'var(--color-primary)', cursor: 'pointer', fontSize: 13 }}>
                      {r.name}
                    </button>
                  </td>
                  {!isPhone && <td style={{ padding: '4px 12px', color: 'var(--color-text-muted)', borderTop: '1px solid var(--color-sunken)' }}>{deptName(r.dept) ?? ''}</td>}
                  <td style={{ padding: '4px 12px', borderTop: '1px solid var(--color-sunken)' }}>{r.workDays}</td>
                  <td style={{ padding: '4px 12px', borderTop: '1px solid var(--color-sunken)' }}>{r.toss}</td>
                  <td style={{ padding: '4px 12px', borderTop: '1px solid var(--color-sunken)' }}>{r.count}</td>
                  <td style={{ padding: '4px 12px', fontWeight: 700, fontSize: 15, color: 'var(--color-appo)', borderTop: '1px solid var(--color-sunken)' }}>{r.avg.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
