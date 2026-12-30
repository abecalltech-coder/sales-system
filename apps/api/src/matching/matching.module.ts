import { BadRequestException, Body, Controller, Get, Injectable, Module, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsArray, IsObject } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RequirePermissions } from '../common/decorators/permissions.decorator';

/** 全角半角・空白の違いを吸収(CSVの「マッチングＯＫ日」と画面側の表記ゆれ対策) */
export const nz = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').replace(/\s+/g, '').trim() : '');
/** 地点番号は数字だけで比べる(ハイフン・空白・全角の違いを無視) */
export const pk = (v: unknown) => nz(v).replace(/\D/g, '');
/** ET日 → "YYYY-MM"(月ごとに見る区分。要望: 分ける区分はET日)。年が無い「12/15」はシートの月の年で読む。読めなければ空 */
export function etMonthOf(v: unknown, sheetMonth: string): string {
  if (typeof v !== 'string') return '';
  const t = v.normalize('NFKC');
  const full = t.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  const short = t.match(/(\d{1,2})\D+(\d{1,2})/);
  const [y, m] = full ? [full[1], full[2]] : short ? [sheetMonth.slice(0, 4), short[1]] : ['', ''];
  const mm = Number(m);
  return y && mm >= 1 && mm <= 12 ? `${y}-${String(mm).padStart(2, '0')}` : '';
}
/** "0000-00-00" や "-" は空と同じ */
const dayOf = (v: unknown) => {
  const t = nz(v);
  return !t || /^0+([-/]0+)*$/.test(t) || t === '-' ? '' : t;
};

/** マッチングOK日の文字から月(YYYY-MM)。読めない・無しは空。「 / 」でつないだ複数日は呼び出し側で1つずつ渡す */
export function monthOfDay(v: unknown): string {
  const t = dayOf(v).normalize('NFKC');
  const m = t.match(/(\d{4})\D(\d{1,2})/);
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2].padStart(2, '0')}` : '';
}

/** CSVから保存する見出し(これ以外は捨てる=大きなCSVでも軽く保つ) */
export const KEEP_HEADERS = [
  '契約コード', '申込書番号', '供給地点特定番号', '申込ステイタス', '申込日', 'マッチングOK日', 'スイッチング予定日',
  '廃止申請日', '廃止申請NG日', 'マッチングエラー内容(廃止エラー)', '契約確認コール(結果)', '契約プラン名', '解約日', 'キャンセル日',
];
/** 見出しの比較用(括弧・全角半角の違いを無視) */
const hkey = (h: string) => nz(h).replace(/[()（）]/g, '');
const HEAD_BY_KEY = new Map(KEEP_HEADERS.map((h) => [hkey(h), h]));

export type MatchState = 'error' | 'wait' | 'none' | 'done';
export interface CsvLite {
  contractCode: string;
  applicationNo: string;
  supplyPointNo: string;
  values: Record<string, string>;
  /** 直近に見たエラー内容(貼り直しても引き継ぐ。無ければ空) */
  lastError?: string;
  lastErrorAt?: Date | null;
}

/** 解約・キャンセル系(地点番号が重複したとき、生きている契約を優先するため) */
const DEAD = ['契約キャンセル', '通常解約', '強制解約', '契約確認コールNG'];
/**
 * 供給地点特定番号 → CSV行の索引。同じ地点番号が複数行ある(キャンセル後の作り直しなど)ときは
 * マッチングOK日がある行 → 解約・キャンセルでない行 → 申込日が新しい行 の順で優先する(要望: OK日がある方を優先)。
 */
export function pointIndex(lite: CsvLite[]): Map<string, CsvLite> {
  const score = (c: CsvLite) => (dayOf(c.values['マッチングOK日']) ? 4 : 0) + (DEAD.includes(nz(c.values['申込ステイタス'])) ? 0 : 2);
  const m = new Map<string, CsvLite>();
  for (const c of lite) {
    const k = pk(c.supplyPointNo);
    if (!k) continue;
    const cur = m.get(k);
    if (!cur || score(c) > score(cur) || (score(c) === score(cur) && nz(c.values['申込日']) > nz(cur.values['申込日']))) m.set(k, c);
  }
  return m;
}

/** いまのエラー内容(「-」は無し) */
export const errOf = (c: { values: Record<string, string> }) => {
  const e = nz(c.values['マッチングエラー内容(廃止エラー)']);
  return e === '-' ? '' : e;
};

/**
 * 貼り直すとき、前回までの「直近のエラー内容」を引き継ぐ(要望: エラー修正後の再申請待ちを見分ける)。
 * いまエラーあり=その内容(前回と同じ内容なら最初に見た日時を保つ) / いまエラー無し=前回までの内容をそのまま残す。
 * 前回の記録が無い行(この機能の前に貼った行)は、前回貼った時点のエラー内容から始める。
 */
export function carryError(
  prev: { values: Record<string, string>; lastError: string; lastErrorAt: Date | null } | undefined,
  cur: CsvLite,
  now: Date,
): { lastError: string; lastErrorAt: Date | null } {
  const before = prev ? prev.lastError || errOf(prev) : '';
  const beforeAt = prev ? prev.lastErrorAt ?? (before ? now : null) : null;
  const err = errOf(cur);
  if (err) return { lastError: err, lastErrorAt: err === before ? beforeAt : now };
  return { lastError: before, lastErrorAt: before ? beforeAt : null };
}

/** CSVの1行から状態を決める。マッチングOK日あり=済み / エラー内容あり=エラー / それ以外=待ち */
export function stateOf(c: CsvLite): 'error' | 'wait' | 'done' {
  if (dayOf(c.values['マッチングOK日'])) return 'done';
  const err = nz(c.values['マッチングエラー内容(廃止エラー)']);
  return err && err !== '-' ? 'error' : 'wait';
}

/** ET実績の1地点に対応するCSVの行を探す: EC番号=契約コード → 地点番号=供給地点特定番号 → 同じ申込番号が1行だけならその行。
 *  同じ申込番号で複数行あり特定できないときは ambiguous(全体から状態を決める) */
export function pickCsv(
  et: Record<string, string>,
  idx: { byCode: Map<string, CsvLite>; byPoint: Map<string, CsvLite>; byApp: Map<string, CsvLite[]> },
): { rows: CsvLite[]; ambiguous: boolean } {
  const ec = nz(et['EC番号']).toUpperCase();
  const byCode = ec ? idx.byCode.get(ec) : undefined;
  if (byCode) return { rows: [byCode], ambiguous: false };
  const pt = pk(et['地点番号']);
  const byPoint = pt ? idx.byPoint.get(pt) : undefined;
  if (byPoint) return { rows: [byPoint], ambiguous: false };
  const app = nz(et['申込番号']).toUpperCase();
  const list = app ? idx.byApp.get(app) ?? [] : [];
  return { rows: list, ambiguous: list.length > 1 };
}

/** 複数行から1つの状態(まとめて見るとき): 全部済み=済み / 1つでもエラー=エラー / それ以外=待ち */
export function mergeState(rows: CsvLite[]): MatchState {
  if (rows.length === 0) return 'none';
  const ss = rows.map(stateOf);
  if (ss.every((s) => s === 'done')) return 'done';
  return ss.includes('error') ? 'error' : 'wait';
}

class ImportDto {
  /** 見出しをキーにした行(画面でCSVを読んで送る) */
  @IsArray() @IsObject({ each: true }) rows!: Record<string, unknown>[];
}

@Injectable()
class MatchingService {
  constructor(private readonly prisma: PrismaService, private readonly realtime: RealtimeService) {}

  /** 毎日貼るCSV(要望: 毎回全件の入れ直し) */
  async importCsv(rows: Record<string, unknown>[]) {
    const out = new Map<string, CsvLite>();
    for (const r of rows) {
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        const std = HEAD_BY_KEY.get(hkey(k));
        if (std && typeof v === 'string') values[std] = v.trim();
      }
      const code = nz(values['契約コード']).toUpperCase();
      if (!code) continue;
      out.set(code, { contractCode: code, applicationNo: nz(values['申込書番号']).toUpperCase(), supplyPointNo: nz(values['供給地点特定番号']), values });
    }
    if (out.size === 0) throw new BadRequestException('契約コード・申込書番号の列が見つかりません。見出し行ごと貼ってください');
    const now = new Date();
    // 前回のエラー内容を引き継ぐ(全件入れ直しの前に読む)
    const old = new Map(
      (await this.prisma.matchingCsvRow.findMany({ select: { contractCode: true, values: true, lastError: true, lastErrorAt: true } })).map((o) => [
        o.contractCode,
        { values: (o.values ?? {}) as Record<string, string>, lastError: o.lastError, lastErrorAt: o.lastErrorAt },
      ]),
    );
    const data = [...out.values()].map((c) => ({
      contractCode: c.contractCode,
      applicationNo: c.applicationNo,
      supplyPointNo: c.supplyPointNo,
      values: c.values as Prisma.InputJsonValue,
      ...carryError(old.get(c.contractCode), c, now),
    }));
    await this.prisma.$transaction([
      this.prisma.matchingCsvRow.deleteMany({}),
      ...Array.from({ length: Math.ceil(data.length / 1000) }, (_, i) =>
        this.prisma.matchingCsvRow.createMany({ data: data.slice(i * 1000, (i + 1) * 1000).map((d) => ({ ...d, importedAt: now })) }),
      ),
    ]);
    this.realtime.emitToAll('matching.updated', {});
    return { count: data.length, importedAt: now.toISOString() };
  }

  /** ET実績の全月の地点ごとに、CSVと突き合わせた一覧 */
  async list() {
    const [ets, csv] = await Promise.all([
      this.prisma.etEntry.findMany({ where: { deletedAt: null }, select: { id: true, periodMonth: true, values: true } }),
      this.prisma.matchingCsvRow.findMany(),
    ]);
    const lite: CsvLite[] = csv.map((c) => ({ contractCode: c.contractCode, applicationNo: c.applicationNo, supplyPointNo: c.supplyPointNo, values: (c.values ?? {}) as Record<string, string>, lastError: c.lastError, lastErrorAt: c.lastErrorAt }));
    const byApp = new Map<string, CsvLite[]>();
    for (const c of lite) byApp.set(c.applicationNo, [...(byApp.get(c.applicationNo) ?? []), c]);
    const idx = {
      byCode: new Map(lite.map((c) => [c.contractCode, c])),
      byPoint: pointIndex(lite),
      byApp,
    };
    const diag = { total: ets.length, byCode: 0, byPoint: 0, byApp: 0, none: 0, noneWithEc: 0, noneWithPoint: 0, noneWithApp: 0, okDay: 0 };
    const rank: Record<MatchState, number> = { error: 0, wait: 1, none: 1, done: 2 };
    const rows = ets
      .map((e) => {
        const v = (e.values ?? {}) as Record<string, string>;
        const { rows: hit, ambiguous } = pickCsv(v, idx);
        const state = mergeState(hit);
        // 突き合わせの内訳(マッチングOK日が拾えないとき、どのキーが合っていないか見るため)
        const ec = nz(v['EC番号']).toUpperCase();
        const pt = pk(v['地点番号']);
        const ap = nz(v['申込番号']).toUpperCase();
        if (hit.length === 0) {
          diag.none++;
          if (ec) diag.noneWithEc++;
          if (pt) diag.noneWithPoint++;
          if (ap) diag.noneWithApp++;
        } else if (ec && idx.byCode.has(ec)) diag.byCode++;
        else if (pt && idx.byPoint.has(pt)) diag.byPoint++;
        else diag.byApp++;
        const c = hit[0];
        const cv = (k: string) => (c ? c.values[k] ?? '' : '');
        return {
          id: e.id,
          month: e.periodMonth,
          etMonth: etMonthOf(v['ET日'], e.periodMonth),
          state,
          ambiguous,
          shop: v['店舗名'] ?? '',
          dept: v['部署'] ?? '',
          cl: v['CL'] ?? '',
          appNo: v['申込番号'] ?? '',
          pointNo: v['地点番号'] ?? '',
          etDay: v['ET日'] ?? '',
          status: cv('申込ステイタス'),
          error: ambiguous ? '' : nz(cv('マッチングエラー内容(廃止エラー)')) === '-' ? '' : cv('マッチングエラー内容(廃止エラー)'),
          // エラーだった履歴があり、いまはエラー無し・OK日無し=エラーを直して再申請した後の待ち(要望)
          fixed: state === 'wait' && hit.some((h) => !!h.lastError && stateOf(h) !== 'done'),
          lastError: state === 'wait' ? hit.filter((h) => stateOf(h) !== 'done').map((h) => h.lastError).find(Boolean) ?? '' : '',
          abolishDay: dayOf(cv('廃止申請日')),
          switchDay: dayOf(cv('スイッチング予定日')),
          matchDay: ambiguous ? hit.map((h) => dayOf(h.values['マッチングOK日'])).filter(Boolean).join(' / ') : dayOf(cv('マッチングOK日')),
        };
      })
      .sort((a, b) => rank[a.state] - rank[b.state] || b.month.localeCompare(a.month) || a.appNo.localeCompare(b.appNo));
    diag.okDay = rows.filter((r) => r.matchDay).length;
    const importedAt = csv.reduce<Date | null>((m, c) => (!m || c.importedAt > m ? c.importedAt : m), null);
    return { importedAt, csvCount: csv.length, diag, rows };
  }
}

@Controller('matching')
class MatchingController {
  constructor(private readonly service: MatchingService) {}

  /** 権限はET実績・案件管理と同じ */
  @RequirePermissions({ resource: 'deal', action: 'view' })
  @Get()
  list() {
    return this.service.list();
  }

  @RequirePermissions({ resource: 'deal', action: 'create' })
  @Post('import')
  import(@Body() dto: ImportDto) {
    return this.service.importCsv(dto.rows);
  }
}

@Module({ controllers: [MatchingController], providers: [MatchingService] })
export class MatchingModule {}
