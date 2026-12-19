import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Put,
  Query,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateIf } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';
import { periodMonthDays, periodMonthRange } from '../common/utils/period.util';

/**
 * 個人別数値(要望: シフトに代わり、人員ごとのシートで日別の実績を入力・集計する。スプレッドシートの週次表の再現)。
 * - 日別の値は手入力したものだけ PersonalDailyStat に持つ。入力が無い日はシステム上の実績(トス・アポ・商談)から自動で出す
 * - 週目標(ストーリー)・あるべき姿(月間目標)はユーザー×月で PersonalStatTarget に持つ
 * - すべての入力は誰でもできる(要望)
 * - 月初予算は月末まで入力できる。実績は今日まで。着地見込みは今日までは実績と同じ、明日以降は手入力(要望)
 */

export const METRICS = [
  { key: 'TOSS_UP', label: 'トスアップ数' },
  { key: 'APPOINTMENT', label: 'アポイント数' },
  { key: 'MEETING', label: '商談実施数' },
  { key: 'JUSETSU_OK', label: '重説OK数' },
  { key: 'ET', label: 'ET数' },
] as const;
const METRIC_KEYS = METRICS.map((m) => m.key) as string[];
/**
 * アポインターのシートだけで使う日別の値(要望): トス・アポの月初予算/修正予算、稼働時間(分。1〜8hを15分刻み)。
 * 実績と同じ PersonalDailyStat に入れる。
 */
const PLAN_KEYS = ['TOSS_UP_BUDGET', 'TOSS_UP_REVISED', 'APPOINTMENT_BUDGET', 'APPOINTMENT_REVISED', 'WORK_MINUTES'];
/**
 * アポインターの流れの入力(要望): コール数・有効数・オーナー接触数・主旨NG・クロージングNG(すべて「その段階まで進んだ数」)。
 * トスアップ・アポイントは既存の実績(TOSS_UP / APPOINTMENT)を使う。実績と同じく今日までだけ入力できる。
 */
// アプローチNG・テスクロNG・デモサイトNG・電気NG は日々の入力だけ(流れの率には使わない)
// 新しい入力項目(要望): 決裁者不在・SMSNG・見込みC/B/A・19時以降/土日架電希望・対象外6種・アポ禁。CONTACT・TESCRO_NG・DEMO_NG は画面から外したが、保存済みの数字は残す
export const FUNNEL_KEYS = [
  'CALLS', 'VALID', 'CONTACT', 'SHUSHI_NG', 'CLOSING_NG', 'APPROACH_NG', 'TESCRO_NG', 'DEMO_NG', 'DENKI_NG',
  'ABSENT', 'SMS_NG', 'MIKOMI_C', 'MIKOMI_B', 'MIKOMI_A', 'AFTER_19', 'WEEKEND_CALL',
  'EX_EXISTING', 'EX_BUILDING', 'EX_HQ', 'EX_ALL_ELEC', 'EX_HIGH', 'EX_OTHER', 'APO_BAN',
];
const ACTUAL_KEYS = [...METRIC_KEYS, ...FUNNEL_KEYS];
const DAILY_KEYS = [...METRIC_KEYS, ...FUNNEL_KEYS, ...PLAN_KEYS];
/** 率の指標(管理者が入力。全員共通): 有効率・オーナー接触率・主旨NG率・クロージングNG率・トスアップ率・アポイント率 */
// 通過率の指標: 11項目それぞれの1日の目標件数(%は画面で 数字÷一つ前の数字 を自動計算)
export const BENCHMARK_SETTING_KEY = 'personalStatsBenchmarks3';
const BENCHMARK_COUNT = 11;
const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'];
const todayJst = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
/** 着地見込みを手入力できる日か(明日以降) */
export const isLandingEditable = (date: string, today: string) => date > today;
/** 実績を入力できる日か(今日まで) */
export const isActualEditable = (date: string, today: string) => date <= today;
/** 画面へ返す日別の値: 未来日の実績は出さない(要望: 残っていても週計・月合計・カードに数えない) */
const isVisibleStat = (r: { date: string; metricKey: string }, today: string) => !ACTUAL_KEYS.includes(r.metricKey) || isActualEditable(r.date, today);
/** 人員シートのタブに並べる役職(要望: AP と APリーダーだけ。CL は不要) */
const SALES_ROLES = ['AP', 'AP_LEADER'];
/** アポインター(トス・アポを予算管理する人)の役職 */
const APPOINTER_ROLES = SALES_ROLES;
/** 名前の横に出す役職名(APリーダーを優先) */
const roleLabelOf = (roles: { role: { code: string; name: string } }[]) =>
  (roles.find((r) => r.role.code === 'AP_LEADER') ?? roles.find((r) => r.role.code === 'AP'))?.role.name ?? '';

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 名前の照合用: 全角/半角・空白の違いを吸収する(サマリーと同じ) */
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').replace(/\s+/g, '').trim();
const matches = (opt: { internalCode: string; displayName: string } | undefined, codes: string[], names: string[]) =>
  !!opt && (codes.includes(opt.internalCode) || names.includes(opt.displayName.trim()));
const jstDateKey = (d: Date) => new Date(d.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);

/** "2026/12/3" "12/3" "12月3日" → "2026-12-03"。年が無ければシートの月の年(ET実績の日付の文字用) */
function parseSheetDay(v: unknown, month: string): string | null {
  const t = (typeof v === 'string' ? v : '').normalize('NFKC');
  if (!t) return null;
  const full = t.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  const short = t.match(/(\d{1,2})\D+(\d{1,2})/);
  const [y, m, d] = full ? [full[1], full[2], full[3]] : short ? [month.slice(0, 4), short[1], short[2]] : [null, null, null];
  if (!y || Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 部署の文字の照合: 全角半角・空白・大文字小文字を無視して同じ、または 会社(CH/CT)と 東/西 が同じ(ET実績集計と同じ見分け方) */
function sameDepartmentName(label: string | null | undefined, name: string): boolean {
  const a = norm(label).toUpperCase();
  const b = norm(name).toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const co = (x: string) => x.match(/^(CH|CT)/)?.[1];
  const side = (x: string) => (x.includes('東') ? '東' : x.includes('西') ? '西' : '');
  return !!co(a) && co(a) === co(b) && side(a) === side(b);
}

class GetSheetQuery {
  @IsString() userId!: string;
  @Matches(PERIOD_RE) month!: string;
}

class GetDepartmentQuery {
  @IsString() departmentId!: string;
  @Matches(PERIOD_RE) month!: string;
}

class SaveDailyDto {
  @IsString() userId!: string;
  @Matches(DATE_RE) date!: string;
  @IsIn(DAILY_KEYS) metricKey!: string;
  /** null で手入力を消す(システム実績の自動値に戻る) */
  @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(100000) value!: number | null;
  /** 読んだときの version。まだ行が無ければ null */
  @ValidateIf((_o, v) => v !== null) @IsInt() version!: number | null;
}

class SaveBenchmarksDto {
  /** 6つの率の指標(%)。空は null */
  @IsArray() @ArrayMinSize(BENCHMARK_COUNT) @ArrayMaxSize(BENCHMARK_COUNT) @ValidateIf((_o, v) => Array.isArray(v)) values!: (number | null)[];
}

class SaveTargetDto {
  @IsString() userId!: string;
  @Matches(PERIOD_RE) month!: string;
  @IsIn(METRIC_KEYS) metricKey!: string;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(100000) weeklyStory?: number | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(100000) monthlyGoal?: number | null;
  @ValidateIf((_o, v) => v !== null) @IsInt() version!: number | null;
}

/** 部署ストーリーの行(要望: トスアップ・アポイント・商談実施・成約法人・重説OK・ET) */
export const STORY_METRICS = ['TOSS_UP', 'APPOINTMENT', 'MEETING', 'CONTRACT_CORP', 'JUSETSU_OK', 'ET', 'MATCHING'];
const STORY_DATE = '\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])';
const STORY_CELL_RE = new RegExp(
  `^((d:${STORY_DATE}|w:[0-5]|m):(${STORY_METRICS.join('|')})` +
    // サマリーの部署ストーリー(日曜始まりの表): sd=日別の数字(今日より先は予定)、sg=灰色の日(1=灰色/0=稼働日)、st=月のあるべき姿の目標
    `|sd:${STORY_DATE}:(${STORY_METRICS.join('|')})|sg:${STORY_DATE}|st:(${STORY_METRICS.join('|')})|eb|mb|ob)$`, // eb=ETの予算/mb=MCの予算/ob=重説OKの予算(トップ画面。部署・月ごとの手打ち)
);

class GetStoryQuery {
  @IsString() departmentId!: string;
  @Matches(PERIOD_RE) month!: string;
}

class SaveStoryDto {
  @IsString() departmentId!: string;
  @Matches(PERIOD_RE) month!: string;
  @Matches(STORY_CELL_RE) cell!: string;
  @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(1000000) value!: number | null;
  @ValidateIf((_o, v) => v !== null) @IsInt() version!: number | null;
}

type AutoTarget = { id: string; name: string; roles: { role: { code: string } }[] };
type AutoSource = Awaited<ReturnType<PersonalStatsService['loadAutoSource']>>;

const CONFLICT_MESSAGE = '他のユーザーが先に更新しました。最新の値を表示します';

@Injectable()
export class PersonalStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /** 人員シートのタブ: 有効なユーザーのうち営業系の役職の人(要望: 誰でも全員のシートを見て変更できる) */
  /** 率の指標(全員共通)。未設定は null */
  async benchmarks(): Promise<(number | null)[]> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: BENCHMARK_SETTING_KEY } });
    if (!row) return Array.from({ length: BENCHMARK_COUNT }, () => null);
    const v = row.value;
    return Array.from({ length: BENCHMARK_COUNT }, (_, i) => (Array.isArray(v) && typeof v[i] === 'number' ? (v[i] as number) : null));
  }

  /** 指標は管理者だけが入力できる(要望: 管理者が手打ちして全員の指標欄に反映) */
  async saveBenchmarks(user: AuthenticatedUser, dto: SaveBenchmarksDto) {
    if (!user.roles.some((r) => ADMIN_ROLES.includes(r))) throw new ForbiddenException('指標は管理者だけが入力できます');
    const values = dto.values.map((v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.min(1000000, Math.max(0, Math.round(Number(v) * 10) / 10))));
    await this.prisma.systemSetting.upsert({
      where: { key: BENCHMARK_SETTING_KEY },
      update: { value: values as never },
      create: { key: BENCHMARK_SETTING_KEY, value: values as never },
    });
    return values;
  }

  async users() {
    const where: Prisma.UserWhereInput = {
      status: 'ACTIVE',
      deletedAt: null,
      roles: { some: { role: { code: { in: SALES_ROLES } } } },
    };
    // 部署ごとに切り替えて見るため、部署(組織管理の並び順)も返す
    const users = await this.prisma.user.findMany({
      where,
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        department: { select: { id: true, name: true, order: true } },
        roles: { select: { role: { select: { code: true, name: true } } } },
      },
    });
    return users
      .sort((a, b) => (a.department?.order ?? Number.MAX_SAFE_INTEGER) - (b.department?.order ?? Number.MAX_SAFE_INTEGER))
      .map((u) => ({
        id: u.id,
        name: u.name,
        departmentId: u.department?.id ?? null,
        departmentName: u.department?.name ?? null,
        isAppointer: u.roles.some((r) => APPOINTER_ROLES.includes(r.role.code)),
        roleLabel: roleLabelOf(u.roles),
      }));
  }

  /**
   * 部署サマリー(要望): 部署のアポインター全員分の日別の値をまとめて返す。集計は画面側(シートの累計と同じ計算)。
   * departmentId='none' は部署なしの人
   */
  async department(departmentId: string, month: string) {
    const members = (await this.users()).filter((u) => (u.departmentId ?? 'none') === departmentId);
    const days = periodMonthDays(month);
    const ids = members.map((m) => m.id);
    const today = todayJst();
    const [rows, roles, src] = await Promise.all([
      this.prisma.personalDailyStat.findMany({ where: { userId: { in: ids }, date: { gte: days[0], lte: days[days.length - 1] } } }),
      this.prisma.userRole.findMany({ where: { userId: { in: ids } }, select: { userId: true, role: { select: { code: true } } } }),
      this.loadAutoSource(month),
    ]);
    return {
      month,
      days,
      members: members.map((m) => {
        const values: Record<string, Record<string, { value: number; version: number }>> = {};
        for (const r of rows) if (r.userId === m.id && isVisibleStat(r, today)) (values[r.date] ??= {})[r.metricKey] = { value: r.value, version: r.version };
        const target = { id: m.id, name: m.name, roles: roles.filter((r) => r.userId === m.id).map((r) => ({ role: r.role })) };
        return { user: { id: m.id, name: m.name }, roleLabel: m.roleLabel, values, auto: this.computeAuto(target, src) };
      }),
    };
  }

  /** 対象ユーザーを取る(要望: すべての入力は誰でもできるので、見る人では絞らない) */
  private async targetUser(userId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, name: true, teamId: true, departmentId: true, roles: { select: { role: { select: { code: true, name: true } } } } },
    });
    if (!target) throw new NotFoundException('ユーザーが見つかりません');
    return target;
  }

  async sheet(userId: string, month: string) {
    const target = await this.targetUser(userId);
    const days = periodMonthDays(month);
    const [rows, targets, auto] = await Promise.all([
      this.prisma.personalDailyStat.findMany({ where: { userId, date: { gte: days[0], lte: days[days.length - 1] } } }),
      this.prisma.personalStatTarget.findMany({ where: { userId, month } }),
      this.autoValues(target, month),
    ]);

    const values: Record<string, Record<string, { value: number; version: number }>> = {};
    const today = todayJst();
    for (const r of rows) if (isVisibleStat(r, today)) (values[r.date] ??= {})[r.metricKey] = { value: r.value, version: r.version };

    return {
      user: { id: target.id, name: target.name },
      month,
      days,
      metrics: METRICS,
      isAppointer: target.roles.some((r) => APPOINTER_ROLES.includes(r.role.code)),
      roleLabel: roleLabelOf(target.roles),
      values,
      auto,
      targets: Object.fromEntries(
        targets.map((t) => [t.metricKey, { weeklyStory: t.weeklyStory, monthlyGoal: t.monthlyGoal, version: t.version }]),
      ),
    };
  }

  /**
   * システム上の実績から日別の値を出す(手入力が無い日の初期値。サマリーと同じ照合の仕方)。未来日は出さない(実績は今日まで)。
   * - トスアップ数: トス実績の「AP」が本人(またはトス担当者)のトス件数(トス日)
   * - アポイント数: そのうち進捗が「前確OK」のもの(トス日)+アポ登録で作った本人のアポ詳細(作成日)
   * - 商談実施数・重説OK数・ET数: アポ詳細の「AP」が本人(役職がCLの人は「CL」が本人)のもの
   *   (商談日・重説OK日・ET日)
   */
  private async autoValues(target: AutoTarget, month: string) {
    return this.computeAuto(target, await this.loadAutoSource(month));
  }

  /** 月のトス・アポをまとめて読む(部署サマリーでは全員分を1回で済ませる) */
  private async loadAutoSource(month: string) {
    const { start, end } = periodMonthRange(month);
    const inRange = { gte: start, lt: end };
    const [statuses, tosses, appointments] = await Promise.all([
      this.prisma.statusMaster.findMany({ select: { id: true, internalCode: true, displayName: true } }),
      this.prisma.tossCase.findMany({
        where: { deletedAt: null, receivedAt: inRange },
        select: { receivedAt: true, apStaffName: true, tossUserId: true, progressStatusId: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          deletedAt: null,
          OR: [
            { meetingStartAt: inRange },
            { importantMattersOkAt: inRange },
            { electronicContractAt: inRange },
            { createdAt: inRange, idempotencyKey: { startsWith: 'apo-form:' } },
          ],
        },
        select: {
          idempotencyKey: true,
          createdAt: true,
          apStaffName: true,
          closerStatusId: true,
          meetingStatusId: true,
          meetingStartAt: true,
          importantMattersOkAt: true,
          electronicContractAt: true,
        },
      }),
    ]);
    return { start, end, statuses, tosses, appointments };
  }

  private computeAuto(target: AutoTarget, src: AutoSource): Record<string, Record<string, number>> {
    const { start, end, statuses, tosses, appointments } = src;
    const name = norm(target.name);
    const isCl = target.roles.some((r) => r.role.code === 'CL');
    const statusById = new Map(statuses.map((s) => [s.id, s]));
    const st = (id: string | null) => (id ? statusById.get(id) : undefined);
    const isPreOk = (id: string | null) => matches(st(id), ['PROGRESS_PRE_CONFIRM_OK'], ['前確OK']);
    const isMeetingDone = (id: string | null) =>
      matches(
        st(id),
        ['APO_MEETING_DONE', 'APO_RESCHEDULE', 'APO_REVISIT', 'APO_CONTRACTED', 'APO_ON_HOLD', 'APO_LOST'],
        ['商談完了', '再商談', '再訪問', '成約', '保留', '失注'],
      );

    const out: Record<string, Record<string, number>> = {};
    const today = todayJst();
    const add = (d: Date | null, key: string) => {
      if (!d || d < start || d >= end || jstDateKey(d) > today) return;
      const day = (out[jstDateKey(d)] ??= {});
      day[key] = (day[key] ?? 0) + 1;
    };

    if (name) {
      for (const t of tosses) {
        if (t.tossUserId !== target.id && norm(t.apStaffName) !== name) continue;
        add(t.receivedAt, 'TOSS_UP');
        if (isPreOk(t.progressStatusId)) add(t.receivedAt, 'APPOINTMENT');
      }
      for (const a of appointments) {
        const mine = isCl ? norm(st(a.closerStatusId)?.displayName) === name : norm(a.apStaffName) === name;
        if (!mine) continue;
        if (a.idempotencyKey?.startsWith('apo-form:') && norm(a.apStaffName) === name) add(a.createdAt, 'APPOINTMENT');
        if (isMeetingDone(a.meetingStatusId)) add(a.meetingStartAt, 'MEETING');
        add(a.importantMattersOkAt, 'JUSETSU_OK');
        add(a.electronicContractAt, 'ET');
      }
    }
    return out;
  }

  async story(departmentId: string, month: string) {
    const rows = await this.prisma.departmentStoryValue.findMany({ where: { departmentId, month } });
    const values: Record<string, { value: number; version: number }> = {};
    for (const r of rows) values[r.cell] = { value: r.value, version: r.version };
    return { month, days: periodMonthDays(month), values, auto: await this.storyAuto(departmentId, month) };
  }

  /**
   * ストーリーの自動の数字(要望: トス・アポ・重説OK・ET はできるだけ自動で拾う。手打ちがあれば画面側で手打ちを優先)。
   * セル名は手打ちと同じ `sd:日付:項目`。部署は部署名で照合(トス実績・アポ実績・ET実績の「部署」の文字)。
   * - トスアップ・アポイント: 個人別数値の入力(部署のAP・APリーダーの日別の値の合計。手打ちがあれば手打ち、無ければシステム上の実績)(要望)
   * - 重説OK / ET: ET実績の「重説OK日」「ET日」がその日の件数(地点番号ごとに1件、地点番号が無い行は行ごとに1件)
   */
  private async storyAuto(departmentId: string, month: string): Promise<Record<string, number>> {
    const dept = await this.prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } });
    if (!dept) return {};
    const same = (label: string | null | undefined) => sameDepartmentName(label, dept.name);
    const [dep, etRows] = await Promise.all([
      this.department(departmentId, month),
      this.prisma.etEntry.findMany({ where: { periodMonth: month, deletedAt: null }, select: { id: true, values: true } }),
    ]);
    const out: Record<string, number> = {};
    const bump = (day: string, key: string) => {
      const cell = `sd:${day}:${key}`;
      out[cell] = (out[cell] ?? 0) + 1;
    };
    for (const m of dep.members) {
      for (const d of dep.days) {
        for (const key of ['TOSS_UP', 'APPOINTMENT'] as const) {
          const n = m.values[d]?.[key]?.value ?? (m.auto as Record<string, Record<string, number>>)[d]?.[key] ?? 0;
          if (n > 0) out[`sd:${d}:${key}`] = (out[`sd:${d}:${key}`] ?? 0) + n;
        }
      }
    }
    const seen = new Set<string>();
    for (const r of etRows) {
      const v = (r.values ?? {}) as Record<string, unknown>;
      if (!same(typeof v['部署'] === 'string' ? v['部署'] : null)) continue;
      const point = norm(typeof v['地点番号'] === 'string' ? v['地点番号'] : '');
      for (const [col, key] of [['重説OK日', 'JUSETSU_OK'], ['ET日', 'ET']] as const) {
        const day = parseSheetDay(v[col], month);
        if (!day || !day.startsWith(month)) continue;
        const uniq = `${key}|${day}|${point || r.id}`;
        if (seen.has(uniq)) continue;
        seen.add(uniq);
        bump(day, key);
      }
    }
    return out;
  }

  /** 部署ストーリーのセルの保存(日別と同じく version で重なりを検出) */
  async saveStory(viewer: AuthenticatedUser, dto: SaveStoryDto) {
    if (dto.cell.startsWith('d:') && !dto.cell.startsWith(`d:${dto.month}-`)) throw new BadRequestException('対象月の日付ではありません');
    // サマリーの部署ストーリーは今日より先の日にも予定を入れられる(今日までの制限なし)
    if ((dto.cell.startsWith('sd:') || dto.cell.startsWith('sg:')) && !dto.cell.startsWith(`${dto.cell.slice(0, 3)}${dto.month}-`)) throw new BadRequestException('対象月の日付ではありません');
    // 日別のセルは実績なので今日までだけ(要望)。消すのはいつでもできる
    if (dto.cell.startsWith('d:') && dto.value != null && !isActualEditable(dto.cell.slice(2, 12), todayJst())) {
      throw new BadRequestException('実績は今日までの日にだけ入力できます');
    }
    const key = { departmentId: dto.departmentId, month: dto.month, cell: dto.cell };
    let row: { value: number; version: number } | null = null;
    if (dto.version == null) {
      if (dto.value != null) {
        try {
          row = await this.prisma.departmentStoryValue.create({ data: { ...key, value: dto.value, updatedBy: viewer.id } });
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(CONFLICT_MESSAGE);
          throw e;
        }
      }
    } else if (dto.value == null) {
      const r = await this.prisma.departmentStoryValue.deleteMany({ where: { ...key, version: dto.version } });
      if (r.count === 0) throw new ConflictException(CONFLICT_MESSAGE);
    } else {
      const r = await this.prisma.departmentStoryValue.updateMany({
        where: { ...key, version: dto.version },
        data: { value: dto.value, updatedBy: viewer.id, version: { increment: 1 } },
      });
      if (r.count === 0) throw new ConflictException(CONFLICT_MESSAGE);
      row = await this.prisma.departmentStoryValue.findUnique({ where: { departmentId_month_cell: key } });
    }
    this.realtime.emitToAll('personal-stats.updated', { departmentId: dto.departmentId });
    return row ? { value: row.value, version: row.version } : null;
  }

  /** 日別セルの保存。version で読んだ後の更新を検出し、重なったら 409 にして画面に最新を読み直させる */
  async saveDaily(viewer: AuthenticatedUser, dto: SaveDailyDto) {
    await this.targetUser(dto.userId);
    // 実績の入力は今日までだけ(要望)。消すのはいつでもできる
    if (ACTUAL_KEYS.includes(dto.metricKey) && dto.value != null && !isActualEditable(dto.date, todayJst())) {
      throw new BadRequestException('実績は今日までの日にだけ入力できます');
    }
    // 着地見込みの手入力は未来日だけ(要望: 当日を含む過去日は実績と同じ)。消すのはいつでもできる
    if (dto.metricKey.endsWith('_REVISED') && dto.value != null && !isLandingEditable(dto.date, todayJst())) {
      throw new BadRequestException('当日までの着地見込みは実績と同じになるため入力できません');
    }
    if (dto.metricKey === 'WORK_MINUTES' && dto.value != null && (dto.value < 60 || dto.value > 480 || dto.value % 15 !== 0)) {
      throw new BadRequestException('稼働時間は1〜8時間を15分刻みで選んでください');
    }
    const key = { userId: dto.userId, date: dto.date, metricKey: dto.metricKey };
    let row: { value: number; version: number } | null = null;

    if (dto.version == null) {
      if (dto.value != null) {
        try {
          row = await this.prisma.personalDailyStat.create({ data: { ...key, value: dto.value, updatedBy: viewer.id } });
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(CONFLICT_MESSAGE);
          throw e;
        }
      }
    } else if (dto.value == null) {
      const r = await this.prisma.personalDailyStat.deleteMany({ where: { ...key, version: dto.version } });
      if (r.count === 0) throw new ConflictException(CONFLICT_MESSAGE);
    } else {
      const r = await this.prisma.personalDailyStat.updateMany({
        where: { ...key, version: dto.version },
        data: { value: dto.value, updatedBy: viewer.id, version: { increment: 1 } },
      });
      if (r.count === 0) throw new ConflictException(CONFLICT_MESSAGE);
      row = await this.prisma.personalDailyStat.findUnique({ where: { userId_date_metricKey: key } });
    }

    this.realtime.emitToAll('personal-stats.updated', { userId: dto.userId });
    return row ? { value: row.value, version: row.version } : null;
  }

  /** 週目標・あるべき姿の保存 */
  async saveTarget(viewer: AuthenticatedUser, dto: SaveTargetDto) {
    await this.targetUser(dto.userId);
    const key = { userId: dto.userId, month: dto.month, metricKey: dto.metricKey };
    const data: { weeklyStory?: number | null; monthlyGoal?: number | null } = {};
    if (dto.weeklyStory !== undefined) data.weeklyStory = dto.weeklyStory;
    if (dto.monthlyGoal !== undefined) data.monthlyGoal = dto.monthlyGoal;
    if (Object.keys(data).length === 0) throw new BadRequestException('変更する値がありません');

    if (dto.version == null) {
      try {
        await this.prisma.personalStatTarget.create({ data: { ...key, ...data, updatedBy: viewer.id } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(CONFLICT_MESSAGE);
        throw e;
      }
    } else {
      const r = await this.prisma.personalStatTarget.updateMany({
        where: { ...key, version: dto.version },
        data: { ...data, updatedBy: viewer.id, version: { increment: 1 } },
      });
      if (r.count === 0) throw new ConflictException(CONFLICT_MESSAGE);
    }

    this.realtime.emitToAll('personal-stats.updated', { userId: dto.userId });
    const t = await this.prisma.personalStatTarget.findUniqueOrThrow({ where: { userId_month_metricKey: key } });
    return { weeklyStory: t.weeklyStory, monthlyGoal: t.monthlyGoal, version: t.version };
  }
}

@Controller('personal-stats')
class PersonalStatsController {
  constructor(private readonly service: PersonalStatsService) {}

  @Get('users')
  users() {
    return this.service.users();
  }

  @Get()
  sheet(@Query() q: GetSheetQuery) {
    return this.service.sheet(q.userId, q.month);
  }

  @Get('benchmarks')
  benchmarks() {
    return this.service.benchmarks();
  }

  @Put('benchmarks')
  saveBenchmarks(@Body() dto: SaveBenchmarksDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.saveBenchmarks(user, dto);
  }

  @Get('department')
  department(@Query() q: GetDepartmentQuery) {
    return this.service.department(q.departmentId, q.month);
  }

  @Get('story')
  story(@Query() q: GetStoryQuery) {
    return this.service.story(q.departmentId, q.month);
  }

  @Put('story')
  saveStory(@Body() dto: SaveStoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.saveStory(user, dto);
  }

  @Put('daily')
  saveDaily(@Body() dto: SaveDailyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.saveDaily(user, dto);
  }

  @Put('targets')
  saveTarget(@Body() dto: SaveTargetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.saveTarget(user, dto);
  }
}

@Module({
  controllers: [PersonalStatsController],
  providers: [PersonalStatsService],
})
export class PersonalStatsModule {}
