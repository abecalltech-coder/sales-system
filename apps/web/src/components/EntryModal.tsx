import { ReactNode } from 'react';

/** トス登録・アポ登録をシートの上に開く窓(要望: 登録をトス実績・アポ実績のシートの中に入れる) */
export function EntryModal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px, 96vw)', maxHeight: '92vh', overflowY: 'auto', boxSizing: 'border-box', padding: '18px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 10, marginBottom: 12, borderBottom: '1px solid var(--color-border)' }}>
          <h3 style={{ margin: 0, fontSize: 15, flex: 1 }}>{title}</h3>
          <button type="button" onClick={onClose} style={{ fontSize: 12 }}>
            閉じる
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
