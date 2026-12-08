import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DealSyncService } from '../deals/deal-sync.service';
import { addManualKeys, manualKeySet, normStore, StoreQueue } from '../common/utils/manual-keys.util';

const POINT_KEY = '地点番号';

/** 解約金補填の列 → CB管理の区分(要望: 金額が入っていたらCB管理に案件を自動作成) */
const CB_SOURCES = [
  { column: '解約金補填（既契約）＋CB', kind: 'existing', category: '既契約違約金' },
  { column: '解約金補填（エネパル）', kind: 'enepal', category: 'エネパル違約金' },
] as const;

/** "¥12,000" "12000円" "１２，０００" → 12000。数字が無い・0以下は null */
function parseYen(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const n = Number(v.normalize('NFKC').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** "2026/12/3" "12/3" "12月3日" → "2026-12-03"。年が無ければシートの月の年 */
function parseDay(v: unknown, periodMonth: string): string | null {
  if (typeof v !== 'string') return null;
  const t = v.normalize('NFKC');
  const full = t.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  const short = t.match(/(\d{1,2})\D+(\d{1,2})/);
  const [y, m, d] = full ? [full[1], full[2], full[3]] : short ? [periodMonth.slice(0, 4), short[1], short[2]] : [null, null, null];
  if (!y || Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const normPoint = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '') : '');

/** 値は文字列だけ(キー・長さを制限)。空文字は「消す」 */
function cleanValues(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (!k || k.length > 60) continue;
    out[k] = typeof v === 'string' ? v.trim().slice(0, 4000) : v == null ? '' : String(v).slice(0, 4000);
  }
  return out;
}

@Injectable()
export class EtEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly dealSync: DealSyncService,
  ) {}

  async list(periodMonth: string) {
    const items = await this.prisma.etEntry.findMany({
      where: { periodMonth, deletedAt: null },
      orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return { items, total: items.length };
  }

  /**
   * ET実績の解約金補填(既契約+CB / エネパル)に金額がある行を、CB管理の案件にする(要望)。
   * 1行1区分につき1案件(sourceKey)。すでにある案件は、人が直した値(ステータス・備考・入っている項目)を残し、
   * 空の項目とCB金額だけ ET実績に合わせる。金額が消えても案件は消さない。
   */
  private async syncCbCases(rows: { id: string; periodMonth: string; values: unknown }[], userId: string) {
    let touched = 0;
    for (const r of rows) {
      const v = r.values as Record<string, unknown>;
      for (const src of CB_SOURCES) {
        const amount = parseYen(v[src.column]);
        if (!amount) continue;
        const sourceKey = `et:${r.id}:${src.kind}`;
        const caseName = String(v['店舗名'] ?? '').trim();
        const applicationNo = String(v['申込番号'] ?? '').trim();
        const contractDate = parseDay(v['重説OK日'], r.periodMonth) ?? parseDay(v['ET日'], r.periodMonth);
        const mcDate = parseDay(v['MCOK日'], r.periodMonth);
        const existing = await this.prisma.cbCase.findUnique({ where: { sourceKey } });
        if (!existing) {
          await this.prisma.cbCase.create({
            data: {
              sourceKey,
              caseName,
              applicationNo,
              category: src.category,
              contractDate,
              mcDate,
              cbAmount: amount,
              status: mcDate ? 'MC済み' : 'MC待ち',
              memo: `ET実績の「${src.column}」から自動作成`,
              createdBy: userId,
              updatedBy: userId,
            },
          });
          touched += 1;
          continue;
        }
        if (existing.deletedAt) continue; // 人が削除した案件は作り直さない
        const data: Prisma.CbCaseUpdateInput = {};
        if (existing.cbAmount !== amount) data.cbAmount = amount;
        if (!existing.caseName && caseName) data.caseName = caseName;
        if (!existing.applicationNo && applicationNo) data.applicationNo = applicationNo;
        if (!existing.contractDate && contractDate) data.contractDate = contractDate;
        if (!existing.mcDate && mcDate) data.mcDate = mcDate;
        if (Object.keys(data).length > 0) {
          await this.prisma.cbCase.update({ where: { id: existing.id }, data: { ...data, updatedBy: userId, version: { increment: 1 } } });
          touched += 1;
        }
      }
    }
    if (touched > 0) this.realtime.emitToAll('cb-cases.updated', {});
    return touched;
  }

  private async nextOrder(periodMonth: string) {
    const max = await this.prisma.etEntry.aggregate({ where: { periodMonth }, _max: { manualOrder: true } });
    return (max._max.manualOrder ?? 0) + 10;
  }

  async create(periodMonth: string, userId: string) {
    const row = await this.prisma.etEntry.create({
      data: { periodMonth, values: {}, manualOrder: await this.nextOrder(periodMonth), createdBy: userId, updatedBy: userId },
    });
    this.realtime.emitToAll('et-entries.updated', { periodMonth });
    return row;
  }

  /**
   * 一括投入(要望): 貼った表に全部そろえる(追加ではなく入れ直し)。
   * - 進捗が「ET」「成約」の行だけ入れる(それ以外は入れない)。
   * - その月の今ある行は、地点番号(無ければ店舗名)が同じ貼った行と同じ行として中身を貼った表の値に置き換える
   *   (行のID・CB管理との結びつきは変えない)。ただし手打ちで直した見出しの値は残す(manualKeys)。
   * - 貼った表に無い今の行は一覧から外す(論理削除)。貼った表で空の欄は空になる。
   */
  async importRows(periodMonth: string, rawRows: Record<string, unknown>[], userId: string) {
    const isEt = (v: unknown) => typeof v === 'string' && ['ET', '成約'].includes(v.normalize('NFKC').replace(/\s/g, '').toUpperCase());
    // 貼った行をまとめる(同じ地点番号は1行。後の行の入っている値で上書き)
    const pasted: Record<string, string>[] = [];
    const pastedByPoint = new Map<string, Record<string, string>>();
    let skipped = 0;
    let excluded = 0;
    for (const raw of rawRows) {
      const values = cleanValues(raw);
      for (const k of Object.keys(values)) if (values[k] === '') delete values[k];
      if (Object.keys(values).length === 0) {
        skipped += 1;
        continue;
      }
      if (!isEt(values['進捗'])) {
        excluded += 1;
        continue;
      }
      const pk = normPoint(values[POINT_KEY]);
      const hit = pk ? pastedByPoint.get(pk) : undefined;
      if (hit) {
        Object.assign(hit, values);
        continue;
      }
      pasted.push(values);
      if (pk) pastedByPoint.set(pk, values);
    }

    const existing = await this.prisma.etEntry.findMany({
      where: { periodMonth, deletedAt: null },
      orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }],
    });
    type Row = (typeof existing)[number];
    const valuesOf = (e: Row) => e.values as Record<string, unknown>;
    const byPoint = new Map<string, Row>();
    for (const e of existing) {
      const k = normPoint(valuesOf(e)[POINT_KEY]);
      if (k && !byPoint.has(k)) byPoint.set(k, e);
    }
    const byStore = new StoreQueue(existing, (e) => normStore(String(valuesOf(e)['店舗名'] ?? '')));
    const used = new Set<string>();
    const claim = (e: Row | undefined) => {
      if (!e || used.has(e.id)) return undefined;
      used.add(e.id);
      return e;
    };

    let order = await this.nextOrder(periodMonth);
    const touchedRows: { id: string; periodMonth: string; values: unknown }[] = [];
    let created = 0;
    let updated = 0;
    for (const values of pasted) {
      const pk = normPoint(values[POINT_KEY]);
      let hit = pk ? claim(byPoint.get(pk)) : undefined;
      if (!hit) {
        // 店舗名が同じ行(使われていないもの)を順に当てる
        const key = normStore(values['店舗名']);
        while (key && !hit) {
          const c = byStore.take(key);
          if (!c) break;
          hit = claim(c);
        }
      }
      if (hit) {
        // 手打ちで直した見出しは今の値を残す(手打ちで空にした場合は空のまま)
        const next: Record<string, unknown> = { ...values };
        const old = valuesOf(hit);
        for (const k of manualKeySet(hit.manualKeys)) {
          if (old[k] !== undefined) next[k] = old[k];
          else delete next[k];
        }
        await this.prisma.etEntry.update({
          where: { id: hit.id },
          data: { values: next as Prisma.InputJsonValue, updatedBy: userId, version: { increment: 1 } },
        });
        touchedRows.push({ id: hit.id, periodMonth, values: next });
        updated += 1;
        continue;
      }
      const row = await this.prisma.etEntry.create({
        data: { periodMonth, values: values as Prisma.InputJsonValue, manualOrder: order, createdBy: userId, updatedBy: userId },
      });
      order += 10;
      touchedRows.push({ id: row.id, periodMonth, values });
      created += 1;
    }
    // 貼った表に無い行は一覧から外す(論理削除)
    const leftover = existing.filter((e) => !used.has(e.id)).map((e) => e.id);
    if (leftover.length > 0) {
      await this.prisma.etEntry.updateMany({ where: { id: { in: leftover } }, data: { deletedAt: new Date(), updatedBy: userId } });
    }
    this.realtime.emitToAll('et-entries.updated', { periodMonth });
    const cbCases = await this.syncCbCases(touchedRows, userId);
    // 案件管理へも自動反映(要望)
    this.dealSync.request(periodMonth, touchedRows.map((r) => r.id));
    return { created, updated, removed: leftover.length, skipped, excluded, cbCases };
  }

  async update(id: string, version: number, patch: Record<string, unknown>, userId: string) {
    const existing = await this.prisma.etEntry.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('ET実績の行が見つかりません');
    const values = { ...(existing.values as Record<string, unknown>) };
    for (const [k, v] of Object.entries(cleanValues(patch))) {
      if (v === '') delete values[k];
      else values[k] = v;
    }
    const r = await this.prisma.etEntry.updateMany({
      where: { id, version },
      data: {
        values: values as Prisma.InputJsonValue,
        manualKeys: addManualKeys(existing.manualKeys, patch, []),
        updatedBy: userId,
        version: { increment: 1 },
      },
    });
    if (r.count === 0) throw new ConflictException('他の人が先に更新しました。読み込み直してください');
    this.realtime.emitToAll('et-entries.updated', { periodMonth: existing.periodMonth });
    await this.syncCbCases([{ id, periodMonth: existing.periodMonth, values }], userId);
    this.dealSync.request(existing.periodMonth);
    return this.prisma.etEntry.findUnique({ where: { id } });
  }

  async bulkDelete(ids: string[]) {
    const rows = await this.prisma.etEntry.findMany({ where: { id: { in: ids } }, select: { periodMonth: true } });
    const r = await this.prisma.etEntry.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: new Date() } });
    this.realtime.emitToAll('et-entries.updated', {});
    for (const m of new Set(rows.map((x) => x.periodMonth))) this.dealSync.request(m);
    return { ok: true, count: r.count };
  }
}
