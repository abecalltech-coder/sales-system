import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DealAutoTasksService } from './deal-auto-tasks.service';
import { mergeImported } from './import-merge';

/** 案件管理で「その他」にまとめるときの値(web の DEAL_USER_OTHER と同じ) */
const USER_OTHER = '__other__';

const nk = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '') : '');
/**
 * 名義・店舗名の照合用(要望: 案件の重複をなくす)。株式会社/(株)/有限会社 などの書き方の違い、空白・記号・大文字小文字の違いを無視する。
 * 表示する値は変えない(突き合わせの比較にだけ使う)。
 */
const nm = (v: unknown) =>
  nk(v)
    .toLowerCase()
    .replace(/株式会社|有限会社|合同会社|合資会社|一般社団法人|\(株\)|\(有\)|\(合\)|㈱|㈲|\(同\)/g, '')
    .replace(/[()（）「」『』【】・･.,、。\-‐−ー―～~]/g, '');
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
  // 獲得プランにTMSがあれば店サポ解約誘導有無も有(要望)。TMSが無いときは入れない(手で選ぶ)
  { src: '獲得プラン', key: 'shop_support_cancel_guidance', transform: (r) => (/TMS/i.test(r) ? '有' : '') },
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
export class DealSyncService implements OnApplicationBootstrap {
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

  /** 起動の30秒後に、すでにできている重複を1回まとめる(待たせない。await しない) */
  onApplicationBootstrap() {
    setTimeout(() => {
      this.running = this.running.then(async () => void (await this.mergeDuplicates())).catch((e) => this.logger.error(`案件の重複まとめに失敗: ${e}`));
    }, 30_000);
  }

  /**
   * すでにできてしまった重複の案件を1件にまとめる(要望: 同じ案件が2つ入っている)。
   * 重複とみなすのは「同じ申込名義+同じ案件名」(名義が空の行は対象外)または「同じ申込番号」。
   * 申込番号が両方あって違うものは別の案件のまま。残すのは手で直した項目が多いほう(同数なら古いほう)で、
   * 消す側の入力済みの値は、残す側の空欄へ移す。消すのは論理削除(deletedAt)なのでデータは残る。
   */
  async mergeDuplicates(): Promise<{ groups: number; removed: number }> {
    const deals = await this.prisma.deal.findMany({ where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }] });
    const info = deals.map((d) => {
      const v = (d.values ?? {}) as Record<string, unknown>;
      const manual = Object.entries(v).filter(([k, x]) => x !== '' && x != null && !d.importedKeys.includes(k)).length;
      return { d, v, name: nm(v.application_name), shop: nm(v.case_name), no: nk(v.application_number), manual };
    });
    const parent = info.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const union = (a: number, b: number) => void (parent[find(b)] = find(a));
    const byNo = new Map<string, number>();
    const byNameShop = new Map<string, number[]>();
    info.forEach((x, i) => {
      if (x.no) {
        const j = byNo.get(x.no);
        if (j === undefined) byNo.set(x.no, i);
        else union(j, i);
      }
      if (x.name && x.shop) {
        const key = `${x.name}|${x.shop}`;
        const list = byNameShop.get(key) ?? [];
        // 申込番号が両方あって違うときは別の案件
        const mate = list.find((j) => !info[j].no || !x.no || info[j].no === x.no);
        if (mate !== undefined) union(mate, i);
        list.push(i);
        byNameShop.set(key, list);
      }
    });
    const comps = new Map<number, number[]>();
    info.forEach((_, i) => comps.set(find(i), [...(comps.get(find(i)) ?? []), i]));
    let groups = 0;
    let removed = 0;
    const touched: string[] = [];
    for (const idxs of comps.values()) {
      if (idxs.length < 2) continue;
      const members = idxs.map((i) => info[i]);
      // 手で直した項目が多いほうを残す(同数なら作成が古いほう=並びの先頭)
      const keep = members.reduce((best, m) => (m.manual > best.manual ? m : best), members[0]);
      const values = { ...keep.v };
      const imported = new Set(keep.d.importedKeys);
      for (const m of members) {
        if (m === keep) continue;
        for (const [k, x] of Object.entries(m.v)) {
          if ((values[k] === '' || values[k] == null) && x !== '' && x != null) {
            values[k] = x;
            if (m.d.importedKeys.includes(k)) imported.add(k);
          }
        }
      }
      const changed = JSON.stringify(values) !== JSON.stringify(keep.v);
      if (changed) {
        await this.prisma.deal.updateMany({
          where: { id: keep.d.id, version: keep.d.version },
          data: { values: values as Prisma.InputJsonValue, importedKeys: [...imported], updatedBy: null, version: { increment: 1 } },
        });
      }
      const dupIds = members.filter((m) => m !== keep).map((m) => m.d.id);
      await this.prisma.deal.updateMany({ where: { id: { in: dupIds }, deletedAt: null }, data: { deletedAt: new Date(), updatedBy: null } });
      groups += 1;
      removed += dupIds.length;
      touched.push(keep.d.id, ...dupIds);
      this.logger.log(`案件の重複をまとめました: ${String(keep.v.case_name ?? '')} (${dupIds.length}件を一覧から外した)`);
    }
    if (touched.length > 0) {
      // 一覧から外した案件の自動タスクも整理する(案件管理の削除と同じ)
      await this.autoTasks.sync(touched).catch((e) => this.logger.warn(`自動タスクの確認に失敗: ${e}`));
      this.realtime.emitToAll('deals.updated', {});
    }
    return { groups, removed };
  }

  /** 取りこぼし防止: 10分ごとに今月と先月をそろえる(その前に重複もまとめる) */
  @Cron('*/10 * * * *', { timeZone: 'Asia/Tokyo' })
  async cron() {
    this.running = this.running.then(async () => void (await this.mergeDuplicates())).catch((e) => this.logger.error(`案件の重複まとめに失敗: ${e}`));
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

    // 同じ案件の行は1つの組にまとめる(要望: 重複させない)。
    // 申込名義 → 申込番号 → (名義も番号も無い行は)同じ店舗名の組、の順で探す。
    const groups: Group[] = [];
    const gName = new Map<string, Group>();
    const gNo = new Map<string, Group>();
    const gShop = new Map<string, Group>();
    const register = (g: Group) => {
      const name = nm(g.values.application_name);
      const no = nk(g.values.application_number);
      const shop = nm(g.values.case_name);
      if (name && !gName.has(name)) gName.set(name, g);
      if (no && !gNo.has(no)) gNo.set(no, g);
      if (shop && !gShop.has(shop)) gShop.set(shop, g);
    };
    const findGroup = (v: Record<string, string>): Group | undefined => {
      const name = nm(v.application_name);
      const no = nk(v.application_number);
      return (name && gName.get(name)) || (no && gNo.get(no)) || (!name && !no ? gShop.get(nm(v.case_name)) : undefined) || undefined;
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
      if (!nm(values.application_name) && !nk(values.application_number) && !nm(values.case_name)) continue;
      const isEt = str(src['進捗']) === 'ET';
      const restore = !!restoreRowIds?.has(row.id);
      const g = findGroup(values);
      if (!g) {
        const ng: Group = { values, points, sources: new Set(['et']), hasEt: isEt, restore };
        groups.push(ng);
        register(ng);
      } else {
        addTo(g, values);
        g.points += points;
        g.hasEt ||= isEt;
        g.restore ||= restore;
        // 進捗は ET の行を優先(案件管理に入るのは ET になった案件だけ)
        if (isEt && values.status) g.values.status = values.status;
        register(g); // 後から分かった番号・店舗名でも同じ組を見つけられるように
      }
    }

    // アポ実績(ET・成約): 店舗名が同じ案件へ。ET実績にある項目は ET実績を優先して、空の項目だけ足す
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
      const g = gShop.get(nm(a.shop));
      if (g) {
        addTo(g, values);
        g.sources.add('apo');
        g.hasEt ||= a.progress === 'ET';
      } else {
        const ng: Group = { values, points: 0, sources: new Set(['apo']), hasEt: a.progress === 'ET', restore: false };
        groups.push(ng);
        register(ng);
      }
    }

    // 既存の案件と突き合わせて、追記か新規作成。
    // 申込名義・申込番号は「別の月の案件」とも照合する(同じ名義の案件が月をまたいで2つできるのを防ぐ。要望: 重複しない)。
    // 店舗名だけの照合は、これまでどおり同じ月(または月の無い以前の案件)だけ(同じ店舗の別の商談を巻き込まないため)。
    const existingAll = await this.prisma.deal.findMany({ where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }] });
    const inScope = (d: { periodMonth: string | null }) => d.periodMonth === periodMonth || d.periodMonth === null;
    // 同じ月の案件を先に見つけられるよう、同じ月・月なし → 他の月 の順に並べる(同順位は作成が古い順)
    const existing = [...existingAll.filter(inScope), ...existingAll.filter((d) => !inScope(d))];
    // 人が削除した案件も照合に使い、作り直さない
    const deleted = await this.prisma.deal.findMany({ where: { deletedAt: { not: null } }, select: { values: true, periodMonth: true } });
    const idx = (d: { values: unknown }) => {
      const v = d.values as Record<string, unknown>;
      return { name: nm(v.application_name), no: nk(v.application_number), shop: nm(v.case_name) };
    };
    const byName = new Map<string, (typeof existing)[number]>();
    const byNo = new Map<string, (typeof existing)[number]>();
    const byShopDeal = new Map<string, (typeof existing)[number]>();
    const indexDeal = (d: (typeof existing)[number]) => {
      const i = idx(d);
      if (i.name && !byName.has(i.name)) byName.set(i.name, d);
      if (i.no && !byNo.has(i.no)) byNo.set(i.no, d);
      if (i.shop && inScope(d) && !byShopDeal.has(i.shop)) byShopDeal.set(i.shop, d);
    };
    for (const d of existing) indexDeal(d);
    const gone = new Set<string>();
    for (const d of deleted) {
      const i = idx(d);
      for (const k of [i.name && `name:${i.name}`, i.no && `no:${i.no}`, i.shop && inScope(d) && `shop:${i.shop}`]) if (k) gone.add(k);
    }

    const pointCountKey = 'point_count';
    const usedIds = new Set<string>();
    let created = 0;
    let updated = 0;
    const touched: string[] = [];
    const min = await this.prisma.deal.aggregate({ _min: { manualOrder: true } });
    let order = (min._min.manualOrder ?? 0);
    for (const g of groups) {
      if (fieldByKey.has(pointCountKey) && g.points > 0) g.values[pointCountKey] = String(g.points);
      const name = nm(g.values.application_name);
      const no = nk(g.values.application_number);
      const shop = nm(g.values.case_name);
      // 店舗名での照合は、名義が違う案件へは当てない(同じ店舗でも名義が違えば別の案件。名義が空の案件・行だけ店舗名でつなぐ)
      const byShopHit = shop ? byShopDeal.get(shop) : undefined;
      const shopOk = byShopHit && (!name || !idx(byShopHit).name || idx(byShopHit).name === name);
      const target = (name && byName.get(name)) || (no && byNo.get(no)) || (shopOk ? byShopHit : undefined) || undefined;
      if (target && !usedIds.has(target.id)) {
        usedIds.add(target.id);
        const m = mergeImported((target.values ?? {}) as Record<string, unknown>, target.importedKeys, g.values);
        // 月の無い以前の案件だけ、このシートの月を入れる(ほかの月の案件の月は動かさない)
        const moveMonth = target.periodMonth === null;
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
      indexDeal(d); // このあとの組が同じ案件を見つけられるように
      usedIds.add(d.id);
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
