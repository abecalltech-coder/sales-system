import { useState } from 'react';
import { useIsPhone } from '../../lib/useIsPhone';
import { HP_EXAMPLES, HpExample } from '../../lib/hpExamples';

/**
 * 事例サイトの画面の中での表示(要望: 押したら見られる/そのまま埋め込み)。
 * 相手のサイトが埋め込みを許可していないと枠が白くなるため、いつでも「別タブで開く」を出す。
 */
export function ExamplePreview({ example, onClose }: { example: HpExample; onClose: () => void }) {
  const isPhone = useIsPhone();
  return (
    <div className="modal-backdrop" style={{ alignItems: 'stretch', padding: isPhone ? 0 : 16 }} onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 1100, margin: '0 auto', display: 'flex', flexDirection: 'column', padding: 0, borderRadius: isPhone ? 0 : undefined, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 'calc(8px + env(safe-area-inset-top)) 10px 8px', borderBottom: '1px solid var(--color-border)' }}>
          <b style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            事例{String(example.no).padStart(2, '0')}｜{example.name}
          </b>
          <a href={example.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
            別タブで開く
          </a>
          <button onClick={onClose}>閉じる</button>
        </div>
        <iframe
          title={example.name}
          src={example.url}
          style={{ flex: 1, width: '100%', minHeight: isPhone ? '70vh' : '75vh', border: 'none', background: '#fff' }}
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
        />
        <div style={{ fontSize: 11, color: 'var(--color-text-faint)', padding: '6px 10px calc(6px + env(safe-area-inset-bottom))' }}>表示されない・白いままのときは「別タブで開く」を押してください(サイト側が埋め込みを許可していない場合があります)。</div>
      </div>
    </div>
  );
}

/** 事例サイトの一覧(HP制作情報の「事例サイト」) */
export function ExampleList({ onBack }: { onBack: () => void }) {
  const isPhone = useIsPhone();
  const [preview, setPreview] = useState<HpExample | null>(null);
  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: isPhone ? '8px 10px 80px' : '12px 16px' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <button onClick={onBack}>← 戻る</button>
        <b style={{ flex: 1, fontSize: 15 }}>事例サイト</b>
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 8px' }}>お客様にデザインを選んでもらう見本です(番号が「選んだデザイン(事例番号)」)。</p>
      {HP_EXAMPLES.map((e) => (
        <div key={e.no} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', marginBottom: 6, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8 }}>
          <b style={{ fontSize: 13, minWidth: 28 }}>{String(e.no).padStart(2, '0')}</b>
          <span style={{ flex: 1, fontSize: 13, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</span>
          <button onClick={() => setPreview(e)} style={{ fontSize: 12 }}>
            ここで見る
          </button>
          <a href={e.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
            別タブ ↗
          </a>
        </div>
      ))}
      {preview && <ExamplePreview example={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
