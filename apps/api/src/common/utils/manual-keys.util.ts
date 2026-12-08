/**
 * 手打ち優先(要望): 一括投入で入れ直すとき、人が手で直した項目は貼った表の値で上書きしない。
 * 直した項目名を行ごとに manualKeys(JSON配列)へ残し、入れ直しのときに読む。
 */

/** 店舗名の照合用(NFKC・空白除去・小文字) */
export const normStore = (s?: string | null) => (s ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();

export function manualKeySet(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
}

/** 既存の記録に、今回直した項目(値が指定されたもの)を足す。version など画面操作でない項目は入れない */
export function addManualKeys(existing: unknown, patch: Record<string, unknown>, skip: string[] = ['version', 'initialPreContactAt']): string[] {
  const set = manualKeySet(existing);
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined && !skip.includes(k)) set.add(k);
  }
  return [...set];
}

/** 店舗名ごとの待ち行列。同じ店舗名が複数あっても1行ずつ対応させる */
export class StoreQueue<T> {
  private map = new Map<string, T[]>();
  constructor(items: T[], keyOf: (t: T) => string) {
    for (const it of items) {
      const k = keyOf(it);
      if (!k) continue;
      const q = this.map.get(k) ?? [];
      q.push(it);
      this.map.set(k, q);
    }
  }
  take(key: string): T | undefined {
    return key ? this.map.get(key)?.shift() : undefined;
  }
}
