/**
 * Zoom Phone で発信するリンク(要望: アポ詳細・トスの電話番号を押したらZoom Phoneの番号で発信)。
 * zoomphonecall:// は Zoom アプリを開いてそのまま発信する(Zoom 公式の URI スキーム)。
 * 国内の番号は +81 の形にそろえる。電話番号らしくないもの(桁が少ない等)は null。
 * ※ Zoom の仕様で Android は zoomphonecall/tel に対応していない。
 */
export function zoomPhoneHref(raw: string | null | undefined, callerId?: string | null): string | null {
  if (!raw) return null;
  const t = raw.normalize('NFKC').trim();
  const plus = t.startsWith('+');
  const digits = t.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return null;
  const e164 = plus ? `+${digits}` : digits.startsWith('0') ? `+81${digits.slice(1)}` : `+${digits}`;
  // 発信元の番号(callerid)。Zoom に登録してある番号のうち、この番号で発信する(要望)。iPhone は Zoom 側が非対応で既定の番号になる
  const from = callerId ? zoomPhoneE164(callerId) : null;
  return `zoomphonecall://${e164}${from ? `?callerid=${encodeURIComponent(from)}` : ''}`;
}

/** 国内の番号 → +81 の形(桁が足りなければ null) */
export function zoomPhoneE164(raw: string): string | null {
  const t = raw.normalize('NFKC').trim();
  const digits = t.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return null;
  return t.startsWith('+') ? `+${digits}` : digits.startsWith('0') ? `+81${digits.slice(1)}` : `+${digits}`;
}

export type CallerId = { label: string; number: string };

/** 登録した発信番号。isDefault=Zoom Phone の既定の番号(発信時に callerid を付けずにかける)。見る人ごとにこの端末へ保存 */
export type SavedCaller = CallerId & { isDefault?: boolean };

const callersKey = (userId: string) => `zoomPhone.callerIds:${userId}`;
export const lastCallerKey = (userId: string) => `zoomPhone.lastCaller:${userId}`;

export function readCallers(userId: string): SavedCaller[] {
  try {
    const v = JSON.parse(localStorage.getItem(callersKey(userId)) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.number === 'string') : [];
  } catch {
    return [];
  }
}

export function writeCallers(userId: string, list: SavedCaller[]): void {
  try {
    localStorage.setItem(callersKey(userId), JSON.stringify(list));
    window.dispatchEvent(new Event('zoomPhone.callers'));
  } catch {
    /* 保存できない端末では登録できない */
  }
}
