import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { useCloseReportConfig } from '../close-reports/CloseReportPage';
import { feeOptions } from '../../lib/closeReport';
import { useMe } from '../../hooks/useApi';
import { api, ApiError } from '../../lib/api';
import { logCopy } from '../../lib/copyLog';
import { recognizeBill, extractBillFields } from '../../lib/ocr';
import { resizeImage } from '../../lib/image';
import {
  APPLICATION_FIELDS,
  DORYOKU_FIELDS,
  FieldDef,
  INPUT_CODES,
  JURYO_FIELDS,
  Section,
  SheetData,
  emptySheetData,
  normalizeSheetData,
  newContract,
  CONTACT_FIELDS,
  ElectricKind,
  formatComma,
  formatSlashDate,
  normalizeSlashDate,
  sheetText,
  viewOrder,
  EXTRA_PLANS,
  APPROVAL_ITEMS,
  amtKey,
  parseFieldText,
} from '../../lib/applicationSheet';

interface SheetRow {
  id: string;
  inputCode: string | null;
  hasJuryo: boolean;
  hasDoryoku: boolean;
  data: SheetData;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  photoCount: number;
}

type Draft = Omit<SheetRow, 'createdAt' | 'updatedAt' | 'createdByName' | 'updatedByName' | 'id' | 'photoCount'> & { id?: string };

interface PhotoItem {
  id: string;
  section: string;
  thumb: string;
  createdAt: string;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

async function copyText(text: string, source: string, target?: string) {
  await navigator.clipboard.writeText(text);
  logCopy(source, text, { target });
}

/**
 * 作成・編集中の内容(要望: 他のタブを押すなどで入力内容が消えないように)。
 * 文字を入れるたびに端末へ残し、他の画面へ移っても再読み込みしても、この画面を開くと同じ内容で開き直す。
 * 保存するか、確認のうえ破棄して閉じると消す。
 */
const sheetDraftKey = (userId: string) => `applicationSheet.draft:${userId}`;

function readSheetDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as Draft) : null;
    return v?.data ? { ...v, data: normalizeSheetData(v.data) } : null;
  } catch {
    return null;
  }
}

function writeSheetDraft(key: string, d: Draft | null) {
  try {
    if (d) localStorage.setItem(key, JSON.stringify({ id: d.id, inputCode: d.inputCode, hasJuryo: d.hasJuryo, hasDoryoku: d.hasDoryoku, data: d.data }));
    else localStorage.removeItem(key);
  } catch {
    /* 保存できない端末(プライベートモード等)では下書きなし */
  }
}

/** 保存済みの内容と比べるための文字列(未保存かどうかの判定用) */
const sheetContent = (d: Draft) => JSON.stringify({ inputCode: d.inputCode ?? null, hasJuryo: d.hasJuryo, hasDoryoku: d.hasDoryoku, data: d.data });

/** 申込情報/明細(要望): 申込情報と従量・動力の電気情報をまとめて作成し、全体コピーする */
export function ApplicationSheetsPage() {
  const { data: rows, isLoading } = useQuery({ queryKey: ['application-sheets'], queryFn: () => api.get<SheetRow[]>('/application-sheets') });
  const { data: me } = useMe();
  const draftKey = me ? sheetDraftKey(me.id) : null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [restored, setRestored] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const flash = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 1500);
  };

  // 作成途中の下書きがあれば、画面を開いたときに同じ内容で開き直す
  useEffect(() => {
    if (!draftKey || draftLoaded) return;
    const saved = readSheetDraft(draftKey);
    if (saved) {
      setDraft(saved);
      setRestored(true);
    }
    setDraftLoaded(true);
  }, [draftKey, draftLoaded]);

  const filtered = (rows ?? []).filter((r) => !q || JSON.stringify(r.data).includes(q) || (r.inputCode ?? '').includes(q));

  return (
    <AppLayout>
      <div className="page">
        <div className="page-header">
          <h1 className="page-title">申込情報/明細</h1>
          <button type="button" className="btn-primary" onClick={() => setDraft({ inputCode: null, hasJuryo: false, hasDoryoku: false, data: emptySheetData() })}>
            ＋ 新規作成
          </button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名義・番号などで検索" style={{ width: 260, maxWidth: '100%', marginBottom: 8 }} />

        <div className="m-card-list">
          {isLoading && <p style={{ padding: 16, fontSize: 12, color: 'var(--color-text-faint)' }}>読み込み中...</p>}
          {!isLoading && filtered.length === 0 && <p style={{ padding: 16, fontSize: 12, color: 'var(--color-text-faint)' }}>まだありません。「＋ 新規作成」から作れます。</p>}
          {filtered.map((r) => (
            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid var(--color-sunken)', flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 200px', minWidth: 0 }}>
                <span style={{ fontSize: 13.5, fontWeight: 900 }}>{r.data.application?.name || '(名義未入力)'}</span>
                <span style={{ display: 'flex', gap: 6, fontSize: 11, color: 'var(--color-text-muted)', marginTop: 1, flexWrap: 'wrap' }}>
                  {r.inputCode && <span className="app-tag">{r.inputCode}</span>}
                  {r.hasJuryo && <span className="app-tag">従量</span>}
                  {r.hasDoryoku && <span className="app-tag">動力</span>}
                  {r.photoCount > 0 && <span className="app-tag">写真 {r.photoCount}枚</span>}
                  <span>
                    {fmtDate(r.updatedAt)} {r.updatedByName ?? r.createdByName ?? ''}
                  </span>
                </span>
              </span>
              <button
                type="button"
                onClick={() =>
                  copyText(sheetText(r), '申込情報(全体コピー)', r.data.application?.name)
                    .then(() => flash('全体をコピーしました'))
                    .catch(() => flash('コピーできませんでした'))
                }
                style={{ fontSize: 12, padding: '4px 10px' }}
              >
                全体コピー
              </button>
              <button type="button" onClick={() => setDraft({ ...r, data: normalizeSheetData(r.data) })} style={{ fontSize: 12, padding: '4px 10px' }}>
                編集
              </button>
            </div>
          ))}
        </div>
      </div>
      {draft && draftKey && draftLoaded && (
        <SheetEditor
          initial={draft}
          draftKey={draftKey}
          restored={restored}
          onClose={() => {
            setDraft(null);
            setRestored(false);
          }}
          onCopied={() => flash('全体をコピーしました')}
        />
      )}
      {toast && <div className="chat-toast">{toast}</div>}
    </AppLayout>
  );
}

function SheetEditor({
  initial,
  draftKey,
  restored,
  onClose,
  onCopied,
}: {
  initial: Draft;
  draftKey: string;
  /** 前回の下書きから開き直したとき(まだ保存されていない) */
  restored: boolean;
  onClose: () => void;
  onCopied: () => void;
}) {
  const queryClient = useQueryClient();
  const [d, setD] = useState<Draft>(initial);
  const dRef = useRef(d);
  dRef.current = d;
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const isNew = !d.id;
  // 最後に保存した内容。下書きから開き直したときは未保存扱いにする
  const savedContent = useRef<string | null>(restored ? null : sheetContent(initial));
  const sendingContent = useRef<string | null>(null);
  const dirty = sheetContent(d) !== savedContent.current;

  // 入力のたびに端末へ下書きを残す(要望)。保存済みの内容と同じになったら消す
  useEffect(() => {
    writeSheetDraft(draftKey, sheetContent(d) !== savedContent.current ? d : null);
  }, [d, draftKey]);

  // 未保存の内容があるときは、確認してから閉じる(誤って閉じて消えないように)
  const requestClose = () => {
    if (dirty && !window.confirm('保存していない入力内容があります。破棄して閉じますか？')) return;
    writeSheetDraft(draftKey, null);
    onClose();
  };

  const setSection = (sec: 'application' | 'contact', patch: Section) => setD((cur) => ({ ...cur, data: { ...cur.data, [sec]: { ...(cur.data[sec] ?? {}), ...patch } } }));
  // 支払い方法「コンビニ支払」⇔ 承認情報「コンビニ支払」、獲得種別「テレマ」⇔ 承認情報「テレマ獲得」は、どちらを選んでも両方に反映する(要望)
  const SYNC = [
    { appKey: 'payMethod', value: 'コンビニ支払', apKey: 'conv' },
    { appKey: 'acquireType', value: 'テレマ', apKey: 'tele' },
  ] as const;
  const changeApplication = (patch: Section) =>
    setD((cur) => {
      const application = { ...(cur.data.application ?? {}), ...patch };
      const approval = { ...(cur.data.approval ?? {}) };
      for (const r of SYNC) if (r.appKey in patch) approval[r.apKey] = patch[r.appKey] === r.value ? '1' : '';
      return { ...cur, data: { ...cur.data, application, approval } };
    });
  const changeApproval = (patch: Section) =>
    setD((cur) => {
      const approval = { ...(cur.data.approval ?? {}), ...patch };
      const application = { ...(cur.data.application ?? {}) };
      for (const r of SYNC) {
        if (!(r.apKey in patch)) continue;
        if (patch[r.apKey] === '1') application[r.appKey] = r.value;
        else if (application[r.appKey] === r.value) application[r.appKey] = '';
      }
      return { ...cur, data: { ...cur.data, application, approval } };
    });
  const listKey = (kind: ElectricKind): 'juryoList' | 'doryokuList' => (kind === 'juryo' ? 'juryoList' : 'doryokuList');
  // 従量・動力は複数契約(要望)。i 番目の契約を更新する
  const setContract = (kind: ElectricKind, i: number, patch: Section) =>
    setD((cur) => {
      const list = [...cur.data[listKey(kind)]];
      list[i] = { ...list[i], ...patch };
      return { ...cur, data: { ...cur.data, [listKey(kind)]: list } };
    });
  const addContract = (kind: ElectricKind) =>
    setD((cur) => ({ ...cur, data: { ...cur.data, [listKey(kind)]: [...cur.data[listKey(kind)], newContract(kind)] } }));
  const removeContract = (kind: ElectricKind, i: number) =>
    setD((cur) => ({ ...cur, data: { ...cur.data, [listKey(kind)]: cur.data[listKey(kind)].filter((_, j) => j !== i) } }));
  // 従量/動力にチェックを入れたら、最初の契約の入力欄を用意する
  useEffect(() => {
    if (d.hasJuryo && d.data.juryoList.length === 0) addContract('juryo');
    if (d.hasDoryoku && d.data.doryokuList.length === 0) addContract('doryoku');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.hasJuryo, d.hasDoryoku]);

  const save = useMutation({
    mutationFn: async () => {
      const cur = dRef.current;
      sendingContent.current = sheetContent(cur);
      const body = { inputCode: cur.inputCode ?? '', hasJuryo: cur.hasJuryo, hasDoryoku: cur.hasDoryoku, data: cur.data };
      return cur.id ? api.patch<SheetRow>(`/application-sheets/${cur.id}`, body) : api.post<SheetRow>('/application-sheets', body);
    },
    onSuccess: (row) => {
      setError(null);
      // 保存中に打った分は未保存のまま下書きに残す
      savedContent.current = sendingContent.current;
      setD((cur) => ({ ...cur, id: row.id }));
      setSavedAt(new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }));
      queryClient.invalidateQueries({ queryKey: ['application-sheets'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : '保存できませんでした'),
  });
  // 写真は案件(申込情報)に紐づけて保存するため、未作成ならまず作成してから保存する
  const ensureSaved = async (): Promise<string> => {
    if (dRef.current.id) return dRef.current.id;
    const row = await save.mutateAsync();
    dRef.current = { ...dRef.current, id: row.id };
    return row.id;
  };
  const remove = useMutation({
    mutationFn: () => api.delete(`/application-sheets/${d.id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['application-sheets'] });
      writeSheetDraft(draftKey, null);
      onClose();
    },
  });

  // 申込情報 ⇔ 電気情報 の名義・フリガナ・住所を同じにする(要望のボタン)
  const sameAsElectric = (kind: ElectricKind) => {
    const e = d.data[listKey(kind)][0] ?? {};
    setSection('application', { name: e.holder ?? '', nameKana: e.holderKana ?? '', address: e.address ?? '', addressZip: e.addressZip ?? '' });
  };
  const sameAsApplication = (kind: ElectricKind, i: number) => {
    const a = d.data.application;
    setContract(kind, i, { holder: a.name ?? '', holderKana: a.nameKana ?? '', address: a.address ?? '', addressZip: a.addressZip ?? '' });
  };

  const electricTypes = [...(d.hasJuryo ? (['juryo'] as const) : []), ...(d.hasDoryoku ? (['doryoku'] as const) : [])];
  const typeLabel = { juryo: '従量', doryoku: '動力' } as const;

  return (
    // 背景を押しても閉じない(要望: 他のタブを押してしまって入力内容が消えるのを防ぐ)。閉じるのは「閉じる」ボタンだけ
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 760, width: '100%', padding: 0, maxHeight: '94vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--color-border)' }}>
          <h2 style={{ margin: 0, fontSize: 15, flex: 1 }}>{isNew ? '申込情報を作成' : '申込情報を編集'}</h2>
          <button type="button" onClick={requestClose} style={{ fontSize: 12 }}>
            閉じる
          </button>
        </div>
        {restored && dirty && (
          <p style={{ margin: 0, padding: '6px 14px', fontSize: 12, color: 'var(--color-warning)', borderBottom: '1px solid var(--color-border)' }}>
            前回の入力内容を復元しました。まだ保存されていません。
          </p>
        )}

        <div style={{ flex: 1, overflowY: 'auto', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              投入コード
              <select value={d.inputCode ?? ''} onChange={(e) => setD({ ...d, inputCode: e.target.value || null })} style={{ fontSize: 13 }}>
                <option value="">選択</option>
                {INPUT_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <span style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
              作成する電気情報
              <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 13 }}>
                <input type="checkbox" checked={d.hasJuryo} onChange={(e) => setD({ ...d, hasJuryo: e.target.checked })} />
                従量
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 13 }}>
                <input type="checkbox" checked={d.hasDoryoku} onChange={(e) => setD({ ...d, hasDoryoku: e.target.checked })} />
                動力
              </label>
            </span>
          </div>

          <SectionBox
            title="申込情報"
            actions={electricTypes.map((t) => (
              <button key={t} type="button" onClick={() => sameAsElectric(t)} style={{ fontSize: 11, padding: '2px 8px' }}>
                {typeLabel[t]}の電気情報と同一
              </button>
            ))}
          >
            <Fields fields={APPLICATION_FIELDS} values={d.data.application} onChange={changeApplication} />
            {/* 担当者(要望: 常時表示ではなく「担当者追加」で出す) */}
            {d.data.hasContact ? (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--color-border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', marginBottom: 2 }}>
                  <span style={{ fontSize: 12, flex: 1 }}>担当者</span>
                  <button
                    type="button"
                    onClick={() => setD((cur) => ({ ...cur, data: { ...cur.data, hasContact: false } }))}
                    style={{ fontSize: 11, padding: '2px 8px', color: 'var(--color-danger)' }}
                  >
                    担当者を削除
                  </button>
                </div>
                <Fields fields={CONTACT_FIELDS} values={d.data.contact ?? {}} onChange={(p) => setSection('contact', p)} />
              </div>
            ) : (
              <button type="button" onClick={() => setD((cur) => ({ ...cur, data: { ...cur.data, hasContact: true } }))} style={{ fontSize: 12, padding: '3px 10px', marginTop: 6 }}>
                ＋ 担当者追加
              </button>
            )}
          </SectionBox>

          <SectionBox title="承認情報">
            <ApprovalFields approval={d.data.approval ?? {}} plan={(d.data.juryoList[0] ?? d.data.doryokuList[0])?.plan ?? ''} onChange={changeApproval} />
          </SectionBox>

          {electricTypes.map((t) => {
            const list = d.data[listKey(t)];
            return (
              <div key={t} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {list.map((c, i) => (
                  <SectionBox
                    key={c._key ?? i}
                    title={`${typeLabel[t]}情報${list.length > 1 ? i + 1 : ''}`}
                    actions={
                      <>
                        <button type="button" onClick={() => sameAsApplication(t, i)} style={{ fontSize: 11, padding: '2px 8px' }}>
                          申込情報と同一
                        </button>
                        {list.length > 1 && (
                          <button
                            type="button"
                            onClick={() => window.confirm(`${typeLabel[t]}情報${i + 1}を削除しますか？`) && removeContract(t, i)}
                            style={{ fontSize: 11, padding: '2px 8px', color: 'var(--color-danger)' }}
                          >
                            この契約を削除
                          </button>
                        )}
                      </>
                    }
                  >
                    <TextReflect
                      fields={viewOrder(t === 'juryo' ? JURYO_FIELDS : DORYOKU_FIELDS).filter((f) => !f.editHidden)}
                      onApply={(patch) => setContract(t, i, patch)}
                    />
                    <SheetPhotos
                      sheetId={d.id}
                      kind={t}
                      section={c._key === t ? t : `${t}:${c._key}`}
                      values={c}
                      ensureSaved={ensureSaved}
                      onResult={(patch) => setContract(t, i, patch)}
                    />
                    <Fields fields={viewOrder(t === 'juryo' ? JURYO_FIELDS : DORYOKU_FIELDS)} values={c} onChange={(p) => setContract(t, i, p)} />
                  </SectionBox>
                ))}
                {/* 複数契約(要望: 幾つでも追加) */}
                <button type="button" onClick={() => addContract(t)} style={{ alignSelf: 'flex-start', fontSize: 12, padding: '3px 10px' }}>
                  ＋ {typeLabel[t]}の契約を追加
                </button>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderTop: '1px solid var(--color-border)', flexWrap: 'wrap' }}>
          {!isNew && (
            <button type="button" onClick={() => window.confirm('この申込情報を削除しますか？') && remove.mutate()} style={{ fontSize: 12, color: 'var(--color-danger)' }}>
              削除
            </button>
          )}
          {error && <span style={{ fontSize: 12, color: 'var(--color-danger)' }}>{error}</span>}
          {!error && dirty && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>未保存(入力内容はこの端末に保持中)</span>}
          {savedAt && !error && !dirty && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{savedAt} に保存しました</span>}
          <span style={{ flex: 1 }} />
          <button
            type="button"
            onClick={() =>
              copyText(sheetText({ inputCode: d.inputCode, hasJuryo: d.hasJuryo, hasDoryoku: d.hasDoryoku, data: d.data }), '申込情報(全体コピー)', d.data.application?.name)
                .then(onCopied)
                .catch(() => setError('コピーできませんでした'))
            }
            style={{ fontSize: 12 }}
          >
            全体コピー
          </button>
          <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()} style={{ fontSize: 12 }}>
            {save.isPending ? '保存中...' : isNew ? '作成' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 承認情報(要望): 申込情報の下。供給管理費/相対は今までの選択肢(クローズ報告の獲得プランに合わせたもの。合うルールが無ければ手入力)、
 * ほかはチェックを入れると「有」。解約金補填・キャッシュバックは金額(円・3桁区切り)も入れる。入力内容はそのまま保存され、見返せる。
 */
function ApprovalFields({ approval, plan, onChange }: { approval: Section; plan: string; onChange: (patch: Section) => void }) {
  const { data: config } = useCloseReportConfig();
  const fees = config ? feeOptions(config, plan) : null;
  const fee = approval.mgmtFee ?? '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <label style={{ display: 'grid', gridTemplateColumns: '128px minmax(0, 1fr)', alignItems: 'center', gap: 6, padding: '3px 0', fontWeight: 700 }}>
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>供給管理費/相対</span>
        {fees ? (
          <select value={fee} onChange={(e) => onChange({ mgmtFee: e.target.value })} style={{ fontSize: 13 }}>
            <option value="">選択</option>
            {fee && !fees.includes(fee) && <option value={fee}>{fee}</option>}
            {fees.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        ) : (
          <AutoText value={fee} onChange={(v) => onChange({ mgmtFee: v })} placeholder={plan ? undefined : '申し込みプランを選ぶと選択肢が出ます'} />
        )}
      </label>
      {APPROVAL_ITEMS.map((it) => {
        const on = approval[it.key] === '1';
        return (
          <div key={it.key} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '5px 0', borderTop: '1px solid var(--color-sunken)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 160, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={on} onChange={(e) => onChange({ [it.key]: e.target.checked ? '1' : '' })} style={{ width: 18, height: 18 }} />
              {it.label}
            </label>
            {it.money && on && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>＋</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={approval[amtKey(it.key)] ?? ''}
                  onChange={(e) => onChange({ [amtKey(it.key)]: formatComma(e.target.value) })}
                  placeholder="0"
                  aria-label={`${it.label}の金額`}
                  style={{ width: 110, textAlign: 'right', fontSize: 13 }}
                />
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>円</span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 電気情報のテキスト反映(要望): 貼り付けたテキストに同じ項目名の行があれば、そのまま入力欄へ反映する。
 * 例) 「契約電力会社：東京電力」「料金：12,000円」。項目名が合わない行は無視する。
 */
function TextReflect({ fields, onApply }: { fields: FieldDef[]; onApply: (patch: Section) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const apply = () => {
    const { patch, labels } = parseFieldText(text, fields);
    if (labels.length === 0) {
      setMsg('同じ項目名の行が見つかりませんでした(例: 契約電力会社：東京電力)');
      return;
    }
    onApply(patch);
    setMsg(`${labels.length}項目を反映しました: ${labels.join('、')}`);
    setText('');
  };
  return (
    <div style={{ marginBottom: 6 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} style={{ fontSize: 12, padding: '3px 10px' }}>
        テキスト反映
      </button>
      {open && (
        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setMsg(null);
            }}
            placeholder="電気情報のテキストを貼り付け(項目名：内容 の行)"
            style={{ width: '100%', boxSizing: 'border-box', minHeight: 90, fontSize: 12, padding: 6 }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="btn-primary" disabled={!text.trim()} onClick={apply} style={{ fontSize: 12, padding: '3px 12px' }}>
              反映する
            </button>
            {msg && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{msg}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function SectionBox({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ border: '1px solid var(--color-border)', borderRadius: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: 'var(--color-subtle)', borderBottom: '1px solid var(--color-border)', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: 13, flex: 1 }}>【{title}】</h3>
        {actions}
      </div>
      <div style={{ padding: '6px 10px' }}>{children}</div>
    </section>
  );
}

/**
 * 2列(狭い画面は1列)で並べる。住所は1行ぶち抜き、電力会社・契約容量はその項目だけで1行(要望)。
 * solo の右側は空きセルで埋めて、次の項目を必ず次の行の左から始める。
 */
function Fields({ fields, values, onChange }: { fields: FieldDef[]; values: Section; onChange: (patch: Section) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', columnGap: 14 }}>
      {fields.filter((f) => !f.editHidden).map((f) => (
        <Fragment key={f.key}>
          <label
            style={{
              display: 'grid',
              gridTemplateColumns: '128px minmax(0, 1fr)',
              alignItems: 'center',
              gap: 6,
              padding: '3px 0',
              fontWeight: 700,
              gridColumn: f.layout === 'wide' ? '1 / -1' : undefined,
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{f.label}</span>
            <FieldInput f={f} values={values} onChange={onChange} />
          </label>
          {f.layout === 'solo' && <span aria-hidden />}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * 申し込みプランのプルダウン。選択肢はクローズ報告の「獲得プラン」と同じ(要望。マスタ管理「クローズ報告」で編集)に「セレクト」を足したもの。
 * 選択肢に無い保存済みの値(手入力時代の値)も消さずに出す
 */
function PlanSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data: config } = useCloseReportConfig();
  const base = config?.fields.plan?.options ?? [];
  const names = [...base, ...EXTRA_PLANS.filter((p) => !base.includes(p))];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ fontSize: 13, minWidth: 0, width: '100%' }}>
      <option value="">選択</option>
      {value && !names.includes(value) && <option value={value}>{value}</option>}
      {names.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

function FieldInput({ f, values, onChange }: { f: FieldDef; values: Section; onChange: (patch: Section) => void }) {
  const v = values[f.key] ?? '';
  const set = (val: string) => onChange({ [f.key]: val });
  if (f.kind === 'select') {
    return (
      <select value={v} onChange={(e) => set(e.target.value)} style={{ fontSize: 13 }}>
        <option value="">選択</option>
        {f.options?.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (f.kind === 'planSelect') return <PlanSelect value={v} onChange={set} />;
  if (f.kind === 'zipAddress') return <ZipAddress zip={values[`${f.key}Zip`] ?? ''} address={v} onChange={(zip, address) => onChange({ [`${f.key}Zip`]: zip, [f.key]: address })} />;
  const unit = f.kind === 'yen' ? '円' : f.kind === 'kwh' ? 'kwh' : f.kind === 'percent' ? '%' : null;
  // 生年月日・明細月は「/」、料金は「,」を自動で入れる(要望)
  const format = (val: string) => (f.format ? formatSlashDate(val, f.format) : f.kind === 'yen' ? formatComma(val) : val);
  const digitCount = f.digits ? v.replace(/[\s-]/g, '').length : 0;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <AutoText
          value={v}
          onChange={(val) => set(format(val))}
          onBlur={f.format ? () => v && set(normalizeSlashDate(v, f.format!)) : undefined}
          placeholder={f.placeholder}
          inputMode={f.format || f.kind === 'yen' || f.digits ? 'numeric' : undefined}
        />
        {unit && <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{unit}</span>}
      </span>
      {/* 桁数が決まっている項目(供給地点特定番号=22桁)は違うときに赤字で知らせる */}
      {f.digits && v.trim() && digitCount !== f.digits ? (
        <span style={{ fontSize: 11, color: 'var(--color-danger)' }}>
          {f.digits}桁ではありません(現在{digitCount}桁)
        </span>
      ) : null}
    </span>
  );
}

/**
 * 長い文字は折り返して全文を表示する入力欄(要望: 明細情報のテキスト全体が見えるように)。
 * 内容に合わせて高さが伸びる。改行は入れない(Enterは無視)。
 */
function AutoText({
  value,
  onChange,
  onBlur,
  placeholder,
  inputMode,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  inputMode?: 'numeric';
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // 高さは折り返した行数に合わせる(要望)。枠線ぶんも足し、幅が変わったとき(画面幅・表示直後など)も測り直す
  const fit = () => {
    const el = ref.current;
    if (!el || !el.offsetWidth) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  };
  useLayoutEffect(fit, [value]);
  useEffect(() => {
    // フォントの読み込みやモーダルの表示直後で折り返しが変わることがあるため、少し後にも測り直す
    const raf = requestAnimationFrame(fit);
    void document.fonts?.ready.then(fit);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.offsetWidth;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      placeholder={placeholder}
      inputMode={inputMode}
      onBlur={onBlur}
      onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, ''))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      style={{ flex: 1, minWidth: 0, width: '100%', boxSizing: 'border-box', fontSize: 13, lineHeight: 1.45, resize: 'none', overflow: 'hidden', padding: '4px 6px', wordBreak: 'break-all' }}
    />
  );
}

/** 〒 + 住所。郵便番号を7桁入れると住所を自動表示(要望) */
function ZipAddress({ zip, address, onChange }: { zip: string; address: string; onChange: (zip: string, address: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lastLooked = useRef('');

  const lookup = async (z: string, force = false) => {
    const digits = z.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    if (digits.length !== 7 || (!force && lastLooked.current === digits)) return;
    lastLooked.current = digits;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.get<{ address: string | null }>(`/zip/${digits}`);
      if (!res.address) setMsg('該当する住所がありません');
      // 番地まで入力済みなら上書きしない(町名までの自動表示で消えないように)
      else if (!address || force || !address.startsWith(res.address)) onChange(z, address && address.startsWith(res.address) ? address : res.address);
    } catch {
      setMsg('住所を取得できませんでした');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        〒
        <input
          value={zip}
          onChange={(e) => {
            onChange(e.target.value, address);
            void lookup(e.target.value);
          }}
          inputMode="numeric"
          placeholder="123-4567"
          style={{ width: 100, fontSize: 13 }}
        />
        {busy && <span style={{ fontSize: 10, color: 'var(--color-text-faint)' }}>検索中...</span>}
        {msg && <span style={{ fontSize: 10, color: 'var(--color-warning)' }}>{msg}</span>}
      </span>
      <AutoText value={address} onChange={(v) => onChange(zip, v)} placeholder="住所(郵便番号から自動表示・番地を追記)" />
    </span>
  );
}

/** OCRの結果を電気情報の項目へ対応づける */
function billPatch(text: string, doryoku: boolean): Section {
  const fields = Object.fromEntries(extractBillFields(text).map((f) => [f.label, f.value]));
  const patch: Section = {};
  const put = (key: string, v: string | undefined) => {
    if (v) patch[key] = v;
  };
  put('company', fields['契約電力会社']);
  put('holder', fields['ご契約名義']);
  put('holderKana', fields['ご契約名義(フリガナ)']);
  put('spid', fields['供給地点特定番号']);
  put('customerNo', fields['お客さま番号']);
  put('capacity', fields['契約容量・電力']);
  put('charge', fields['請求金額'] && formatComma(fields['請求金額'].replace(/\s*円$/, '')));
  put('usage', fields['使用量']?.replace(/\s*kWh$/i, ''));
  put('billMonth', fields['明細月'] && normalizeSlashDate(fields['明細月'], 'month'));
  put('addressZip', fields['郵便番号']);
  // 住所は詰めて表示する(要望: スペース無し)
  put('address', fields['住所']?.replace(/\s+/g, ''));
  if (doryoku) {
    put('period', fields['使用期間']);
    put('powerFactor', fields['力率']?.replace(/%$/, ''));
  }
  return patch;
}

/** dataURL を File にする(保存済みの写真から読み取り直すとき用) */
async function dataUrlToFile(url: string): Promise<File> {
  const [head, b64] = url.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], 'photo.jpg', { type: mime });
}

/**
 * 案件ごとの明細写真(要望): 撮影/写真フォルダから追加すると、案件に保存したうえで読み取って空欄に反映する。
 * 保存した写真はいつでも見返せ、写真から読み取り直すこともできる。読み取りは端末内(無料)。
 */
function SheetPhotos({
  sheetId,
  section,
  kind,
  values,
  ensureSaved,
  onResult,
}: {
  sheetId?: string;
  /** 写真のひも付け先(契約ごとのキー) */
  section: string;
  kind: ElectricKind;
  values: Section;
  ensureSaved: () => Promise<string>;
  onResult: (patch: Section) => void;
}) {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  // カメラ専用(capture付き)だと携帯で写真フォルダから選べないため、撮影用と選択用を分ける
  const cameraRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  const [viewing, setViewing] = useState<PhotoItem | null>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;

  const { data: photos } = useQuery({
    queryKey: ['application-sheet-photos', sheetId],
    queryFn: () => api.get<PhotoItem[]>(`/application-sheets/${sheetId}/photos`),
    enabled: !!sheetId,
  });
  const mine = (photos ?? []).filter((p) => p.section === section);

  // 読み取った値は空欄の項目にだけ入れる(手で直した値を消さない)
  const applyText = (text: string, taken?: Set<string>) => {
    const patch = billPatch(text, kind === 'doryoku');
    // 複数枚を続けて読むときは、先の写真で入れた項目を後の写真で上書きしない
    const onlyEmpty = Object.fromEntries(Object.entries(patch).filter(([k]) => !(valuesRef.current[k] ?? '').trim() && !taken?.has(k)));
    Object.keys(onlyEmpty).forEach((k) => taken?.add(k));
    onResult(onlyEmpty);
    const n = Object.keys(onlyEmpty).length;
    const skipped = Object.keys(patch).length - n;
    return n
      ? `${n}項目を空欄に反映しました${skipped ? `(入力済みの${skipped}項目はそのまま)` : ''}。写真と見比べてください`
      : Object.keys(patch).length
        ? '読み取った項目はすべて入力済みでした'
        : '項目を読み取れませんでした。明るく正面から撮り直してください';
  };

  const progress = (p: number, status: string, prefix = '') =>
    setState(prefix + (status === 'recognizing text' ? `読み取り中 ${Math.round(p * 100)}%` : status.includes('traineddata') ? '日本語データ読込中(初回のみ)' : '読み取り準備中...'));

  // 写真を撮る/選ぶとすぐに読み取りを始める(要望)。案件への写真の保存は並行して行い、保存に失敗しても読み取りは続ける
  const addMany = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    const taken = new Set<string>();
    const msgs: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const m = await add(files[i], taken, files.length > 1 ? `${i + 1}/${files.length}枚目 ` : '');
      if (m) msgs.push(files.length > 1 ? `${i + 1}枚目: ${m}` : m);
    }
    if (files.length > 1) {
      setState(msgs.join(' / '));
      window.setTimeout(() => setState(null), 12000);
    }
    if (fileRef.current) fileRef.current.value = '';
    if (cameraRef.current) cameraRef.current.value = '';
  };

  const add = async (file: File | undefined, taken?: Set<string>, prefix = ''): Promise<string | null> => {
    if (!file) return null;
    setState(`${prefix}読み取り準備中...`);
    const saving = (async () => {
      const id = await ensureSaved();
      const [image, thumb] = await Promise.all([resizeImage(file, 1800, { quality: 0.82 }), resizeImage(file, 240, { quality: 0.7 })]);
      await api.post(`/application-sheets/${id}/photos`, { section, image, thumb });
      queryClient.invalidateQueries({ queryKey: ['application-sheet-photos', id] });
      queryClient.invalidateQueries({ queryKey: ['application-sheets'] });
    })();
    try {
      const [text, saved] = await Promise.all([
        recognizeBill(file, (p, st) => progress(p, st, prefix)),
        saving.then(
          () => null,
          (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : '写真を保存できませんでした'),
        ),
      ]);
      const msg = applyText(text, taken);
      const full = saved ? `${msg}(写真の保存に失敗: ${saved})` : msg;
      setState(full);
      return full;
    } catch (e) {
      const m = e instanceof Error ? e.message : '読み取りに失敗しました';
      setState(m);
      return m;
    } finally {
      if (!prefix) window.setTimeout(() => setState(null), 8000);
    }
  };

  const rereadFrom = async (image: string) => {
    try {
      const text = await recognizeBill(await dataUrlToFile(image), progress);
      setState(applyText(text));
    } catch (e) {
      setState(e instanceof Error ? e.message : '読み取りに失敗しました');
    } finally {
      window.setTimeout(() => setState(null), 8000);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 0 8px', marginBottom: 4, borderBottom: '1px dashed var(--color-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>明細写真</span>
        <button type="button" onClick={() => cameraRef.current?.click()} style={{ fontSize: 11, padding: '2px 8px' }}>
          カメラで撮る
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} style={{ fontSize: 11, padding: '2px 8px' }}>
          写真フォルダから選ぶ
        </button>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void addMany(e.target.files)} />
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => void addMany(e.target.files)} />
        {state && <span style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>{state}</span>}
      </div>
      {mine.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {mine.map((p) => (
            <button key={p.id} type="button" onClick={() => setViewing(p)} title="写真を見る" style={{ padding: 0, border: '1px solid var(--color-border)', borderRadius: 6, overflow: 'hidden', background: 'transparent', boxShadow: 'none' }}>
              <img src={p.thumb} alt="明細写真" style={{ display: 'block', width: 72, height: 72, objectFit: 'cover' }} />
            </button>
          ))}
        </div>
      )}
      {viewing && (
        <PhotoViewer
          photo={viewing}
          onClose={() => setViewing(null)}
          onReread={(image) => {
            setViewing(null);
            void rereadFrom(image);
          }}
          onDeleted={() => {
            setViewing(null);
            queryClient.invalidateQueries({ queryKey: ['application-sheet-photos', sheetId] });
            queryClient.invalidateQueries({ queryKey: ['application-sheets'] });
          }}
        />
      )}
    </div>
  );
}

function PhotoViewer({ photo, onClose, onReread, onDeleted }: { photo: PhotoItem; onClose: () => void; onReread: (image: string) => void; onDeleted: () => void }) {
  const { data } = useQuery({ queryKey: ['application-sheet-photo', photo.id], queryFn: () => api.get<{ image: string }>(`/application-sheets/photos/${photo.id}`) });
  const g = usePinchZoom();
  const del = useMutation({ mutationFn: () => api.delete(`/application-sheets/photos/${photo.id}`), onSuccess: onDeleted });
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.85)', display: 'flex', flexDirection: 'column' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: 8, flexWrap: 'wrap' }}>
        <span style={{ color: '#fff', fontSize: 12, flex: 1 }}>{new Date(photo.createdAt).toLocaleString('ja-JP')}</span>
        <button type="button" onClick={g.reset} style={{ fontSize: 12 }}>
          全体表示
        </button>
        <button type="button" disabled={!data} onClick={() => data && onReread(data.image)} style={{ fontSize: 12 }}>
          この写真から読み取る(空欄に反映)
        </button>
        <button type="button" onClick={() => window.confirm('この写真を削除しますか？') && del.mutate()} style={{ fontSize: 12, color: 'var(--color-danger)' }}>
          削除
        </button>
        <button type="button" onClick={onClose} style={{ fontSize: 12 }}>
          閉じる
        </button>
      </div>
      <div
        onClick={(e) => e.stopPropagation()}
        {...g.handlers}
        style={{ flex: 1, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'none' }}
      >
        {data ? (
          <img
            src={data.image}
            alt="明細写真"
            draggable={false}
            style={{ maxWidth: '96vw', maxHeight: '82vh', objectFit: 'contain', transform: g.transform, transformOrigin: 'center', userSelect: 'none' }}
          />
        ) : (
          <span style={{ color: '#fff', fontSize: 12 }}>読み込み中...</span>
        )}
      </div>
    </div>
  );
}

/** 二本指で拡大縮小・一本指で移動(要望)。ダブルタップ/ホイールでも拡大でき、リセットで全体表示に戻る */
function usePinchZoom() {
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ d: number; cx: number; cy: number } | null>(null);
  const tap = useRef(0);
  const clamp = (s: number) => Math.min(8, Math.max(1, s));
  const metrics = () => {
    const a = Array.from(pts.current.values());
    if (a.length >= 2) return { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), cx: (a[0].x + a[1].x) / 2, cy: (a[0].y + a[1].y) / 2 };
    if (a.length === 1) return { d: 0, cx: a[0].x, cy: a[0].y };
    return null;
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      last.current = metrics();
      if (pts.current.size === 1) {
        const now = Date.now();
        if (now - tap.current < 300) setT((v) => (v.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }));
        tap.current = now;
      }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!pts.current.has(e.pointerId)) return;
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const m = metrics();
      const l = last.current;
      last.current = m;
      if (!m || !l) return;
      setT((v) => {
        const s = m.d && l.d ? clamp(v.s * (m.d / l.d)) : v.s;
        return s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: v.x + (m.cx - l.cx), y: v.y + (m.cy - l.cy) };
      });
    },
    onPointerUp: (e: React.PointerEvent) => {
      pts.current.delete(e.pointerId);
      last.current = metrics();
    },
    onPointerCancel: (e: React.PointerEvent) => {
      pts.current.delete(e.pointerId);
      last.current = metrics();
    },
    onWheel: (e: React.WheelEvent) => setT((v) => {
      const s = clamp(v.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      return s === 1 ? { s: 1, x: 0, y: 0 } : { ...v, s };
    }),
  };
  return { handlers, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, reset: () => setT({ s: 1, x: 0, y: 0 }) };
}
