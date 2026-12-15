import { Test } from '@nestjs/testing';
import { DepartmentSummaryModule } from './department-summary.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

const S = (id: string, category: string, internalCode: string, displayName: string) => ({ id, category, internalCode, displayName, active: true, order: 0 });

function prismaMock() {
  return {
    department: { findMany: jest.fn().mockResolvedValue([{ id: 'd1', name: 'CT', order: 1 }]) },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'u-ap', name: '山田 太郎', departmentId: 'd1', roles: [{ role: { code: 'AP' } }] },
        { id: 'u-cl', name: '佐藤花子', departmentId: 'd1', roles: [{ role: { code: 'CL' } }] },
      ]),
    },
    statusMaster: {
      findMany: jest.fn().mockResolvedValue([
        S('tp-apo', 'TOSS_PROGRESS', 'PROGRESS_PRE_CONFIRM_OK', '前確OK'),
        S('tp-old', 'TOSS_PROGRESS', 'PROGRESS_APPOINTMENT', 'アポイント'),
        S('tp-ng', 'TOSS_PROGRESS', 'PROGRESS_NG', 'NG'),
        S('ap-et', 'APPOINTMENT_PROGRESS', 'PROG_ET', 'ET'),
        S('ap-cancel', 'APPOINTMENT_PROGRESS', 'PROG_CANCELLED', 'キャンセル'),
        S('ap-resche', 'APPOINTMENT_PROGRESS', 'PROG_RESCHEDULE', 'リスケ'),
        S('ap-zenren', 'APPOINTMENT_PROGRESS', 'x_custom', '前連失注'),
        S('ms-done', 'APPOINTMENT', 'APO_MEETING_DONE', '商談完了'),
        S('ms-before', 'APPOINTMENT', 'APO_BEFORE_MEETING', '商談前'),
        S('cl-sato', 'APPOINTMENT_CLOSER', 'c1', '佐藤 花子'),
        S('pc-maeda', 'TOSS_PRE_CONFIRM', 'pc1', '前田'),
        S('ap-notrans', 'APPOINTMENT_PROGRESS', 'PROG_NO_TRANSFER', '取次不可'),
        S('ap-holda', 'APPOINTMENT_PROGRESS', 'PROG_HOLD_A', '保留A'),
        S('ap-holdb', 'APPOINTMENT_PROGRESS', 'PROG_HOLD_B', '保留B'),
      ]),
    },
    monthlyShiftRow: {
      findMany: jest.fn().mockResolvedValue([{ userId: 'u-ap', days: { '2026-10-01': 8, '2026-10-02': 7.5, '2026-09-30': 8 } }]),
    },
    finalReportField: { findMany: jest.fn().mockResolvedValue([{ id: 'f-sf' }, { id: 'f-blank' }]) },
    finalReportEntry: { findMany: jest.fn().mockResolvedValue([{ userId: 'u-ap', values: { 'f-sf': 100, 'f-blank': 24, other: 999 } }]) },
    tossCase: {
      findMany: jest.fn().mockResolvedValue([
        { id: 't1', apStaffName: '山田太郎', progressStatusId: 'tp-apo' },
        { id: 't2', apStaffName: '山田　太郎', progressStatusId: 'tp-apo' },
        { id: 't3', apStaffName: '山田太郎', progressStatusId: 'tp-ng' },
        // 旧「アポイント」は数えない
        { id: 't4', apStaffName: '山田太郎', progressStatusId: 'tp-old' },
        // 前確担当「前田」のトス
        { id: 'm1', caseName: '店舗A', apStaffName: '別の人', progressStatusId: 'tp-apo', preConfirmStatusId: 'pc-maeda' },
        { id: 'm2', caseName: '店舗B', apStaffName: '別の人', progressStatusId: 'tp-apo', preConfirmStatusId: 'pc-maeda' },
        { id: 'm3', caseName: '店舗 D', apStaffName: '別の人', progressStatusId: 'tp-apo', preConfirmStatusId: 'pc-maeda' },
        { id: 'm4', caseName: '店舗E', apStaffName: '別の人', progressStatusId: 'tp-ng', preConfirmStatusId: 'pc-maeda' },
      ]),
    },
    appointment: {
      findMany: jest.fn().mockResolvedValue([
        { tossCaseId: 't1', caseName: '店舗A', apStaffName: '山田太郎', closerStatusId: 'cl-sato', progressStatusId: 'ap-et', meetingStatusId: 'ms-done', anshinBizPoints: 3 },
        { tossCaseId: 't2', apStaffName: '山田太郎', closerStatusId: 'cl-sato', progressStatusId: 'ap-cancel', meetingStatusId: 'ms-before', anshinBizPoints: null },
        { tossCaseId: null, apStaffName: '別の人', closerStatusId: 'cl-sato', progressStatusId: 'ap-zenren', meetingStatusId: 'ms-before', anshinBizPoints: 2 },
        { tossCaseId: 'm1', preConfirmStatusId: 'pc-maeda', apStaffName: '別の人', closerStatusId: null, progressStatusId: 'ap-et', meetingStatusId: 'ms-done', anshinBizPoints: null },
        { tossCaseId: 'm2', preConfirmStatusId: 'pc-maeda', apStaffName: '別の人', closerStatusId: null, progressStatusId: 'ap-holda', meetingStatusId: 'ms-done', anshinBizPoints: null },
        { tossCaseId: 'm3', preConfirmStatusId: 'pc-maeda', apStaffName: '別の人', closerStatusId: null, progressStatusId: 'ap-notrans', meetingStatusId: 'ms-done', anshinBizPoints: null },
        { tossCaseId: 'm4', preConfirmStatusId: 'pc-maeda', apStaffName: '別の人', closerStatusId: null, progressStatusId: 'ap-holdb', meetingStatusId: 'ms-before', anshinBizPoints: null },
      ]),
    },
    summaryBudget: { findMany: jest.fn().mockResolvedValue([{ userId: 'u-ap', values: { tossUp: '30' } }]) },
    etEntry: {
      findMany: jest.fn().mockResolvedValue([
        // 前確担当「前田」のトス(店舗A・B)に紐づくET実績: Aは2地点(同じ法人)、Bは成約1地点。Cは別の店舗、Dは進捗が違う
        { values: { 店舗名: '店舗A', 進捗: 'ET', 申込名義: '株式会社A', 地点番号: 'p1' } },
        { values: { 店舗名: '店舗A', 進捗: 'ET', 申込名義: '株式会社A', 地点番号: 'p2' } },
        { values: { 店舗名: '店舗B', 進捗: '成約', 申込名義: '株式会社B', 地点番号: 'p3' } },
        { values: { 店舗名: '店舗C', 進捗: 'ET', 申込名義: '株式会社C', 地点番号: 'p4' } },
        { values: { 店舗名: '店舗A', 進捗: '失注', 申込名義: '株式会社A', 地点番号: 'p5' } },
      ]),
    },
  };
}

describe('部署別サマリー', () => {
  it('合意した定義どおりに集計する', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DepartmentSummaryModule] })
      .useMocker((token) => {
        if (token === PrismaService) return prismaMock();
        if (token === RealtimeService) return { emitToAll: jest.fn() };
        return undefined;
      })
      .compile();
    // コントローラーはモジュール内のクラスのため、モジュールのメタデータから取り出す
    const [Ctrl] = Reflect.getMetadata('controllers', DepartmentSummaryModule) as (new (...a: never[]) => unknown)[];
    const controller = moduleRef.get(Ctrl) as { get: (p: string) => Promise<{ departments: { rows: Record<string, unknown>[] }[] }> };
    const res = await controller.get('2026-10');
    const [ap, cl] = res.departments[0].rows;

    // AP: トスもアポも「AP」欄で本人分(空白・全角の違いは無視)
    expect(ap).toMatchObject({
      workHours: 15.5, // 対象月の日だけ
      calls: 124, // SF + 白地
      tossCount: 4,
      preOk: 2,
      validPreOk: 1, // t2 はアポがキャンセル
      meetingDone: 1,
      et: 1,
      reschedule: 0,
      zenrenLost: 0,
      remainingVisit: 0, // 残訪問=進捗が新規訪問か未設定(t1はET、t2はキャンセル)
      points: 3,
      budget: { tossUp: '30' },
    });
    // CL: アポは「CL」欄が本人の案件(3件)
    expect(cl).toMatchObject({ tossCount: 0, preOk: 0, meetingDone: 1, et: 1, zenrenLost: 1, remainingVisit: 0, points: 5 });
    // CLのクローザー数値: 自分の商談案件(店舗A)のET実績=1法人・2地点、有効商談数=取次不可を除く商談実施=1
    // AP/CLサマリー: CLはトスアップ無し(null)、種別は [総数,訪問,オンライン,電気]
    const clRs = (cl as unknown as { rs: { toss: unknown; pre: unknown[] } }).rs;
    expect(clRs.toss).toBeNull();
    expect(clRs.pre).toHaveLength(4);
    expect(cl).toMatchObject({ validMeetings: 1, closedCorps: 1, closedSites: 2, holdA: 0, holdB: 0, noTransferCorps: 0, lostCorps: 0 });
  });

  it('前確担当の表: 対象外=取次不可、アポイント=取次不可を除く商談実施、成約法人/拠点、保留', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DepartmentSummaryModule] })
      .useMocker((token) => {
        if (token === PrismaService) return prismaMock();
        if (token === RealtimeService) return { emitToAll: jest.fn() };
        return undefined;
      })
      .compile();
    const [Ctrl] = Reflect.getMetadata('controllers', DepartmentSummaryModule) as (new (...a: never[]) => unknown)[];
    const controller = moduleRef.get(Ctrl) as { get: (p: string) => Promise<{ preConfirmers: Record<string, unknown>[] }> };
    const res = await controller.get('2026-10');
    const maeda = res.preConfirmers.find((x) => x.name === '前田');
    expect(maeda).toMatchObject({
      tossCount: 4,
      preOk: 3,
      noTransfer: 1, // m3
      appointment: 3, // 進捗で判定: m1(ET)・m2(保留A)・m4(保留B)。m3は取次不可なので除く
      holdA: 1,
      holdB: 1,
      closedCorps: 2, // 株式会社A(2地点)・株式会社B。Cは別店舗、失注は数えない
      closedSites: 3,
    });
    // 前確者サマリー: 前確対応数(トス)=4、前確OK=アポ実績の前確が本人の4件(要望: アポ実績から拾う)。種別は [総数,訪問,オンライン,電気]
    const rs = maeda!.rs as { toss: number[]; pre: number[] };
    expect(rs.toss[0]).toBe(4);
    expect(rs.pre[0]).toBe(4);
    expect(rs.toss.slice(1).reduce((a, b) => a + b, 0)).toBe(4);
  });
});
