/** HP制作情報の共通部品(型・依頼文の作成・回収文の振り分け) */
export interface HpField {
  key: string;
  label: string;
  hint: string;
  /** 入力欄に薄く出す記入例 */
  example?: string;
}

/** 項目名の照合用: 全角半角・空白・記号の違いを無視する */
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s■●◆▼□・:：→\-—「」『』【】[\]()（）/／、。,.]/g, '');

/** お客様に送る「この情報ください」の文面(要望: コピーして送れる) */
export function buildRequestText(industry: string, shopName: string, fields: HpField[]): string {
  const lines: string[] = [];
  lines.push(`【${industry}｜HP掲載情報のご確認】`);
  if (shopName.trim()) lines.push(`${shopName.trim()} 様`);
  lines.push('HP制作のため、下記の項目をご回答ください。');
  lines.push('該当しない項目は「なし」「掲載不要」とご記入ください(未確認のまま空欄にしないでください)。');
  lines.push('');
  for (const f of fields) {
    lines.push(`■${f.label}`);
    if (f.hint) lines.push(`(${f.hint})`);
    if (f.example) lines.push(`(${f.example})`);
    lines.push('→');
    lines.push('');
  }
  lines.push('写真・ロゴがあれば、画像でお送りください(任意)。');
  return lines.join('\n');
}

/**
 * 貼り付けた回収文を項目ごとに振り分ける。
 * 「項目名：内容」または「■項目名」の次の行から次の項目名の手前まで。項目名は表記ゆれを無視して照合する。
 * 返り値: 見つけた項目(キー→内容)と、どの項目にも入らなかった行。
 */
export function parseCollected(text: string, fields: HpField[]): { found: Record<string, string>; rest: string } {
  const byNorm = new Map(fields.map((f) => [norm(f.label), f.key]));
  const hints = new Set(fields.flatMap((f) => [norm(f.hint), norm(f.example ?? '')]).filter((h) => h.length > 0));
  const found: Record<string, string[]> = {};
  const rest: string[] = [];
  let current: string | null = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const m = /^([^:：]+)[:：](.*)$/.exec(line);
    const headKey = byNorm.get(norm(m ? m[1] : line));
    if (headKey && line) {
      current = headKey;
      found[current] = found[current] ?? [];
      const tail = (m ? m[2] : '').replace(/^\s*→?\s*/, '').trim();
      if (tail) found[current].push(tail);
      continue;
    }
    if (!line) {
      if (current && found[current].length) found[current].push('');
      continue;
    }
    if (hints.has(norm(line)) || norm(line).startsWith(norm('写真・ロゴがあれば'))) continue;
    const content = line.replace(/^→\s*/, '');
    if (!content) continue;
    if (current) found[current].push(content);
    else rest.push(raw);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(found)) {
    const t = v.join('\n').trim();
    if (t) out[k] = t;
  }
  return { found: out, rest: rest.join('\n').trim() };
}

/** 振り分けた内容の「店舗名」の項目から店名を取り出す(1行目、フリガナなどの括弧より前) */
export function shopNameFromFound(found: Record<string, string>, fields: HpField[]): string {
  const f = fields.find((x) => /店舗名|店名|屋号|会社名|法人名|サロン名|事務所名|院名|教室名|施設名/.test(x.label) && (found[x.key] ?? '').trim());
  if (!f) return '';
  const first = found[f.key].split('\n')[0].trim();
  const name = first.replace(/\s*[（(].*$/, '').trim();
  return name.length > 0 && name.length <= 60 ? name : '';
}

export type FieldBlock =
  | { type: 'field'; field: HpField }
  | { type: 'menu'; no: number; parts: { field: HpField; sub: string }[] };

/**
 * 「掲載項目1｜名称」「掲載項目1｜料金・条件」…のように番号つきで並ぶ項目を、番号ごとの1まとまりにする
 * (要望: メニューなどの掲載項目をわかりやすい画面に)。ほかの項目はそのまま。まとまりは最初に出た位置に置く。
 */
export function groupFields(fields: HpField[]): FieldBlock[] {
  const RE = /^掲載項目\s*(\d+)\s*[｜|]\s*(.+)$/;
  const blocks: FieldBlock[] = [];
  const menus = new Map<number, Extract<FieldBlock, { type: 'menu' }>>();
  for (const f of fields) {
    const m = RE.exec(f.label.normalize('NFKC').replace(/｜/g, '|'));
    if (!m) {
      blocks.push({ type: 'field', field: f });
      continue;
    }
    const no = Number(m[1]);
    let b = menus.get(no);
    if (!b) {
      b = { type: 'menu', no, parts: [] };
      menus.set(no, b);
      blocks.push(b);
    }
    b.parts.push({ field: f, sub: m[2].trim() });
  }
  return blocks;
}
