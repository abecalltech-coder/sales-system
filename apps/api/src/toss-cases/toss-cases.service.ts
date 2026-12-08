import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTossCaseDto, UpdateTossCaseDto, BulkUpdateTossCaseDto, BulkCreateTossCaseRowDto } from './dto/toss-case.dto';
import { SequenceService } from '../common/services/sequence.service';
import { StatusResolverService } from '../common/services/status-resolver.service';
import { CaseHistoryService } from '../common/services/case-history.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { RealtimeService } from '../realtime/realtime.service';
import { extractPrefecture } from '../common/utils/prefecture.util';
import { toDateOrUndefined } from '../common/utils/date.util';
import { addManualKeys, manualKeySet, normStore, StoreQueue } from '../common/utils/manual-keys.util';
import { periodMonthRange, previousPeriodMonth, toPeriodMonth } from '../common/utils/period.util';

/** 地域は住所の都道府県を優先し、取れないときは一括投入で取り込んだ地域を出す(要望) */
const prefectureOf = (t: { region?: string | null; customer?: { address?: string | null } | null }) =>
  extractPrefecture(t.customer?.address) ?? (t.region || null);

type TossRowWithCustomer = Prisma.TossCaseGetPayload<{ include: { customer: true; appointment: { select: { id: true } } } }>;

@Injectable()
export class TossCasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequence: SequenceService,
    private readonly statusResolver: StatusResolverService,
    private readonly caseHistory: CaseHistoryService,
    private readonly appointments: AppointmentsService,
    private readonly realtime: RealtimeService,
  ) {}

  async list(params: {
    page: number;
    pageSize: number;
    keyword?: string;
    statusId?: string;
    departmentId?: string;
    teamId?: string;
    userId?: string;
    periodMonth?: string;
    includePrevMonth?: boolean;
    dateFrom?: string;
    dateTo?: string;
  }) {
    const where: Prisma.TossCaseWhereInput = {
      deletedAt: null,
      ...(params.statusId ? { statusId: params.statusId } : {}),
      ...(params.departmentId ? { snapshotDepartmentId: params.departmentId } : {}),
      ...(params.teamId ? { snapshotTeamId: params.teamId } : {}),
      ...(params.userId
        ? { OR: [{ tossUserId: params.userId }, { salesUserId: params.userId }, { fieldSalesUserId: params.userId }] }
        : {}),
      ...(params.periodMonth
        ? {
            // 当月分に加え、次回対応日が当月のもの(前月以前のトス)も出す(要望: 9月のトスでも対応日が10月なら9月と10月の両方に出す)。
            // 「前月分も表示」なら前月の未完了(まだアポ詳細が作られていない)分も合流表示する(繰越)。
            // キーワード・担当者の OR と混ざらないよう AND で包む
            AND: [
              {
                OR: [
                  { periodMonth: params.periodMonth },
                  { nextActionAt: { gte: periodMonthRange(params.periodMonth).start, lt: periodMonthRange(params.periodMonth).end } },
                  ...(params.includePrevMonth
                    ? [{ periodMonth: previousPeriodMonth(params.periodMonth), appointment: { is: null } }]
                    : []),
                ],
              },
            ],
          }
        : {}),
      ...(params.dateFrom || params.dateTo
        ? {
            receivedAt: {
              ...(params.dateFrom ? { gte: new Date(params.dateFrom) } : {}),
              ...(params.dateTo ? { lte: new Date(params.dateTo) } : {}),
            },
          }
        : {}),
      ...(params.keyword
        ? {
            OR: [
              { caseNumber: { contains: params.keyword, mode: 'insensitive' } },
              { caseName: { contains: params.keyword, mode: 'insensitive' } },
              { memo: { contains: params.keyword, mode: 'insensitive' } },
              { customer: { is: { corporateName: { contains: params.keyword, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.tossCase.findMany({
        where,
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        // 次回対応日時が近い順に上から並べる(未設定は末尾)。要望: 次回対応日時順で自動並び替え。
        orderBy: [{ nextActionAt: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'desc' }],
        include: { customer: true, appointment: { select: { id: true, caseNumber: true, memo: true } } },
      }),
      this.prisma.tossCase.count({ where }),
    ]);
    return {
      items: items.map((item) => ({ ...item, prefecture: prefectureOf(item) })),
      total,
      page: params.page,
      pageSize: params.pageSize,
    };
  }

  async findOne(id: string) {
    const tossCase = await this.prisma.tossCase.findFirst({
      where: { id, deletedAt: null },
      include: { customer: true, appointment: true },
    });
    if (!tossCase) throw new NotFoundException('トス案件が見つかりません');
    return { ...tossCase, prefecture: prefectureOf(tossCase) };
  }

  /** 手動登録(セクション9)。顧客が未指定なら簡易情報からその場で作成する。 */
  async create(dto: CreateTossCaseDto, actorUserId: string, opts: { allowAnyAddress?: boolean } = {}) {
    const statusId = dto.statusId ?? (await this.statusResolver.resolveId('TOSS', 'TOSS_NEW'));
    // トスの状況管理は進捗に一本化。未指定なら「新規」を既定値にする。
    const progressStatusId =
      dto.progressStatusId ?? (await this.statusResolver.resolveId('TOSS_PROGRESS', 'PROGRESS_NEW').catch(() => undefined));

    // 一括投入は元の表の住所をそのまま入れる(要望)。「〒」付きなどで止まらないようチェックしない
    if (dto.address && !opts.allowAnyAddress && !extractPrefecture(dto.address)) {
      throw new BadRequestException('住所は都道府県から入力してください');
    }

    const actor = await this.prisma.user.findUniqueOrThrow({ where: { id: actorUserId } });

    let customerId = dto.customerId;
    if (!customerId && (dto.corporateName || dto.phone || dto.email || dto.address || dto.contactName)) {
      const customer = await this.prisma.customer.create({
        data: {
          corporateName: dto.corporateName,
          contactName: dto.contactName,
          phone: dto.phone,
          email: dto.email,
          address: dto.address,
          postalCode: dto.postalCode,
          createdBy: actorUserId,
          updatedBy: actorUserId,
        },
      });
      customerId = customer.id;
    }

    const caseNumber = await this.sequence.nextCaseNumber('TOSS');
    const tossCase = await this.prisma.tossCase.create({
      data: {
        caseNumber,
        caseName: dto.caseName ?? dto.corporateName,
        customerId,
        productId: dto.productId,
        sourceId: dto.sourceId,
        // 案件作成時点の所属をスナップショットとして保存(異動後も当時集計できるように)
        snapshotDepartmentId: actor.departmentId,
        snapshotTeamId: actor.teamId,
        tossUserId: dto.tossUserId ?? actorUserId,
        salesUserId: dto.salesUserId,
        fieldSalesUserId: dto.fieldSalesUserId,
        desiredAt: dto.desiredAt ? new Date(dto.desiredAt) : undefined,
        statusId,
        memo: dto.memo,
        tags: dto.tags ?? [],
        apStaffName: dto.apStaffName,
        department: dto.department,
        region: dto.region,
        proposal: dto.proposal,
        listName: dto.listName,
        callDirection: dto.callDirection,
        industry: dto.industry,
        hook: dto.hook,
        existingContract: dto.existingContract,
        forwardNote: dto.forwardNote,
        preConfirmStatusId: dto.preConfirmStatusId,
        progressStatusId,
        ngReasonStatusId: dto.ngReasonStatusId,
        nextActionAt: dto.nextActionAt ? new Date(dto.nextActionAt) : undefined,
        // 一括投入(過去データの取り込み)時のみ指定される。未指定時はDB既定値(作成時刻)を使う
        receivedAt: dto.receivedAt ? new Date(dto.receivedAt) : undefined,
        isCallingInProgress: dto.isCallingInProgress,
        // 対象月はトス受領日(=作成時のJST暦月)で確定。以後は「当月へ移動」でのみ変更。
        // 一括投入でreceivedAtを過去日にした場合は、その月を対象月にする(要望: 過去データの取り込み)。
        periodMonth: toPeriodMonth(dto.receivedAt ? new Date(dto.receivedAt) : new Date()),
        createdBy: actorUserId,
        updatedBy: actorUserId,
      },
    });

    this.realtime.emitCaseUpdated(
      [
        'company:default',
        ...(tossCase.snapshotDepartmentId ? [`department:${tossCase.snapshotDepartmentId}`] : []),
        ...(tossCase.snapshotTeamId ? [`team:${tossCase.snapshotTeamId}`] : []),
      ],
      {
        entityType: 'TOSS_CASE',
        id: tossCase.id,
        version: tossCase.version,
        updatedAt: tossCase.updatedAt.toISOString(),
        updatedBy: actorUserId,
        action: 'created',
      },
    );

    return tossCase;
  }

  /**
   * 一括投入(要望): 外部シートを貼り付けてまとめてトス案件を作成する。
   * create()は顧客作成・採番・ステータス既定値解決など副作用が多く$transactionにまとめづらいため、
   * 1件ずつ順にcreate()を呼ぶ(bulk-deleteやbulk-updateのような単純な更新一括APIとは異なる)。
   */
  async bulkCreate(rows: BulkCreateTossCaseRowDto[], actorUserId: string, replaceMonth?: string) {
    let count = 0;
    let updatedCount = 0;
    let appointmentCount = 0;

    // 入れ直し(要望): 選んだ月の今ある行を、店舗名が同じ貼った行と同じ行として中身を置き換える(手打ちで直した項目は残す)。
    // 表に無い行は一覧から外す(論理削除)。アポ詳細には触らない(アポ実績側の入れ直しで揃える)
    const pools = new Map<string, StoreQueue<TossRowWithCustomer>>();
    const allByMonth = new Map<string, TossRowWithCustomer[]>();
    const poolOf = async (month: string) => {
      let q = pools.get(month);
      if (!q) {
        const list = await this.prisma.tossCase.findMany({
          where: { periodMonth: month, deletedAt: null },
          include: { customer: true, appointment: { select: { id: true } } },
          orderBy: [{ manualOrder: 'asc' }, { receivedAt: 'asc' }],
        });
        allByMonth.set(month, list);
        q = new StoreQueue(list, (t) => normStore(t.customer?.corporateName));
        pools.set(month, q);
      }
      return q;
    };
    const used = new Set<string>();
    // 同じ月・同じ店舗名のアポ詳細がすでにあれば、前確OKでも重ねて作らない
    const apoStores = new Set<string>();
    const loadApoStores = async (month: string) => {
      const list = await this.prisma.appointment.findMany({ where: { periodMonth: month, deletedAt: null }, include: { customer: true } });
      for (const a of list) apoStores.add(`${month}|${normStore(a.customer?.corporateName)}`);
    };
    const loadedApo = new Set<string>();

    for (const { appointmentMemo, ...row } of rows) {
      const month = toPeriodMonth(row.receivedAt ? new Date(row.receivedAt) : new Date());
      let tossCase: { id: string; periodMonth: string | null; progressStatusId?: string | null; appointment?: unknown };
      let hasApo = false;
      const hit = replaceMonth ? (await poolOf(month)).take(normStore(row.corporateName)) : undefined;
      if (hit) {
        used.add(hit.id);
        const next = await this.replaceFromBulkRow(hit, row, actorUserId);
        tossCase = next;
        hasApo = !!hit.appointment;
        updatedCount += 1;
      } else {
        tossCase = await this.create(row, actorUserId, { allowAnyAddress: true });
        count += 1;
      }
      // 進捗が前確OKの行はアポ詳細も作る(要望)。本文は「アポFMT」列、無ければ通常どおりアポ詳細FMTから作る。
      // 過去分の取り込みなので、対象月はトスの月にそろえ、Meet の自動発行はしない
      if (tossCase.progressStatusId && (await this.statusResolver.isTossConversionProgress(tossCase.progressStatusId))) {
        if (replaceMonth) {
          if (!loadedApo.has(month)) {
            loadedApo.add(month);
            await loadApoStores(month);
          }
          if (hasApo || apoStores.has(`${month}|${normStore(row.corporateName)}`)) continue;
          apoStores.add(`${month}|${normStore(row.corporateName)}`);
        }
        await this.appointments.createFromTossAutomation(tossCase.id, actorUserId, undefined, {
          memo: appointmentMemo?.trim() || undefined,
          periodMonth: tossCase.periodMonth ?? undefined,
          skipMeet: true,
        });
        appointmentCount += 1;
      }
    }

    let removed = 0;
    if (replaceMonth) {
      await poolOf(replaceMonth);
      const list = allByMonth.get(replaceMonth) ?? [];
      const leftover = list.filter((t) => !used.has(t.id)).map((t) => t.id);
      if (leftover.length > 0) {
        const r = await this.prisma.tossCase.updateMany({
          where: { id: { in: leftover }, deletedAt: null },
          data: { deletedAt: new Date(), updatedBy: actorUserId },
        });
        removed = r.count;
      }
    }
    return { ok: true, count, updated: updatedCount, removed, appointmentCount };
  }

  /**
   * 入れ直し(要望): 今ある行の中身を貼った表の値に置き換える。貼った表で空の欄は空にする。
   * 手打ちで直した項目(manualKeys)は置き換えない。行のID・アポ詳細との結びつきは変えない。
   */
  private async replaceFromBulkRow(hit: TossRowWithCustomer, row: Omit<BulkCreateTossCaseRowDto, 'appointmentMemo'>, actorUserId: string) {
    const manual = manualKeySet(hit.manualKeys);
    const r = row as unknown as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    const set = (key: string, value: unknown) => {
      if (!manual.has(key)) data[key] = value;
    };
    for (const k of [
      'apStaffName', 'department', 'region', 'proposal', 'listName', 'callDirection', 'industry', 'hook',
      'existingContract', 'forwardNote', 'memo', 'preConfirmStatusId', 'ngReasonStatusId',
    ]) {
      set(k, (r[k] as string | undefined) ?? null);
    }
    if (r.progressStatusId) set('progressStatusId', r.progressStatusId);
    set('nextActionAt', r.nextActionAt ? new Date(r.nextActionAt as string) : null);
    if (r.receivedAt) set('receivedAt', new Date(r.receivedAt as string));
    if (!manual.has('isCallingInProgress')) {
      data.isCallingInProgress = r.isCallingInProgress === true;
      if (r.isCallingInProgress !== true) {
        data.callingByUserId = null;
        data.callingStartedAt = null;
      }
    }

    const customer: Record<string, string | null> = {};
    for (const k of ['corporateName', 'contactName', 'phone', 'address', 'postalCode']) {
      if (!manual.has(k)) customer[k] = (r[k] as string | undefined) ?? null;
    }
    let customerId = hit.customerId;
    if (customerId) {
      await this.prisma.customer.update({ where: { id: customerId }, data: { ...customer, updatedBy: actorUserId, version: { increment: 1 } } });
    } else if (Object.values(customer).some((v) => v)) {
      const c = await this.prisma.customer.create({ data: { ...customer, createdBy: actorUserId, updatedBy: actorUserId } });
      customerId = c.id;
    }
    return this.prisma.tossCase.update({
      where: { id: hit.id },
      data: { ...(data as Prisma.TossCaseUncheckedUpdateInput), customerId, updatedBy: actorUserId, version: { increment: 1 } },
    });
  }

  /** manual=true は画面での手打ち(直した項目を記録して、一括投入の入れ直しでも優先する) */
  async update(id: string, dto: UpdateTossCaseDto, userId: string, manual = false) {
    const existing = await this.findOne(id);
    if (existing.version !== dto.version) {
      throw new ConflictException({ message: '他のユーザーがこのデータを更新しています', latest: existing });
    }

    const {
      version,
      desiredAt,
      confirmedStartAt,
      confirmedEndAt,
      nextActionAt,
      corporateName,
      contactName,
      phone,
      address,
      postalCode,
      initialPreContactAt,
      ...rest
    } = dto;

    if (address && !extractPrefecture(address)) {
      throw new BadRequestException('住所は都道府県から入力してください');
    }

    const hasCustomerChanges =
      corporateName !== undefined || contactName !== undefined || phone !== undefined || address !== undefined || postalCode !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      let customerId = existing.customerId;
      if (hasCustomerChanges) {
        if (customerId) {
          await tx.customer.update({
            where: { id: customerId },
            data: {
              ...(corporateName !== undefined ? { corporateName } : {}),
              ...(contactName !== undefined ? { contactName } : {}),
              ...(phone !== undefined ? { phone } : {}),
              ...(address !== undefined ? { address } : {}),
              ...(postalCode !== undefined ? { postalCode } : {}),
              updatedBy: userId,
              version: { increment: 1 },
            },
          });
        } else {
          const customer = await tx.customer.create({
            data: { corporateName, contactName, phone, address, postalCode, createdBy: userId, updatedBy: userId },
          });
          customerId = customer.id;
        }
      }

      const result = await tx.tossCase.updateMany({
        where: { id, version },
        data: {
          ...rest,
          ...(hasCustomerChanges && !existing.customerId ? { customerId } : {}),
          desiredAt: toDateOrUndefined(desiredAt),
          confirmedStartAt: toDateOrUndefined(confirmedStartAt),
          confirmedEndAt: toDateOrUndefined(confirmedEndAt),
          nextActionAt: toDateOrUndefined(nextActionAt),
          ...(manual ? { manualKeys: addManualKeys(existing.manualKeys, dto as unknown as Record<string, unknown>) } : {}),
          updatedBy: userId,
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictException('他のユーザーがこのデータを更新しています');
      return tx.tossCase.findUniqueOrThrow({ where: { id }, include: { customer: true } });
    });

    await this.caseHistory.recordDiff('TOSS_CASE', id, existing, updated, userId);

    this.realtime.emitCaseUpdated(
      [
        'company:default',
        ...(updated.snapshotDepartmentId ? [`department:${updated.snapshotDepartmentId}`] : []),
        ...(updated.snapshotTeamId ? [`team:${updated.snapshotTeamId}`] : []),
        `toss:${id}`,
      ],
      {
        entityType: 'TOSS_CASE',
        id,
        version: updated.version,
        updatedAt: updated.updatedAt.toISOString(),
        updatedBy: userId,
        action: 'updated',
      },
    );

    // 進捗(=ステータス)が「前確OK」(旧「アポイント」)に変わった場合、アポ詳細へ自動移行する。
    // トスの状況管理は進捗(TOSS_PROGRESS)に一本化したため、判定は progressStatusId を主にし、
    // 旧UI/Googleフォーム互換のため statusId=TOSS_APPOINTMENT でも発火させる。
    const changedToAppointment = async (): Promise<boolean> => {
      if (dto.progressStatusId && dto.progressStatusId !== existing.progressStatusId) {
        if (await this.statusResolver.isTossConversionProgress(dto.progressStatusId)) return true;
      }
      if (dto.statusId && dto.statusId !== existing.statusId) {
        if ((await this.statusResolver.internalCodeOf(dto.statusId)) === 'TOSS_APPOINTMENT') return true;
      }
      return false;
    };
    if (await changedToAppointment()) {
      await this.appointments.createFromTossAutomation(
        id,
        userId,
        initialPreContactAt ? new Date(initialPreContactAt) : undefined,
      );
    }

    return updated;
  }

  async bulkUpdate(dto: BulkUpdateTossCaseDto, userId: string) {
    const result = await this.prisma.tossCase.updateMany({
      where: { id: { in: dto.ids }, deletedAt: null },
      data: {
        ...(dto.statusId ? { statusId: dto.statusId } : {}),
        ...(dto.progressStatusId ? { progressStatusId: dto.progressStatusId } : {}),
        salesUserId: dto.salesUserId,
        updatedBy: userId,
        version: { increment: 1 },
      },
    });

    // 一括で「前確OK」へ変更した場合も自動移行を発火させる
    const toAppointment =
      (dto.progressStatusId && (await this.statusResolver.isTossConversionProgress(dto.progressStatusId))) ||
      (dto.statusId && (await this.statusResolver.internalCodeOf(dto.statusId)) === 'TOSS_APPOINTMENT');
    if (toAppointment) {
      for (const id of dto.ids) {
        await this.appointments.createFromTossAutomation(id, userId);
      }
    }

    return { updatedCount: result.count };
  }

  async softDelete(id: string, userId: string) {
    await this.prisma.tossCase.update({ where: { id }, data: { deletedAt: new Date(), updatedBy: userId } });
    return { ok: true };
  }

  /** 選択したトス案件の対象月(periodMonth)を移動する(前月案件の繰越操作) */
  async periodMove(ids: string[], periodMonth: string, userId: string) {
    const before = await this.prisma.tossCase.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, periodMonth: true },
    });
    const result = await this.prisma.tossCase.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { periodMonth, updatedBy: userId, version: { increment: 1 } },
    });
    await this.prisma.auditLog.create({
      data: {
        actorUserId: userId,
        action: 'toss_case.period_move',
        targetType: 'TOSS_CASE',
        targetId: ids.join(','),
        before: { rows: before },
        after: { periodMonth },
        success: true,
      },
    });
    return { ok: true, moved: result.count };
  }

  /** 複数のトス案件を論理削除する(一覧の右クリックメニューから) */
  async bulkDelete(ids: string[], userId: string) {
    const result = await this.prisma.tossCase.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { deletedAt: new Date(), updatedBy: userId },
    });
    return { ok: true, deleted: result.count };
  }

  /** 手動並び替え: 渡されたID配列の順で manualOrder を10刻みで振り直す(要望) */
  async reorder(ids: string[]) {
    await this.prisma.$transaction(
      ids.map((id, i) => this.prisma.tossCase.update({ where: { id }, data: { manualOrder: (i + 1) * 10 } })),
    );
    return { ok: true, count: ids.length };
  }

  /**
   * 対応中フラグ(架電中ボタン)の切替。二重架電防止のための全員共有フラグであり、
   * 他フィールドの編集とは独立させるため楽観ロック(version)の対象にはしない。
   */
  async setCallingFlag(id: string, active: boolean, userId: string) {
    await this.findOne(id);
    const updated = await this.prisma.tossCase.update({
      where: { id },
      data: {
        isCallingInProgress: active,
        callingByUserId: active ? userId : null,
        callingStartedAt: active ? new Date() : null,
      },
    });

    this.realtime.emitCaseUpdated(
      [
        'company:default',
        ...(updated.snapshotDepartmentId ? [`department:${updated.snapshotDepartmentId}`] : []),
        ...(updated.snapshotTeamId ? [`team:${updated.snapshotTeamId}`] : []),
        `toss:${id}`,
      ],
      {
        entityType: 'TOSS_CASE',
        id,
        version: updated.version,
        updatedAt: updated.updatedAt.toISOString(),
        updatedBy: userId,
        action: 'updated',
      },
    );

    return updated;
  }
}
