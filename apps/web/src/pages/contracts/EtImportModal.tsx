import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { parseTsv } from '../../lib/tsv';
import { ET_COLUMNS, mapEtHeader } from '../../lib/etColumns';

/**
 * ET実績の一括投入(要望): 元シートを見出し行ごと貼る。1行=1地点で、何月シートに入れるかを選ぶ(貼った行は全部その月)。
 * 地点番号が同じ行(同じ月)は新しく作らず更新する。見出し名で列を合わせるので、列の順番や余分な列があってもよい。
 */
export function EtImportModal({ initialMonth, onClose, onImported }: { initialMonth: string; onClose: () => void; onImported: () => void }) {
  const [text, setText] = useState('');
  const [month, setMonth] = useState(initialMonth);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ read: number; created: number; updated: number; skipped: number; ignored: string[]; cbCases: number } | null>(null);

  const submit = async () => {
    setError(null);
    setResult(null);
    const table = parseTsv(text);
    if (table.length < 2) return setError('見出し行を含む表を貼り付けてください(1行目が項目名、2行目以降がデータ)');
    const keys = mapEtHeader(table[0]);
    if (keys.every((k) => k === null)) return setError('見出し行に対象の列が見つかりません');
    const ignored = table[0].map((h) => h.trim()).filter((h, i) => h && keys[i] === null && h !== 'No.');
    const rows = table
      .slice(1)
      .map((line) => {
        const values: Record<string, string> = {};
        keys.forEach((k, i) => {
          const v = (line[i] ?? '').trim();
          if (k && v) values[k] = v;
        });
        return { values };
      })
      .filter((r) => Object.keys(r.values).length > 0);
    if (rows.length === 0) return setError('取り込めるデータ行がありませんでした');
    setBusy(true);
    try {
      const res = await api.post<{ created: number; updated: number; skipped: number; cbCases: number }>('/et-entries/import', { periodMonth: month, rows });
      setResult({ read: rows.length, ...res, ignored });
      setText('');
      onImported();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '取り込みに失敗しました');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} style={{ width: 640, maxWidth: '95vw' }}>
        <div className="modal-head">
          <div className="modal-title">ET実績を一括投入</div>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <b>何月シートに入れる</b>
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} style={{ padding: 4, fontSize: 13 }} />
            <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>貼った行は全部この月に入ります</span>
          </label>
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
            見出し行を含む表をそのまま貼り付けてください。1行が1地点です。地点番号が同じ行(同じ月)は新しく作らず更新します(貼った表で空の欄は、入っている値を消しません)。
          </p>
          <div style={{ fontSize: 11, color: 'var(--color-text-faint)', lineHeight: 1.6 }}>{ET_COLUMNS.map((c) => c.key).join(' / ')}</div>
          {error && <p style={{ color: 'var(--color-danger)', fontSize: 12 }}>{error}</p>}
          {result && (
            <p style={{ color: 'var(--color-success)', fontSize: 12 }}>
              貼り付けた{result.read}行から、{result.created}件を追加、{result.updated}件を更新しました。{result.cbCases > 0 && `CB管理に${result.cbCases}件の案件を作成・更新しました。`}
              {result.ignored.length > 0 && (
                <>
                  <br />
                  取り込まなかった列: {result.ignored.join('、')}
                </>
              )}
            </p>
          )}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="ここに表を貼り付け"
            style={{ width: '100%', boxSizing: 'border-box', minHeight: 200, fontSize: 12, padding: 8 }}
          />
        </div>
        <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose}>閉じる</button>
          <button className="btn-primary" onClick={submit} disabled={busy || !text.trim()}>
            {busy ? '取り込み中...' : '取り込む'}
          </button>
        </div>
      </div>
    </div>
  );
}
