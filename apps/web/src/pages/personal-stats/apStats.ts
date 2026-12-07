import { PersonalDailyKey } from '../../hooks/useApi';
import { rateOf } from './parts';

/**
 * アポインターのシートの累計計算(シート上部と部署サマリーで同じ計算を使う)。
 * - 稼働時間は月初に予定として全部入れるため、今日までの日だけ数える(要望)
 * - 予算は月初予算。着地見込みは今日までは実績、明日以降は手入力(landingOf)
 */

export const SEAT_HOURS = 176;
export const PLAN_METRICS = [
  { key: 'TOSS_UP', label: 'トス', budget: 'TOSS_UP_BUDGET', revised: 'TOSS_UP_REVISED' },
  { key: 'APPOINTMENT', label: 'アポ', budget: 'APPOINTMENT_BUDGET', revised: 'APPOINTMENT_REVISED' },
] as const;
export type PlanMetric = (typeof PLAN_METRICS)[number];

export interface DayGetter {
  value: (d: string, key: PersonalDailyKey) => number;
}

export const fmtMinutes = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
export const fmtSeats = (min: number, digits: number) => (min > 0 ? (min / 60 / SEAT_HOURS).toFixed(digits) : '');

export function todayKeyJst(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 今日までの日か(過去の月は全部、先の月は無し) */
export const isCounted = (d: string, today: string) => d <= today;

export const planOf = (g: DayGetter, d: string, m: PlanMetric) => g.value(d, m.budget);

/**
 * 1日の着地見込み(要望: 当日を含む過去日は実績と同じ、未来日は手打ちできる)。
 * 今日までは実績、明日以降は手入力の数字(どちらも無ければ0)
 */
export const landingOf = (g: DayGetter, d: string, m: PlanMetric, today: string) => g.value(d, d <= today ? m.key : m.revised);

export const LANDING_HELP = '着地見込み = 今日までは実績、明日以降は手入力の数字';

const sum = (ds: string[], f: (d: string) => number) => ds.reduce((a, d) => a + f(d), 0);

export function computeApSummary(days: string[], today: string, g: DayGetter) {
  const counted = days.filter((d) => isCounted(d, today));
  const remaining = days.filter((d) => d >= today);
  const hours = (d: string) => g.value(d, 'WORK_MINUTES');

  const workMin = sum(counted, hours);
  const workedDays = counted.filter((d) => hours(d) > 0).length;

  // 残日数: 今日以降の稼働予定日(稼働時間が入っている日)。稼働予定が無ければ予算の入っている日、それも無ければ月末までの日数
  const restDays = days.some((d) => hours(d) > 0)
    ? remaining.filter((d) => hours(d) > 0).length
    : days.some((d) => PLAN_METRICS.some((m) => planOf(g, d, m) > 0))
      ? remaining.filter((d) => PLAN_METRICS.some((m) => planOf(g, d, m) > 0)).length
      : remaining.length;

  const stats = PLAN_METRICS.map((m) => {
    const actual = sum(days, (d) => g.value(d, m.key));
    const plan = sum(days, (d) => planOf(g, d, m));
    const landing = sum(days, (d) => landingOf(g, d, m, today));
    const planToDate = sum(counted, (d) => planOf(g, d, m));
    const rest = Math.max(0, plan - actual);
    return {
      ...m,
      actual,
      plan,
      landing,
      planToDate,
      rest,
      perDay: restDays > 0 ? rest / restDays : null,
      avg: workedDays > 0 ? actual / workedDays : null,
      // 進捗: 今日までの予算(=今日時点で100%の数)に対する実績
      progress: rateOf(actual, planToDate || null),
    };
  });
  return { workMin, workedDays, restDays, stats };
}

// ---- 通過の流れ(コール数 → 有効数 → アプローチ → オーナー接触 → 主旨 → テスクロ → デモサイト → クロージング → 電気 → トスアップ → アポイント) ----
// 各項目は「その段階まで進んだ(通過した)数」。率は一つ前の項目に対する通過率。

/** 日々の入力欄(実績の入力の並び)。最後のトス・アポは実績列(PLAN_METRICS)で入力する */
export const ENTRY_ITEMS = [
  { key: 'CALLS', label: 'コール数', short: 'コール' },
  { key: 'VALID', label: '有効数', short: '有効' },
  { key: 'APPROACH_NG', label: 'アプローチ', short: 'アプ' },
  { key: 'CONTACT', label: 'オーナー接触数', short: '接触' },
  { key: 'SHUSHI_NG', label: '主旨', short: '主旨' },
  { key: 'TESCRO_NG', label: 'テスクロ', short: 'テス' },
  { key: 'DEMO_NG', label: 'デモサイト', short: 'デモ' },
  { key: 'CLOSING_NG', label: 'クロージング', short: 'CL' },
  { key: 'DENKI_NG', label: '電気', short: '電気' },
] as const;
export const FUNNEL = [
  ...ENTRY_ITEMS,
  { key: 'TOSS_UP', label: 'トスアップ', short: 'トス' },
  { key: 'APPOINTMENT', label: 'アポイント', short: 'アポ' },
] as const;
/** i 番目の率 = FUNNEL[i+1] ÷ FUNNEL[i] */
export const FUNNEL_RATE_LABELS = ['有効率', 'アプローチ通過率', 'オーナー接触率', '主旨通過率', 'テスクロ通過率', 'デモサイト通過率', 'クロージング通過率', '電気通過率', 'トスアップ率', 'アポイント率'];

/** 通過率の見方: デイリー(今日) / 週間(今週=日曜始まり、今日まで) / 累計(月初〜今日) */
export type PassMode = 'day' | 'week' | 'cum';

/** 割合(0〜1)。分母が0なら null */
export const ratioOf = (num: number, den: number) => (den > 0 ? num / den : null);

/** 率(%)が指標(%)に届いているか。どちらかが無ければ null */
export function reachedBenchmark(rate: number | null, benchmark: number | null | undefined): boolean | null {
  if (rate == null || benchmark == null) return null;
  return rate * 100 >= benchmark;
}

/** 通過数と通過率。デイリー=今日、週間=今週の日曜〜今日、累計=月初〜今日 */
export function computePass(days: string[], today: string, g: DayGetter, mode: PassMode) {
  const counted = days.filter((d) => isCounted(d, today));
  const ref = days.includes(today) ? today : days[days.length - 1];
  let target: string[] = counted;
  if (mode === 'day') target = ref ? [ref] : [];
  if (mode === 'week' && ref) {
    const dow = new Date(`${ref}T00:00:00Z`).getUTCDay();
    const start = new Date(new Date(`${ref}T00:00:00Z`).getTime() - dow * 86400000).toISOString().slice(0, 10);
    target = counted.filter((d) => d >= start && d <= ref);
  }
  const cum = FUNNEL.map((f) => sum(target, (d) => g.value(d, f.key)));
  const rates = cum.map((v, i) => (i === 0 ? null : ratioOf(v, cum[i - 1])));
  return { cum, rates, target };
}
