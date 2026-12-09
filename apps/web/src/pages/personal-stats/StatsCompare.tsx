import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { PersonalStatsDepartment } from '../../hooks/useApi';
import { useIsPhone } from '../../lib/useIsPhone';
import { SegButtons } from './parts';
import { PassMode, STAT_COLS, StatCol, StatGetter, StatKey, fmtPctSmall, fmtStat, isCounted, targetDays, todayKeyJst } from './apStats';

/**
 * 人ごとの比較表(要望): 全部署のAP・APリーダーを「人 × 全項目」で並べ、デイリー/累計で比べる。
 * - 各項目で一番高い人=青、一番低い人=赤(同数は同じ色、全員同じなら色なし。平均の行は色なし)
 * - 手打ちの内訳は有効数に対する%を件数の横に小さく出す(表示は 件数と% / 件数だけ / %だけ で切替)
 * - 計算の式は項目名の横の「?」を押すと出す
 * 入力が1つも無い人は表には出すが、色の判定には入れない(0ばかりで全部赤になるため)。
 */

type ViewMode = 'both' | 'count' | 'pct';
const GROUPS = ['架電', '決裁者', 'NG', '見込み', '対象外', '内訳'];
const BLUE = '#1d5fb8';
const RED = '#d92d20';

interface PersonRow {
  id: string;
  name: string;
  dept: string;
  deptName: string;
  v: StatGetter;
  hasData: boolean;
}

export function StatsCompare({
  departments,
  month,
  selectedId,
  onOpen,
}: {
  departments: { key: string; name: string }[];
  month: string;
  selectedId?: string;
  onOpen: (userId: string, deptKey: string) => void;
}) {
  const isPhone = useIsPhone();
  const [mode, setMode] = useState<PassMode>('cum');
  const [view, setView] = useState<ViewMode>('both');
  const [openFormula, setOpenFormula] = useState<string | null>(null);
  const results = useQueries({
    queries: departments.map((d) => ({
      queryKey: ['personal-stats', 'department', d.key, month],
      queryFn: () => api.get<PersonalStatsDepartment>(`/personal-stats/department?departmentId=${d.key}&month=${month}`),
    })),
  });
  if (results.some((r) => r.isLoading)) return null;

  const today = todayKeyJst();
  const people: PersonRow[] = [];
  results.forEach((r, i) => {
    const data = r.data;
    if (!data) return;
    const target = targetDays(data.days, today, mode === 'week' ? 'cum' : mode).filter((d) => isCounted(d, today));
    for (const m of data.members) {
      const v: StatGetter = (key: StatKey) =>
        target.reduce((a, d) => a + (m.values[d]?.[key]?.value ?? (m.auto[d] as Record<string, number> | undefined)?.[key] ?? 0), 0);
      const hasData = STAT_COLS.some((c) => c.kind === 'input' && v(c.key!) > 0);
      people.push({ id: m.user.id, name: m.user.name, dept: departments[i].key, deptName: departments[i].name, v, hasData });
    }
  });

  const validOf = (p: PersonRow) => p.v('VALID');
  /** 色の判定に使う値: 「%だけ」の表示のときは有効数に対する割合 */
  const judgeOf = (p: PersonRow, c: StatCol): number | null => {
    if (c.kind === 'input' && c.pct && view === 'pct') return validOf(p) > 0 ? (c.get(p.v) ?? 0) / validOf(p) : null;
    return c.get(p.v);
  };
  const colorOf = (p: PersonRow, c: StatCol): string | undefined => {
    if (!p.hasData) return undefined;
    const mine = judgeOf(p, c);
    if (mine == null) return undefined;
    const all = people.filter((x) => x.hasData).map((x) => judgeOf(x, c)).filter((x): x is number => x != null);
    if (all.length < 2) return undefined;
    const max = Math.max(...all);
    const min = Math.min(...all);
    if (max === min) return undefined;
    return mine === max ? BLUE : mine === min ? RED : undefined;
  };

  /** 平均(入力のある人の平均。率は合計から出し直す) */
  const withData = people.filter((p) => p.hasData);
  const avgV: StatGetter = (key) => (withData.length ? withData.reduce((a, p) => a + p.v(key), 0) / withData.length : 0);

  const cell = (v: StatGetter, c: StatCol, color?: string, bold?: boolean) => {
    const val = c.get(v);
    const valid = v('VALID');
    const pct = c.kind === 'input' && c.pct ? (valid > 0 ? ((val ?? 0) / valid) * 100 : null) : null;
    const main = c.kind === 'rate' ? fmtStat(val, c) : String(Math.round((val ?? 0) * 10) / 10);
    if (c.kind === 'input' && c.pct) {
      return (
        <span style={{ color, fontWeight: bold || color ? 700 : 400, whiteSpace: 'nowrap' }}>
          {view !== 'pct' && <span style={{ fontSize: 12 }}>{main}</span>}
          {view !== 'count' && (
            <span style={{ fontSize: view === 'pct' ? 12 : 10, marginLeft: view === 'both' ? 3 : 0, color: color ?? 'var(--color-text-muted)', fontWeight: view === 'pct' ? undefined : 400 }}>
              {fmtPctSmall(pct)}
            </span>
          )}
        </span>
      );
    }
    return <span style={{ fontSize: 12, color, fontWeight: bold || color ? 700 : 400 }}>{main}</span>;
  };

  const border = '1px solid var(--color-border)';
  const th: React.CSSProperties = { padding: '3px 6px', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', borderBottom: border, background: 'var(--color-subtle)', color: 'var(--color-text)' };
  const td: React.CSSProperties = { padding: '3px 6px', textAlign: 'center', borderTop: '1px solid var(--color-sunken)' };
  const stickyName: React.CSSProperties = { position: 'sticky', left: 0, zIndex: 1 };
  const spans = GROUPS.map((g) => ({ g, n: STAT_COLS.filter((c) => c.group === g).length }));
  const formulaCol = STAT_COLS.find((c) => c.id === openFormula);

  return (
    <div style={{ background: 'var(--color-surface)', border, borderRadius: 'var(--radius-md)', padding: isPhone ? '8px 10px' : '10px 12px', marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 13 }}>人ごとの比較</b>
        <SegButtons
          options={[
            { value: 'day' as PassMode, label: 'デイリー' },
            { value: 'cum' as PassMode, label: '累計' },
          ]}
          value={mode === 'week' ? 'cum' : mode}
          onChange={setMode}
          small={isPhone}
        />
        <SegButtons
          options={[
            { value: 'both' as ViewMode, label: '件数と%' },
            { value: 'count' as ViewMode, label: '件数だけ' },
            { value: 'pct' as ViewMode, label: '%だけ' },
          ]}
          value={view}
          onChange={setView}
          small={isPhone}
        />
        <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>
          <span style={{ color: BLUE, fontWeight: 700 }}>青</span>=一番高い / <span style={{ color: RED, fontWeight: 700 }}>赤</span>=一番低い(% は有効数に対する割合)
        </span>
      </div>
      {formulaCol && (
        <div style={{ fontSize: 12, background: 'var(--color-subtle)', borderRadius: 6, padding: '4px 8px' }}>
          <b>{formulaCol.label}</b> = {formulaCol.formula}
        </div>
      )}
      {people.length === 0 ? (
        <span style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>データがありません</span>
      ) : (
        <div style={{ overflowX: 'auto', maxWidth: '100%', border, borderRadius: 'var(--radius-md)' }}>
          <table style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
            <thead>
              <tr>
                <th style={{ ...th, ...stickyName, zIndex: 2 }} rowSpan={2}>名前</th>
                {spans.map((s) => (
                  <th key={s.g} colSpan={s.n} style={{ ...th, textAlign: 'center', borderLeft: border }}>
                    {s.g}
                  </th>
                ))}
              </tr>
              <tr>
                {STAT_COLS.map((c, i) => (
                  <th key={c.id} style={{ ...th, borderLeft: i === 0 || STAT_COLS[i - 1].group !== c.group ? border : undefined }}>
                    {c.label}
                    <button
                      onClick={() => setOpenFormula(openFormula === c.id ? null : c.id)}
                      aria-label={`${c.label}の式`}
                      style={{ marginLeft: 3, width: 14, height: 14, padding: 0, fontSize: 9, lineHeight: '12px', borderRadius: 7, border: '1px solid var(--color-border-strong)', background: openFormula === c.id ? 'var(--color-primary)' : 'var(--color-surface)', color: openFormula === c.id ? 'var(--color-surface)' : 'var(--color-text-muted)', boxShadow: 'none', cursor: 'pointer' }}
                    >
                      ?
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const mine = p.id === selectedId;
                const bg = mine ? 'var(--color-primary-soft)' : 'var(--color-surface)';
                return (
                  <tr key={p.id} style={{ background: bg }}>
                    <td style={{ ...td, ...stickyName, background: bg, textAlign: 'left', whiteSpace: 'nowrap' }}>
                      <button onClick={() => onOpen(p.id, p.dept)} style={{ border: 'none', background: 'transparent', boxShadow: 'none', padding: 0, fontWeight: 700, color: 'var(--color-primary)', cursor: 'pointer', fontSize: 12 }}>
                        {p.name}
                      </button>
                      {!isPhone && <span style={{ marginLeft: 4, fontSize: 10, color: 'var(--color-text-faint)' }}>{p.deptName}</span>}
                    </td>
                    {STAT_COLS.map((c, i) => (
                      <td key={c.id} style={{ ...td, borderLeft: i === 0 || STAT_COLS[i - 1].group !== c.group ? border : undefined }}>
                        {cell(p.v, c, colorOf(p, c))}
                      </td>
                    ))}
                  </tr>
                );
              })}
              <tr style={{ background: 'var(--color-highlight-faint)' }}>
                <td style={{ ...td, ...stickyName, background: 'var(--color-highlight-faint)', textAlign: 'left', fontWeight: 700 }}>平均</td>
                {STAT_COLS.map((c, i) => (
                  <td key={c.id} style={{ ...td, borderLeft: i === 0 || STAT_COLS[i - 1].group !== c.group ? border : undefined }}>
                    {cell(avgV, c, undefined, true)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
