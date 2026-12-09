import { DealSyncService } from './deal-sync.service';

/** 案件管理の自動反映で案件が重複しないことの確認(Prisma は簡易の偽物で代用) */
type Deal = { id: string; values: Record<string, unknown>; importedKeys: string[]; periodMonth: string | null; deletedAt: Date | null; version: number; manualOrder: number; createdAt: Date };

function setup(etByMonth: Record<string, Record<string, string>[]>, initial: Deal[] = []) {
  const deals: Deal[] = [...initial];
  let seq = 0;
  const textField = (k: string) => ({ id: `f-${k}`, fieldKey: k, dataType: 'TEXT', active: true, options: [] });
  const keys = ['application_name', 'case_name', 'status', 'application_number', 'point_number', 'point_count', 'hook', 'department', 'option', 'region'];
  const prisma = {
    dealField: { findMany: async () => keys.map(textField) },
    etEntry: {
      findMany: async ({ where }: { where: { periodMonth: string } }) =>
        (etByMonth[where.periodMonth] ?? []).map((values, i) => ({ id: `${where.periodMonth}-${i}`, values, manualOrder: 0, createdAt: new Date(i) })),
    },
    appointment: { findMany: async () => [] },
    user: { findMany: async () => [] },
    statusMaster: { findMany: async () => [] },
    deal: {
      findMany: async ({ where }: { where: { deletedAt: unknown; periodMonth?: string; OR?: { periodMonth: string | null }[] } }) => {
        const gone = where.deletedAt !== null;
        return deals
          .filter((d) => (gone ? d.deletedAt !== null : d.deletedAt === null))
          .filter((d) => (where.periodMonth ? d.periodMonth === where.periodMonth : true))
          .filter((d) => (where.OR ? where.OR.some((o) => o.periodMonth === d.periodMonth) : true))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
      aggregate: async () => ({ _min: { manualOrder: 0 } }),
      create: async ({ data }: { data: { values: Record<string, unknown>; importedKeys: string[]; manualOrder: number; periodMonth: string } }) => {
        const d: Deal = { id: `d${++seq}`, values: data.values, importedKeys: data.importedKeys, periodMonth: data.periodMonth, deletedAt: null, version: 1, manualOrder: data.manualOrder, createdAt: new Date(1000 + seq) };
        deals.push(d);
        return d;
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Deal> & { version?: unknown } }) => {
        const d = deals.find((x) => x.id === where.id);
        if (!d) return { count: 0 };
        Object.assign(d, { values: data.values ?? d.values, importedKeys: data.importedKeys ?? d.importedKeys, ...(data.periodMonth !== undefined ? { periodMonth: data.periodMonth } : {}) });
        return { count: 1 };
      },
    },
  };
  const svc = new DealSyncService(prisma as never, { emitToAll: () => undefined } as never, { sync: async () => undefined } as never);
  return { svc, deals };
}
const live = (deals: Deal[]) => deals.filter((d) => !d.deletedAt);

describe('案件管理の自動反映: 重複しない', () => {
  it('同じ内容を何度反映しても1件のまま', async () => {
    const { svc, deals } = setup({ '2026-12': [{ 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店' }] });
    await svc.syncMonth('2026-12');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
  });

  it('申込名義のある行と無い行が同じ店舗名なら1件にまとまる', async () => {
    const { svc, deals } = setup({
      '2026-12': [
        { 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店', 地点番号: '111' },
        { 進捗: 'ET', 店舗名: 'A店', 地点番号: '222' },
      ],
    });
    await svc.syncMonth('2026-12');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
    expect(live(deals)[0].values.point_count).toBe('2');
  });

  it('前の月に同じ申込名義の案件があれば、別の月のシートから新しく作らない', async () => {
    const { svc, deals } = setup({
      '2026-11': [{ 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店' }],
      '2026-12': [{ 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店' }],
    });
    await svc.syncMonth('2026-11');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
    expect(live(deals)[0].periodMonth).toBe('2026-11');
  });

  it('同じ申込番号なら、名義の書き方が違っても1件', async () => {
    const { svc, deals } = setup({
      '2026-12': [
        { 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店', 申込番号: 'X-1' },
        { 進捗: 'ET', 申込名義: '(株)A', 店舗名: 'A店', 申込番号: 'X-1' },
      ],
    });
    await svc.syncMonth('2026-12');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
  });

  it('株式会社・(株)など法人格の書き方違いは同じ名義として扱う', async () => {
    const { svc, deals } = setup({
      '2026-12': [{ 進捗: 'ET', 申込名義: '株式会社 テスト', 店舗名: 'テスト店' }],
      '2026-11': [{ 進捗: 'ET', 申込名義: '(株)テスト', 店舗名: 'テスト店' }],
    });
    await svc.syncMonth('2026-11');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
  });

  it('同じ店舗で名義が違う場合は別々の案件のまま(申込名義ごとに1案件)', async () => {
    const { svc, deals } = setup({
      '2026-12': [
        { 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店' },
        { 進捗: 'ET', 申込名義: '株式会社B', 店舗名: 'A店' },
      ],
    });
    await svc.syncMonth('2026-12');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(2);
  });

  it('アポ実績から先にできた店舗名だけの案件へ、あとから名義つきのET行が来ても1件のまま', async () => {
    const pre: Deal = { id: 'pre', values: { case_name: 'テスト店', status: 'ET' }, importedKeys: ['case_name', 'status'], periodMonth: '2026-12', deletedAt: null, version: 1, manualOrder: 0, createdAt: new Date(1) };
    const { svc, deals } = setup({ '2026-12': [{ 進捗: 'ET', 申込名義: '株式会社テスト', 店舗名: 'テスト店' }] }, [pre]);
    await svc.syncMonth('2026-12');
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(1);
    expect(live(deals)[0].values.application_name).toBe('株式会社テスト');
  });

  it('前の月に人が削除した案件は、別の月のシートから作り直さない', async () => {
    const del: Deal = { id: 'del', values: { application_name: '株式会社A', case_name: 'A店' }, importedKeys: [], periodMonth: '2026-11', deletedAt: new Date(), version: 1, manualOrder: 0, createdAt: new Date(1) };
    const { svc, deals } = setup({ '2026-12': [{ 進捗: 'ET', 申込名義: '株式会社A', 店舗名: 'A店' }] }, [del]);
    await svc.syncMonth('2026-12');
    expect(live(deals)).toHaveLength(0);
  });
});
