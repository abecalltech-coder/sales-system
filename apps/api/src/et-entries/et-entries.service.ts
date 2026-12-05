import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

const POINT_KEY = '地点番号';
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
  ) {}

  async list(periodMonth: string) {
    const items = await this.prisma.etEntry.findMany({
      where: { periodMonth, deletedAt: null },
      orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return { items, total: items.length };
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
   * 一括投入(要望): 貼った表の1行=1地点。地点番号が同じ行(同じ月)は新しく作らず内容を更新する。
   * 貼った表で空の欄は、すでに入っている値を消さない。
   */
  async importRows(periodMonth: string, rawRows: Record<string, unknown>[], userId: string) {
    const existing = await this.prisma.etEntry.findMany({ where: { periodMonth, deletedAt: null } });
    const byPoint = new Map<string, (typeof existing)[number]>();
    for (const e of existing) {
      const k = normPoint((e.values as Record<string, unknown>)[POINT_KEY]);
      if (k) byPoint.set(k, e);
    }
    let order = await this.nextOrder(periodMonth);
    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const raw of rawRows) {
      const values = cleanValues(raw);
      for (const k of Object.keys(values)) if (values[k] === '') delete values[k];
      if (Object.keys(values).length === 0) {
        skipped += 1;
        continue;
      }
      const pk = normPoint(values[POINT_KEY]);
      const hit = pk ? byPoint.get(pk) : undefined;
      if (hit) {
        const merged = { ...(hit.values as Record<string, unknown>), ...values };
        await this.prisma.etEntry.update({
          where: { id: hit.id },
          data: { values: merged as Prisma.InputJsonValue, updatedBy: userId, version: { increment: 1 } },
        });
        updated += 1;
        continue;
      }
      const row = await this.prisma.etEntry.create({
        data: { periodMonth, values: values as Prisma.InputJsonValue, manualOrder: order, createdBy: userId, updatedBy: userId },
      });
      order += 10;
      if (pk) byPoint.set(pk, row);
      created += 1;
    }
    this.realtime.emitToAll('et-entries.updated', { periodMonth });
    return { created, updated, skipped };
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
      data: { values: values as Prisma.InputJsonValue, updatedBy: userId, version: { increment: 1 } },
    });
    if (r.count === 0) throw new ConflictException('他の人が先に更新しました。読み込み直してください');
    this.realtime.emitToAll('et-entries.updated', { periodMonth: existing.periodMonth });
    return this.prisma.etEntry.findUnique({ where: { id } });
  }

  async bulkDelete(ids: string[]) {
    const r = await this.prisma.etEntry.updateMany({ where: { id: { in: ids }, deletedAt: null }, data: { deletedAt: new Date() } });
    this.realtime.emitToAll('et-entries.updated', {});
    return { ok: true, count: r.count };
  }
}
