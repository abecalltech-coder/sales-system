import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SegButtons, benchmarkColors, fmtPct1 } from './parts';
import { DayGetter, FUNNEL, FUNNEL_RATE_LABELS, PassMode, computePass } from './apStats';
import { api, ApiError } from '../../lib/api';
import { useIsPhone } from '../../lib/useIsPhone';

/**
 * 通過率の表(要望): コール数 → 有効数 → 接触 → アプローチ → 主旨 → テスクロ → デモサイト → クロージング → 電気 → トスアップ → アポイント。
 * 各項目は「通過した数」で、率は一つ前に対する通過率(自動)。デイリー/週間/累計で切り替える。
 * 指標は管理者が各項目に「数字(1日の目標件数)」で入れる全員共通の値。指標の%は 数字 ÷ 一つ前の項目の数字 で自動で出す。
 * 指標比 = 通過率 ÷ 指標の% (100%以上なら指標を達成)。表は中央揃え。
 * PC は項目ごとに1行の表、携帯は項目を縦に並べて矢印で流れが見えるようにする。
 */
export function FunnelTable({
  days,
  today,
  getter,
  benchmarks,
  canEditBenchmarks,
}: {
  days: string[];
  today: string;
  getter: DayGetter;
  /** 項目ごとの指標(1日の目標件数)。FUNNEL と同じ並び */
  benchmarks: (number | null)[];
  canEditBenchmarks: boolean;
}) {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<PassMode>('day');
  const f = computePass(days, today, getter, mode);

  // 指標の入力中の値(保存は入力欄を離れたとき)
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  useEffect(() => setDrafts({}), [benchmarks.join(',')]);
  // 指標は「1日の目標件数」。デイリーだけ手打ちし、週間・累計は 1日の目標 × 稼働日数 を自動で出す(要望)
  const workedDays = (() => {
    const worked = f.target.filter((d) => getter.value(d, 'WORK_MINUTES') > 0).length;
    return worked > 0 ? worked : f.target.filter((d) => getter.value(d, 'CALLS') > 0).length;
  })();
  const multiplier = mode === 'day' ? 1 : workedDays;
  const rawBench = (i: number) => benchmarks[i] ?? null;
  const benchOf = (i: number) => {
    const v = rawBench(i);
    return v == null ? null : mode === 'day' ? v : Math.round(v * multiplier * 10) / 10;
  };
  const saveBenchmark = async (i: number) => {
    const typed = drafts[i];
    if (typed === undefined) return;
    const clearOne = () => setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => Number(k) !== i)));
    const value = typed.trim() === '' ? null : Number(typed);
    if (value != null && (!Number.isFinite(value) || value < 0)) return clearOne();
    if ((rawBench(i) ?? null) === value) return clearOne();
    const next = FUNNEL.map((_, k) => (k === i ? value : rawBench(k)));
    try {
      const saved = await api.put<(number | null)[]>('/personal-stats/benchmarks', { values: next });
      queryClient.setQueryData(['personal-stats', 'benchmarks'], saved);
    } catch (e) {
      alert(e instanceof ApiError ? e.message : '保存に失敗しました');
    }
  };

  /** i 項目目の指標の%(= 指標の数字 ÷ 一つ前の項目の指標の数字)。計算できなければ null */
  const benchPct = (i: number) => {
    const a = benchOf(i);
    const b = i > 0 ? benchOf(i - 1) : null;
    return i > 0 && a != null && b != null && b > 0 ? (a / b) * 100 : null;
  };
  /** 指標比 = 通過率 ÷ 指標の% */
  const ratioToBench = (i: number) => {
    const r = f.rates[i];
    const b = benchPct(i);
    return r == null || b == null || b <= 0 ? null : (r * 100) / b;
  };
  const ratioText = (i: number) => {
    const v = ratioToBench(i);
    return v == null ? '—' : `${Math.round(v)}%`;
  };
  const ratioColor = (i: number) => {
    const v = ratioToBench(i);
    return v == null ? undefined : v >= 100 ? 'var(--color-success)' : 'var(--color-danger)';
  };

  const benchInput = (i: number, width: number) =>
    canEditBenchmarks && mode === 'day' ? (
      <input
        type="number"
        step="1"
        min={0}
        value={drafts[i] ?? (rawBench(i) == null ? '' : String(rawBench(i)))}
        onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
        onBlur={() => saveBenchmark(i)}
        onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
        aria-label={`${FUNNEL[i].label}の指標の数字(管理者)`}
        style={{ width, height: 22, textAlign: 'center', fontSize: 12, fontWeight: 700, color: 'var(--color-accent)', padding: '0 2px' }}
      />
    ) : (
      <b style={{ color: 'var(--color-accent)' }}>{benchOf(i) == null ? '—' : benchOf(i)}</b>
    );
  const pctText = (i: number) => (benchPct(i) == null ? '—' : `${(benchPct(i) as number).toFixed(1)}%`);

  const toneOf = (i: number) => (i === 9 ? 'var(--color-primary)' : i === 10 ? 'var(--color-appo)' : 'var(--color-text)');
  const topOf = (i: number) => (i === 9 ? 'var(--color-primary)' : i === 10 ? 'var(--color-appo)' : 'var(--color-border-strong)');

  const controls = (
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
  );

  const frame: React.CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: isPhone ? '8px 10px' : '10px 12px', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' };
  const heading = (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8 }}>
      <b style={{ fontSize: 13 }}>通過率</b>
      {controls}
    </div>
  );
  const note = (
    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.6, textAlign: 'center' }}>
      {mode === 'day' ? '今日' : mode === 'week' ? '今週(日曜〜今日)' : '月初〜今日'}の通過数。率は一つ前の項目に対する通過率。指標は1日の目標件数(デイリーだけ手打ち。週間・累計は 1日の目標 × 稼働日数 で自動)で、指標の%は自動。指標比は 通過率 ÷ 指標の% です(100%以上で達成)。
    </div>
  );

  // ---- 携帯: 縦に流れる ----
  if (isPhone) {
    return (
      <div style={frame}>
        {heading}
        {note}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', width: '100%' }}>
          {FUNNEL.map((s, i) => {
            const c = i > 0 ? benchmarkColors(f.rates[i], benchPct(i)) : null;
            return (
              <div key={s.key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
                {i > 0 && c && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '3px 0', fontSize: 12, flexWrap: 'wrap' }}>
                    <span style={{ color: 'var(--color-text-faint)', fontSize: 16, lineHeight: 1 }}>↓</span>
                    <span style={{ color: 'var(--color-text-muted)' }}>{FUNNEL_RATE_LABELS[i - 1]}</span>
                    <b style={{ fontSize: 16, color: c.color, background: c.bg, borderRadius: 6, padding: '0 6px' }}>{fmtPct1(f.rates[i])}</b>
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>指標</span>
                    <b style={{ color: 'var(--color-accent)' }}>{pctText(i)}</b>
                    {ratioToBench(i) != null && <b style={{ fontSize: 11, color: ratioColor(i) }}>指標比 {ratioText(i)}</b>}
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 12,
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    borderLeft: `4px solid ${topOf(i)}`,
                    borderRadius: 'var(--radius-md)',
                    padding: '5px 10px',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: toneOf(i) }}>{s.label}</div>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{f.cum[i]}</div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    指標 {benchInput(i, 52)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---- PC: 項目ごとに1行の表(中央揃え) ----
  const border = '1px solid var(--color-border)';
  const th: React.CSSProperties = { fontSize: 11, fontWeight: 700, padding: '4px 10px', borderBottom: border, textAlign: 'center', whiteSpace: 'nowrap', background: 'var(--color-subtle)', color: 'var(--color-text-muted)' };
  const td: React.CSSProperties = { padding: '5px 10px', borderBottom: '1px solid var(--color-sunken)', textAlign: 'center', whiteSpace: 'nowrap', fontSize: 13 };
  return (
    <div style={frame}>
      {heading}
      {note}
      <div style={{ overflowX: 'auto', border, borderRadius: 'var(--radius-md)', maxWidth: '100%' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
          <thead>
            <tr>
              <th style={th}>項目</th>
              <th style={th}>通過数</th>
              <th style={th}>通過率(一つ前に対して)</th>
              <th style={{ ...th, color: 'var(--color-accent)' }}>指標(数字){canEditBenchmarks && mode === 'day' ? ' 管理者が入力' : mode === 'day' ? '' : ` ×稼働${workedDays}日`}</th>
              <th style={{ ...th, color: 'var(--color-accent)' }}>指標(%)</th>
              <th style={th}>指標比</th>
            </tr>
          </thead>
          <tbody>
            {FUNNEL.map((s, i) => {
              const c = i > 0 ? benchmarkColors(f.rates[i], benchPct(i)) : null;
              return (
                <tr key={s.key}>
                  <td style={{ ...td, fontWeight: 700, color: toneOf(i), borderLeft: `4px solid ${topOf(i)}` }}>{s.label}</td>
                  <td style={{ ...td, fontWeight: 700, fontSize: 15 }}>{f.cum[i]}</td>
                  <td style={{ ...td, fontWeight: 700, fontSize: 16, color: c?.color, background: c?.bg }}>{i === 0 ? '—' : fmtPct1(f.rates[i])}</td>
                  <td style={td}>{benchInput(i, 64)}</td>
                  <td style={{ ...td, fontWeight: 700, color: 'var(--color-accent)' }}>{i === 0 ? '' : pctText(i)}</td>
                  <td style={{ ...td, fontWeight: 700, color: ratioColor(i) }}>{i === 0 ? '' : ratioText(i)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
