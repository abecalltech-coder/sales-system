import { BadRequestException, Body, Controller, Get, Injectable, Module, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/types';

/**
 * 部署別サマリー(要望)。部署(ユーザー管理の所属)ごとに、1人1行で月の実績を並べる。
 *
 * 定義(ユーザーと確認済み):
 * - 稼働時間: シフト表の日別稼働時間の月間累計
 * - 稼働人数 = 稼働時間 ÷ 8、席数 = 稼働時間 ÷ 176(画面で小数第2位まで)
 * - 予算(トスアップ/前確OK/商談実施/商談成約/成約拠点): 手入力
 * - コール数: 最終報告の コール数(SF)+コール数(白地) の月合計、DPH = コール数 ÷ 稼働時間
 * - 前確OK: トス実績の進捗が「前確OK」の件数
 * - トス側(前確OK・通過率・有効前確OK): トス実績の「AP」が本人の名前のもの
 * - アポ側(商談実施・ET・リスケ・前連失注・残訪問・Pt): アポ実績の「AP」が本人の名前のもの。
 *   役職がCLの人は、アポ実績の「CL」が本人の名前のもの
 * - 成約拠点: 当面は数えない(空欄)
 */

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const BUDGET_KEYS = ['tossUp', 'preOk', 'meeting', 'contract', 'contractSites', 'et'] as const;

/** 名前の照合用: 全角/半角・空白の違いを吸収する */
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').replace(/\s+/g, '').trim();

/** マスタの選択肢を「内部コード または 表示名」で判定する(画面から追加した選択肢は内部コードが自動採番のため) */
const matches = (opt: { internalCode: string; displayName: string } | undefined, codes: string[], names: string[]) =>
  !!opt && (codes.includes(opt.internalCode) || names.includes(opt.displayName.trim()));

/** 部署別数値の指標(手打ち・関数)。部署ごとに SummaryBudget へ userId='dept:<部署ID>'(直販ALLは 'dept:ALL')で持つ */
export const METRIC_KEYS = [
  'tossUp', 'preOk', 'rescheduleN', 'zenrenN', 'noTransferN', 'validMeetings', 'corps', 'entries', 'matching',
] as const;

/** 部署の文字の照合: 全角半角・空白・大文字小文字を無視して同じ、または 会社(CH/CT)と 東/西 が同じ */
function sameDeptLabel(label: string | null | undefined, name: string): boolean {
  const a = norm(label).toUpperCase();
  const b = norm(name).toUpperCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const co = (x: string) => x.match(/^(CH|CT)/)?.[1];
  const side = (x: string) => (x.includes('東') ? '東' : x.includes('西') ? '西' : '');
  return !!co(a) && co(a) === co(b) && side(a) === side(b);
}

class MetricTargetDto {
  @Matches(PERIOD_RE) period!: string;
  /** 部署ID または ALL(直販ALL) */
  @IsString() @MaxLength(60) departmentId!: string;
  @IsIn(METRIC_KEYS as unknown as string[]) key!: string;
  /** 数字または =関数。空文字で未入力に戻す */
  @IsOptional() @IsString() @MaxLength(120) value?: string;
}

class BudgetDto {
  @Matches(PERIOD_RE) period!: string;
  @IsString() userId!: string;
  @IsIn(BUDGET_KEYS as unknown as string[]) key!: string;
  /** 空文字で未入力に戻す */
  @IsOptional() @IsString() @MaxLength(20) value?: string;
}

@Injectable()
class DepartmentSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async build(period: string) {
    if (!PERIOD_RE.test(period)) throw new BadRequestException('対象月の形式が正しくありません');

    const [departments, users, statuses, shiftRows, reportFields, entries, tosses, appointments, budgets, etRows] = await Promise.all([
      this.prisma.department.findMany({ where: { active: true }, orderBy: { order: 'asc' } }),
      this.prisma.user.findMany({
        where: { deletedAt: null, status: { not: 'RETIRED' } },
        orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, departmentId: true, roles: { select: { role: { select: { code: true } } } } },
      }),
      this.prisma.statusMaster.findMany({ select: { id: true, category: true, internalCode: true, displayName: true, active: true, order: true } }),
      this.prisma.monthlyShiftRow.findMany({ where: { sheet: { periodMonth: period }, userId: { not: null } }, select: { userId: true, days: true } }),
      this.prisma.finalReportField.findMany({ where: { code: { in: ['callSf', 'callBlank'] } }, select: { id: true } }),
      this.prisma.finalReportEntry.findMany({ where: { date: { startsWith: period } }, select: { userId: true, values: true } }),
      this.prisma.tossCase.findMany({
        where: { deletedAt: null, periodMonth: period },
        select: { id: true, caseName: true, apStaffName: true, progressStatusId: true, preConfirmStatusId: true, hook: true, department: true },
      }),
      this.prisma.appointment.findMany({
        where: { deletedAt: null, periodMonth: period },
        select: { tossCaseId: true, caseName: true, hook: true, department: true, preConfirmStatusId: true, simplePreConfirm: true, idempotencyKey: true, apStaffName: true, closerStatusId: true, progressStatusId: true, meetingStatusId: true, anshinBizPoints: true },
      }),
      this.prisma.summaryBudget.findMany({ where: { periodMonth: period } }),
      this.prisma.etEntry.findMany({ where: { periodMonth: period, deletedAt: null }, select: { values: true } }),
    ]);

    const statusById = new Map(statuses.map((s) => [s.id, s]));
    const st = (id: string | null) => (id ? statusById.get(id) : undefined);

    // 稼働時間(シフト表の日別の月間累計)
    const hours = new Map<string, number>();
    for (const r of shiftRows) {
      const days = (r.days ?? {}) as Record<string, unknown>;
      const sum = Object.entries(days)
        .filter(([d]) => d.startsWith(period))
        .reduce((a, [, v]) => a + (Number(v) || 0), 0);
      hours.set(r.userId!, (hours.get(r.userId!) ?? 0) + sum);
    }

    // コール数(最終報告 SF + 白地)
    const callFieldIds = reportFields.map((f) => f.id);
    const calls = new Map<string, number>();
    for (const e of entries) {
      const v = (e.values ?? {}) as Record<string, unknown>;
      const n = callFieldIds.reduce((a, id) => a + (Number(v[id]) || 0), 0);
      calls.set(e.userId, (calls.get(e.userId) ?? 0) + n);
    }

    // 判定に使う選択肢
    // 前確OK(要望: 「前確OK」から拾う。旧「アポイント」は前確OKへ統合済み)
    const isPreOk = (id: string | null) => matches(st(id), ['PROGRESS_PRE_CONFIRM_OK'], ['前確OK']);
    const isInvalidAppo = (id: string | null) =>
      matches(st(id), ['PROG_CANCELLED', 'PROG_NO_TRANSFER', 'PROG_BACK_TO_AP'], ['キャンセル', '取次不可', 'AP戻し']);
    const isNoTransfer = (id: string | null) => matches(st(id), ['PROG_NO_TRANSFER'], ['取次不可']);
    const isHoldA = (id: string | null) => matches(st(id), ['PROG_HOLD_A'], ['保留A']);
    const isHoldB = (id: string | null) => matches(st(id), ['PROG_HOLD_B'], ['保留B']);
    // 失注・月内失注(前連失注は別の列で数えるので含めない)
    const isLost = (id: string | null) => {
      const o = st(id);
      return !!o && o.internalCode !== 'PROG_LOST_ZENREN' && (o.internalCode.startsWith('PROG_LOST_') || o.displayName.trim().startsWith('失注') || o.displayName.trim() === '月内失注');
    };
    const isEt = (id: string | null) => matches(st(id), ['PROG_ET'], ['ET']);
    const isResche = (id: string | null) => matches(st(id), ['PROG_RESCHEDULE'], ['リスケ']);
    const isZenren = (id: string | null) => matches(st(id), ['PROG_LOST_ZENREN'], ['前連失注']);
    // 商談実施は進捗で判定する(要望: 商談ステータスは更新していないので全員0になっていた)。
    // ET・成約・保留A/B・失注系(月内失注含む)・期限超過=商談した。リスケ・前連失注・取次不可・キャンセル・AP戻し・新規訪問・来月アポ・HP有料アポは数えない
    const isMeetingDone = (id: string | null) =>
      matches(st(id), ['PROG_ET', 'PROG_CONTRACTED', 'PROG_HOLD_A', 'PROG_HOLD_B'], ['ET', '成約', '保留A', '保留B']) ||
      isLost(id) ||
      !!st(id)?.displayName.includes('期限超過');
    // 残訪問=まだ商談していない案件(進捗が新規訪問か未設定)
    const isRemaining = (id: string | null) => !id || matches(st(id), ['PROG_NEW_VISIT'], ['新規訪問', '新規']);

    const appoByToss = new Map(appointments.filter((a) => a.tossCaseId).map((a) => [a.tossCaseId!, a]));
    const budgetOf = new Map(budgets.map((b) => [b.userId, (b.values ?? {}) as Record<string, string>]));

    // 法人数・成約法人数・成約拠点数の数え方(前確担当・クローザー共通。要望)
    // - 法人数: 店舗名ごとに1
    // - 成約: その人の案件と同じ店舗名の ET実績のうち、進捗が「ET」「成約」(=重説OK+ET)の行。法人=申込名義(無ければ申込番号、店舗名)ごとに1、拠点=地点番号ごとに1(地点番号が無い行は行ごとに1)
    const etValues = etRows.map((e) => (e.values ?? {}) as Record<string, string>);
    const closedOf = (stores: Set<string>) => {
      const rowsHit = etValues.filter((v) => ['ET', '成約'].includes(norm(v['進捗'])) && stores.has(norm(v['店舗名'])));
      return {
        corps: new Set(rowsHit.map((v) => norm(v['申込名義']) || norm(v['申込番号']) || norm(v['店舗名']))).size,
        sites: new Set(rowsHit.map((v, i) => norm(v['地点番号']) || `row:${i}`)).size,
      };
    };
    // 種別(要望): フックで 訪問/オンライン/電気 に分ける。電気=「電気」を含むフック、オンライン=HPZOOM・オンライン、それ以外(空も)は訪問
    // 並びは [総数, 訪問, オンライン, 電気]
    const kindOf = (hook: string | null | undefined): 1 | 2 | 3 => {
      const h = (hook ?? '').normalize('NFKC').toUpperCase();
      if (h.includes('電気')) return 3;
      if (h.includes('ZOOM') || h.includes('オンライン')) return 2;
      return 1;
    };
    const byKind = <T,>(items: T[], hookOf: (x: T) => string | null | undefined): number[] => {
      const r = [items.length, 0, 0, 0];
      for (const x of items) r[kindOf(hookOf(x))]++;
      return r;
    };
    // 法人・拠点・マッチングを種別ごとに数える(法人=申込番号、拠点=申込番号+地点番号。地点番号が無い行は行ごとに1)
    const etByKind = (rowsIn: Record<string, string>[]) => {
      const out = { corp: [0, 0, 0, 0], site: [0, 0, 0, 0], match: [0, 0, 0, 0] };
      const closedRows = rowsIn.filter((v) => ['ET', '成約'].includes(norm(v['進捗'])));
      for (const k of [0, 1, 2, 3]) {
        const hit = closedRows.filter((v) => k === 0 || kindOf(v['フック']) === k);
        // 成約法人数=申込番号ごとに1(要望。申込番号が空の行だけ 申込名義→店舗名 で代用)
        out.corp[k] = new Set(hit.map((v) => norm(v['申込番号']) || norm(v['申込名義']) || norm(v['店舗名']))).size;
        // 成約拠点数=同じ申込番号の中で地点番号ごとに1(地点番号が無い行は行ごとに1)
        out.site[k] = new Set(hit.map((v, i) => `${norm(v['申込番号']) || norm(v['申込名義']) || norm(v['店舗名'])}|${norm(v['地点番号']) || `row:${i}`}`)).size;
        // 当月マッチング数: ET実績の「MCOK日」が入っている地点(MCOK日=マッチングOK日)
        out.match[k] = new Set(hit.map((v, i) => [v, i] as const).filter(([v]) => norm(v['MCOK日'])).map(([v, i]) => `${norm(v['申込番号']) || norm(v['申込名義']) || norm(v['店舗名'])}|${norm(v['地点番号']) || `row:${i}`}`)).size;
      }
      return out;
    };
    // AP/CLサマリー・前確者サマリーの数え方(共通)。tossList=null はトスアップしない人(CL)
    // 前確OK=preList、リスケ・前連失注・取次不可・商談実施・残訪問=アポ実績の apposList、成約法人・拠点・マッチング=ET実績の etList
    const statsFor = (
      tossList: { hook: string | null }[] | null,
      preList: { hook: string | null }[],
      apposList: (typeof appointments)[number][],
      etList: Record<string, string>[],
    ) => ({
      toss: tossList ? byKind(tossList, (t) => t.hook) : null,
      pre: byKind(preList, (x) => x.hook),
      resch: byKind(apposList.filter((a) => isResche(a.progressStatusId)), (a) => a.hook),
      zen: byKind(apposList.filter((a) => isZenren(a.progressStatusId)), (a) => a.hook),
      nt: byKind(apposList.filter((a) => isNoTransfer(a.progressStatusId)), (a) => a.hook),
      done: byKind(apposList.filter((a) => isMeetingDone(a.progressStatusId) && !isNoTransfer(a.progressStatusId)), (a) => a.hook),
      // 残訪問=まだ商談を実施していない訪問案件(進捗が新規訪問か未設定。リスケ・前連失注・取次不可・キャンセルは除く)
      remain: apposList.filter((a) => isRemaining(a.progressStatusId) && !isInvalidAppo(a.progressStatusId) && !isResche(a.progressStatusId) && !isZenren(a.progressStatusId) && kindOf(a.hook) === 1).length,
      ...etByKind(etList),
    });
    const rowFor = (u: (typeof users)[number]) => {
      const name = norm(u.name);
      const roles = u.roles.map((r) => r.role.code);
      const isCl = roles.includes('CL');
      const myTosses = name ? tosses.filter((t) => norm(t.apStaffName) === name) : [];
      const preOk = myTosses.filter((t) => isPreOk(t.progressStatusId));
      const validPreOk = preOk.filter((t) => !isInvalidAppo(appoByToss.get(t.id)?.progressStatusId ?? null));
      // アポ登録フォームで単品作成したアポ詳細(トスを通らない)も、AP本人のアポとして前確OKに数える(要望)
      const formAppos = name ? appointments.filter((a) => a.idempotencyKey?.startsWith('apo-form:') && norm(a.apStaffName) === name) : [];
      // アポ側: CLは「CL」欄が本人、それ以外は「AP」欄が本人の案件
      const myAppos = !name
        ? []
        : appointments.filter((a) => (isCl ? norm(st(a.closerStatusId)?.displayName) === name : norm(a.apStaffName) === name));
      const h = hours.get(u.id) ?? 0;
      const c = calls.get(u.id) ?? 0;
      // クローザー数値(要望): 自分の商談案件(アポ実績のCLが本人)を、前確担当と同じ拾い方で数える
      const corpsBy = (f: (id: string | null) => boolean) => new Set(myAppos.filter((a) => f(a.progressStatusId)).map((a) => norm(a.caseName) || a.tossCaseId || a.idempotencyKey || '')).size;
      const closed = isCl ? closedOf(new Set(myAppos.map((a) => norm(a.caseName)).filter(Boolean))) : { corps: 0, sites: 0 };
      // AP/CLサマリー(要望): AP=トス実績・アポ実績・ET実績のAP列が本人、CL=アポ実績・ET実績のCL列が本人。CLはトスアップしないので null(画面は -)
      const apposRs = !name ? [] : appointments.filter((a) => (isCl ? norm(st(a.closerStatusId)?.displayName) === name : norm(a.apStaffName) === name));
      const etMine = !name ? [] : etValues.filter((v) => norm(isCl ? v['CL'] : v['AP']) === name);
      // 前確OK=アポ実績のAP(CLはCL)が本人のアポ詳細(前確者サマリーと同じ計算。要望)
      const preRs = apposRs;
      const rs = statsFor(isCl ? null : myTosses, preRs, apposRs, etMine);
      // CLサマリー用(要望: アポ実績・ET実績のCL列に名前が入っていれば拾う)。CL役職でないアカウントを選んだ場合も必ずCL列で数える。
      // CL列は「阿部航大」でも「阿部」(名字だけ)でも拾う(名字がほかの人と重なるときはフルネームだけ)
      const family = (u.name ?? '').trim().split(/\s+/)[0] ? norm((u.name ?? '').trim().split(/\s+/)[0]) : '';
      const familyUnique = !!family && family !== name && users.filter((x) => norm((x.name ?? '').trim().split(/\s+/)[0]) === family).length === 1;
      const isMeCl = (v: string | null | undefined) => {
        const k = norm(v);
        return !!k && !!name && (k === name || (familyUnique && k === family));
      };
      const clAppos = !name ? [] : appointments.filter((a) => isMeCl(st(a.closerStatusId)?.displayName));
      const clRs = statsFor(null, clAppos, clAppos, !name ? [] : etValues.filter((v) => isMeCl(v['CL'])));
      return {
        userId: u.id,
        name: u.name,
        roles,
        rs,
        clRs,
        departmentId: u.departmentId,
        workHours: h,
        calls: c,
        tossCount: myTosses.length,
        preOk: preOk.length + formAppos.length,
        validPreOk: validPreOk.length + formAppos.filter((a) => !isInvalidAppo(a.progressStatusId)).length,
        meetingDone: myAppos.filter((a) => isMeetingDone(a.progressStatusId)).length,
        et: myAppos.filter((a) => isEt(a.progressStatusId)).length,
        reschedule: myAppos.filter((a) => isResche(a.progressStatusId)).length,
        zenrenLost: myAppos.filter((a) => isZenren(a.progressStatusId)).length,
        remainingVisit: myAppos.filter((a) => isRemaining(a.progressStatusId)).length,
        points: myAppos.reduce((a, x) => a + (x.anshinBizPoints ?? 0), 0),
        // 有効商談数=取次不可を除く、商談を実施できた数
        validMeetings: myAppos.filter((a) => isMeetingDone(a.progressStatusId) && !isNoTransfer(a.progressStatusId)).length,
        closedCorps: closed.corps,
        closedSites: closed.sites,
        holdA: isCl ? corpsBy(isHoldA) : 0,
        holdB: isCl ? corpsBy(isHoldB) : 0,
        noTransferCorps: isCl ? corpsBy(isNoTransfer) : 0,
        lostCorps: isCl ? corpsBy(isLost) : 0,
        budget: budgetOf.get(u.id) ?? {},
      };
    };

    const rows = users.map(rowFor);
    // 前確数値関連(要望: 前確担当ごとの表): マスタ管理の「前確担当者」ごとに、そのトスの前確対応数・前確OK・リスケ・前連失注(アポ詳細の進捗)を数える。
    // 部署は同じ名前のユーザーの所属。ほかの列(対象外・成約法人など)は算出方法が決まるまで空欄
    const deptName = (id: string | null) => departments.find((d) => d.id === id)?.name ?? '';
    // 簡易前確は、マスタの前確担当者と同じ名前のときだけ優先する(違う書き方だと誰にも数えられず消えるため、前確列に戻す)
    const preNames = new Set(statuses.filter((x) => x.category === 'TOSS_PRE_CONFIRM' && x.active).map((x) => norm(x.displayName)));
    const simpleOf = (v: string | null | undefined) => (preNames.has(norm(v)) ? norm(v) : '');
    const simpleByStore = new Map<string, string>();
    for (const a of appointments) {
      const k = norm(a.caseName);
      const sp = simpleOf(a.simplePreConfirm);
      if (k && sp) simpleByStore.set(k, sp);
    }
    // 前確者の担当(要望: 前確OK数はアポ実績から拾う。前確OKが前確対応数を上回ることは無いはず)。
    // ・マスタに同じ名前が2つあっても1人にまとめる(名前で数える。以前は同名の行ごとに二重に数えていた)
    // ・簡易前確に名前があるアポ詳細は、簡易前確の人だけに数える
    // ・前確対応数は、アポ詳細に進んだトスはそのアポ詳細の担当、進まなかったトスはトス実績の前確。トスの無いアポ詳細(アポ登録など)も本人の対応に数える
    const preNameOfId = new Map(statuses.filter((x) => x.category === 'TOSS_PRE_CONFIRM').map((x) => [x.id, norm(x.displayName)]));
    const ownerOfAppo = (a: (typeof appointments)[number]) => simpleOf(a.simplePreConfirm) || preNameOfId.get(a.preConfirmStatusId ?? '') || '';
    const tossIds = new Set(tosses.map((t) => t.id));
    const handled = [
      ...tosses.map((t) => {
        const ap = appoByToss.get(t.id);
        return { owner: ap ? ownerOfAppo(ap) : preNameOfId.get(t.preConfirmStatusId ?? '') || '', hook: t.hook, t };
      }),
      ...appointments.filter((a) => !a.tossCaseId || !tossIds.has(a.tossCaseId)).map((a) => ({ owner: ownerOfAppo(a), hook: a.hook, t: null })),
    ];
    const seenName = new Set<string>();
    const preConfirmers = statuses
      .filter((x) => x.category === 'TOSS_PRE_CONFIRM' && x.active)
      .sort((a, b) => a.order - b.order)
      .filter((x) => {
        const k = norm(x.displayName);
        if (seenName.has(k)) return false;
        seenName.add(k);
        return true;
      })
      .map((x) => {
        const key = norm(x.displayName);
        const mineH = handled.filter((h) => h.owner === key);
        const mine = mineH.flatMap((h) => (h.t ? [h.t] : []));
        const owned = appointments.filter((a) => ownerOfAppo(a) === key);
        const user = users.find((u) => norm(u.name) === key);
        const withAppo = mine.map((t) => ({ t, a: appoByToss.get(t.id) })).filter((x): x is { t: (typeof mine)[number]; a: NonNullable<typeof x.a> } => !!x.a);
        const appos = withAppo.map((x) => x.a);
        // 法人数=同じ店舗名は1法人(保留A/B)
        const corps = (f: (id: string | null) => boolean) => new Set(withAppo.filter((x) => f(x.a.progressStatusId)).map((x) => norm(x.t.caseName) || x.t.id)).size;
        const closed = closedOf(new Set(mine.map((t) => norm(t.caseName)).filter(Boolean)));
        return {
          id: x.id,
          name: x.displayName,
          departmentName: deptName(user?.departmentId ?? null),
          tossCount: mine.length,
          preOk: mine.filter((t) => isPreOk(t.progressStatusId)).length,
          reschedule: appos.filter((a) => isResche(a.progressStatusId)).length,
          zenrenLost: appos.filter((a) => isZenren(a.progressStatusId)).length,
          // 対象外=取次不可。アポイント=取次不可を除いた、商談を実施できた数(要望)
          noTransfer: appos.filter((a) => isNoTransfer(a.progressStatusId)).length,
          appointment: appos.filter((a) => isMeetingDone(a.progressStatusId) && !isNoTransfer(a.progressStatusId)).length,
          holdA: corps(isHoldA),
          holdB: corps(isHoldB),
          closedCorps: closed.corps,
          closedSites: closed.sites,
          // 前確者サマリー(要望): 前確対応数=担当のトス+トスの無い担当アポ詳細、前確OK以降=担当のアポ詳細
          rs: statsFor(
            mineH,
            owned,
            owned,
            // ET実績は、同じ店舗名のアポ詳細に簡易前確があればその人、無ければET実績の前確列の人
            etValues.filter((v) => (simpleByStore.get(norm(v['店舗名'])) ?? norm(v['前確'])) === key),
          ),
        };
      });
    // 部署別数値(要望): トス・アポ・ET実績の「部署」列で部署ごとに数える(部署列がマスタのIDで入っていても名前に直して照合)
    const labelOf = (v: string | null | undefined) => st(v ?? null)?.displayName ?? v ?? '';
    const deptTable = departments.map((d) => {
      const tHit = tosses.filter((t) => sameDeptLabel(labelOf(t.department), d.name));
      const aHit = appointments.filter((a) => sameDeptLabel(labelOf(a.department), d.name));
      const eHit = etValues.filter((v) => sameDeptLabel(v['部署'], d.name));
      const et = etByKind(eHit);
      return {
        id: d.id,
        name: d.name,
        actuals: {
          tossUp: tHit.length,
          preOk: aHit.length,
          rescheduleN: aHit.filter((a) => isResche(a.progressStatusId)).length,
          zenrenN: aHit.filter((a) => isZenren(a.progressStatusId)).length,
          noTransferN: aHit.filter((a) => isNoTransfer(a.progressStatusId)).length,
          validMeetings: aHit.filter((a) => isMeetingDone(a.progressStatusId) && !isNoTransfer(a.progressStatusId)).length,
          corps: et.corp[0],
          entries: et.site[0],
          matching: et.match[0],
        },
      };
    });
    return {
      period,
      preConfirmers,
      deptTable,
      departments: [
        ...departments.map((d) => ({ id: d.id, name: d.name, rows: rows.filter((r) => r.departmentId === d.id) })),
        { id: 'none', name: '所属なし', rows: rows.filter((r) => !r.departmentId || !departments.some((d) => d.id === r.departmentId)) },
        // 部署はアカウントが居なくても枠を出す(所属なしは居るときだけ)
      ].filter((d) => d.id !== 'none' || d.rows.length > 0),
    };
  }

  /** 部署別数値(要望): 部署ごとの予算(手打ち・関数)と実績(トス・アポ・ET実績の部署列で数える) */
  async metrics(period: string) {
    const base = await this.build(period);
    const targetRows = await this.prisma.summaryBudget.findMany({ where: { periodMonth: period, userId: { startsWith: 'dept:' } } });
    const targetOf = new Map(targetRows.map((t) => [t.userId, (t.values ?? {}) as Record<string, string>]));
    const departments = base.deptTable.map((d) => ({ ...d, targets: targetOf.get(`dept:${d.id}`) ?? {} }));
    return { period, departments };
  }

  async setMetricTarget(dto: MetricTargetDto, userId: string) {
    const v = (dto.value ?? '').trim();
    const rowKey = `dept:${dto.departmentId}`;
    const existing = await this.prisma.summaryBudget.findUnique({ where: { periodMonth_userId: { periodMonth: dto.period, userId: rowKey } } });
    const values = { ...((existing?.values ?? {}) as Record<string, string>) };
    if (v) values[dto.key] = v;
    else delete values[dto.key];
    await this.prisma.summaryBudget.upsert({
      where: { periodMonth_userId: { periodMonth: dto.period, userId: rowKey } },
      update: { values: values as Prisma.InputJsonValue, updatedBy: userId },
      create: { periodMonth: dto.period, userId: rowKey, values: values as Prisma.InputJsonValue, updatedBy: userId },
    });
    this.realtime.emitToAll('department-summary.updated', { period: dto.period });
    return { ok: true };
  }

  async setBudget(dto: BudgetDto, userId: string) {
    const v = (dto.value ?? '').trim();
    if (v && !/^-?\d+(\.\d+)?$/.test(v.replace(/,/g, ''))) throw new BadRequestException('予算は数値で入力してください');
    const existing = await this.prisma.summaryBudget.findUnique({ where: { periodMonth_userId: { periodMonth: dto.period, userId: dto.userId } } });
    const values = { ...((existing?.values ?? {}) as Record<string, string>) };
    if (v) values[dto.key] = v.replace(/,/g, '');
    else delete values[dto.key];
    await this.prisma.summaryBudget.upsert({
      where: { periodMonth_userId: { periodMonth: dto.period, userId: dto.userId } },
      update: { values: values as Prisma.InputJsonValue, updatedBy: userId },
      create: { periodMonth: dto.period, userId: dto.userId, values: values as Prisma.InputJsonValue, updatedBy: userId },
    });
    this.realtime.emitToAll('department-summary.updated', { period: dto.period });
    return { ok: true };
  }
}

@Controller('department-summary')
class DepartmentSummaryController {
  constructor(private readonly service: DepartmentSummaryService) {}

  @Get()
  get(@Query('period') period: string) {
    return this.service.build(period);
  }

  @Get('metrics')
  metrics(@Query('period') period: string) {
    if (!PERIOD_RE.test(period)) throw new BadRequestException('対象月の形式が正しくありません');
    return this.service.metrics(period);
  }

  @Put('metric-target')
  metricTarget(@Body() dto: MetricTargetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.setMetricTarget(dto, user.id);
  }

  @Put('budget')
  budget(@Body() dto: BudgetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.setBudget(dto, user.id);
  }
}

@Module({
  providers: [DepartmentSummaryService],
  controllers: [DepartmentSummaryController],
})
export class DepartmentSummaryModule {}
