import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SegButtons, benchmarkColors, fmtPct1 } from './parts';
import { DayGetter, FUNNEL, FUNNEL_RATE_LABELS, PassMode, computePass } from './apStats';
import { api, ApiError } from '../../lib/api';
import { useIsPhone } from '../../lib/useIsPhone';

/**
 * 通過率の表(要望): コール数 → 有効数 → 接触 → アプローチ → 主旨 → テスクロ → デモサイト → クロージング → 電気 → トスアップ → アポイント。
 * 各項目は「通過した数」で、率は一つ前に対する通過率(自動)。デイリー/週間/累計で切り替える。指標は管理者が入力する全員共通の値。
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
  const benchOf = (i: number) => benchmarks[i] ?? null;
  const saveBenchmark = async (i: number) => {
    const typed = drafts[i];
    if (typed === undefined) return;
    const value = typed.trim() === '' ? null : Number(typed);
    if (value != null && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setDrafts((d) => {
        const { [i]: _, ...rest } = d;
        return rest;
      });
      return;
    }
    if ((benchOf(i) ?? null) === value) return setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => Number(k) !== i)));
    const next = FUNNEL_RATE_LABELS.map((_, k) => (k === i ? value : benchOf(k)));
    try {
      const saved = await api.put<(number | null)[]>('/personal-stats/benchmarks', { values: next });
      queryClient.setQueryData(['personal-stats', 'benchmarks'], saved);
    } catch (e) {
      alert(e instanceof ApiError ? e.message : '保存に失敗しました');
    }
  };

  const benchInput = (i: number, width: number) =>
    canEditBenchmarks ? (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
        <input
          type="number"
          step="0.1"
          min={0}
          max={100}
          value={drafts[i] ?? (benchOf(i) == null ? '' : String(benchOf(i)))}
          onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
          onBlur={() => saveBenchmark(i)}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          aria-label={`${FUNNEL_RATE_LABELS[i]}の指標(管理者)`}
          style={{ width, height: 22, textAlign: 'center', fontSize: 12, fontWeight: 700, color: 'var(--color-accent)', padding: '0 2px' }}
        />
        <b style={{ color: 'var(--color-accent)', fontSize: 12 }}>%</b>
      </span>
    ) : (
      <b style={{ color: 'var(--color-accent)' }}>{benchOf(i) == null ? '—' : `${benchOf(i)}%`}</b>
    );

  const toneOf = (i: number) => (i === 9 ? 'var(--color-primary)' : i === 10 ? 'var(--color-appo)' : 'var(--color-text)');
  const topOf = (i: number) => (i === 9 ? 'var(--color-primary)' : i === 10 ? 'var(--color-appo)' : 'var(--color-border-strong)');
  const diffOf = (i: number) => {
    const b = i > 0 ? benchOf(i - 1) : null;
    const r = i > 0 ? f.rates[i] : null;
    return r == null || b == null ? null : r * 100 - b;
  };
  const diffText = (i: number) => {
    const d = diffOf(i);
    return d == null ? '' : `${d >= 0 ? '+' : ''}${d.toFixed(1)}pt`;
  };
  const diffColor = (i: number) => (diffOf(i) == null ? undefined : (diffOf(i) as number) >= 0 ? 'var(--color-success)' : 'var(--color-danger)');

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

  const frame: React.CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: isPhone ? '8px 10px' : '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 };
  const heading = (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
      <b style={{ fontSize: 13 }}>通過率</b>
      {controls}
    </div>
  );
  const note = (
    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.6 }}>
      {mode === 'day' ? '今日' : mode === 'week' ? '今週(日曜〜今日)' : '月初〜今日'}の通過数。率は一つ前の項目に対する通過率です。
    </div>
  );

  // ---- 携帯: 縦に流れる ----
  if (isPhone) {
    return (
      <div style={frame}>
        {heading}
        {note}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
          {FUNNEL.map((s, i) => {
            const c = i > 0 ? benchmarkColors(f.rates[i], benchOf(i - 1)) : null;
            return (
              <div key={s.key} style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
                {i > 0 && c && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '3px 0', fontSize: 12, flexWrap: 'wrap' }}>
                    <span style={{ color: 'var(--color-text-faint)', fontSize: 16, lineHeight: 1 }}>↓</span>
                    <span style={{ color: 'var(--color-text-muted)' }}>{FUNNEL_RATE_LABELS[i - 1]}</span>
                    <b style={{ fontSize: 16, color: c.color, background: c.bg, borderRadius: 6, padding: '0 6px' }}>{fmtPct1(f.rates[i])}</b>
                    <span style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>指標</span>
                    {benchInput(i - 1, 52)}
                    {diffOf(i) != null && <b style={{ fontSize: 11, color: diffColor(i) }}>{diffText(i)}</b>}
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    borderLeft: `4px solid ${topOf(i)}`,
                    borderRadius: 'var(--radius-md)',
                    padding: '5px 10px',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: toneOf(i) }}>{s.label}</div>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{f.cum[i]}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---- PC: 項目ごとに1行の表 ----
  const border = '1px solid var(--color-border)';
  const th: React.CSSProperties = { fontSize: 11, fontWeight: 700, padding: '4px 8px', borderBottom: border, textAlign: 'right', whiteSpace: 'nowrap', background: 'var(--color-subtle)', color: 'var(--color-text-muted)' };
  const td: React.CSSProperties = { padding: '5px 8px', borderBottom: '1px solid var(--color-sunken)', textAlign: 'right', whiteSpace: 'nowrap', fontSize: 13 };
  return (
    <div style={frame}>
      {heading}
      {note}
      <div style={{ overflowX: 'auto', border, borderRadius: 'var(--radius-md)' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left' }}>項目</th>
              <th style={th}>通過数</th>
              <th style={th}>通過率(一つ前に対して)</th>
              <th style={{ ...th, color: 'var(--color-accent)' }}>指標{canEditBenchmarks ? '(管理者が入力)' : ''}</th>
              <th style={th}>指標との差</th>
            </tr>
          </thead>
          <tbody>
            {FUNNEL.map((s, i) => {
              const c = i > 0 ? benchmarkColors(f.rates[i], benchOf(i - 1)) : null;
              return (
                <tr key={s.key}>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 700, color: toneOf(i), borderLeft: `4px solid ${topOf(i)}` }}>{s.label}</td>
                  <td style={{ ...td, fontWeight: 700, fontSize: 15 }}>{f.cum[i]}</td>
                  <td style={{ ...td, fontWeight: 700, fontSize: 16, color: c?.color, background: c?.bg }}>{i === 0 ? '—' : fmtPct1(f.rates[i])}</td>
                  <td style={{ ...td, textAlign: 'center' }}>{i > 0 ? benchInput(i - 1, 64) : ''}</td>
                  <td style={{ ...td, fontWeight: 700, color: diffColor(i) }}>{diffText(i)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
