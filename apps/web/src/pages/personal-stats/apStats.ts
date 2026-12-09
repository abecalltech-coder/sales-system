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

// ---- 日々の入力と自動計算(要望: 個人別数値の項目の作り直し) ----
// 手打ちの項目と、それから自動で出す数・率。入力画面(EntryTable)と人別の比較表(StatsCompare)で同じ定義を使う。
// 同じ名前だった項目(コール数・有効数・アプローチNG・主旨NG・クロージングNG・電気NG・トスアップ・アポイント)は保存済みの数字をそのまま引き継ぐ。
// CONTACT(オーナー接触数)・TESCRO_NG・DEMO_NG は画面から外した(保存済みの数字は DB に残す)。

export type StatKey = PersonalDailyKey;
export type StatGetter = (key: StatKey) => number;

/** 手打ちの項目。pct=有効数に対する%を小さく出す */
export interface StatInput {
  key: StatKey;
  label: string;
  group: string;
  /** NG系(多い=悪い)かどうかは色には使わない(最高=青・最低=赤のみ) */
  pct?: boolean;
}
export const STAT_INPUTS: StatInput[] = [
  { key: 'CALLS', label: 'コール数', group: '架電' },
  { key: 'VALID', label: '有効数', group: '架電' },
  { key: 'ABSENT', label: '決裁者不在', group: '内訳', pct: true },
  { key: 'APPROACH_NG', label: 'アプローチNG', group: '内訳', pct: true },
  { key: 'SHUSHI_NG', label: '主旨NG', group: '内訳', pct: true },
  { key: 'CLOSING_NG', label: 'クロージングNG', group: '内訳', pct: true },
  { key: 'DENKI_NG', label: '電気NG', group: '内訳', pct: true },
  { key: 'SMS_NG', label: 'SMSNG', group: '内訳', pct: true },
  { key: 'TOSS_UP', label: 'トスアップ', group: '内訳', pct: true },
  { key: 'APPOINTMENT', label: 'アポイント', group: '内訳', pct: true },
  { key: 'MIKOMI_C', label: '見込みC', group: '内訳', pct: true },
  { key: 'MIKOMI_B', label: '見込みB', group: '内訳', pct: true },
  { key: 'MIKOMI_A', label: '見込みA', group: '内訳', pct: true },
  { key: 'AFTER_19', label: '19時以降対応案件', group: '内訳', pct: true },
  { key: 'WEEKEND_CALL', label: '土日架電希望案件', group: '内訳', pct: true },
  { key: 'EX_EXISTING', label: '対象外(既契約)', group: '内訳', pct: true },
  { key: 'EX_BUILDING', label: '対象外(建物管理)', group: '内訳', pct: true },
  { key: 'EX_HQ', label: '対象外(本社管理)', group: '内訳', pct: true },
  { key: 'EX_ALL_ELEC', label: '対象外(オール電化太陽光)', group: '内訳', pct: true },
  { key: 'EX_HIGH', label: '対象外(高圧)', group: '内訳', pct: true },
  { key: 'EX_OTHER', label: '対象外(その他)', group: '内訳', pct: true },
  { key: 'APO_BAN', label: 'アポ禁', group: '内訳', pct: true },
];
const INPUT_OF = Object.fromEntries(STAT_INPUTS.map((i) => [i.key, i])) as Record<string, StatInput>;

const pctOf = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const EX_KEYS: StatKey[] = ['EX_EXISTING', 'EX_BUILDING', 'EX_HQ', 'EX_ALL_ELEC', 'EX_HIGH', 'EX_OTHER'];
const sumKeys = (v: StatGetter, keys: StatKey[]) => keys.reduce((a, k) => a + v(k), 0);
const DECISION_KEYS: StatKey[] = ['SHUSHI_NG', 'CLOSING_NG', 'DENKI_NG', 'SMS_NG', 'TOSS_UP', 'APPOINTMENT', 'MIKOMI_A'];
const NG_KEYS: StatKey[] = ['ABSENT', 'APPROACH_NG', 'SHUSHI_NG', 'CLOSING_NG', 'DENKI_NG', 'SMS_NG', 'APO_BAN'];
const MIKOMI_KEYS: StatKey[] = ['MIKOMI_C', 'MIKOMI_B', 'MIKOMI_A'];

/** 表の列(入力画面の自動の行・比較表の列)。kind: input=手打ち / count=自動の件数 / rate=自動の率(%) */
export interface StatCol {
  id: string;
  label: string;
  group: string;
  kind: 'input' | 'count' | 'rate';
  /** 手打ちの項目: 有効数に対する%を出す */
  pct?: boolean;
  /** 「?」で見せる式 */
  formula?: string;
  key?: StatKey;
  /** 値(率は 0〜100 の%、分母が0なら null) */
  get: (v: StatGetter) => number | null;
}
const input = (key: StatKey): StatCol => {
  const i = INPUT_OF[key];
  return { id: key, label: i.label, group: i.group, kind: 'input', pct: i.pct, key, formula: i.pct ? '手打ち(%は 有効数に対する割合)' : '手打ち', get: (v) => v(key) };
};
const decisionGet = (v: StatGetter) => sumKeys(v, DECISION_KEYS);
const ngGet = (v: StatGetter) => sumKeys(v, NG_KEYS);
const mikomiGet = (v: StatGetter) => sumKeys(v, MIKOMI_KEYS);
const exGet = (v: StatGetter) => sumKeys(v, EX_KEYS);
export const STAT_COLS: StatCol[] = [
  input('CALLS'),
  input('VALID'),
  { id: 'validRate', label: '有効率', group: '架電', kind: 'rate', formula: '有効数 ÷ コール数', get: (v) => pctOf(v('VALID'), v('CALLS')) },
  { id: 'decision', label: '決裁者有効数', group: '決裁者', kind: 'count', formula: '主旨NG + クロージングNG + 電気NG + SMSNG + トスアップ + アポイント + 見込みA', get: decisionGet },
  { id: 'decisionRate', label: '決裁者有効率', group: '決裁者', kind: 'rate', formula: '決裁者有効数 ÷ 有効数', get: (v) => pctOf(decisionGet(v), v('VALID')) },
  { id: 'ng', label: 'NG数', group: 'NG', kind: 'count', formula: '決裁者不在 + アプローチNG + 主旨NG + クロージングNG + 電気NG + SMSNG + アポ禁', get: ngGet },
  { id: 'ngRate', label: 'NG率', group: 'NG', kind: 'rate', formula: 'NG数 ÷ 有効数', get: (v) => pctOf(ngGet(v), v('VALID')) },
  { id: 'mikomi', label: '見込み数', group: '見込み', kind: 'count', formula: '見込みC + 見込みB + 見込みA', get: mikomiGet },
  { id: 'mikomiRate', label: '見込み率', group: '見込み', kind: 'rate', formula: '見込み数 ÷ 有効数', get: (v) => pctOf(mikomiGet(v), v('VALID')) },
  { id: 'ex', label: '対象外数', group: '対象外', kind: 'count', formula: '対象外6種(既契約・建物管理・本社管理・オール電化太陽光・高圧・その他)の合計', get: exGet },
  { id: 'exRate', label: '対象外率', group: '対象外', kind: 'rate', formula: '対象外数 ÷ 有効数', get: (v) => pctOf(exGet(v), v('VALID')) },
  ...STAT_INPUTS.slice(2).map((i) => input(i.key)),
];
/** 入力画面の行の並び(グループの見出し付き)。自動の行は式を「?」で見せる */
export const ENTRY_LAYOUT: ({ section: string } | { col: StatCol })[] = [
  { section: '架電' },
  { col: STAT_COLS[0] },
  { col: STAT_COLS[1] },
  { col: STAT_COLS[2] },
  { section: '決裁者' },
  { col: STAT_COLS[3] },
  { col: STAT_COLS[4] },
  { section: 'NG' },
  { col: STAT_COLS[5] },
  { col: STAT_COLS[6] },
  { section: '見込み' },
  { col: STAT_COLS[7] },
  { col: STAT_COLS[8] },
  { section: '対象外' },
  { col: STAT_COLS[9] },
  { col: STAT_COLS[10] },
  { section: '内訳(手打ち)' },
  ...STAT_COLS.slice(11).map((col) => ({ col })),
];

/** 率の表示: 12.3% */
export const fmtStat = (v: number | null, col: StatCol) => (v == null ? '-' : col.kind === 'rate' ? `${(Math.round(v * 10) / 10).toFixed(1)}%` : String(Math.round(v)));
export const fmtPctSmall = (v: number | null) => (v == null ? '-' : `${(Math.round(v * 10) / 10).toFixed(1)}%`);

/** 通過率の見方: デイリー(今日) / 週間(今週=日曜始まり、今日まで) / 累計(月初〜今日) */
export type PassMode = 'day' | 'week' | 'cum';

/** デイリー=今日、週間=今週の日曜〜今日、累計=月初〜今日 の日付 */
export function targetDays(days: string[], today: string, mode: PassMode): string[] {
  const counted = days.filter((d) => isCounted(d, today));
  const ref = days.includes(today) ? today : days[days.length - 1];
  if (mode === 'day') return ref ? [ref] : [];
  if (mode === 'week' && ref) {
    const dow = new Date(`${ref}T00:00:00Z`).getUTCDay();
    const start = new Date(new Date(`${ref}T00:00:00Z`).getTime() - dow * 86400000).toISOString().slice(0, 10);
    return counted.filter((d) => d >= start && d <= ref);
  }
  return counted;
}
