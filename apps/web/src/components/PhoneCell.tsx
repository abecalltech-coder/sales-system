import { useState } from 'react';
import { InlineText } from './InlineEdit';
import { useMe } from '../hooks/useApi';
import { zoomPhoneE164, zoomPhoneHref, type CallerId } from '../lib/zoomPhone';

/** 発信に使う番号の登録(要望: Zoom Phone に複数の番号があるので発信時に選ぶ)。見る人ごとにこの端末へ保存する */
function useCallerIds(userId: string) {
  const key = `zoomPhone.callerIds:${userId}`;
  const lastKey = `zoomPhone.lastCaller:${userId}`;
  const read = (): CallerId[] => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(v) ? v.filter((x) => x && typeof x.number === 'string') : [];
    } catch {
      return [];
    }
  };
  const [list, setList] = useState<CallerId[]>(read);
  const [last, setLast] = useState<string>(() => {
    try {
      return localStorage.getItem(lastKey) ?? '';
    } catch {
      return '';
    }
  });
  const save = (next: CallerId[]) => {
    setList(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* 保存できなくても使える */
    }
  };
  const remember = (number: string) => {
    setLast(number);
    try {
      localStorage.setItem(lastKey, number);
    } catch {
      /* 同上 */
    }
  };
  return { list, save, last, remember };
}

/** 電話番号のセル。番号の横の📞を押すと、発信する番号を選んで Zoom Phone で発信する(要望) */
export function PhoneCell({ value, onSave }: { value: string | null | undefined; onSave: (next: string) => void }) {
  const { data: me } = useMe();
  const ids = useCallerIds(me?.id ?? '');
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [label, setLabel] = useState('');
  const [number, setNumber] = useState('');
  const [adding, setAdding] = useState(false);
  const base = zoomPhoneHref(value);

  const dial = (callerId: string | null) => {
    const href = zoomPhoneHref(value, callerId);
    if (!href) return;
    ids.remember(callerId ?? '');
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
            setPos({ top: Math.min(r.bottom + 2, window.innerHeight - 260), left: Math.max(4, Math.min(r.left - 150, window.innerWidth - 250)) });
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
            <button type="button" className="btn" style={{ width: '100%', textAlign: 'left', marginBottom: 4, fontWeight: ids.last === '' ? 700 : 400 }} onClick={() => dial(null)}>
              Zoomの既定の番号{ids.last === '' ? '(前回)' : ''}
            </button>
            {ids.list.map((c) => (
              <div key={c.number} style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
                <button type="button" className="btn" style={{ flex: 1, textAlign: 'left', fontWeight: ids.last === c.number ? 700 : 400 }} onClick={() => dial(c.number)}>
                  {c.label ? `${c.label} ` : ''}
                  {c.number}
                  {ids.last === c.number ? '(前回)' : ''}
                </button>
                <button type="button" className="btn" title="この番号を消す" onClick={() => ids.save(ids.list.filter((x) => x.number !== c.number))}>
                  ×
                </button>
              </div>
            ))}
            {adding ? (
              <div style={{ display: 'grid', gap: 4 }}>
                <input placeholder="名前(例: 東京本社)" value={label} onChange={(e) => setLabel(e.target.value)} />
                <input placeholder="Zoom Phone の番号" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!zoomPhoneE164(number)}
                  onClick={() => {
                    const n = zoomPhoneE164(number);
                    if (!n) return;
                    ids.save([...ids.list.filter((x) => x.number !== n), { label: label.trim(), number: n }]);
                    setLabel('');
                    setNumber('');
                    setAdding(false);
                  }}
                >
                  登録
                </button>
              </div>
            ) : (
              <button type="button" className="btn" style={{ width: '100%' }} onClick={() => setAdding(true)}>
                ＋ 発信番号を登録
              </button>
            )}
            <div style={{ marginTop: 6, color: 'var(--color-text-muted)', fontSize: 11 }}>iPhone は番号を選べず、Zoomの既定の番号でかかります。</div>
          </div>
        </>
      )}
    </div>
  );
}
