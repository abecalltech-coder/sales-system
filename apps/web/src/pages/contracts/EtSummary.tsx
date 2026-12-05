import { useMemo, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { useDeals, useDealFields, usePersonalStatsUsers, PersonalStatsDepartment } from '../../hooks/useApi';
import { usePeriodMonth } from '../../lib/usePeriodMonth';
import { splitNumbers } from '../deals/BulkImportDealsModal';
import { SEAT_HOURS, todayKeyJst } from '../personal-stats/apStats';

/** 固定の3部署(名前は表記ゆれがあるため、会社と東/西で見分ける) */
const GROUPS = [
  { label: 'CH東', test: (n: string) => /^CH/.test(n) && n.includes('東') },
  { label: 'CH西', test: (n: string) => /^CH/.test(n) && n.includes('西') },
  { label: 'CT', test: (n: string) => /^CT/.test(n) },
];
const norm = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '').toUpperCase() : '');
/** 22日稼働が100%(予算の基準日数) */
const BASE_DAYS = 22;

interface StoryData {
  days: string[];
  values: Record<string, { value: number; version: number }>;
}

/**
 * ET実績の集計表(要望)。列: 部署名/予算/ET/ET進捗/重説OK/重説OK進捗/席数/席生産/ET残件数/デジ着/日々必要件数。
 * - ET・重説OKは案件管理のデータを地点番号ごとに数える(同じ店舗名でも地点番号が違えば別。同じ地点番号は1件)
 *   ET=ステータスが「ET」、重説OK=ステータスが「ET」+「成約」(地点番号の数だけ数える。開いている月のシートの案件だけ)
 * - 予算は部署・月ごとの手打ち(DepartmentStoryValue のセル eb)
 * - ET進捗/重説OK進捗=件数÷予算(22日稼働終わりが100%) 小数第1位
 * - 席数=部署のAPの稼働時間の月間合計÷176h(小数第1位)、席生産=ET÷席数(小数第2位)、ET残件数=予算−ET
 * - デジ着=(ET÷稼働日数)×22(小数なし)。稼働日数=ストーリーの灰色でない日のうち今日まで
 * - 日々必要件数は計算式が未定のため空欄
 */
export function EtSummary() {
  const [periodMonth] = usePeriodMonth();
  const queryClient = useQueryClient();
  const { data: dealsData } = useDeals({ page: 1, pageSize: 20000 });
  const { data: fields } = useDealFields();
  const { data: users = [] } = usePersonalStatsUsers();

  // 固定3部署 → 組織の部署ID(同じ表示名の部署が複数あれば全部)
  const deptIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) if (u.departmentId) map.set(u.departmentId, norm(u.departmentName));
    return GROUPS.map((g) => [...map].filter(([, n]) => g.test(n)).map(([id]) => id));
  }, [users]);
  const flatIds = deptIds.flat();

  const storyQ = useQueries({
    queries: flatIds.map((id) => ({
      queryKey: ['personal-stats', 'story', id, periodMonth],
      queryFn: () => api.get<StoryData>(`/personal-stats/story?departmentId=${encodeURIComponent(id)}&month=${periodMonth}`),
    })),
  });
  const deptQ = useQueries({
    queries: flatIds.map((id) => ({
      queryKey: ['personal-stats', 'department', id, periodMonth],
      queryFn: () => api.get<PersonalStatsDepartment>(`/personal-stats/department?departmentId=${id}&month=${periodMonth}`),
    })),
  });
  const storyOf = (id: string) => storyQ[flatIds.indexOf(id)]?.data;
  const deptOf = (id: string) => deptQ[flatIds.indexOf(id)]?.data;

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const saveBudget = async (label: string, ids: string[], typed: string) => {
    const id = ids[0];
    if (!id) return;
    const current = storyOf(id)?.values['eb'];
    const value = typed.trim() === '' ? null : Number(typed.replace(/[^\d]/g, ''));
    if ((current?.value ?? null) === value) return;
    try {
      await api.put('/personal-stats/story', { departmentId: id, month: periodMonth, cell: 'eb', value, version: current?.version ?? null });
    } catch (e) {
      alert(e instanceof ApiError ? e.message : '保存に失敗しました');
    }
    setDrafts((d) => {
      const { [label]: _, ...rest } = d;
      return rest;
    });
    queryClient.invalidateQueries({ queryKey: ['personal-stats', 'story', id, periodMonth] });
  };

  const lines = useMemo(() => {
    const dept = fields?.find((f) => f.fieldKey === 'department');
    const groupOfLabel = (v: unknown) => {
      const name = norm(dept?.options.find((o) => o.id === v)?.label ?? v);
      return GROUPS.findIndex((g) => g.test(name));
    };
    const sets = GROUPS.map(() => ({ et: new Set<string>(), ok: new Set<string>() }));
    for (const d of dealsData?.items ?? []) {
      // 開いている月のシートの案件だけ数える(月の設定が無い案件は数えない)
      if (d.periodMonth !== periodMonth) continue;
      const gi = groupOfLabel(d.values.department);
      if (gi < 0) continue;
      const nums = splitNumbers(String(d.values.point_number ?? ''));
      const cnt = Math.max(1, Number(d.values.point_count) || 0);
      // 地点数は必ず入っている前提。地点番号が無い案件は、地点数ぶんの別の地点として数える
      const points = nums.length > 0 ? nums.map((n) => `p:${n}`) : Array.from({ length: cnt }, (_, i) => `d:${d.id}:${i}`);
      // U列(ステータス)の値で数える: ET=「ET」、重説OK=ET+「成約」
      const statusField = fields?.find((f) => f.fieldKey === 'status');
      const status = norm(statusField?.options.find((o) => o.id === d.values.status)?.label ?? d.values.status);
      const isEt = status === 'ET';
      const isOk = isEt || status.includes('成約');
      for (const p of points) {
        if (isEt) sets[gi].et.add(p);
        if (isOk) sets[gi].ok.add(p);
      }
    }
    const today = todayKeyJst();
    const rows = GROUPS.map((g, i) => {
      const ids = deptIds[i];
      const budget = ids.length ? (storyOf(ids[0])?.values['eb']?.value ?? null) : null;
      const minutes = ids.reduce((a, id) => {
        const dd = deptOf(id);
        if (!dd) return a;
        return a + dd.members.reduce((s, m) => s + dd.days.reduce((x, day) => x + (m.values[day]?.WORK_MINUTES?.value ?? 0), 0), 0);
      }, 0);
      const st = ids.length ? storyOf(ids[0]) : undefined;
      // 稼働日数: ストーリーの灰色(休み)でない日のうち今日まで(灰色の設定が無ければ土日が休み)
      const workdays = st
        ? st.days.filter((day) => {
            if (day > today) return false;
            const v = st.values[`sg:${day}`];
            const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
            return v ? v.value !== 1 : dow !== 0 && dow !== 6;
          }).length
        : 0;
      return { label: g.label, ids, budget, et: sets[i].et.size, ok: sets[i].ok.size, seats: minutes / 60 / SEAT_HOURS, workdays };
    });
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
    const allEt = new Set(sets.flatMap((s) => [...s.et]));
    const allOk = new Set(sets.flatMap((s) => [...s.ok]));
    const anyBudget = rows.some((r) => r.budget != null);
    return [
      ...rows,
      { label: '直販ALL', ids: [] as string[], budget: anyBudget ? sum((r) => r.budget ?? 0) : null, et: allEt.size, ok: allOk.size, seats: sum((r) => r.seats), workdays: Math.max(0, ...rows.map((r) => r.workdays)) },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealsData, fields, periodMonth, deptIds, storyQ.map((q) => q.dataUpdatedAt).join(), deptQ.map((q) => q.dataUpdatedAt).join()]);

  const cell = { padding: '2px 12px', border: '1px solid var(--color-border)' } as const;
  const pct = (n: number, budget: number | null) => (budget && budget > 0 ? `${((n / budget) * 100).toFixed(1)}%` : '');
  return (
    <div style={{ marginBottom: 10, overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 12, textAlign: 'center' }}>
        <thead>
          <tr>
            {['部署名', '予算', 'ET', 'ET進捗', '重説OK', '重説OK進捗', '席数', '席生産', 'ET残件数', 'デジ着', '日々必要件数'].map((h) => (
              <th key={h} style={{ background: '#073763', color: '#fff', padding: '2px 12px', border: '1px solid var(--color-border)', whiteSpace: 'nowrap' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const all = l.label === '直販ALL';
            return (
              <tr key={l.label} style={all ? { background: '#ffff00', fontWeight: 600 } : undefined}>
                <td style={cell}>{l.label}</td>
                <td style={cell}>
                  {all ? (
                    l.budget ?? ''
                  ) : (
                    <input
                      inputMode="numeric"
                      value={drafts[l.label] ?? (l.budget != null ? String(l.budget) : '')}
                      onChange={(e) => setDrafts((d) => ({ ...d, [l.label]: e.target.value }))}
                      onBlur={(e) => saveBudget(l.label, l.ids, e.target.value)}
                      style={{ width: 56, textAlign: 'center', border: 'none', background: 'transparent', font: 'inherit', padding: 0 }}
                    />
                  )}
                </td>
                <td style={cell}>{l.et}</td>
                <td style={cell}>{pct(l.et, l.budget)}</td>
                <td style={cell}>{l.ok}</td>
                <td style={cell}>{pct(l.ok, l.budget)}</td>
                <td style={cell}>{l.seats > 0 ? l.seats.toFixed(1) : ''}</td>
                <td style={cell}>{l.seats > 0 ? (l.et / l.seats).toFixed(2) : ''}</td>
                <td style={cell}>{l.budget != null ? l.budget - l.et : ''}</td>
                <td style={cell}>{l.workdays > 0 ? Math.round((l.et / l.workdays) * BASE_DAYS) : ''}</td>
                <td style={cell} />
              </tr>
            );
          })}
        </tbody>
      </table>
      <p style={{ fontSize: 11, color: 'var(--color-text-faint)', margin: '4px 0 0' }}>案件管理のデータを地点番号ごとに数えています(同じ店舗名でも地点番号が違えば別)。予算は手打ちです。</p>
    </div>
  );
}
