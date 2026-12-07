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
