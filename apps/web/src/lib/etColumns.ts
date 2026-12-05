/**
 * ET実績の列(要望: 元シートの見出しの並びのまま)。キー=見出し名。
 * 元シートの見出しが空の列(担当者名・店舗連絡先・住所など)は貼っても取り込まない。
 * 「使用量」は2つあるため、2つ目のキーは「使用量(2)」。
 */
export const ET_COLUMNS: { key: string; width?: number }[] = [
  'アポ日', '訪問日', '訪問時間', 'AP', '前確', 'CL', 'フック', '部署', '店舗名', '備考', '重説OK日', 'ET日', '決着予定日', '地域', 'ジャンル', '商談方法', '進捗',
  '申込番号', '地点番号', '申込名義', 'EC番号', '電力会社エリア', '手書き明細', '取り次ぎ種別', '拠点種別', '獲得プラン', 'オプション', '相対/供給管理費', '支払い方法', 'CB', '紙明細', '明細月',
  '従量使用量', '季節指数加味(従量)', '動力契約容量', 'ガス使用量', '季節指数加味(ガス)', '事務手免除', '従量ARUP', 'ガスARPU', '投入', 'ファクタ', '調整', '使用量', '投入コード', 'MCOK日', 'pt', '新店', '契約種別', 'D番号', 'コード', '所属',
  '解約金補填（既契約）＋CB', '解約金補填（エネパル）', '※減算※', '使用量(2)',
].map((key) => ({ key }));

const WIDTHS: Record<string, number> = { 店舗名: 180, 備考: 220, 申込番号: 130, 地点番号: 180, 申込名義: 150, 部署: 110, 進捗: 80 };
export const etWidth = (key: string) => WIDTHS[key] ?? 92;

/** 見出し行 → 列のキー(同じ見出しが2回目に出たら「(2)」を付ける)。対象外の列は null */
export function mapEtHeader(header: string[]): (string | null)[] {
  const known = new Set(ET_COLUMNS.map((c) => c.key));
  const seen = new Map<string, number>();
  return header.map((h) => {
    const name = h.trim();
    if (!name) return null;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    const key = n === 1 ? name : `${name}(${n})`;
    return known.has(key) ? key : null;
  });
}
