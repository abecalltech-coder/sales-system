import { useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useMe } from '../../hooks/useApi';
import { useIsPhone } from '../../lib/useIsPhone';
import { readCallers, writeCallers, zoomPhoneE164, type SavedCaller } from '../../lib/zoomPhone';

/**
 * Zoom Phone の発信番号の登録(要望: 設定タブで登録。電話番号の📞を押したときは選ぶだけ)。
 * 登録は見る人ごとにこの端末へ保存する。「既定」は Zoom Phone 側の既定の番号(発信時に番号を指定せずにかける)。
 */
export function ZoomPhoneSettingsPage() {
  const { data: me } = useMe();
  const isPhone = useIsPhone();
  const userId = me?.id ?? '';
  const [list, setList] = useState<SavedCaller[]>([]);
  const [label, setLabel] = useState('');
  const [number, setNumber] = useState('');
  useEffect(() => {
    if (userId) setList(readCallers(userId));
  }, [userId]);

  const save = (next: SavedCaller[]) => {
    setList(next);
    writeCallers(userId, next);
  };
  const add = () => {
    const n = zoomPhoneE164(number);
    if (!n) return;
    const rest = list.filter((x) => x.number !== n);
    // 最初に登録した番号は既定にする(Zoom の既定の番号が分かるように)
    save([...rest, { label: label.trim(), number: n, isDefault: rest.length === 0 }]);
    setLabel('');
    setNumber('');
  };

  return (
    <AppLayout>
      <div className="page" style={{ padding: isPhone ? '16px 16px 24px' : undefined, maxWidth: 560 }}>
        <div className="page-header">
          <h1 className="page-title">ZoomPhone設定</h1>
        </div>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
          Zoom Phone の発信番号を登録します。電話番号の📞を押すと、ここで登録した番号から発信する番号を選べます。
          「既定」は Zoom Phone の既定の番号です。登録はこの端末だけに保存されます。
        </p>
        <div className="m-card-list" style={{ marginBottom: 12 }}>
          {list.length === 0 && <div style={{ padding: 12, fontSize: 12, color: 'var(--color-text-muted)' }}>まだ登録がありません</div>}
          {list.map((c) => (
            <div key={c.number} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--color-border)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {c.label || '(名前なし)'}
                  {c.isDefault && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--color-primary)' }}>既定</span>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{c.number}</div>
              </div>
              {!c.isDefault && (
                <button type="button" onClick={() => save(list.map((x) => ({ ...x, isDefault: x.number === c.number })))}>
                  既定にする
                </button>
              )}
              <button type="button" onClick={() => save(list.filter((x) => x.number !== c.number).map((x, i) => (c.isDefault && i === 0 ? { ...x, isDefault: true } : x)))}>
                削除
              </button>
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          <input placeholder="名前(例: 東京本社)" value={label} onChange={(e) => setLabel(e.target.value)} />
          <input placeholder="Zoom Phone の番号(例: 03-1234-5678)" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} />
          <button type="button" className="btn-primary" disabled={!zoomPhoneE164(number)} onClick={add}>
            ＋ 番号を登録
          </button>
        </div>
      </div>
    </AppLayout>
  );
}
