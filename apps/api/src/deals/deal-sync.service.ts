import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DealAutoTasksService } from './deal-auto-tasks.service';
import { mergeImported } from './import-merge';

/** 案件管理で「その他」にまとめるときの値(web の DEAL_USER_OTHER と同じ) */
const USER_OTHER = '__other__';

const nk = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '') : '');
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/** 地点番号セルを番号ごとに分ける(web の splitNumbers と同じ) */
function splitNumbers(raw: string): string[] {
  return raw.split(/[\s,、，;；/／・]+/).filter((t) => t && !/^[-－ー―]+$/.test(t));
}

/** "2026/12/3" "12/3" "12月3日" → "2026-12-03"。年が無ければシートの月の年 */
function parseDay(v: unknown, periodMonth: string): string | null {
  const t = str(v).normalize('NFKC');
  if (!t) return null;
  const full = t.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  const short = t.match(/(\d{1,2})\D+(\d{1,2})/);
  const [y, m, d] = full ? [full[1], full[2], full[3]] : short ? [periodMonth.slice(0, 4), short[1], short[2]] : [null, null, null];
  if (!y || Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const dayIso = (day: string) => new Date(`${day}T00:00:00+09:00`).toISOString();
const jstDay = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** 相対/供給管理費: 数字なら「9.0円」の形にそろえる(案件管理の選択肢の書き方) */
function supplyFee(raw: string): string {
  const n = Number(raw.normalize('NFKC').replace(/[円\s,]/g, ''));
  return raw && Number.isFinite(n) ? `${n.toFixed(1)}円` : '';
}

type Col = { src: string; key: string; kind?: 'date' | 'user' | 'select' | 'text'; transform?: (raw: string) => string };
/** ET実績の見出し → 案件管理の項目(案件管理の一括投入と同じ対応。地域だけ追加) */
const ET_COLUMNS: Col[] = [
  { src: '訪問日', key: 'meeting_date' },
  { src: '申込名義', key: 'application_name' },
  { src: '店舗名', key: 'case_name' },
  { src: '進捗', key: 'status' },
  { src: 'フック', key: 'hook' },
  { src: 'CL', key: 'assignee_user_id' },
  { src: '部署', key: 'department' },
  { src: '重説OK日', key: 'contract_date' },
  { src: 'ET日', key: 'entry_date' },
  { src: '獲得プラン', key: 'shop_support_attached', transform: (r) => (/TMS/i.test(r) ? '有' : '無') },
  { src: 'オプション', key: 'option' },
  { src: '相対/供給管理費', key: 'supply_mgmt_fee', transform: supplyFee },
  { src: '申込番号', key: 'application_number' },
  { src: '地点番号', key: 'point_number' },
  { src: 'MCOK日', key: 'mc_date' },
  { src: '地域', key: 'region' },
];

type Group = { values: Record<string, string>; points: number; sources: Set<'et' | 'apo'>; hasEt: boolean; restore: boolean };

/**
 * ET実績・アポ実績 → 案件管理の自動反映(要望: 案件管理も自動反映。列は一致するものをそのまま拾って常に更新)。
 * - ET実績: 申込名義ごとに1案件(無ければ申込番号、それも無ければ店舗名)。地点数は地点の数。案件管理の一括投入と同じ対応。
 * - アポ実績: 進捗が ET / 成約 の行。店舗名が同じ案件があればそこへ、無ければ新しく作る。
 * 手打ちの値は絶対に上書きしない(importedKeys。mergeImported)。人が削除した案件は作り直さない(同じ名義・番号・店舗名で作られない)。
 */
@Injectable()
export class DealSyncService {
  private readonly logger = new Logger(DealSyncService.name);
  private timers = new Map<string, NodeJS.Timeout>();
  private restoreIds = new Map<string, Set<string>>();
  private running = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly autoTasks: DealAutoTasksService,
  ) {}

  /** 変更のたびに呼ぶ。短時間の連続はまとめて1回(2秒後)。応答は待たせない */
  request(periodMonth: string | null | undefined, restoreRowIds: string[] = []) {
    if (!periodMonth) return;
    // ET実績の一括投入で入れた行(要望: 一度消した案件も入れ直せる)は、まとめている間も覚えておく
    const ids = this.restoreIds.get(periodMonth) ?? new Set<string>();
    for (const id of restoreRowIds) ids.add(id);
    this.restoreIds.set(periodMonth, ids);
    clearTimeout(this.timers.get(periodMonth));
    this.timers.set(
      periodMonth,
      setTimeout(() => {
        this.timers.delete(periodMonth);
        const restore = this.restoreIds.get(periodMonth);
        this.restoreIds.delete(periodMonth);
        // 同時に走らせない(順番待ち)
        this.running = this.running.then(async () => void (await this.syncMonth(periodMonth, restore))).catch((e) => this.logger.error(`案件管理の自動反映に失敗: ${e}`));
      }, 2000),
    );
  }

  /** 取りこぼし防止: 10分ごとに今月と先月をそろえる */
  @Cron('*/10 * * * *', { timeZone: 'Asia/Tokyo' })
  async cron() {
    const now = new Date(Date.now() + 9 * 3600_000);
    const cur = now.toISOString().slice(0, 7);
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    for (const m of [prev, cur]) this.request(m);
  }

  async syncMonth(periodMonth: string, restoreRowIds?: Set<string>): Promise<{ created: number; updated: number }> {
    const [fields, etRows, apos] = await Promise.all([
      this.prisma.dealField.findMany({ where: { active: true }, include: { options: true } }),
      this.prisma.etEntry.findMany({ where: { periodMonth, deletedAt: null }, orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }] }),
      this.loadAppointments(periodMonth),
    ]);
    const fieldByKey = new Map(fields.map((f) => [f.fieldKey, f]));
    const users = await this.prisma.user.findMany({ select: { id: true, name: true } });

    const resolveSelect = async (key: string, label: string): Promise<string | null> => {
      const f = fieldByKey.get(key);
      const t = label.trim();
      if (!f || !t) return null;
      const hit = f.options.find((o) => o.label === t) ?? (key === 'shop_support_attached' ? f.options.find((o) => o.label.startsWith(t)) : undefined);
      if (hit) return hit.id;
      // 一致する選択肢が無ければ追加する(案件管理の一括投入と同じ。データを失わないため)
      const max = f.options.reduce((m, o) => Math.max(m, o.order), 0);
      const created = await this.prisma.dealFieldOption.create({ data: { fieldId: f.id, label: t, order: max + 10 } });
      f.options.push(created);
      return created.id;
    };
    /** 画面の値の形(日付=ISO、選択=選択肢ID、CL=アカウントID/その他)に直す */
    const toValue = async (key: string, raw: string): Promise<string | null> => {
      const f = fieldByKey.get(key);
      if (!f || !raw) return null;
      if (f.dataType === 'DATE') {
        const d = parseDay(raw, periodMonth);
        return d ? dayIso(d) : null;
      }
      if (f.dataType === 'USER') return users.find((u) => u.name.trim() === raw)?.id ?? USER_OTHER;
      if (f.dataType === 'SELECT') return resolveSelect(key, raw);
      return raw;
    };

    const groups = new Map<string, Group>();
    const keyOf = (v: Record<string, string>) => {
      const holder = nk(v.application_name);
      if (holder) return `name:${holder}`;
      if (nk(v.application_number)) return `no:${nk(v.application_number)}`;
      return nk(v.case_name) ? `shop:${nk(v.case_name)}` : '';
    };
    const addTo = (g: Group, values: Record<string, string>) => {
      for (const [k, v] of Object.entries(values)) if (!g.values[k]) g.values[k] = v;
    };

    // ET実績(貼った表と同じ対応)
    for (const row of etRows) {
      const src = row.values as Record<string, unknown>;
      const values: Record<string, string> = {};
      let points = 1;
      for (const c of ET_COLUMNS) {
        const original = str(src[c.src]);
        if (!original) continue;
        const raw = c.transform ? c.transform(original) : original;
        if (!raw) continue;
        const v = await toValue(c.key, raw);
        if (v) values[c.key] = v;
        if (c.src === '地点番号') points = splitNumbers(original).length || 1;
      }
      if (Object.keys(values).length === 0) continue;
      const k = keyOf(values);
      if (!k) continue;
      const isEt = str(src['進捗']) === 'ET';
      const restore = !!restoreRowIds?.has(row.id);
      const g = groups.get(k);
      if (!g) groups.set(k, { values, points, sources: new Set(['et']), hasEt: isEt, restore });
      else {
        addTo(g, values);
        g.points += points;
        g.hasEt ||= isEt;
        g.restore ||= restore;
        // 進捗は ET の行を優先(案件管理に入るのは ET になった案件だけ)
        if (isEt && values.status) g.values.status = values.status;
      }
    }

    // アポ実績(ET・成約): 店舗名が同じ案件へ。ET実績にある項目は ET実績を優先して、空の項目だけ足す
    const byShop = new Map<string, Group>();
    for (const g of groups.values()) if (nk(g.values.case_name)) byShop.set(nk(g.values.case_name), g);
    for (const a of apos) {
      const values: Record<string, string> = {};
      const put = async (key: string, raw: string | null | undefined) => {
        const v = raw ? await toValue(key, raw) : null;
        if (v) values[key] = v;
      };
      await put('case_name', a.shop);
      await put('meeting_date', a.meetingDay);
      await put('status', a.progress);
      await put('hook', a.hook);
      await put('assignee_user_id', a.closer);
      await put('department', a.department);
      await put('contract_date', a.contractDay);
      await put('entry_date', a.entryDay);
      await put('address', a.address);
      await put('contact', a.phone);
      if (!values.case_name) continue;
      const g = byShop.get(nk(a.shop));
      if (g) {
        addTo(g, values);
        g.sources.add('apo');
        g.hasEt ||= a.progress === 'ET';
      } else {
        const ng: Group = { values, points: 0, sources: new Set(['apo']), hasEt: a.progress === 'ET', restore: false };
        groups.set(`shop:${nk(a.shop)}`, ng);
        byShop.set(nk(a.shop), ng);
      }
    }

    // 既存の案件(同じ月、または月の無い以前の案件)と突き合わせて、追記か新規作成
    const existing = await this.prisma.deal.findMany({
      where: { deletedAt: null, OR: [{ periodMonth }, { periodMonth: null }] },
      orderBy: [{ createdAt: 'asc' }],
    });
    // 人が削除した案件も照合に使い、作り直さない
    const deleted = await this.prisma.deal.findMany({ where: { deletedAt: { not: null }, periodMonth }, select: { values: true } });
    const idx = (d: { values: unknown }) => {
      const v = d.values as Record<string, unknown>;
      return { name: nk(v.application_name), no: nk(v.application_number), shop: nk(v.case_name) };
    };
    const byName = new Map<string, (typeof existing)[number]>();
    const byNo = new Map<string, (typeof existing)[number]>();
    const byShopDeal = new Map<string, (typeof existing)[number]>();
    for (const d of existing) {
      const i = idx(d);
      if (i.name && !byName.has(i.name)) byName.set(i.name, d);
      if (i.no && !byNo.has(i.no)) byNo.set(i.no, d);
      if (i.shop && !byShopDeal.has(i.shop)) byShopDeal.set(i.shop, d);
    }
    const gone = new Set<string>();
    for (const d of deleted) {
      const i = idx(d);
      for (const k of [i.name && `name:${i.name}`, i.no && `no:${i.no}`, i.shop && `shop:${i.shop}`]) if (k) gone.add(k);
    }

    const pointCountKey = 'point_count';
    const usedIds = new Set<string>();
    let created = 0;
    let updated = 0;
    const touched: string[] = [];
    const min = await this.prisma.deal.aggregate({ _min: { manualOrder: true } });
    let order = (min._min.manualOrder ?? 0);
    for (const g of groups.values()) {
      if (fieldByKey.has(pointCountKey) && g.points > 0) g.values[pointCountKey] = String(g.points);
      const name = nk(g.values.application_name);
      const no = nk(g.values.application_number);
      const shop = nk(g.values.case_name);
      const target = (name && byName.get(name)) || (no && byNo.get(no)) || (shop && byShopDeal.get(shop)) || undefined;
      if (target && !usedIds.has(target.id)) {
        usedIds.add(target.id);
        const m = mergeImported((target.values ?? {}) as Record<string, unknown>, target.importedKeys, g.values);
        const moveMonth = target.periodMonth !== periodMonth;
        if (m.changed.length === 0 && !moveMonth) continue;
        const r = await this.prisma.deal.updateMany({
          where: { id: target.id, version: target.version },
          data: { values: m.values as Prisma.InputJsonValue, importedKeys: m.importedKeys, ...(moveMonth ? { periodMonth } : {}), updatedBy: null, version: { increment: 1 } },
        });
        if (r.count > 0) {
          updated += 1;
          touched.push(target.id);
        }
        continue;
      }
      if (target) continue; // 同じ案件へ2つの組が当たった(通常は起きない)
      // 案件管理に新しく入るのは ET になった案件だけ(要望)。成約だけの行は、すでにある案件の更新にだけ使う
      if (!g.hasEt) continue;
      // 人が削除した案件は自動では作り直さない。ただし ET実績の一括投入で入れた行は入れ直す(要望)
      if (!g.restore && [name && `name:${name}`, no && `no:${no}`, shop && `shop:${shop}`].some((k) => k && gone.has(k))) continue;
      order -= 10;
      const d = await this.prisma.deal.create({
        data: { values: g.values as Prisma.InputJsonValue, importedKeys: Object.keys(g.values), manualOrder: order, periodMonth },
      });
      created += 1;
      touched.push(d.id);
    }
    if (touched.length > 0) {
      await this.autoTasks.sync(touched).catch((e) => this.logger.warn(`自動タスクの確認に失敗: ${e}`));
      this.realtime.emitToAll('deals.updated', {});
    }
    return { created, updated };
  }

  /** アポ実績のうち進捗が ET / 成約 の行 */
  private async loadAppointments(periodMonth: string) {
    const rows = await this.prisma.appointment.findMany({
      where: { periodMonth, deletedAt: null, progressStatusId: { not: null } },
      include: { customer: true },
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) return [];
    const ids = [...new Set(rows.flatMap((r) => [r.progressStatusId, r.closerStatusId, r.department]).filter((x): x is string => !!x))];
    const masters = await this.prisma.statusMaster.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } });
    const label = new Map(masters.map((m) => [m.id, m.displayName]));
    return rows
      .filter((r) => ['ET', '成約'].includes(label.get(r.progressStatusId!) ?? ''))
      .map((r) => ({
        shop: str(r.customer?.corporateName ?? r.caseName),
        meetingDay: r.meetingStartAt ? jstDay(r.meetingStartAt) : null,
        progress: label.get(r.progressStatusId!) ?? null,
        hook: r.hook,
        closer: r.closerStatusId ? (label.get(r.closerStatusId) ?? null) : null,
        department: r.department ? (label.get(r.department) ?? null) : null,
        contractDay: r.importantMattersOkAt ? jstDay(r.importantMattersOkAt) : null,
        entryDay: r.electronicContractAt ? jstDay(r.electronicContractAt) : null,
        address: r.customer?.address ?? null,
        phone: r.customer?.phone ?? null,
      }));
  }
}
