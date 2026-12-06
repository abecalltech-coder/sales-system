import { InlineText } from './InlineEdit';
import { zoomPhoneHref } from '../lib/zoomPhone';

/** 電話番号のセル。番号の横の📞を押すと Zoom Phone で発信する(要望) */
export function PhoneCell({ value, onSave }: { value: string | null | undefined; onSave: (next: string) => void }) {
  const href = zoomPhoneHref(value);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <InlineText value={value ?? null} onSave={onSave} />
      </div>
      {href && (
        <a
          href={href}
          title="Zoom Phone で発信"
          // セルの選択・編集に取られないようにする
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ flexShrink: 0, textDecoration: 'none', lineHeight: 1 }}
        >
          📞
        </a>
      )}
    </div>
  );
}
