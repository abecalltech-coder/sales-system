/**
 * Zoom Phone で発信するリンク(要望: アポ詳細・トスの電話番号を押したらZoom Phoneの番号で発信)。
 * zoomphonecall:// は Zoom アプリを開いてそのまま発信する(Zoom 公式の URI スキーム)。
 * 国内の番号は +81 の形にそろえる。電話番号らしくないもの(桁が少ない等)は null。
 * ※ Zoom の仕様で Android は zoomphonecall/tel に対応していない。
 */
export function zoomPhoneHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.normalize('NFKC').trim();
  const plus = t.startsWith('+');
  const digits = t.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return null;
  const e164 = plus ? `+${digits}` : digits.startsWith('0') ? `+81${digits.slice(1)}` : `+${digits}`;
  return `zoomphonecall://${e164}`;
}
