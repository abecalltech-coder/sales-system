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
import { periodMonthRange, previousPeriodMonth, toPeriodMonth } from '../common/utils/period.util';

/** 地域は住所の都道府県を優先し、取れないときは一括投入で取り込んだ地域を出す(要望) */
const prefectureOf = (t: { region?: string | null; customer?: { address?: string | null } | null }) =>
  extractPrefecture(t.customer?.address) ?? (t.region || null);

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
  async bulkCreate(rows: BulkCreateTossCaseRowDto[], actorUserId: string) {
    let count = 0;
    let appointmentCount = 0;
    for (const { appointmentMemo, ...row } of rows) {
      const tossCase = await this.create(row, actorUserId, { allowAnyAddress: true });
      count += 1;
      // 進捗が前確OKの行はアポ詳細も作る(要望)。本文は「アポFMT」列、無ければ通常どおりアポ詳細FMTから作る。
      // 過去分の取り込みなので、対象月はトスの月にそろえ、Meet の自動発行はしない
      if (row.progressStatusId && (await this.statusResolver.isTossConversionProgress(row.progressStatusId))) {
        await this.appointments.createFromTossAutomation(tossCase.id, actorUserId, undefined, {
          memo: appointmentMemo?.trim() || undefined,
          periodMonth: tossCase.periodMonth ?? undefined,
          skipMeet: true,
        });
        appointmentCount += 1;
      }
    }
    return { ok: true, count, appointmentCount };
  }

  async update(id: string, dto: UpdateTossCaseDto, userId: string) {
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
