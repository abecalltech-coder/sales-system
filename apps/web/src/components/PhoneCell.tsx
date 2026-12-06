import { useEffect, useState } from 'react';
import { InlineText } from './InlineEdit';
import { useMe } from '../hooks/useApi';
import { lastCallerKey, readCallers, zoomPhoneHref, type SavedCaller } from '../lib/zoomPhone';

/** 登録した発信番号(設定タブ「ZoomPhone設定」で登録。ここでは選ぶだけ) */
function useCallers(userId: string) {
  const [list, setList] = useState<SavedCaller[]>(() => readCallers(userId));
  useEffect(() => {
    const load = () => setList(readCallers(userId));
    load();
    window.addEventListener('zoomPhone.callers', load);
    return () => window.removeEventListener('zoomPhone.callers', load);
  }, [userId]);
  return list;
}

/** 電話番号のセル。番号の横の📞を押すと、発信する番号を選んで Zoom Phone で発信する(要望: 登録は設定タブ、ここは選ぶだけ) */
export function PhoneCell({ value, onSave }: { value: string | null | undefined; onSave: (next: string) => void }) {
  const { data: me } = useMe();
  const userId = me?.id ?? '';
  const callers = useCallers(userId);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const base = zoomPhoneHref(value);
  const last = (() => {
    try {
      return localStorage.getItem(lastCallerKey(userId)) ?? '';
    } catch {
      return '';
    }
  })();

  const dial = (c: SavedCaller | null) => {
    // 既定の番号(または登録なし)は番号を指定せずにかける=Zoom Phone の既定の番号
    const href = zoomPhoneHref(value, c && !c.isDefault ? c.number : null);
    if (!href) return;
    try {
      localStorage.setItem(lastCallerKey(userId), c?.number ?? '');
    } catch {
      /* 覚えられなくても発信はできる */
    }
    setPos(null);
    window.location.href = href;
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <InlineText value={value ?? null} onSave={onSave} />
      </div>
      {base && (
        <button
          type="button"
          title="Zoom Phone で発信"
          // セルの選択・編集に取られないようにする
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            setPos({ top: Math.min(r.bottom + 2, window.innerHeight - 240), left: Math.max(4, Math.min(r.left - 150, window.innerWidth - 250)) });
          }}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ flexShrink: 0, border: 'none', background: 'none', padding: 0, cursor: 'pointer', lineHeight: 1, fontSize: 'inherit' }}
        >
          📞
        </button>
      )}
      {pos && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }} onClick={(e) => { e.stopPropagation(); setPos(null); }} />
          <div className="popover" style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 1001, width: 240, padding: 8, fontSize: 13 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>発信する番号を選ぶ</div>
            {callers.length === 0 && (
              <>
                <button type="button" className="btn" style={{ width: '100%', textAlign: 'left', marginBottom: 4 }} onClick={() => dial(null)}>
                  Zoomの既定の番号でかける
                </button>
                <div style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>番号は、外部アプリ連携の「ZoomPhone設定」で登録できます。</div>
              </>
            )}
            {callers.map((c) => (
              <button key={c.number} type="button" className="btn" style={{ width: '100%', textAlign: 'left', marginBottom: 4, fontWeight: last === c.number ? 700 : 400 }} onClick={() => dial(c)}>
                {c.isDefault ? '【既定】' : ''}
                {c.label ? `${c.label} ` : ''}
                {c.number}
                {last === c.number ? '(前回)' : ''}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
