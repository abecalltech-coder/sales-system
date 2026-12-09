import { useState } from 'react';
import { StatusMasterItem } from '../../hooks/useApi';
import { api, ApiError } from '../../lib/api';
import { isoToDateKey, parseDateText, parseTimeText } from '../../lib/dateInput';
import { parseTsv } from '../../lib/tsv';
import { formatPeriodMonth } from '../../lib/usePeriodMonth';

const PROPOSED_TRUE = /^(済|✓|1|true|yes|○|◯)$/i;

// 外部シートの見出し(要望で指定された列名)。「地域」は住所から自動判定される項目のため、
// 「再前確担当」「アポランク」「申込番号」はアポ詳細に対応する項目が無いため取り込み対象外。
const HEADER_LABELS = {
  apoDate: 'アポ日',
  meetingDate: '商談日',
  meetingTime: '商談時間',
  ap: 'AP',
  preConfirm: '前確',
  simplePreConfirm: '簡易前確',
  preContact: '前連担当',
  closer: 'CL',
  hook: 'フック',
  department: '部署',
  corporateName: '店舗名',
  memo: '備考',
  industry: '業種',
  importantMattersOkAt: '重説OK日',
  electronicContractAt: 'ET日',
  nextActionAt: '決着予定日',
  contactName: '担当者名',
  phone: '店舗連絡先',
  address: '住所',
  type: '種別',
  progress: '進捗',
  listName: 'リスト',
  acquisitionMethod: '獲得方法',
  proposalLocation: '提案場所',
  existingContract: '既契約',
  anshinBizProposed: 'あんしんBiz(提案)',
  anshinBizStatus: 'あんしんBiz',
  anshinBizLostReason: 'あんしんBiz 失注理由',
  anshinBizPoints: 'あんしんBiz Pt',
  mobileProposed: 'モバイル（提案）',
  mobileStatus: 'モバイル',
  mobileLostReason: 'モバイル失注理由',
  funfoProposed: 'funfo（提案）',
  funfoStatus: 'funfo',
  funfoLostReason: 'funfo失注理由',
  deductionNote: '※減算※',
  consentFormType: '同意書種別',
  deliveryMethod: '交付方法',
  deliveryStatus: '交付状況',
  deliveredAt: '交付日',
  email: 'SMS送付用携帯番号（メールアドレス）',
  specialNotes: 'メモ・特記事項',
} as const;

export function BulkImportAppointmentsModal({
  preConfirmOptions,
  preContactOptions,
  closerOptions,
  departmentOptions,
  typeOptions,
  progressOptions,
  acquisitionMethodOptions,
  anshinBizStatusOptions,
  anshinBizLostReasonOptions,
  mobileStatusOptions,
  mobileLostReasonOptions,
  funfoStatusOptions,
  funfoLostReasonOptions,
  consentFormTypeOptions,
  deliveryMethodOptions,
  deliveryStatusOptions,
  periodMonth,
  onClose,
  onImported,
}: {
  /** 取り込み先の月(画面で開いている月)。アポ日が前月でもこの月に入れる */
  periodMonth: string;
  preConfirmOptions: StatusMasterItem[];
  preContactOptions: StatusMasterItem[];
  closerOptions: StatusMasterItem[];
  departmentOptions: StatusMasterItem[];
  typeOptions: StatusMasterItem[];
  progressOptions: StatusMasterItem[];
  acquisitionMethodOptions: StatusMasterItem[];
  anshinBizStatusOptions: StatusMasterItem[];
  anshinBizLostReasonOptions: StatusMasterItem[];
  mobileStatusOptions: StatusMasterItem[];
  mobileLostReasonOptions: StatusMasterItem[];
  funfoStatusOptions: StatusMasterItem[];
  funfoLostReasonOptions: StatusMasterItem[];
  consentFormTypeOptions: StatusMasterItem[];
  deliveryMethodOptions: StatusMasterItem[];
  deliveryStatusOptions: StatusMasterItem[];
  onClose: () => void;
  onImported: () => void;
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 確認画面(要望: トス実績と同じく、取り込む前に何件あるか・案件の一覧を見られる)
  const [check, setCheck] = useState<{ rows: Record<string, unknown>[]; shown: Record<string, string>[]; skipped: number; duplicates: number; simpleFound: boolean; simpleCount: number; headers: string[] } | null>(null);
  const [summary, setSummary] = useState<{ created: number; updated: number; removed: number; skipped: number; duplicates: number; addedOptions: number } | null>(null);

  // 店舗名が一致する行は(日付が違っても)重複として取り込まない(要望)
  const dedupKey = (store: string) => store.trim().toLowerCase();

  /** dry=true は確認画面用(マスタへの選択肢追加・登録はしない)、false は実際に取り込む */
  const run = async (dry: boolean) => {
    setError(null);
    setSummary(null);
    const table = parseTsv(text);
    if (table.length < 2) {
      setError('見出し行を含む表を貼り付けてください(1行目が項目名、2行目以降がデータ)');
      return;
    }
    const header = table[0];
    const dataLines = table.slice(1);
    // 全角半角・空白の違いは無視して見出しを探す(「簡易前確」が読まれない原因になりやすいため)
    const normHead = (v: string) => v.normalize('NFKC').replace(/\s/g, '');
    const idx = (label: string) => header.findIndex((h) => normHead(h) === normHead(label));
    const col = Object.fromEntries(Object.entries(HEADER_LABELS).map(([key, label]) => [key, idx(label)])) as Record<
      keyof typeof HEADER_LABELS,
      number
    >;
    // 元データの見出しは「簡易前確担当」(要望の呼び名は「簡易前確」)。どちらの見出しでも取り込む
    if (col.simplePreConfirm < 0) col.simplePreConfirm = idx('簡易前確担当');
    if (Object.values(col).every((i) => i < 0)) {
      setError('見出し行に対象の列が見つかりません');
      return;
    }

    setSubmitting(true);
    let skipped = 0;
    let duplicates = 0;
    let addedOptions = 0;
    const rows: Record<string, unknown>[] = [];
    const shown: Record<string, string>[] = [];
    try {
      // 入れ直し(要望): 今ある行との重複判定はしない(今の行は貼った表に置き換わる)。貼った表の中の同じ店舗名だけ除く
      const batchKeys = new Set<string>();

      // 各プルダウン項目は既存の選択肢に無い値(マスタ未登録のスタッフ名等)でもデータを失わず
      // 取り込めるよう、一致しなければ新しい選択肢として自動追加する(要望: 一括投入で情報が
      // 正しく入らない不具合の調査・改善。案件管理の一括投入と同じ考え方)。
      const optionsCache = new Map<string, StatusMasterItem[]>([
        ['TOSS_PRE_CONFIRM', [...preConfirmOptions]],
        ['APPOINTMENT_PRE_CONTACT', [...preContactOptions]],
        ['APPOINTMENT_CLOSER', [...closerOptions]],
        ['DEPARTMENT_BRANCH', [...departmentOptions]],
        ['APPOINTMENT_TYPE', [...typeOptions]],
        ['APPOINTMENT_PROGRESS', [...progressOptions]],
        ['APPOINTMENT_ACQUISITION_METHOD', [...acquisitionMethodOptions]],
        ['APPOINTMENT_ANSHIN_BIZ_STATUS', [...anshinBizStatusOptions]],
        ['APPOINTMENT_ANSHIN_BIZ_LOST_REASON', [...anshinBizLostReasonOptions]],
        ['APPOINTMENT_MOBILE_STATUS', [...mobileStatusOptions]],
        ['APPOINTMENT_MOBILE_LOST_REASON', [...mobileLostReasonOptions]],
        ['APPOINTMENT_FUNFO_STATUS', [...funfoStatusOptions]],
        ['APPOINTMENT_FUNFO_LOST_REASON', [...funfoLostReasonOptions]],
        ['APPOINTMENT_CONSENT_FORM_TYPE', [...consentFormTypeOptions]],
        ['APPOINTMENT_DELIVERY_METHOD', [...deliveryMethodOptions]],
        ['APPOINTMENT_DELIVERY_STATUS', [...deliveryStatusOptions]],
      ]);
      const resolveStatusId = async (category: string, rawLabel: string): Promise<string | undefined> => {
        // 進捗の「新規」は「新規訪問」に統一(要望)
        const label = category === 'APPOINTMENT_PROGRESS' && rawLabel.trim() === '新規' ? '新規訪問' : rawLabel.trim();
        if (!label) return undefined;
        const opts = optionsCache.get(category) ?? [];
        const exact = opts.find((o) => o.displayName === label);
        if (exact) return exact.id;
        // 部署は組織管理で管理するため取込では作らない(表記ゆれだけ吸収して既存の部署に合わせる)
        if (category === 'DEPARTMENT_BRANCH') {
          const norm = (v: string) => v.normalize('NFKC').replace(/\s/g, '');
          const same = opts.find((o) => norm(o.displayName) === norm(label));
          if (same) return same.id;
          // 元シートの「CH 直販【東】」「CT 直販」は、マスタの「CH東」「CT東」などに合わせる(会社 CH/CT と 東/西 が同じもの)
          const kind = (v: string) => ({ co: /^(CH|CT)/i.exec(norm(v))?.[1]?.toUpperCase(), dir: /[東西]/.exec(norm(v))?.[0] });
          const want = kind(label);
          if (!want.co) return undefined;
          return opts.find((o) => {
            const k = kind(o.displayName);
            return k.co === want.co && (want.dir ? k.dir === want.dir : true);
          })?.id;
        }
        // 確認画面では選択肢を作らない(取り込むときに作る)
        if (dry) return `dry:${label}`;
        const created = await api.post<StatusMasterItem>('/status-master', {
          category,
          internalCode: `${category}_IMPORT_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          displayName: label,
        });
        optionsCache.set(category, [...opts, created]);
        addedOptions += 1;
        return created.id;
      };

      for (const line of dataLines) {
        const get = (key: keyof typeof HEADER_LABELS) => {
          const i = col[key];
          return i >= 0 ? (line[i] ?? '').trim() : '';
        };
        const values: Record<string, unknown> = {};

        const apoDate = get('apoDate');
        if (apoDate) {
          const p = parseDateText(apoDate);
          if (p) values.createdAt = new Date(`${p}T00:00:00`).toISOString();
        }
        const meetingDate = get('meetingDate');
        if (meetingDate) {
          const p = parseDateText(meetingDate);
          if (p) values.meetingStartAt = new Date(`${p}T${parseTimeText(get('meetingTime')) || '00:00'}`).toISOString();
        }
        const ap = get('ap');
        if (ap) values.apStaffName = ap;
        const preConfirm = get('preConfirm');
        if (preConfirm) {
          const id = await resolveStatusId('TOSS_PRE_CONFIRM', preConfirm);
          if (id) values.preConfirmStatusId = id;
        }
        const preContact = get('preContact');
        if (preContact) {
          const id = await resolveStatusId('APPOINTMENT_PRE_CONTACT', preContact);
          if (id) values.preContactStatusId = id;
        }
        const closer = get('closer');
        if (closer) {
          const id = await resolveStatusId('APPOINTMENT_CLOSER', closer);
          if (id) values.closerStatusId = id;
        }
        const hook = get('hook');
        if (hook) values.hook = hook;
        const department = get('department');
        if (department) {
          const id = await resolveStatusId('DEPARTMENT_BRANCH', department);
          if (id) values.department = id;
        }
        const corporateName = get('corporateName');
        if (corporateName) values.corporateName = corporateName;
        const memo = get('memo');
        if (memo) values.memo = memo;
        const industry = get('industry');
        if (industry) values.industry = industry;
        const importantMattersOkAt = get('importantMattersOkAt');
        if (importantMattersOkAt) {
          const p = parseDateText(importantMattersOkAt);
          if (p) values.importantMattersOkAt = new Date(`${p}T00:00:00`).toISOString();
        }
        const electronicContractAt = get('electronicContractAt');
        if (electronicContractAt) {
          const p = parseDateText(electronicContractAt);
          if (p) values.electronicContractAt = new Date(`${p}T00:00:00`).toISOString();
        }
        const nextActionAt = get('nextActionAt');
        if (nextActionAt) {
          const p = parseDateText(nextActionAt);
          if (p) values.nextActionAt = new Date(`${p}T00:00:00`).toISOString();
        }
        const contactName = get('contactName');
        if (contactName) values.contactName = contactName;
        const phone = get('phone');
        if (phone) values.phone = phone;
        const address = get('address');
        if (address) values.address = address;
        const type = get('type');
        if (type) {
          const id = await resolveStatusId('APPOINTMENT_TYPE', type);
          if (id) values.typeStatusId = id;
        }
        const progress = get('progress');
        if (progress) {
          const id = await resolveStatusId('APPOINTMENT_PROGRESS', progress);
          if (id) values.progressStatusId = id;
        }
        const listName = get('listName');
        if (listName) values.listName = listName;
        const acquisitionMethod = get('acquisitionMethod');
        if (acquisitionMethod) {
          const id = await resolveStatusId('APPOINTMENT_ACQUISITION_METHOD', acquisitionMethod);
          if (id) values.acquisitionMethodStatusId = id;
        }
        const proposalLocation = get('proposalLocation');
        if (proposalLocation) values.proposalLocation = proposalLocation;
        const existingContract = get('existingContract');
        if (existingContract) values.existingContract = existingContract;
        const anshinBizProposed = get('anshinBizProposed');
        if (anshinBizProposed) values.anshinBizProposed = PROPOSED_TRUE.test(anshinBizProposed);
        const anshinBizStatus = get('anshinBizStatus');
        if (anshinBizStatus) {
          const id = await resolveStatusId('APPOINTMENT_ANSHIN_BIZ_STATUS', anshinBizStatus);
          if (id) values.anshinBizStatusId = id;
        }
        const anshinBizLostReason = get('anshinBizLostReason');
        if (anshinBizLostReason) {
          const id = await resolveStatusId('APPOINTMENT_ANSHIN_BIZ_LOST_REASON', anshinBizLostReason);
          if (id) values.anshinBizLostReasonStatusId = id;
        }
        const anshinBizPoints = get('anshinBizPoints');
        if (anshinBizPoints) {
          const n = Number(anshinBizPoints.replace(/,/g, ''));
          if (Number.isFinite(n)) values.anshinBizPoints = n;
        }
        const mobileProposed = get('mobileProposed');
        if (mobileProposed) values.mobileProposed = PROPOSED_TRUE.test(mobileProposed);
        const mobileStatus = get('mobileStatus');
        if (mobileStatus) {
          const id = await resolveStatusId('APPOINTMENT_MOBILE_STATUS', mobileStatus);
          if (id) values.mobileStatusId = id;
        }
        const mobileLostReason = get('mobileLostReason');
        if (mobileLostReason) {
          const id = await resolveStatusId('APPOINTMENT_MOBILE_LOST_REASON', mobileLostReason);
          if (id) values.mobileLostReasonStatusId = id;
        }
        const funfoProposed = get('funfoProposed');
        if (funfoProposed) values.funfoProposed = PROPOSED_TRUE.test(funfoProposed);
        const funfoStatus = get('funfoStatus');
        if (funfoStatus) {
          const id = await resolveStatusId('APPOINTMENT_FUNFO_STATUS', funfoStatus);
          if (id) values.funfoStatusId = id;
        }
        const funfoLostReason = get('funfoLostReason');
        if (funfoLostReason) {
          const id = await resolveStatusId('APPOINTMENT_FUNFO_LOST_REASON', funfoLostReason);
          if (id) values.funfoLostReasonStatusId = id;
        }
        const simplePreConfirm = get('simplePreConfirm');
        if (simplePreConfirm) values.simplePreConfirm = simplePreConfirm;
        const deductionNote = get('deductionNote');
        if (deductionNote) values.deductionNote = deductionNote;
        const consentFormType = get('consentFormType');
        if (consentFormType) {
          const id = await resolveStatusId('APPOINTMENT_CONSENT_FORM_TYPE', consentFormType);
          if (id) values.consentFormTypeStatusId = id;
        }
        const deliveryMethod = get('deliveryMethod');
        if (deliveryMethod) {
          const id = await resolveStatusId('APPOINTMENT_DELIVERY_METHOD', deliveryMethod);
          if (id) values.deliveryMethodStatusId = id;
        }
        const deliveryStatus = get('deliveryStatus');
        if (deliveryStatus) {
          const id = await resolveStatusId('APPOINTMENT_DELIVERY_STATUS', deliveryStatus);
          if (id) values.deliveryStatusStatusId = id;
        }
        const deliveredAt = get('deliveredAt');
        if (deliveredAt) {
          const p = parseDateText(deliveredAt);
          if (p) values.deliveredAt = new Date(`${p}T00:00:00`).toISOString();
        }
        const email = get('email');
        if (email) values.email = email;
        const specialNotes = get('specialNotes');
        if (specialNotes) values.specialNotes = specialNotes;

        // 店舗名が無い行(空欄の行・プルダウンの初期値だけの行)は取り込まない(原因不明の空の案件が入るのを防ぐ)
        if (Object.keys(values).length === 0 || !(typeof values.corporateName === 'string' && values.corporateName.trim())) {
          skipped += 1;
          continue;
        }
        if (typeof values.corporateName === 'string' && values.corporateName.trim()) {
          const key = dedupKey(values.corporateName);
          if (batchKeys.has(key)) {
            duplicates += 1;
            continue;
          }
          batchKeys.add(key);
        }
        rows.push(values);
        shown.push({ apo: apoDate, store: corporateName, ap, closer, hook, progress, phone, simple: get('simplePreConfirm') });
      }
      if (rows.length === 0) {
        setError(
          skipped > 0 || duplicates > 0
            ? `取り込めるデータがありませんでした(空行${skipped}件・重複${duplicates}件を除外)`
            : '取り込めるデータ行がありませんでした',
        );
        setSubmitting(false);
        return;
      }
      if (dry) {
        setCheck({ rows, shown, skipped, duplicates, simpleFound: col.simplePreConfirm >= 0, simpleCount: rows.filter((r) => !!r.simplePreConfirm).length, headers: header.map((h) => h.trim()).filter(Boolean) });
        return;
      }
      const res = await api.post<{ count: number; updated: number; removed: number }>('/appointments/bulk-create', { rows, periodMonth, replace: true });
      setSummary({ created: res.count, updated: res.updated, removed: res.removed, skipped, duplicates, addedOptions });
      setCheck(null);
      setText('');
      onImported();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '取り込みに失敗しました');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} style={{ width: check ? 1000 : 640, maxWidth: '95vw' }}>
        <div className="modal-head">
          <div className="modal-title">アポ詳細を一括投入{check ? '(内容の確認)' : ''}</div>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!check && (
            <>
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                見出し行を含む表をそのまま貼り付けてください。以下の列だけを取り込みます(他の列は無視されます)。
              </p>
              <div style={{ fontSize: 11, color: 'var(--color-text-faint)', lineHeight: 1.6 }}>{Object.values(HEADER_LABELS).join(' / ')}</div>
            </>
          )}
          {check && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[
                  ['取り込む', check.rows.length, 'var(--color-primary)'],
                  ['重複(表の中で店舗名が同じ)', check.duplicates, 'var(--color-warning, #b45309)'],
                  ['空行・店舗名なし', check.skipped, 'var(--color-text-faint)'],
                  ['簡易前確が入る行', check.simpleCount, check.simpleFound ? 'var(--color-success)' : 'var(--color-danger)'],
                ].map(([label, n, color]) => (
                  <div key={String(label)} style={{ border: '1px solid var(--color-border)', borderRadius: 8, padding: '4px 10px', minWidth: 90 }}>
                    <b style={{ display: 'block', fontSize: 16, color: String(color) }}>{n}</b>
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{label}</span>
                  </div>
                ))}
              </div>
              {!check.simpleFound && (
                <p style={{ fontSize: 12, color: 'var(--color-danger)', margin: 0 }}>貼った表の見出しに「簡易前確」が見つかりません。見出し行ごと貼れているか確認してください。<br />貼った表の見出し: {check.headers.join(' / ')}</p>
              )}
              <p style={{ fontSize: 12, color: 'var(--color-danger)', margin: 0, lineHeight: 1.6 }}>
                {formatPeriodMonth(periodMonth)}のアポ詳細を、この表に入れ替えます。店舗名が同じ行は表の内容に置き換わり(手で直した項目だけは残ります)、
                表に無い行は一覧から外れます。
              </p>
              <div style={{ maxHeight: '50vh', overflow: 'auto', border: '1px solid var(--color-border)', borderRadius: 8 }}>
                <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
                  <thead>
                    <tr>
                      {['#', 'アポ日', '店舗名', 'AP', '簡易前確', 'CL', 'フック', '進捗', '店舗連絡先'].map((h) => (
                        <th key={h} style={{ position: 'sticky', top: 0, background: 'var(--color-subtle)', color: 'var(--color-text-muted)', fontSize: 11, textAlign: 'left', padding: '3px 6px', whiteSpace: 'nowrap' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {check.shown.map((d, i) => (
                      <tr key={i}>
                        {[String(i + 1), d.apo, d.store, d.ap, d.simple, d.closer, d.hook, d.progress === '新規' ? '新規訪問' : d.progress, d.phone].map((v, j) => (
                          <td key={j} style={{ padding: '3px 6px', borderBottom: '1px solid var(--color-sunken)', whiteSpace: 'nowrap', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {error && <p style={{ color: 'var(--color-danger)', fontSize: 12 }}>{error}</p>}
          {summary && (
            <p style={{ color: 'var(--color-success)', fontSize: 12 }}>
              {formatPeriodMonth(periodMonth)}のアポ詳細を貼った表に入れ替えました(新しく{summary.created}件・置き換え{summary.updated}件・一覧から外した{summary.removed}件)。
              {summary.duplicates > 0 && (
                <>
                  <br />
                  表の中で店舗名が同じ重複{summary.duplicates}件は除外しました。
                </>
              )}
              {summary.skipped > 0 && (
                <>
                  <br />
                  取り込める項目が無かった{summary.skipped}件は除外しました。
                </>
              )}
              {summary.addedOptions > 0 && (
                <>
                  <br />
                  プルダウン項目に無かった選択肢を{summary.addedOptions}件、マスタへ新規追加しました。
                </>
              )}
            </p>
          )}
          {!check && <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="見出し行を含む表をここに貼り付け"
            rows={12}
            style={{ padding: 8, fontSize: 12, fontFamily: 'monospace', resize: 'vertical' }}
          />}
        </div>
        <div className="modal-foot">
          <button onClick={onClose} disabled={submitting}>
            閉じる
          </button>
          {check && (
            <button onClick={() => setCheck(null)} disabled={submitting}>
              貼り直す
            </button>
          )}
          {check ? (
            <button className="btn-primary" onClick={() => void run(false)} disabled={submitting || check.rows.length === 0}>
              {submitting ? '入れ替え中...' : `${check.rows.length}件で入れ替える`}
            </button>
          ) : (
            <button className="btn-primary" onClick={() => void run(true)} disabled={submitting || !text.trim()}>
              {submitting ? '読み込み中...' : '内容を確認'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
