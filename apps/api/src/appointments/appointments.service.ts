import { addManualKeys, manualKeySet, normStore, StoreQueue } from '../common/utils/manual-keys.util';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAppointmentDto, CreateAppointmentBulkRowDto, UpdateAppointmentDto } from './dto/appointment.dto';
import { SequenceService } from '../common/services/sequence.service';
import { StatusResolverService } from '../common/services/status-resolver.service';
import { CaseHistoryService } from '../common/services/case-history.service';
import { ContractsService } from '../contracts/contracts.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DealSyncService } from '../deals/deal-sync.service';
import { SystemSettingsService } from '../system-settings/system-settings.module';
import { GoogleCalendarService } from '../integrations/google-calendar/google-calendar.service';
import { toDateOrUndefined } from '../common/utils/date.util';
import { extractPrefecture } from '../common/utils/prefecture.util';
import { previousPeriodMonth, toPeriodMonth } from '../common/utils/period.util';
import {
  apoFormTokens,
  buildCalendarTitle,
  closerSurname,
  fillApoFormLines,
  formatJaDateTimeWithWeekday,
  isOnlineHook,
  markHomeProposal,
  renderTemplate,
} from './toss-appointment-automation.util';

@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sequence: SequenceService,
    private readonly statusResolver: StatusResolverService,
    private readonly caseHistory: CaseHistoryService,
    private readonly contracts: ContractsService,
    private readonly realtime: RealtimeService,
    private readonly systemSettings: SystemSettingsService,
    private readonly googleCalendar: GoogleCalendarService,
    private readonly dealSync: DealSyncService,
  ) {}

  async list(params: {
    page: number;
    pageSize: number;
    keyword?: string;
    statusId?: string;
    userId?: string;
    departmentId?: string;
    closerStatusId?: string;
    periodMonth?: string;
    includePrevMonth?: boolean;
    dateFrom?: string;
    dateTo?: string;
  }) {
    // 複数条件をAND配列で明示的に結合する(各条件が個別にOR句を持ちうるため、
    // 同じwhereオブジェクトに複数のORキーを直接spreadすると後勝ちで上書きされてしまう)。
    const andConditions: Prisma.AppointmentWhereInput[] = [];
    if (params.statusId) andConditions.push({ meetingStatusId: params.statusId });
    if (params.periodMonth) {
      if (params.includePrevMonth) {
        // 当月分 + 前月の未完了(まだエントリー(Contract)が作られていない)分を合流表示する(繰越)
        andConditions.push({
          OR: [
            { periodMonth: params.periodMonth },
            { periodMonth: previousPeriodMonth(params.periodMonth), contract: { is: null } },
          ],
        });
      } else {
        andConditions.push({ periodMonth: params.periodMonth });
      }
    }
    if (params.departmentId) andConditions.push({ snapshotDepartmentId: params.departmentId });
    if (params.closerStatusId) andConditions.push({ closerStatusId: params.closerStatusId });
    if (params.userId) {
      andConditions.push({ OR: [{ apoUserId: params.userId }, { meetingUserId: params.userId }, { fieldSalesUserId: params.userId }] });
    }
    if (params.dateFrom || params.dateTo) {
      const range = {
        ...(params.dateFrom ? { gte: new Date(params.dateFrom) } : {}),
        ...(params.dateTo ? { lte: new Date(params.dateTo) } : {}),
      };
      // CLカレンダーは商談予定に加え、前連予定(30分ブロック)も表示するため、
      // どちらかが表示範囲に入っていればヒットさせる。
      andConditions.push({ OR: [{ meetingStartAt: range }, { preContactAt: range }] });
    }
    if (params.keyword) {
      andConditions.push({
        OR: [
          { caseNumber: { contains: params.keyword, mode: 'insensitive' } },
          { customer: { is: { corporateName: { contains: params.keyword, mode: 'insensitive' } } } },
        ],
      });
    }
    const where: Prisma.AppointmentWhereInput = {
      deletedAt: null,
      ...(andConditions.length ? { AND: andConditions } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        // 商談日時が近い順に上から並べる(未設定は末尾)。要望: 商談日時順で自動並び替え。
        orderBy: [{ meetingStartAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        include: { customer: true, contract: { select: { id: true, caseNumber: true } } },
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return {
      items: items.map((item) => ({
        ...item,
        storeName: item.customer?.corporateName ?? null,
        prefecture: extractPrefecture(item.customer?.address),
      })),
      total,
      page: params.page,
      pageSize: params.pageSize,
    };
  }

  async findOne(id: string) {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id, deletedAt: null },
      include: { visits: true, contract: true, customer: true },
    });
    if (!appointment) throw new NotFoundException('アポ案件が見つかりません');
    return { ...appointment, storeName: appointment.customer?.corporateName ?? null, prefecture: extractPrefecture(appointment.customer?.address) };
  }

  /**
   * トス案件のステータスがTOSS_APPOINTMENTになった際の自動移行(セクション10)。
   * idempotencyKey = tossCaseId により二重作成を防止する。
   * Googleカレンダー/Meet連携はPhase5でWorkerジョブとして実装するため、
   * ここではcalendarSyncStatus=NOT_SYNCEDのまま作成する。
   */
  async createFromTossAutomation(
    tossCaseId: string,
    actorUserId?: string,
    preContactAt?: Date,
    // トス一括投入(過去分)用: 本文の指定・対象月の指定・Meet 自動発行をしない
    opts: { memo?: string; periodMonth?: string; skipMeet?: boolean } = {},
  ) {
    const existing = await this.prisma.appointment.findUnique({ where: { tossCaseId } });
    if (existing) return existing; // 冪等: 既に作成済みなら何もしない

    const tossCase = await this.prisma.tossCase.findUniqueOrThrow({ where: { id: tossCaseId } });
    const meetingStatusId = await this.statusResolver.resolveId('APPOINTMENT', 'APO_CONFIRMED');
    // トスから入ってきたアポ案件の進捗初期値は新規訪問で統一する(要望)
    const progressStatusId = await this.statusResolver.resolveId('APPOINTMENT_PROGRESS', 'PROG_NEW_VISIT');
    // 案件番号・案件名はトス案件からそのまま引き継ぐ(要望: トス/アポ/成約で番号・名称を統一する)

    // フック(商談形式)。トス側でプルダウン選択された表示名がそのまま入る(既定はGoogleフォーム等からの自由文言)。
    const hook = tossCase.hook ?? '';
    const isOnline = hook === 'HPZOOM';

    const [customer, departmentStatus, preConfirmStatus, zoomTemplate, visitTemplate] = await Promise.all([
      tossCase.customerId ? this.prisma.customer.findUnique({ where: { id: tossCase.customerId } }) : Promise.resolve(null),
      // トスの部署は自由記述になったため、id / 表示名 の両方で DEPARTMENT_BRANCH を照合する
      tossCase.department
        ? this.prisma.statusMaster.findFirst({
            where: {
              OR: [
                { id: tossCase.department },
                { category: 'DEPARTMENT_BRANCH', displayName: tossCase.department },
              ],
            },
          })
        : Promise.resolve(null),
      tossCase.preConfirmStatusId ? this.prisma.statusMaster.findUnique({ where: { id: tossCase.preConfirmStatusId } }) : Promise.resolve(null),
      this.systemSettings.getOne('tossAppointmentMemoTemplate'),
      this.systemSettings.getOne('tossAppointmentMemoTemplateVisit'),
    ]);

    const prefecture = extractPrefecture(customer?.address);

    const calendarTitle = buildCalendarTitle({
      departmentLabel: departmentStatus?.displayName ?? '',
      closerSurname: '',
      prefecture,
      hook,
      storeName: customer?.corporateName ?? '(店舗名未設定)',
    });
    // カレンダー色は案件へ複写せず、表示時にマスタの部署色(訪問/オンライン)を使う(要望: マスタの色が反映されない)

    // 詳細フォーマット(備考の雛形)はフックから自動選択: HPZOOM=オンライン用、それ以外=訪問用(要望)
    const memoTemplate = isOnline ? zoomTemplate : visitTemplate;

    const memo = opts.memo
      ?? (typeof memoTemplate === 'string'
        ? renderTemplate(memoTemplate, {
            acquisitionAngle: hook,
            nextActionAt: formatJaDateTimeWithWeekday(tossCase.nextActionAt),
            meetingAt: formatJaDateTimeWithWeekday(tossCase.confirmedStartAt),
            storeName: customer?.corporateName ?? '',
            address: customer?.address ?? '',
            industry: tossCase.industry ?? '',
            storePhone: customer?.phone ?? '',
            contactName: customer?.contactName ?? '',
            apStaffName: tossCase.apStaffName ?? '',
            preConfirmName: preConfirmStatus?.displayName ?? '',
            listName: tossCase.listName ?? '',
            preContactAt: formatJaDateTimeWithWeekday(preContactAt),
            hook: tossCase.hook ?? '',
            meetingUrl: '',
          })
        : undefined);

    try {
      const appointment = await this.prisma.appointment.create({
        data: {
          caseNumber: tossCase.caseNumber,
          caseName: tossCase.caseName,
          tossCaseId,
          customerId: tossCase.customerId,
          snapshotDepartmentId: tossCase.snapshotDepartmentId,
          snapshotTeamId: tossCase.snapshotTeamId,
          apoUserId: tossCase.tossUserId,
          meetingUserId: tossCase.salesUserId,
          fieldSalesUserId: tossCase.fieldSalesUserId,
          meetingStartAt: tossCase.confirmedStartAt,
          meetingEndAt: tossCase.confirmedEndAt,
          visitAddress: undefined,
          // HPZOOM=オンライン、それ以外=訪問
          meetingType: isOnline ? 'GOOGLE_MEET' : 'VISIT',
          meetingStatusId,
          progressStatusId,
          idempotencyKey: tossCaseId,
          preContactAt,
          // 対象月は前連日時 → 商談日時 → 現在 の順で確定
          periodMonth: opts.periodMonth ?? toPeriodMonth(preContactAt ?? tossCase.confirmedStartAt ?? new Date()),
          calendarTitle,
          memo,
          // トスとアポで項目名・意味が共通の欄はそのまま引き継ぐ(要望)。
          // ただし備考はトス側の通話メモとアポ側のメモが別用途のため引き継がない(上記テンプレートで別途生成する)
          apStaffName: tossCase.apStaffName,
          department: tossCase.department,
          listName: tossCase.listName,
          industry: tossCase.industry,
          hook: tossCase.hook,
          existingContract: tossCase.existingContract,
          preConfirmStatusId: await this.appointmentPreConfirmId(preConfirmStatus),
          createdBy: actorUserId,
          updatedBy: actorUserId,
        },
      });
      await this.caseHistory.record({
        entityType: 'APPOINTMENT',
        entityId: appointment.id,
        field: 'created',
        before: null,
        after: { fromTossCaseId: tossCaseId },
        changedBy: actorUserId,
      });

      // 作成しただけではリアルタイム同期が発火せず、アポ一覧を開いていても
      // 手動リロードしないと表示されなかったため、他の作成/更新系と同様にemitする(要望)
      this.realtime.emitCaseUpdated(
        [
          'company:default',
          ...(appointment.snapshotDepartmentId ? [`department:${appointment.snapshotDepartmentId}`] : []),
          `appointment:${appointment.id}`,
        ],
        {
          entityType: 'APPOINTMENT',
          id: appointment.id,
          version: appointment.version,
          updatedAt: appointment.updatedAt.toISOString(),
          updatedBy: actorUserId,
          action: 'created',
        },
      );

      // HPZOOM(=Google Meet)なら、Googleカレンダー連携済みのときだけMeetのURLを自動発行し
      // meetingUrl・備考へ反映する(未連携なら何もしない)。
      if (isOnline && !opts.skipMeet) {
        await this.googleCalendar.tryAutoCreateMeet(appointment.id, calendarTitle || 'オンライン商談');
      }

      return this.prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } });
    } catch (err) {
      // 一意制約違反(並行実行での二重作成)は既存レコードを返して冪等性を保つ
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.warn(`Appointment already exists for tossCaseId=${tossCaseId} (race condition handled)`);
        return this.prisma.appointment.findUniqueOrThrow({ where: { tossCaseId } });
      }
      throw err;
    }
  }

  /**
   * アポ登録フォームからアポ詳細を単品で作る(要望: トスを通さずに作成)。
   * 備考の雛形・カレンダー題名・HPZOOMのMeet発行はトス→アポ変換(createFromTossAutomation)と揃える。
   * 月次サマリー・部署別サマリーのアポ件数にも入る(AP=apoUserId/apStaffName で集計される)。
   */
  async createStandalone(
    input: {
      corporateName?: string;
      phone?: string;
      address?: string;
      contactName?: string;
      department?: string;
      hook?: string;
      apStaffName?: string;
      preConfirmName?: string;
      closerName?: string;
      industry?: string;
      listName?: string;
      existingContract?: string;
      meetingStartAt?: Date;
      preContactAt?: Date;
      memo?: string;
      /** 以下はアポ詳細の本文にだけ入る項目(要望) */
      acquisitionAngle?: string;
      nextActionAt?: Date;
      mobilePhone?: string;
      contactAge?: string;
      contactGender?: string;
      charge?: string;
      billPrep?: string;
      corporateType?: string;
      outOfScope?: string;
      pointsJuryo?: string;
      pointsDoryoku?: string;
      proposal?: string;
      smsTo?: string;
      storeHp?: string;
      nearestStation?: string;
      walkMinutes?: string;
    },
    actorUserId: string,
  ) {
    const hook = input.hook ?? '';
    // フックは自由入力のため、全角・小文字・空白の違いがあっても HPZOOM ならオンライン扱いにする
    const isOnline = isOnlineHook(hook);
    const [meetingStatusId, progressStatusId, actor, apUser, departmentStatus, preConfirmStatus, closerStatus, zoomTemplate, visitTemplate] =
      await Promise.all([
        this.statusResolver.resolveId('APPOINTMENT', 'APO_CONFIRMED'),
        this.statusResolver.resolveId('APPOINTMENT_PROGRESS', 'PROG_NEW_VISIT').catch(() => undefined),
        this.prisma.user.findUnique({ where: { id: actorUserId }, select: { departmentId: true, teamId: true } }),
        input.apStaffName ? this.prisma.user.findFirst({ where: { name: input.apStaffName, deletedAt: null }, select: { id: true } }) : null,
        input.department
          ? this.prisma.statusMaster.findFirst({ where: { category: 'DEPARTMENT_BRANCH', OR: [{ id: input.department }, { displayName: input.department }] } })
          : null,
        input.preConfirmName ? this.prisma.statusMaster.findFirst({ where: { category: 'TOSS_PRE_CONFIRM', displayName: input.preConfirmName } }) : null,
        input.closerName
          ? this.prisma.statusMaster.findFirst({ where: { category: { startsWith: 'APPOINTMENT_CLOSER' }, displayName: input.closerName } })
          : null,
        this.systemSettings.getOne('tossAppointmentMemoTemplate'),
        this.systemSettings.getOne('tossAppointmentMemoTemplateVisit'),
      ]);

    const storeName = input.corporateName ?? '';
    const calendarTitle = buildCalendarTitle({
      departmentLabel: departmentStatus?.displayName ?? input.department ?? '',
      closerSurname: closerSurname(closerStatus?.displayName),
      prefecture: extractPrefecture(input.address),
      hook,
      storeName: storeName || '(店舗名未設定)',
      home: input.proposal === '自宅',
    });
    const memoTemplate = isOnline ? zoomTemplate : visitTemplate;
    const rendered =
      typeof memoTemplate === 'string'
        ? renderTemplate(memoTemplate, {
            acquisitionAngle: input.acquisitionAngle ?? '',
            nextActionAt: formatJaDateTimeWithWeekday(input.nextActionAt),
            meetingAt: formatJaDateTimeWithWeekday(input.meetingStartAt),
            storeName,
            address: input.address ?? '',
            industry: input.industry ?? '',
            storePhone: input.phone ?? '',
            contactName: input.contactName ?? '',
            apStaffName: input.apStaffName ?? '',
            preConfirmName: preConfirmStatus?.displayName ?? '',
            listName: input.listName ?? '',
            preContactAt: formatJaDateTimeWithWeekday(input.preContactAt),
            hook,
            meetingUrl: '',
            ...apoFormTokens(input),
          })
        : '';
    const filled = fillApoFormLines(rendered, input);
    // 提案が自宅なら、本文の一番最初の【フック】の前に★を付ける(要望)
    const marked = input.proposal === '自宅' && filled ? markHomeProposal(filled) : filled;
    const memo = [marked, input.memo].filter((s) => s && s.trim()).join('\n\n') || undefined;

    const customer =
      storeName || input.phone || input.address || input.contactName
        ? await this.prisma.customer.create({
            data: {
              corporateName: storeName || undefined,
              phone: input.phone,
              address: input.address,
              contactName: input.contactName,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
          })
        : null;

    const appointment = await this.prisma.appointment.create({
      data: {
        caseNumber: await this.sequence.nextCaseNumber('APPOINTMENT'),
        caseName: storeName || undefined,
        customerId: customer?.id,
        snapshotDepartmentId: actor?.departmentId,
        snapshotTeamId: actor?.teamId,
        apoUserId: apUser?.id ?? actorUserId,
        meetingStartAt: input.meetingStartAt,
        meetingType: isOnline ? 'GOOGLE_MEET' : 'VISIT',
        meetingStatusId,
        progressStatusId,
        // アポ登録フォームで作ったものを「自分が登録したアポ詳細」として探せるように印を付ける
        idempotencyKey: `apo-form:${randomUUID()}`,
        preContactAt: input.preContactAt,
        periodMonth: toPeriodMonth(input.preContactAt ?? input.meetingStartAt ?? new Date()),
        calendarTitle,
        memo,
        apStaffName: input.apStaffName,
        department: departmentStatus?.id ?? input.department,
        listName: input.listName,
        industry: input.industry,
        hook: input.hook,
        existingContract: input.existingContract,
        proposalLocation: input.proposal,
        closerStatusId: closerStatus?.id,
        preConfirmStatusId: await this.appointmentPreConfirmId(preConfirmStatus),
        createdBy: actorUserId,
        updatedBy: actorUserId,
      },
    });
    await this.caseHistory.record({
      entityType: 'APPOINTMENT',
      entityId: appointment.id,
      field: 'created',
      before: null,
      after: { source: 'APO_FORM' },
      changedBy: actorUserId,
    });
    this.emitCreated(appointment, actorUserId);
    if (isOnline) await this.googleCalendar.tryAutoCreateMeet(appointment.id, calendarTitle || 'オンライン商談');
    return this.prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: { customer: true } });
  }

  /** アポ登録フォームで作ったアポ詳細(管理者は全員分、それ以外は自分が登録したもの) */
  listFromApoForm(actorUserId: string) {
    return this.prisma.appointment.findMany({
      where: { deletedAt: null, idempotencyKey: { startsWith: 'apo-form:' }, createdBy: actorUserId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        caseNumber: true,
        memo: true,
        hook: true,
        apStaffName: true,
        meetingStartAt: true,
        createdAt: true,
        createdBy: true,
        version: true,
        customer: { select: { corporateName: true } },
      },
    });
  }

  /** アポ登録フォームで作ったアポ詳細のうち本人が作ったもの(要望: 他のユーザーと共有しない。管理者も自分の分だけ) */
  private async ownApoForm(id: string, actorUserId: string) {
    const existing = await this.prisma.appointment.findFirst({
      where: { id, deletedAt: null, idempotencyKey: { startsWith: 'apo-form:' }, createdBy: actorUserId },
    });
    if (!existing) throw new NotFoundException('アポ詳細が見つかりません');
    return existing;
  }

  /** アポ登録フォームで作ったアポ詳細の本文(備考)を直す。本人のものだけ */
  async updateApoFormMemo(id: string, memo: string, actorUserId: string) {
    const existing = await this.ownApoForm(id, actorUserId);
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { memo, updatedBy: actorUserId, version: { increment: 1 } },
    });
    await this.caseHistory.record({
      entityType: 'APPOINTMENT',
      entityId: id,
      field: 'memo',
      before: existing.memo,
      after: memo,
      changedBy: actorUserId,
    });
    this.realtime.emitCaseUpdated(
      ['company:default', ...(updated.snapshotDepartmentId ? [`department:${updated.snapshotDepartmentId}`] : []), `appointment:${id}`],
      { entityType: 'APPOINTMENT', id, version: updated.version, updatedAt: updated.updatedAt.toISOString(), updatedBy: actorUserId, action: 'updated' },
    );
    return { id, memo: updated.memo, version: updated.version };
  }

  /** アポ登録フォームで作ったアポ詳細を削除する(要望)。本人のものだけ。一覧の削除と同じく論理削除 */
  async removeApoForm(id: string, actorUserId: string) {
    await this.ownApoForm(id, actorUserId);
    // 操作ログは DELETE リクエストとして監査インターセプターが記録する
    const deleted = await this.prisma.appointment.update({
      where: { id },
      data: { deletedAt: new Date(), updatedBy: actorUserId, version: { increment: 1 } },
    });
    this.realtime.emitCaseUpdated(
      ['company:default', ...(deleted.snapshotDepartmentId ? [`department:${deleted.snapshotDepartmentId}`] : []), `appointment:${id}`],
      { entityType: 'APPOINTMENT', id, version: deleted.version, updatedAt: deleted.updatedAt.toISOString(), updatedBy: actorUserId, action: 'deleted' },
    );
    return { ok: true };
  }

  private emitCreated(appointment: { id: string; snapshotDepartmentId: string | null; version: number; updatedAt: Date }, actorUserId: string) {
    this.realtime.emitCaseUpdated(
      ['company:default', ...(appointment.snapshotDepartmentId ? [`department:${appointment.snapshotDepartmentId}`] : []), `appointment:${appointment.id}`],
      {
        entityType: 'APPOINTMENT',
        id: appointment.id,
        version: appointment.version,
        updatedAt: appointment.updatedAt.toISOString(),
        updatedBy: actorUserId,
        action: 'created',
      },
    );
  }

  /** CLカレンダーから直接予定を作成する(トス経由の自動作成ルートとは別、セクション追加要望) */
  async create(dto: CreateAppointmentDto, userId: string) {
    const caseNumber = await this.sequence.nextCaseNumber('APPOINTMENT');
    const meetingStatusId = await this.statusResolver.resolveId('APPOINTMENT', 'APO_CONFIRMED');
    // CLカレンダーからの直接作成も進捗は「新規」から始める
    const progressStatusId = await this.statusResolver.resolveId('APPOINTMENT_PROGRESS', 'PROG_NEW_VISIT').catch(() => undefined);

    let customerId: string | undefined;
    if (dto.corporateName) {
      const customer = await this.prisma.customer.create({
        data: { corporateName: dto.corporateName, createdBy: userId, updatedBy: userId },
      });
      customerId = customer.id;
    }

    const appointment = await this.prisma.appointment.create({
      data: {
        caseNumber,
        customerId,
        progressStatusId,
        snapshotDepartmentId: dto.snapshotDepartmentId,
        meetingUserId: dto.meetingUserId,
        fieldSalesUserId: dto.fieldSalesUserId,
        closerStatusId: dto.closerStatusId,
        meetingStartAt: new Date(dto.meetingStartAt),
        meetingEndAt: dto.meetingEndAt ? new Date(dto.meetingEndAt) : undefined,
        meetingType: dto.meetingType,
        visitAddress: dto.visitAddress,
        calendarColor: dto.calendarColor || undefined,
        calendarTitleCustom: dto.calendarTitleCustom?.trim() || undefined,
        reminderEnabled: dto.reminderEnabled,
        reminderMinutesBefore: dto.reminderMinutesBefore,
        memo: dto.memo,
        meetingStatusId,
        idempotencyKey: randomUUID(),
        periodMonth: toPeriodMonth(dto.meetingStartAt ? new Date(dto.meetingStartAt) : new Date()),
        createdBy: userId,
        updatedBy: userId,
      },
      include: { customer: true },
    });

    await this.caseHistory.record({
      entityType: 'APPOINTMENT',
      entityId: appointment.id,
      field: 'created',
      before: null,
      after: { source: 'CL_CALENDAR' },
      changedBy: userId,
    });

    this.realtime.emitCaseUpdated(
      [
        'company:default',
        ...(appointment.snapshotDepartmentId ? [`department:${appointment.snapshotDepartmentId}`] : []),
        `appointment:${appointment.id}`,
      ],
      {
        entityType: 'APPOINTMENT',
        id: appointment.id,
        version: appointment.version,
        updatedAt: appointment.updatedAt.toISOString(),
        updatedBy: userId,
        action: 'created',
      },
    );

    return { ...appointment, storeName: appointment.customer?.corporateName ?? null, prefecture: extractPrefecture(appointment.customer?.address) };
  }

  /**
   * 一括投入(要望): 外部シートを貼り付けてまとめてアポ詳細を作成する。
   * 通常のcreate()はCLカレンダーからの直接作成用で項目が少ないため、ここでは
   * アポ実績項目を直接指定してレコードを作る。顧客作成・採番など副作用が多く
   * $transactionにまとめづらいため、1件ずつ順に作成する(トス側のbulkCreate()と同様)。
   */
  async bulkCreate(rows: CreateAppointmentBulkRowDto[], actorUserId: string, targetPeriodMonth?: string, replace = false) {
    const meetingStatusId = await this.statusResolver.resolveId('APPOINTMENT', 'APO_CONFIRMED');
    // 進捗が空欄の行は「新規」にする(要望: 新規がアポ実績に出ない)
    const newProgressId = await this.statusResolver.resolveId('APPOINTMENT_PROGRESS', 'PROG_NEW_VISIT').catch(() => undefined);
    let count = 0;
    let updatedCount = 0;

    // 入れ直し(要望): 選んだ月の今ある行を、店舗名が同じ貼った行と同じ行として中身を置き換える(手打ちで直した項目は残す)。
    // 貼った表に無い行は一覧から外す(論理削除)
    const month = targetPeriodMonth;
    const doReplace = replace && !!month;
    const existingRows = doReplace
      ? await this.prisma.appointment.findMany({
          where: { periodMonth: month, deletedAt: null },
          include: { customer: true },
          orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }],
        })
      : [];
    const queue = new StoreQueue(existingRows, (a) => normStore(a.customer?.corporateName));
    const used = new Set<string>();

    for (const dto of rows) {
      if (doReplace) {
        const hit = queue.take(normStore(dto.corporateName));
        if (hit) {
          used.add(hit.id);
          await this.replaceFromBulkRow(hit, dto, actorUserId, newProgressId);
          updatedCount += 1;
          continue;
        }
      }
      const caseNumber = await this.sequence.nextCaseNumber('APPOINTMENT');

      let customerId: string | undefined;
      if (dto.corporateName || dto.contactName || dto.phone || dto.address || dto.email) {
        const customer = await this.prisma.customer.create({
          data: {
            corporateName: dto.corporateName,
            contactName: dto.contactName,
            phone: dto.phone,
            address: dto.address,
            email: dto.email,
            createdBy: actorUserId,
            updatedBy: actorUserId,
          },
        });
        customerId = customer.id;
      }

      const meetingStartAt = dto.meetingStartAt ? new Date(dto.meetingStartAt) : undefined;
      const createdAt = dto.createdAt ? new Date(dto.createdAt) : undefined;

      await this.prisma.appointment.create({
        data: {
          caseNumber,
          customerId,
          apStaffName: dto.apStaffName,
          preConfirmStatusId: dto.preConfirmStatusId,
          preContactStatusId: dto.preContactStatusId,
          closerStatusId: dto.closerStatusId,
          hook: dto.hook,
          department: dto.department,
          memo: dto.memo,
          industry: dto.industry,
          importantMattersOkAt: dto.importantMattersOkAt ? new Date(dto.importantMattersOkAt) : undefined,
          electronicContractAt: dto.electronicContractAt ? new Date(dto.electronicContractAt) : undefined,
          nextActionAt: dto.nextActionAt ? new Date(dto.nextActionAt) : undefined,
          typeStatusId: dto.typeStatusId,
          progressStatusId: dto.progressStatusId ?? newProgressId,
          listName: dto.listName,
          acquisitionMethodStatusId: dto.acquisitionMethodStatusId,
          proposalLocation: dto.proposalLocation,
          existingContract: dto.existingContract,
          anshinBizProposed: dto.anshinBizProposed,
          anshinBizStatusId: dto.anshinBizStatusId,
          anshinBizLostReasonStatusId: dto.anshinBizLostReasonStatusId,
          anshinBizPoints: dto.anshinBizPoints,
          mobileProposed: dto.mobileProposed,
          mobileStatusId: dto.mobileStatusId,
          mobileLostReasonStatusId: dto.mobileLostReasonStatusId,
          funfoProposed: dto.funfoProposed,
          funfoStatusId: dto.funfoStatusId,
          funfoLostReasonStatusId: dto.funfoLostReasonStatusId,
          simplePreConfirm: dto.simplePreConfirm,
          deductionNote: dto.deductionNote,
          consentFormTypeStatusId: dto.consentFormTypeStatusId,
          deliveryMethodStatusId: dto.deliveryMethodStatusId,
          deliveryStatusStatusId: dto.deliveryStatusStatusId,
          deliveredAt: dto.deliveredAt ? new Date(dto.deliveredAt) : undefined,
          specialNotes: dto.specialNotes,
          meetingStartAt,
          meetingStatusId,
          idempotencyKey: randomUUID(),
          createdAt,
          periodMonth: targetPeriodMonth ?? toPeriodMonth(createdAt ?? meetingStartAt ?? new Date()),
          createdBy: actorUserId,
          updatedBy: actorUserId,
        },
      });
      count += 1;
    }
    let removed = 0;
    if (doReplace) {
      const leftover = existingRows.filter((a) => !used.has(a.id)).map((a) => a.id);
      if (leftover.length > 0) {
        const r = await this.prisma.appointment.updateMany({
          where: { id: { in: leftover }, deletedAt: null },
          data: { deletedAt: new Date(), updatedBy: actorUserId },
        });
        removed = r.count;
      }
    }
    this.dealSync.request(targetPeriodMonth ?? toPeriodMonth(new Date()));
    return { ok: true, count, updated: updatedCount, removed };
  }

  /**
   * 入れ直し(要望): 今ある行の中身を貼った表の値に置き換える。貼った表で空の欄は空にする。
   * 手打ちで直した項目(manualKeys)は置き換えない。行のID・カレンダー連携・案件管理との結びつきは変えない。
   */
  private async replaceFromBulkRow(
    hit: { id: string; customerId: string | null; manualKeys: unknown },
    dto: CreateAppointmentBulkRowDto,
    actorUserId: string,
    newProgressId: string | undefined,
  ) {
    const manual = manualKeySet(hit.manualKeys);
    const data: Record<string, unknown> = {};
    const set = (key: string, value: unknown) => {
      if (!manual.has(key)) data[key] = value;
    };
    const d = dto as unknown as Record<string, unknown>;
    for (const k of [
      'apStaffName', 'preConfirmStatusId', 'preContactStatusId', 'closerStatusId', 'hook', 'department', 'memo', 'industry',
      'typeStatusId', 'listName', 'acquisitionMethodStatusId', 'proposalLocation', 'existingContract',
      'anshinBizStatusId', 'anshinBizLostReasonStatusId', 'mobileStatusId', 'mobileLostReasonStatusId',
      'funfoStatusId', 'funfoLostReasonStatusId', 'simplePreConfirm', 'deductionNote', 'consentFormTypeStatusId',
      'deliveryMethodStatusId', 'deliveryStatusStatusId', 'specialNotes',
    ]) {
      set(k, (d[k] as string | undefined) ?? null);
    }
    set('progressStatusId', dto.progressStatusId ?? newProgressId ?? null);
    set('anshinBizPoints', dto.anshinBizPoints ?? null);
    for (const k of ['anshinBizProposed', 'mobileProposed', 'funfoProposed']) set(k, (d[k] as boolean | undefined) ?? false);
    for (const k of ['importantMattersOkAt', 'electronicContractAt', 'nextActionAt', 'deliveredAt', 'meetingStartAt']) {
      set(k, d[k] ? new Date(d[k] as string) : null);
    }
    if (dto.createdAt) set('createdAt', new Date(dto.createdAt));

    const customer: Record<string, string | null> = {};
    for (const k of ['corporateName', 'contactName', 'phone', 'address', 'email']) {
      if (!manual.has(k)) customer[k] = (d[k] as string | undefined) ?? null;
    }
    let customerId = hit.customerId;
    if (customerId) {
      await this.prisma.customer.update({ where: { id: customerId }, data: { ...customer, updatedBy: actorUserId, version: { increment: 1 } } });
    } else if (Object.values(customer).some((v) => v)) {
      const c = await this.prisma.customer.create({ data: { ...customer, createdBy: actorUserId, updatedBy: actorUserId } });
      customerId = c.id;
    }
    await this.prisma.appointment.update({
      where: { id: hit.id },
      data: { ...(data as Prisma.AppointmentUncheckedUpdateInput), customerId, updatedBy: actorUserId, version: { increment: 1 } },
    });
  }

  /** 部署ラベル・CL名字・都道府県・フック・店舗名からカレンダー題名を組み立てる(表示側と規則を揃える) */
  private async composeCalendarTitle(params: {
    departmentBranchId: string | null;
    closerStatusId: string | null;
    hook: string | null;
    prefecture: string | null;
    storeName: string | null;
    home?: boolean;
  }): Promise<string> {
    const [branch, closer] = await Promise.all([
      params.departmentBranchId ? this.prisma.statusMaster.findUnique({ where: { id: params.departmentBranchId } }) : null,
      params.closerStatusId ? this.prisma.statusMaster.findUnique({ where: { id: params.closerStatusId } }) : null,
    ]);
    return buildCalendarTitle({
      departmentLabel: branch?.displayName ?? '',
      closerSurname: closerSurname(closer?.displayName),
      prefecture: params.prefecture,
      hook: params.hook ?? '',
      storeName: params.storeName ?? '(店舗名未設定)',
      home: params.home,
    });
  }

  /** manual=true は画面での手打ち(直した項目を記録して、一括投入の入れ直しでも優先する) */
  async update(id: string, dto: UpdateAppointmentDto, userId: string, manual = false) {
    const existing = await this.findOne(id);
    if (existing.version !== dto.version) {
      throw new ConflictException({ message: '他のユーザーがこのデータを更新しています', latest: existing });
    }

    const pick = <K extends keyof UpdateAppointmentDto>(key: K, fallback: unknown) =>
      dto[key] !== undefined ? dto[key] : fallback;

    // 題名に影響する項目(部署ブランチ・CL・フック・店舗名・住所)が変わりうるので毎回組み立て直す。
    const nextCalendarTitle = await this.composeCalendarTitle({
      departmentBranchId: pick('department', existing.department) as string | null,
      closerStatusId: pick('closerStatusId', existing.closerStatusId) as string | null,
      hook: pick('hook', existing.hook) as string | null,
      prefecture:
        dto.address !== undefined ? extractPrefecture(dto.address) : extractPrefecture(existing.customer?.address ?? undefined),
      storeName: (dto.corporateName !== undefined ? dto.corporateName : existing.customer?.corporateName ?? existing.storeName) as string | null,
      home: pick('proposalLocation', existing.proposalLocation) === '自宅',
    });

    const {
      version,
      meetingStartAt,
      meetingEndAt,
      nextActionAt,
      importantMattersOkAt,
      electronicContractAt,
      deliveredAt,
      preContactAt,
      corporateName,
      contactName,
      phone,
      address,
      email,
      ...rest
    } = dto;

    const hasCustomerChanges =
      corporateName !== undefined || contactName !== undefined || phone !== undefined || address !== undefined || email !== undefined;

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
              ...(email !== undefined ? { email } : {}),
              updatedBy: userId,
              version: { increment: 1 },
            },
          });
        } else {
          const customer = await tx.customer.create({
            data: { corporateName, contactName, phone, address, email, createdBy: userId, updatedBy: userId },
          });
          customerId = customer.id;
        }
      }

      const result = await tx.appointment.updateMany({
        where: { id, version },
        data: {
          ...rest,
          ...(hasCustomerChanges && !existing.customerId ? { customerId } : {}),
          calendarTitle: nextCalendarTitle,
          ...(dto.calendarTitleCustom !== undefined ? { calendarTitleCustom: dto.calendarTitleCustom?.trim() || null } : {}),
          meetingStartAt: toDateOrUndefined(meetingStartAt),
          meetingEndAt: toDateOrUndefined(meetingEndAt),
          nextActionAt: toDateOrUndefined(nextActionAt),
          importantMattersOkAt: toDateOrUndefined(importantMattersOkAt),
          electronicContractAt: toDateOrUndefined(electronicContractAt),
          deliveredAt: toDateOrUndefined(deliveredAt),
          preContactAt: toDateOrUndefined(preContactAt),
          ...(manual ? { manualKeys: addManualKeys(existing.manualKeys, dto as unknown as Record<string, unknown>) } : {}),
          updatedBy: userId,
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictException('他のユーザーがこのデータを更新しています');
      return tx.appointment.findUniqueOrThrow({ where: { id }, include: { customer: true } });
    });

    await this.caseHistory.recordDiff('APPOINTMENT', id, existing, updated, userId);

    this.realtime.emitCaseUpdated(
      [
        'company:default',
        ...(updated.snapshotDepartmentId ? [`department:${updated.snapshotDepartmentId}`] : []),
        ...(updated.snapshotTeamId ? [`team:${updated.snapshotTeamId}`] : []),
        `appointment:${id}`,
      ],
      {
        entityType: 'APPOINTMENT',
        id,
        version: updated.version,
        updatedAt: updated.updatedAt.toISOString(),
        updatedBy: userId,
        action: 'updated',
      },
    );

    // ET実績はET実績側の一括投入で入れるため、進捗がETになってもET管理へは自動で移さない(要望)
    // 案件管理へは自動反映(進捗が ET / 成約 のアポ実績。要望)
    this.dealSync.request(updated.periodMonth);

    return updated;
  }

  /** 手動並び替え: 渡されたID配列の順で manualOrder を10刻みで振り直す(要望) */
  async reorder(ids: string[]) {
    await this.prisma.$transaction(
      ids.map((id, i) => this.prisma.appointment.update({ where: { id }, data: { manualOrder: (i + 1) * 10 } })),
    );
    return { ok: true, count: ids.length };
  }

  /** 選択したアポ詳細の対象月(periodMonth)を移動する(前月案件の繰越操作) */
  async periodMove(ids: string[], periodMonth: string, userId: string) {
    const before = await this.prisma.appointment.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, periodMonth: true },
    });
    const result = await this.prisma.appointment.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { periodMonth, updatedBy: userId, version: { increment: 1 } },
    });
    await this.prisma.auditLog.create({
      data: {
        actorUserId: userId,
        action: 'appointment.period_move',
        targetType: 'APPOINTMENT',
        targetId: ids.join(','),
        before: { rows: before },
        after: { periodMonth },
        success: true,
      },
    });
    for (const m of new Set([periodMonth, ...before.map((b) => b.periodMonth)])) this.dealSync.request(m);
    return { ok: true, moved: result.count };
  }

  /** 複数のアポ詳細を論理削除する(一覧の右クリックメニューから) */
  async bulkDelete(ids: string[], userId: string) {
    const result = await this.prisma.appointment.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { deletedAt: new Date(), updatedBy: userId },
    });
    return { ok: true, deleted: result.count };
  }

  /** Googleカレンダー連携の再実行(Phase5でWorkerジョブとして実装。ここではステータスのみ更新可能にしておく) */
  async retryCalendarSync(id: string) {
    await this.findOne(id);
    await this.prisma.appointment.update({
      where: { id },
      data: { calendarSyncStatus: 'SYNCING', calendarSyncError: null },
    });
    return { ok: true, message: 'カレンダー再連携ジョブをキューへ投入しました(Phase5実装予定)' };
  }

  /**
   * 前確の「共通」がオフ(アポ実績で独立)なら、トスで選んだ前確をアポ用の同名の選択肢へ置き換える(無ければ作る)。
   */
  private async appointmentPreConfirmId(preConfirm: { id: string; internalCode: string; displayName: string } | null) {
    if (!preConfirm) return null;
    const setting = await this.prisma.systemSetting.findUnique({ where: { key: 'masterShareOff' } });
    const off = Array.isArray(setting?.value) ? (setting!.value as string[]) : [];
    if (!off.includes('TOSS_PRE_CONFIRM')) return preConfirm.id;
    const category = 'TOSS_PRE_CONFIRM@APPOINTMENT';
    const found = await this.prisma.statusMaster.findFirst({ where: { category, displayName: preConfirm.displayName } });
    if (found) return found.id;
    const created = await this.prisma.statusMaster.upsert({
      where: { category_internalCode: { category, internalCode: preConfirm.internalCode } },
      update: {},
      create: { category, internalCode: preConfirm.internalCode, displayName: preConfirm.displayName },
    });
    return created.id;
  }
}
