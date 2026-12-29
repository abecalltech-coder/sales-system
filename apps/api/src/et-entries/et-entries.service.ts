import { ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { DealSyncService } from '../deals/deal-sync.service';
import { CsvLite, mergeState, monthOfDay, pickCsv, pk } from '../matching/matching.module';
import { addManualKeys, manualKeySet, normStore, StoreQueue } from '../common/utils/manual-keys.util';

const POINT_KEY = '地点番号';

/** 解約金補填の列 → CB管理の区分(要望: 既契約の金額だけ自動作成。エネパルは反映しない) */
const CB_SOURCE = { column: '解約金補填（既契約）＋CB', category: '既契約違約金' } as const;
/** 備考の内訳(自動)の目印。これで始まる備考だけ自動で書き直し、人が書いた備考は残す */
const MEMO_MARK = '【内訳】';
/** 以前の自動作成の備考(これも自動の備考として内訳に書き換える) */
const LEGACY_MEMO = 'ET実績の「';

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
export class EtEntriesService implements OnApplicationBootstrap {
  private readonly log = new Logger(EtEntriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly dealSync: DealSyncService,
  ) {}

  /**
   * 起動後しばらくしてから、全月のET実績からCB管理を一度つくり直す(要望: すでにある案件の備考・部署・担当者も反映する)。
   * 起動を待たせないよう await せずに裏で動かす(ヘルスチェックに間に合わなくなるため)。何度動いても結果は同じ。
   */
  onApplicationBootstrap() {
    setTimeout(() => {
      void this.resyncAllCb().catch((e) => this.log.warn(`CB管理の再反映に失敗: ${e instanceof Error ? e.message : e}`));
    }, 60_000);
  }

  private async resyncAllCb() {
    const all = await this.prisma.etEntry.findMany({ where: { deletedAt: null } });
    const withAmount = all.filter((e) => parseYen((e.values as Record<string, unknown>)[CB_SOURCE.column]));
    if (withAmount.length === 0) return;
    const n = await this.syncCbCases(withAmount.map((e) => ({ id: e.id, periodMonth: e.periodMonth, values: e.values })), 'system', all);
    this.log.log(`CB管理の再反映: ${n}件を更新`);
  }

  async list(periodMonth: string) {
    const items = await this.prisma.etEntry.findMany({
      where: { periodMonth, deletedAt: null },
      orderBy: [{ manualOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return { items, total: items.length };
  }

  /**
   * トップ画面の集計用(要望: 全員が見られる)。行の中身は返さず、数えるのに要る項目だけ。
   * 案件管理の閲覧権限が無い人でもトップ画面の数字が出るように、権限判定の無い専用の口にする。
   */
  async summaryRows(periodMonth: string) {
    const [items, csv] = await Promise.all([
      this.prisma.etEntry.findMany({ where: { periodMonth, deletedAt: null }, select: { id: true, values: true } }),
      this.prisma.matchingCsvRow.findMany(),
    ]);
    // マッチング実績に貼ったCSVでマッチング済み(マッチングOK日あり)かを地点ごとに判定する(要望: コード別のMCはCSVをもとに数える)
    const lite: CsvLite[] = csv.map((c) => ({ contractCode: c.contractCode, applicationNo: c.applicationNo, supplyPointNo: c.supplyPointNo, values: (c.values ?? {}) as Record<string, string> }));
    const byApp = new Map<string, CsvLite[]>();
    for (const c of lite) byApp.set(c.applicationNo, [...(byApp.get(c.applicationNo) ?? []), c]);
    const idx = {
      byCode: new Map(lite.map((c) => [c.contractCode, c])),
      byPoint: new Map(lite.filter((c) => pk(c.supplyPointNo)).map((c) => [pk(c.supplyPointNo), c])),
      byApp,
    };
    return {
      csvCount: csv.length,
      items: items.map((r) => {
        const v = (r.values ?? {}) as Record<string, unknown>;
        const pick = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');
        // ok=CSVでマッチング済み / ng=CSVに有るが未マッチング / none=CSVに該当なし(CSV未投入も含む)
        const hit = csv.length ? pickCsv(v as Record<string, string>, idx).rows : [];
        const st = mergeState(hit);
        const csvMc: 'ok' | 'ng' | 'none' = st === 'none' ? 'none' : st === 'done' ? 'ok' : 'ng';
        return { id: r.id, dept: pick('部署'), status: pick('進捗'), point: pick('地点番号'), mcOk: pick('MCOK日'), code: pick('投入コード'), csvMc };
      }),
    };
  }

  /**
   * 「過去含む」のマッチング数(要望): ET日の月に関係なく、CSVのマッチングOK日が指定の月にある地点を返す。
   * 全月のET実績(行の中身は返さず部署・コード・地点番号だけ)をCSVと同じ突き合わせで見る。
   */
  async matchedInMonth(month: string) {
    const [items, csv] = await Promise.all([
      this.prisma.etEntry.findMany({ where: { deletedAt: null }, select: { id: true, values: true } }),
      this.prisma.matchingCsvRow.findMany(),
    ]);
    const lite: CsvLite[] = csv.map((c) => ({ contractCode: c.contractCode, applicationNo: c.applicationNo, supplyPointNo: c.supplyPointNo, values: (c.values ?? {}) as Record<string, string> }));
    const byApp = new Map<string, CsvLite[]>();
    for (const c of lite) byApp.set(c.applicationNo, [...(byApp.get(c.applicationNo) ?? []), c]);
    const idx = {
      byCode: new Map(lite.map((c) => [c.contractCode, c])),
      byPoint: new Map(lite.filter((c) => pk(c.supplyPointNo)).map((c) => [pk(c.supplyPointNo), c])),
      byApp,
    };
    const out: { id: string; dept: string; code: string; point: string }[] = [];
    for (const r of items) {
      const v = (r.values ?? {}) as Record<string, unknown>;
      const hit = pickCsv(v as Record<string, string>, idx).rows;
      if (!hit.some((h) => monthOfDay(h.values['マッチングOK日']) === month)) continue;
      const pick = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');
      out.push({ id: r.id, dept: pick('部署'), code: pick('投入コード'), point: pick('地点番号') });
    }
    return { csvCount: csv.length, items: out };
  }

  /**
   * ET実績の解約金補填(既契約+CB)に金額がある行を、CB管理の案件にする(要望)。
   * 同じ案件名(店舗名)は1行にまとめ、CB金額は合計、備考に内訳(いくらが×何個。料金が別なら別の行で×1)を出す。
   * 1店舗1案件(sourceKey=et:<月>:<店舗名>)。すでにある案件は人が直した値を残し、CB金額と自動の内訳だけ合わせる。
   * 以前の「1行1案件」(et:<行ID>:existing)の案件は、同じ店舗のものを1つに寄せる。金額が消えても案件は消さない。
   */
  private async syncCbCases(
    rows: { id: string; periodMonth: string; values: unknown }[],
    userId: string,
    preloaded?: { id: string; periodMonth: string; values: unknown }[],
  ) {
    let touched = 0;
    // 同じ店舗名の案件がすでにある(月・作り方が違っても)なら、すでに入っている方を優先して新しく作らない(要望)
    const aliveCases = await this.prisma.cbCase.findMany({ where: { deletedAt: null } });
    const monthRows = new Map<string, { id: string; periodMonth: string; values: unknown }[]>();
    const rowsOfMonth = async (m: string) => {
      let list = monthRows.get(m);
      if (!list) {
        list = preloaded ? preloaded.filter((e) => e.periodMonth === m) : await this.prisma.etEntry.findMany({ where: { periodMonth: m, deletedAt: null } });
        monthRows.set(m, list);
      }
      return list;
    };
    const done = new Set<string>();
    for (const r of rows) {
      const store = String((r.values as Record<string, unknown>)['店舗名'] ?? '').trim();
      const norm = normStore(store);
      if (!norm) continue;
      const sourceKey = `et:${r.periodMonth}:${norm}`;
      if (done.has(sourceKey)) continue;
      done.add(sourceKey);

      // 同じ月・同じ店舗名の行をすべて見て合計する
      const sameStore = (await rowsOfMonth(r.periodMonth)).filter((e) => normStore(String((e.values as Record<string, unknown>)['店舗名'] ?? '')) === norm);
      const amounts = sameStore.map((e) => parseYen((e.values as Record<string, unknown>)[CB_SOURCE.column])).filter((n): n is number => !!n);
      if (amounts.length === 0) continue;
      const total = amounts.reduce((a, b) => a + b, 0);
      const counts = new Map<number, number>();
      for (const n of amounts) counts.set(n, (counts.get(n) ?? 0) + 1);
      const breakdown = `${MEMO_MARK}${[...counts.entries()].sort((a, b) => b[0] - a[0]).map(([n, c]) => `${n.toLocaleString('ja-JP')}円×${c}`).join(' / ')}`;

      const pick = (key: string) => sameStore.map((e) => String((e.values as Record<string, unknown>)[key] ?? '').trim()).find((v) => v) ?? '';
      const applicationNo = pick('申込番号');
      const department = pick('部署');
      const closer = pick('CL');
      const contractDate = sameStore.map((e) => parseDay((e.values as Record<string, unknown>)['重説OK日'], r.periodMonth) ?? parseDay((e.values as Record<string, unknown>)['ET日'], r.periodMonth)).find((d) => d) ?? null;
      const mcDate = sameStore.map((e) => parseDay((e.values as Record<string, unknown>)['MCOK日'], r.periodMonth)).find((d) => d) ?? null;

      let existing = await this.prisma.cbCase.findUnique({ where: { sourceKey } });
      if (!existing) {
        // 以前の1行1案件(et:<行ID>:existing)を寄せる。1つ目を引き継ぎ、残りは一覧から外す
        const old = await this.prisma.cbCase.findMany({
          where: { sourceKey: { in: sameStore.map((e) => `et:${e.id}:existing`) } },
          orderBy: { createdAt: 'asc' },
        });
        const alive = old.filter((o) => !o.deletedAt);
        if (alive.length > 0) {
          const [first, ...others] = alive;
          existing = await this.prisma.cbCase.update({ where: { id: first.id }, data: { sourceKey } });
          if (others.length > 0) {
            await this.prisma.cbCase.updateMany({
              where: { id: { in: others.map((o) => o.id) } },
              data: { deletedAt: new Date(), sourceKey: null, updatedBy: userId },
            });
          }
          touched += 1;
        } else if (old.length > 0) {
          continue; // 人が削除した案件は作り直さない
        }
      }
      if (!existing) {
        // 同じ店舗名の案件がすでにある: 入っている方を優先(金額・備考・ステータスは触らず、空の項目だけ足す)
        const dup = aliveCases.find((c) => normStore(c.caseName) === norm);
        if (dup) {
          const fill: Prisma.CbCaseUpdateInput = {};
          if (!dup.applicationNo && applicationNo) fill.applicationNo = applicationNo;
          if (!dup.contractDate && contractDate) fill.contractDate = contractDate;
          if (!dup.mcDate && mcDate) fill.mcDate = mcDate;
          if (!dup.department && department) fill.department = department;
          if (!dup.closer && closer) fill.closer = closer;
          if (Object.keys(fill).length > 0) {
            await this.prisma.cbCase.update({ where: { id: dup.id }, data: { ...fill, version: { increment: 1 } } });
            touched += 1;
          }
          continue;
        }
        const created = await this.prisma.cbCase.create({
          data: {
            sourceKey,
            caseName: store,
            applicationNo,
            category: CB_SOURCE.category,
            contractDate,
            mcDate,
            cbAmount: total,
            status: mcDate ? 'MC済み' : 'MC待ち',
            department: department || null,
            closer: closer || null,
            memo: breakdown,
            createdBy: userId === 'system' ? null : userId,
            updatedBy: userId === 'system' ? null : userId,
          },
        });
        aliveCases.push(created);
        touched += 1;
        continue;
      }
      if (existing.deletedAt) continue; // 人が削除した案件は作り直さない
      const data: Prisma.CbCaseUpdateInput = {};
      if (existing.cbAmount !== total) data.cbAmount = total;
      if (!existing.memo || existing.memo.startsWith(MEMO_MARK) || existing.memo.startsWith(LEGACY_MEMO)) {
        if (existing.memo !== breakdown) data.memo = breakdown;
      }
      if (!existing.caseName && store) data.caseName = store;
      if (!existing.applicationNo && applicationNo) data.applicationNo = applicationNo;
      if (!existing.contractDate && contractDate) data.contractDate = contractDate;
      if (!existing.mcDate && mcDate) data.mcDate = mcDate;
      if (!existing.department && department) data.department = department;
      if (!existing.closer && closer) data.closer = closer;
      if (Object.keys(data).length > 0) {
        await this.prisma.cbCase.update({ where: { id: existing.id }, data: { ...data, updatedBy: userId === 'system' ? null : userId, version: { increment: 1 } } });
        touched += 1;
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
        // 同じ地点番号が重複していたら、先に入っている方を優先(空の欄だけ後の行で足す)
        for (const [k, v] of Object.entries(values)) if (hit[k] === undefined) hit[k] = v;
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
    const cbCases = await this.syncCbCases([...touchedRows, ...existing.filter((e) => !used.has(e.id)).map((e) => ({ id: e.id, periodMonth, values: e.values }))], userId);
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
