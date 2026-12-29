import { useMemo, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../components/AppLayout';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { api, ApiError } from '../lib/api';
import { usePersonalStatsUsers, PersonalStatsDepartment } from '../hooks/useApi';
import { usePeriodMonth } from '../lib/usePeriodMonth';
import { SEAT_HOURS, todayKeyJst } from './personal-stats/apStats';

/** 固定の3部署(名前は表記ゆれがあるため、会社と東/西で見分ける) */
const GROUPS = [
  { label: 'CH東', test: (n: string) => /^CH/.test(n) && n.includes('東') },
  { label: 'CH西', test: (n: string) => /^CH/.test(n) && n.includes('西') },
  { label: 'CT', test: (n: string) => /^CT/.test(n) },
];
const norm = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '').toUpperCase() : '');
/** 22日稼働が100%(予算の基準日数) */
const BASE_DAYS = 22;

/** 数える3項目。予算は部署・月ごとの手打ち(DepartmentStoryValue のセル)。色はグループごとの見出し */
const ITEMS = [
  { key: 'mc', label: 'MC', cell: 'mb', color: 'var(--color-accent)', soft: 'var(--color-accent-soft)' },
  { key: 'et', label: 'ET', cell: 'eb', color: 'var(--color-primary)', soft: 'var(--color-primary-soft)' },
  { key: 'ok', label: '重説OK', cell: 'ob', color: 'var(--color-success)', soft: 'var(--color-success-soft)' },
] as const;
type ItemKey = (typeof ITEMS)[number]['key'];

interface StoryData {
  days: string[];
  values: Record<string, { value: number; version: number }>;
}
interface SummaryRow {
  /** マッチング実績のCSVでの判定(ok=マッチング済み/ng=未/none=CSVに無し) */
  csvMc?: 'ok' | 'ng' | 'none';
  id: string;
  dept: string;
  status: string;
  point: string;
  mcOk: string;
  code: string;
}

/**
 * コード別サマリー(要望): ET実績の「投入コード」で部署に振り分ける(部署の列ではなくコードで見る)。
 * 値はGROUPSの並び(CH東/CH西/CT)の添字。英大小文字は区別しない。
 */
const CODE_GROUP: Record<string, number> = { LCP9TWIA: 0, LHWMKZYK: 1, L1MQ54HP: 2 };
const CODE_LABELS = ['CH東', 'CH西', 'CT東'];

/** 数字はすべて同じ大きさにそろえる(要望) */
const NUM_SIZE = 15;
/** グループの間のすき間の幅 */
const SPACER = 14;

/**
 * トップ画面(要望: ET実績の上にあった集計表をアプリのトップに。全員が見られる)。
 * 列: 部署名 / MC(予算・実績・進捗) / ET(同) / 重説OK(同) / 席数 / 席生産 / デジ着。最下行に直販ALL(3部署の合計)。
 * - MC・ET・重説OKはET実績の行を地点番号ごとに数える(同じ地点番号は1件、無ければ行ごとに1件。開いている月のシートだけ)
 *   MC=「MCOK日」が入っている行、ET=進捗が「ET」、重説OK=進捗が「ET」+「成約」
 * - 予算は3つとも部署・月ごとの手打ち(ET=eb / MC=mb / 重説OK=ob)。進捗=実績÷予算(22日稼働終わりが100%、小数第1位)
 * - 席数=部署のAPの稼働時間の月間合計÷176h(小数第1位)、席生産=ET÷席数(小数第2位)
 * - デジ着=(ET÷稼働日数)×22(小数なし)。稼働日数=ストーリーの灰色でない日のうち今日まで
 * - ET残件数・日々必要件数は要望で削除
 */
export function TopSummaryPage() {
  const [periodMonth] = usePeriodMonth();
  const queryClient = useQueryClient();
  const { data: etData } = useQuery({
    queryKey: ['et-entries', 'summary', periodMonth],
    queryFn: () => api.get<{ items: SummaryRow[] }>(`/et-entries/summary?periodMonth=${periodMonth}`),
  });
  // 表示の切り替え(要望・案B): 部署別/コード別 × 当月ETのみ/過去含む × MC/ET/重説OK
  const [view, setView] = useState<'dept' | 'code'>('dept');
  const [scope, setScope] = useState<'month' | 'past'>('month');
  const [itemKey, setItemKey] = useState<ItemKey>('mc');
  // 過去含む=ET日の月に関係なく、選んだ月にマッチング(CSVのマッチングOK日)した地点だけを数える
  const { data: pastData } = useQuery({
    queryKey: ['et-entries', 'matching-summary', periodMonth],
    queryFn: () => api.get<{ items: { id: string; dept: string; code: string; point: string }[] }>(`/et-entries/matching-summary?periodMonth=${periodMonth}`),
    enabled: scope === 'past',
  });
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
  const saveBudget = async (draftKey: string, ids: string[], cell: string, typed: string) => {
    const id = ids[0];
    if (!id) return;
    const current = storyOf(id)?.values[cell];
    const value = typed.trim() === '' ? null : Number(typed.replace(/[^\d]/g, ''));
    if ((current?.value ?? null) === value) {
      setDrafts((d) => {
        const { [draftKey]: _, ...rest } = d;
        return rest;
      });
      return;
    }
    try {
      await api.put('/personal-stats/story', { departmentId: id, month: periodMonth, cell, value, version: current?.version ?? null });
    } catch (e) {
      alert(e instanceof ApiError ? e.message : '保存に失敗しました');
    }
    setDrafts((d) => {
      const { [draftKey]: _, ...rest } = d;
      return rest;
    });
    queryClient.invalidateQueries({ queryKey: ['personal-stats', 'story', id, periodMonth] });
  };

  const { lines, codeLines } = useMemo(() => {
    const build = (mode: 'dept' | 'code') => {
    const groupOf = (v: unknown) => GROUPS.findIndex((g) => g.test(norm(v)));
    const sets = GROUPS.map(() => ({ mc: new Set<string>(), et: new Set<string>(), ok: new Set<string>() }));
    // 1行=1地点。同じ地点番号は1件、地点番号が無い行は行ごとに1件
    for (const r of etData?.items ?? []) {
      const gi = mode === 'code' ? (CODE_GROUP[norm(r.code)] ?? -1) : groupOf(r.dept);
      if (gi < 0) continue;
      const status = norm(r.status);
      const isEt = status === 'ET';
      const isOk = isEt || status.includes('成約');
      // コード別のMCはマッチング実績に貼ったCSVのマッチングOK日をもとにする(要望)。CSVに該当が無い地点だけ MCOK日で数える。上の部署別は従来どおり MCOK日
      const isMc = mode === 'code' && r.csvMc && r.csvMc !== 'none' ? r.csvMc === 'ok' : r.mcOk.trim() !== '';
      if (!isOk && !isMc) continue;
      const point = norm(r.point);
      const id = point ? `p:${point}` : `r:${r.id}`;
      if (isMc) sets[gi].mc.add(id);
      if (isEt) sets[gi].et.add(id);
      if (isOk) sets[gi].ok.add(id);
    }
    const pastSets = GROUPS.map(() => new Set<string>());
    for (const r of pastData?.items ?? []) {
      const gi = mode === 'code' ? (CODE_GROUP[norm(r.code)] ?? -1) : groupOf(r.dept);
      if (gi < 0) continue;
      const point = norm(r.point);
      pastSets[gi].add(point ? `p:${point}` : `r:${r.id}`);
    }
    const today = todayKeyJst();
    const rows = GROUPS.map((g, i) => {
      const ids = deptIds[i];
      const st = ids.length ? storyOf(ids[0]) : undefined;
      const budget = (cell: string) => (st ? (st.values[cell]?.value ?? null) : null);
      const minutes = ids.reduce((a, id) => {
        const dd = deptOf(id);
        if (!dd) return a;
        return a + dd.members.reduce((s, m) => s + dd.days.reduce((x, day) => x + (m.values[day]?.WORK_MINUTES?.value ?? 0), 0), 0);
      }, 0);
      // 稼働日数: ストーリーの灰色(休み)でない日のうち今日まで(灰色の設定が無ければ土日が休み)
      const workdays = st
        ? st.days.filter((day) => {
            if (day > today) return false;
            const v = st.values[`sg:${day}`];
            const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
            return v ? v.value !== 1 : dow !== 0 && dow !== 6;
          }).length
        : 0;
      return {
        label: mode === 'code' ? CODE_LABELS[i] : g.label,
        ids,
        count: { mc: sets[i].mc.size, et: sets[i].et.size, ok: sets[i].ok.size } as Record<ItemKey, number>,
        pastMc: pastSets[i].size,
        budget: { mc: budget('mb'), et: budget('eb'), ok: budget('ob') } as Record<ItemKey, number | null>,
        seats: minutes / 60 / SEAT_HOURS,
        workdays,
      };
    });
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
    const allSet = (k: ItemKey) => new Set(sets.flatMap((s) => [...s[k]]));
    const allBudget = (k: ItemKey) => (rows.some((r) => r.budget[k] != null) ? sum((r) => r.budget[k] ?? 0) : null);
    return [
      ...rows,
      {
        label: '直販ALL',
        ids: [] as string[],
        count: { mc: allSet('mc').size, et: allSet('et').size, ok: allSet('ok').size } as Record<ItemKey, number>,
        pastMc: new Set(pastSets.flatMap((x) => [...x])).size,
        budget: { mc: allBudget('mc'), et: allBudget('et'), ok: allBudget('ok') } as Record<ItemKey, number | null>,
        seats: sum((r) => r.seats),
        workdays: Math.max(0, ...rows.map((r) => r.workdays)),
      },
    ];
    };
    return { lines: build('dept'), codeLines: build('code') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etData, pastData, periodMonth, deptIds, storyQ.map((q) => q.dataUpdatedAt).join(), deptQ.map((q) => q.dataUpdatedAt).join()]);

  const pct = (n: number, budget: number | null) => (budget && budget > 0 ? `${((n / budget) * 100).toFixed(1)}%` : '');
  const td = (extra?: React.CSSProperties): React.CSSProperties => ({ padding: '10px 6px', borderBottom: '1px solid var(--color-border)', textAlign: 'center', fontSize: NUM_SIZE, ...extra });
  const th = (extra?: React.CSSProperties): React.CSSProperties => ({ background: 'var(--color-surface)', color: 'var(--color-text-muted)', padding: '8px 6px', textAlign: 'center', whiteSpace: 'nowrap', fontSize: 12, fontWeight: 500, borderBottom: '1px solid var(--color-border)', ...extra });

  // 切り替えボタン(押している方を太枠)
  const seg = <T extends string>(value: T, set: (v: T) => void, opts: { v: T; label: string }[], color?: string) => (
    <div style={{ display: 'flex', gap: 6, marginBottom: 8, maxWidth: 420 }}>
      {opts.map((o) => (
        <button
          key={o.v}
          onClick={() => set(o.v)}
          aria-pressed={value === o.v}
          style={{ flex: 1, fontSize: 13, padding: '7px 0', borderRadius: 8, background: 'var(--color-surface)', fontWeight: value === o.v ? 700 : 400, border: value === o.v ? `2px solid ${color ?? 'var(--color-primary)'}` : '1px solid var(--color-border-strong)' }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );

  const cur = view === 'dept' ? lines : codeLines;
  const past = scope === 'past';
  // 過去含むはMCだけ(マッチングの数字のみ)。当月ETのみは選んだ項目(MC/ET/重説OK)
  const item = past ? ITEMS[0] : ITEMS.find((i) => i.key === itemKey) ?? ITEMS[0];
  const countOf = (l: (typeof cur)[number]) => (past ? l.pastMc : l.count[item.key]);

  // 予算(部署・月ごとの手打ち)。部署別・コード別・過去含むのどれでも同じセルなので、どこで直しても同じ
  const budgetCell = (l: (typeof cur)[number]) => {
    const draftKey = `${l.label}:${item.key}`;
    const budget = l.budget[item.key];
    if (l.label === '直販ALL') return budget ?? '';
    return (
      <input
        inputMode="numeric"
        aria-label={`${l.label} ${item.label}の予算`}
        value={drafts[draftKey] ?? (budget != null ? String(budget) : '')}
        onChange={(e) => setDrafts((d) => ({ ...d, [draftKey]: e.target.value }))}
        onBlur={(e) => saveBudget(draftKey, l.ids, item.cell, e.target.value)}
        onFocus={(e) => (e.currentTarget.style.background = 'var(--color-sunken)')}
        onBlurCapture={(e) => (e.currentTarget.style.background = 'transparent')}
        style={{ width: 56, textAlign: 'center', border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent', font: 'inherit', fontSize: NUM_SIZE, padding: '2px 0', borderRadius: 6 }}
      />
    );
  };

  const mainTable = (
    <div style={{ overflowX: 'auto', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, maxWidth: 520 }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', fontVariantNumeric: 'tabular-nums' }}>
        <thead>
          <tr>
            <th style={th({ textAlign: 'left', paddingLeft: 14 })}>{view === 'dept' ? '部署' : 'コード'}</th>
            {['予算', '実績', '進捗'].map((h) => (
              <th key={h} style={th({ color: item.color })}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cur.map((l) => {
            const all = l.label === '直販ALL';
            const n = countOf(l);
            return (
              <tr key={l.label} style={all ? { fontWeight: 600, borderTop: '2px solid var(--color-text)' } : undefined}>
                <td style={td({ textAlign: 'left', paddingLeft: 14, fontWeight: 600 })}>{l.label}</td>
                <td style={td()}>{budgetCell(l)}</td>
                <td style={td({ fontWeight: 600 })}>{n}</td>
                <td style={td({ color: all ? undefined : item.color, fontWeight: 600 })}>{pct(n, l.budget[item.key])}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  // 席数・席生産・デジ着は当月ETのみのときだけ、下に小さく別表(ET基準のため)
  const seatTable = (
    <div style={{ overflowX: 'auto', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, maxWidth: 520, marginTop: 14 }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', fontVariantNumeric: 'tabular-nums' }}>
        <thead>
          <tr>
            <th style={th({ textAlign: 'left', paddingLeft: 14 })} />
            {['席数', '席生産', 'デジ着'].map((h) => (
              <th key={h} style={th()}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cur.map((l) => (
            <tr key={l.label} style={l.label === '直販ALL' ? { fontWeight: 600, borderTop: '2px solid var(--color-text)' } : undefined}>
              <td style={td({ textAlign: 'left', paddingLeft: 14, fontWeight: 600, fontSize: 13 })}>{l.label}</td>
              <td style={td({ fontSize: 13 })}>{l.seats > 0 ? l.seats.toFixed(1) : ''}</td>
              <td style={td({ fontSize: 13 })}>{l.seats > 0 ? (l.count.et / l.seats).toFixed(2) : ''}</td>
              <td style={td({ fontSize: 13 })}>{l.workdays > 0 ? Math.round((l.count.et / l.workdays) * BASE_DAYS) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <AppLayout>
      <div className="page" style={{ maxWidth: 'none' }}>
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="page-title">トップ</h1>
            <MonthSwitcher />
          </div>
        </div>
        {seg(view, setView, [{ v: 'dept', label: '部署別' }, { v: 'code', label: 'コード別' }])}
        {seg(scope, setScope, [{ v: 'month', label: '当月ETのみ' }, { v: 'past', label: '過去含む' }])}
        {past ? (
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 8px' }}>マッチング(MC)だけの表です。ET日の月に関係なく、この月にマッチングした地点を数えます。</p>
        ) : (
          seg(itemKey, setItemKey, ITEMS.map((i) => ({ v: i.key, label: i.label })), item.color)
        )}
        {mainTable}
        {!past && seatTable}
        <p style={{ fontSize: 11, color: 'var(--color-text-faint)', margin: '8px 0 0', lineHeight: 1.7 }}>
          部署別はET実績の「部署」列、コード別は「投入コード」(LCP9twIa=CH東/LHwmKZYk=CH西/L1mq54Hp=CT東)で分けて、地点番号ごとに数えています。
          当月ETのみ: MC=部署別は MCOK日が入っている地点、コード別はマッチング実績に貼ったCSVでマッチングOK日がある地点(CSVに無い地点だけ MCOK日)、ET=進捗がET、重説OK=進捗がET+成約。
          過去含む: 全月のET実績のうち、CSVのマッチングOK日がこの月にある地点(部署別・コード別とも)。
          予算の数字を押すと入力できます(どの表示でも同じ予算)。進捗は実績÷予算(22日稼働が100%)です。
        </p>
      </div>
    </AppLayout>
  );
}
