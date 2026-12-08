import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { parseTsv } from '../../lib/tsv';
import { ET_COLUMNS, mapEtHeader } from '../../lib/etColumns';

/**
 * ET実績の一括投入(要望): 元シートを見出し行ごと貼る。1行=1地点で、何月シートに入れるかを選ぶ(貼った行は全部その月)。
 * 進捗が「ET」「成約」の行だけ入れる。選んだ月のシートを貼った表に入れ替える(追加ではなく入れ直し)。見出し名で列を合わせるので、列の順番や余分な列があってもよい。
 */
export function EtImportModal({ initialMonth, onClose, onImported }: { initialMonth: string; onClose: () => void; onImported: () => void }) {
  const [text, setText] = useState('');
  const [month, setMonth] = useState(initialMonth);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ read: number; created: number; updated: number; removed: number; excluded: number; skipped: number; ignored: string[]; cbCases: number } | null>(null);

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
    setConfirming(false);
    setBusy(true);
    try {
      const res = await api.post<{ created: number; updated: number; removed: number; excluded: number; skipped: number; cbCases: number }>('/et-entries/import', { periodMonth: month, rows });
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
            見出し行を含む表をそのまま貼り付けてください。1行が1地点です。進捗が「ET」「成約」の行だけ入ります(それ以外は入りません)。選んだ月のシートは、貼った表に入れ替わります(手で直した欄だけは残り、表に無い行は一覧から外れます)。
          </p>
          <div style={{ fontSize: 11, color: 'var(--color-text-faint)', lineHeight: 1.6 }}>{ET_COLUMNS.map((c) => c.key).join(' / ')}</div>
          {confirming && (
            <p style={{ color: 'var(--color-danger)', fontSize: 12, lineHeight: 1.6 }}>
              {month}のET実績を、貼った表に入れ替えます。表に無い行は一覧から外れます(手で直した欄は残ります)。よければ下の「入れ替える」を押してください。
            </p>
          )}
          {error && <p style={{ color: 'var(--color-danger)', fontSize: 12 }}>{error}</p>}
          {result && (
            <p style={{ color: 'var(--color-success)', fontSize: 12 }}>
              貼り付けた{result.read}行のうち、ET・成約以外の{result.excluded}行は入れませんでした。{month}のシートを入れ替えました(新しく{result.created}件・置き換え{result.updated}件・一覧から外した{result.removed}件)。{result.cbCases > 0 && `CB管理に${result.cbCases}件の案件を作成・更新しました。`}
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
            onChange={(e) => {
              setText(e.target.value);
              setConfirming(false);
            }}
            placeholder="ここに表を貼り付け"
            style={{ width: '100%', boxSizing: 'border-box', minHeight: 200, fontSize: 12, padding: 8 }}
          />
        </div>
        <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose}>閉じる</button>
          {confirming ? (
            <button className="btn-primary" onClick={submit} disabled={busy}>
              {busy ? '入れ替え中...' : `${month}を入れ替える`}
            </button>
          ) : (
            <button className="btn-primary" onClick={() => setConfirming(true)} disabled={busy || !text.trim()}>
              取り込む
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
