import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { DataTable, Column } from '../../components/DataTable';
import { ColumnFilterHeader } from '../../components/ColumnFilterHeader';
import { InlineText, InlineSelect, InlineFlexDate, InlineFlexTime } from '../../components/InlineEdit';
import { PresenceBar } from '../../components/PresenceBar';
import { useAppointments, useStatuses, useMe, StatusMasterItem, AppointmentListItem, useAppointmentCategory } from '../../hooks/useApi';
import { api, ApiError } from '../../lib/api';
import { formatDate, isoToDateInput, isoToTimeInput, parseDateText, parseTimeText } from '../../lib/dateInput';
import { usePresence } from '../../lib/usePresence';
import { useBatchedRowSave } from '../../lib/useBatchedRowSave';
import { useMasterRowColors } from '../../hooks/useMasterRowColors';
import { useManualSort } from '../../hooks/useManualSort';
import { appointmentProgressRank, compareByRankThenTime } from '../../lib/progressPriority';
import { MonthSwitcher } from '../../components/MonthSwitcher';
import { usePeriodMonth, formatPeriodMonth } from '../../lib/usePeriodMonth';
import { BulkImportAppointmentsModal } from './BulkImportAppointmentsModal';

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
const inlineInputStyle = { border: 'none', background: 'transparent', font: 'inherit', color: 'inherit', width: '100%', padding: 0 } as const;

function toOptions(list: StatusMasterItem[] | undefined) {
  return list?.map((s) => ({ id: s.id, label: s.displayName })) ?? [];
}

type FilterValueFn = (r: AppointmentListItem) => string;

export function AppointmentsListPage() {
  const [page, setPage] = useState(1);
  const [periodMonth] = usePeriodMonth();
  const [includePrevMonth, setIncludePrevMonth] = useState(true);
  // 列フィルター(Googleスプレッドシート風、トスと同仕様)。自分の画面だけのローカルstateで他ユーザーには共有しない。
  const [filters, setFilters] = useState<Record<string, Set<string> | null>>({});
  // 1画面で全件表示(要望)。描画は DataTable の仮想スクロールで画面付近の行だけに抑える
  const pageSize = 20000;
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const manualSort = useManualSort('appointments', '/appointments/reorder', 'appointments');

  const { data, isLoading } = useAppointments({ page, pageSize, periodMonth, includePrevMonth });
  const { data: me } = useMe();
  const presence = usePresence('APPOINTMENT', me?.id);
  // 共通をオフにした項目は、アポ実績用に独立した選択肢を使う(要望)
  const appoCat = useAppointmentCategory();
  const { data: preConfirmOptions } = useStatuses(appoCat('TOSS_PRE_CONFIRM'));
  const { data: preContactOptions } = useStatuses('APPOINTMENT_PRE_CONTACT');
  const { data: closerOptions } = useStatuses('APPOINTMENT_CLOSER');
  const { data: departmentOptions } = useStatuses('DEPARTMENT_BRANCH');
  const { data: meetingFormatOptions } = useStatuses(appoCat('MEETING_FORMAT'));
  const { data: existingContractOptions } = useStatuses(appoCat('EXISTING_CONTRACT'));
  const { data: proposalOptions } = useStatuses(appoCat('PROPOSAL_LOCATION'));
  const { data: typeOptions } = useStatuses('APPOINTMENT_TYPE');
  const { data: progressOptions } = useStatuses('APPOINTMENT_PROGRESS');
  const { data: acquisitionMethodOptions } = useStatuses('APPOINTMENT_ACQUISITION_METHOD');
  const { data: anshinBizStatusOptions } = useStatuses('APPOINTMENT_ANSHIN_BIZ_STATUS');
  const { data: anshinBizLostReasonOptions } = useStatuses('APPOINTMENT_ANSHIN_BIZ_LOST_REASON');
  const { data: mobileStatusOptions } = useStatuses('APPOINTMENT_MOBILE_STATUS');
  const { data: mobileLostReasonOptions } = useStatuses('APPOINTMENT_MOBILE_LOST_REASON');
  const { data: funfoStatusOptions } = useStatuses('APPOINTMENT_FUNFO_STATUS');
  const { data: funfoLostReasonOptions } = useStatuses('APPOINTMENT_FUNFO_LOST_REASON');
  const { data: consentFormTypeOptions } = useStatuses('APPOINTMENT_CONSENT_FORM_TYPE');
  const { data: deliveryMethodOptions } = useStatuses('APPOINTMENT_DELIVERY_METHOD');
  const { data: deliveryStatusOptions } = useStatuses('APPOINTMENT_DELIVERY_STATUS');

  // 行の塗りつぶし・文字色はマスタ管理の設定どおり。マスタ管理で上にある項目ほど優先(要望)
  const masterRowColors = useMasterRowColors<AppointmentListItem>('アポ実績', {
    APPOINTMENT_PROGRESS: (r) => r.progressStatusId,
    MEETING_FORMAT: (r) => r.hook,
    TOSS_PRE_CONFIRM: (r) => r.preConfirmStatusId,
    APPOINTMENT_PRE_CONTACT: (r) => r.preContactStatusId,
    APPOINTMENT_CLOSER: (r) => r.closerStatusId,
    INDUSTRY: (r) => r.industry,
    EXISTING_CONTRACT: (r) => r.existingContract,
    PROPOSAL_LOCATION: (r) => r.proposalLocation,
    APPOINTMENT: (r) => r.meetingStatusId,
    APPOINTMENT_HP_PROGRESS: (r) => r.hpProgressStatusId,
    APPOINTMENT_TYPE: (r) => r.typeStatusId,
    APPOINTMENT_ACQUISITION_METHOD: (r) => r.acquisitionMethodStatusId,
    APPOINTMENT_ANSHIN_BIZ_STATUS: (r) => r.anshinBizStatusId,
    APPOINTMENT_ANSHIN_BIZ_LOST_REASON: (r) => r.anshinBizLostReasonStatusId,
    APPOINTMENT_MOBILE_STATUS: (r) => r.mobileStatusId,
    APPOINTMENT_MOBILE_LOST_REASON: (r) => r.mobileLostReasonStatusId,
    APPOINTMENT_FUNFO_STATUS: (r) => r.funfoStatusId,
    APPOINTMENT_FUNFO_LOST_REASON: (r) => r.funfoLostReasonStatusId,
    APPOINTMENT_CONSENT_FORM_TYPE: (r) => r.consentFormTypeStatusId,
    APPOINTMENT_DELIVERY_METHOD: (r) => r.deliveryMethodStatusId,
    APPOINTMENT_DELIVERY_STATUS: (r) => r.deliveryStatusStatusId,
  }, appoCat);

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; version: number; patch: Record<string, unknown> }) =>
      api.patch(`/appointments/${vars.id}`, { version: vars.version, ...vars.patch }),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : '更新に失敗しました'),
  });
  // 複数セル貼り付け等で同じ行に複数回書き込む際、行ごとに1回のPATCHへまとめて送る
  // (要望: バージョン競合で一部セル、特にプルダウン列が反映されない不具合の修正)
  const save = useBatchedRowSave<AppointmentListItem, Record<string, unknown>>(
    (row) => row.id,
    (row, patch) => updateMutation.mutate({ id: row.id, version: row.version, patch }),
  );

  const deleteMutation = useMutation({
    mutationFn: (ids: string[]) => api.post('/appointments/bulk-delete', { ids }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['appointments'] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : '削除に失敗しました'),
  });

  const periodMoveMutation = useMutation({
    mutationFn: (ids: string[]) => api.post('/appointments/period-move', { ids, periodMonth }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['appointments'] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : '対象月の移動に失敗しました'),
  });

  // 列ごとの絞り込み用の値抽出関数。各列ヘルパーが自身の列を作る際に登録する。
  const filterValueFns: Record<string, FilterValueFn> = {};
  const rawRows = useMemo(() => data?.items ?? [], [data]);
  const optionsFor = (key: string) => {
    const fn = filterValueFns[key];
    if (!fn) return [];
    const set = new Set<string>();
    for (const r of rawRows) set.add(fn(r));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  };
  const filterHeader = (key: string, label: string) => () => (
    <ColumnFilterHeader
      label={label}
      options={() => optionsFor(key)}
      selected={filters[key] ?? null}
      onChange={(sel) => setFilters((f) => ({ ...f, [key]: sel }))}
    />
  );

  // 日付だけを手入力で編集する列を作る共通ヘルパー(カレンダーピッカーは使わない)
  const dateColumn = (key: keyof AppointmentListItem, label: string, width = 100): Column<AppointmentListItem> => {
    filterValueFns[key as string] = (r) => isoToDateInput(r[key] as string | null);
    return {
      key: key as string,
      label,
      width,
      renderHeader: filterHeader(key as string, label),
      render: (r) => {
        const value = r[key] as string | null;
        return <InlineFlexDate iso={value} label={label} onSave={(iso) => save(r, { [key]: iso })} onInvalid={setError} />;
      },
      copyValue: (r) => isoToDateInput(r[key] as string | null),
      pasteValue: (r, text) => {
        const t = text.trim();
        if (!t) return save(r, { [key]: null });
        const parsed = parseDateText(t);
        if (parsed) save(r, { [key]: new Date(`${parsed}T${isoToTimeInput(r[key] as string | null) || '00:00'}`).toISOString() });
      },
    };
  };

  const checkboxColumn = (key: keyof AppointmentListItem, label: string, width = 90): Column<AppointmentListItem> => {
    filterValueFns[key as string] = (r) => (r[key] ? '済' : '未');
    return {
      key: key as string,
      label,
      width,
      renderHeader: filterHeader(key as string, label),
      render: (r) => (
        <input type="checkbox" checked={Boolean(r[key])} onClick={stop} onChange={(e) => save(r, { [key]: e.target.checked })} />
      ),
      copyValue: (r) => (r[key] ? '済' : ''),
      pasteValue: (r, text) => save(r, { [key]: /^(済|✓|1|true|yes|○|◯)$/i.test(text.trim()) }),
    };
  };

  const selectColumn = (
    key: keyof AppointmentListItem,
    label: string,
    options: StatusMasterItem[] | undefined,
    width = 100,
  ): Column<AppointmentListItem> => {
    filterValueFns[key as string] = (r) => options?.find((s) => s.id === r[key])?.displayName ?? '';
    return {
      key: key as string,
      label,
      width,
      renderHeader: filterHeader(key as string, label),
      render: (r) => <InlineSelect value={r[key] as string | null} options={toOptions(options)} onSave={(v) => save(r, { [key]: v })} />,
      copyValue: (r) => options?.find((s) => s.id === r[key])?.displayName ?? '',
      pasteValue: (r, text) => {
        const t = text.trim();
        if (!t) return save(r, { [key]: null });
        const match = options?.find((s) => s.displayName === t || s.displayName.toLowerCase() === t.toLowerCase());
        if (match) save(r, { [key]: match.id });
      },
    };
  };

  const textColumn = (key: keyof AppointmentListItem, label: string, width = 100): Column<AppointmentListItem> => {
    filterValueFns[key as string] = (r) => (r[key] as string | null) ?? '';
    return {
      key: key as string,
      label,
      width,
      renderHeader: filterHeader(key as string, label),
      render: (r) => <InlineText value={r[key] as string | null} onSave={(v) => save(r, { [key]: v })} />,
      copyValue: (r) => (r[key] as string | null) ?? '',
      pasteValue: (r, text) => save(r, { [key]: text }),
    };
  };

  // 表示名の文字列そのものを値として保存する共通マスタ列(業種・既契約・提案など。トス/エントリーと連動)
  const labelColumn = (
    key: keyof AppointmentListItem,
    label: string,
    options: StatusMasterItem[] | undefined,
    width = 100,
  ): Column<AppointmentListItem> => {
    filterValueFns[key as string] = (r) => (r[key] as string | null) ?? '';
    return {
      key: key as string,
      label,
      width,
      renderHeader: filterHeader(key as string, label),
      render: (r) => (
        <InlineSelect
          value={r[key] as string | null}
          options={(options ?? []).map((o) => ({ id: o.displayName, label: o.displayName }))}
          onSave={(v) => save(r, { [key]: v })}
        />
      ),
      copyValue: (r) => (r[key] as string | null) ?? '',
      pasteValue: (r, text) => save(r, { [key]: text.trim() || null }),
    };
  };

  filterValueFns.apoDate = (r) => formatDate(r.createdAt);
  filterValueFns.meetingDate = (r) => isoToDateInput(r.meetingStartAt);
  filterValueFns.meetingTime = (r) => (r.meetingStartAt ? new Date(r.meetingStartAt).toTimeString().slice(0, 5) : '');
  filterValueFns.storeName = (r) => r.storeName ?? '';
  filterValueFns.contactName = (r) => r.customer?.contactName ?? '';
  filterValueFns.phone = (r) => r.customer?.phone ?? '';
  filterValueFns.prefecture = (r) => r.prefecture ?? '';
  filterValueFns.address = (r) => r.customer?.address ?? '';
  filterValueFns.anshinBizPoints = (r) => (r.anshinBizPoints != null ? String(r.anshinBizPoints) : '');
  filterValueFns.email = (r) => r.customer?.email ?? '';
  filterValueFns.memo = (r) => r.memo ?? '';

  const optLabel = (opts: StatusMasterItem[] | undefined, id: string | null | undefined) =>
    opts?.find((s) => s.id === id)?.displayName ?? '';
  const optByLabel = (opts: StatusMasterItem[] | undefined, text: string) => {
    const t = text.trim();
    return opts?.find((s) => s.displayName === t || s.displayName.toLowerCase() === t.toLowerCase());
  };

  const baseColumns: Column<AppointmentListItem>[] = [
    {
      key: 'apoDate',
      label: 'アポ日',
      render: (r) => formatDate(r.createdAt),
      width: 90,
      renderHeader: filterHeader('apoDate', 'アポ日'),
      copyValue: (r) => formatDate(r.createdAt),
    },
    {
      key: 'meetingDate',
      label: '商談日',
      width: 92,
      renderHeader: filterHeader('meetingDate', '商談日'),
      render: (r) => (
        <InlineFlexDate iso={r.meetingStartAt} label="商談日" onSave={(iso) => save(r, { meetingStartAt: iso })} onInvalid={setError} />
      ),
      copyValue: (r) => isoToDateInput(r.meetingStartAt),
      pasteValue: (r, text) => {
        const t = text.trim();
        if (!t) return save(r, { meetingStartAt: null });
        const parsed = parseDateText(t);
        if (parsed) save(r, { meetingStartAt: new Date(`${parsed}T${isoToTimeInput(r.meetingStartAt) || '00:00'}`).toISOString() });
      },
    },
    {
      key: 'meetingTime',
      label: '商談時間',
      width: 74,
      renderHeader: filterHeader('meetingTime', '商談時間'),
      render: (r) => (
        <InlineFlexTime iso={r.meetingStartAt} label="商談時間" onSave={(iso) => save(r, { meetingStartAt: iso })} onInvalid={setError} />
      ),
      copyValue: (r) => isoToTimeInput(r.meetingStartAt),
      pasteValue: (r, text) => {
        const t = text.trim();
        const parsed = parseTimeText(t);
        if (parsed && r.meetingStartAt) save(r, { meetingStartAt: new Date(`${isoToDateInput(r.meetingStartAt)}T${parsed}`).toISOString() });
      },
    },
    textColumn('apStaffName', 'AP', 80),
    selectColumn('preConfirmStatusId', '前確', preConfirmOptions, 90),
    selectColumn('preContactStatusId', '前連担当', preContactOptions, 100),
    selectColumn('closerStatusId', 'CL', closerOptions, 90),
    {
      key: 'hook',
      label: 'フック(商談形式)',
      width: 104,
      renderHeader: filterHeader('hook', 'フック'),
      // フック=商談形式。カレンダー題名の【】に入り、詳細フォーマット(ZOOM/訪問)の判定にも使う。
      render: (r) => (
        <InlineSelect
          value={r.hook}
          options={(meetingFormatOptions ?? []).map((o) => ({ id: o.displayName, label: o.displayName }))}
          onSave={(v) => save(r, { hook: v })}
        />
      ),
      copyValue: (r) => r.hook ?? '',
      pasteValue: (r, text) => save(r, { hook: text.trim() || null }),
    },
    selectColumn('department', '部署', departmentOptions, 84),
    {
      key: 'storeName',
      label: '店舗名',
      width: 120,
      renderHeader: filterHeader('storeName', '店舗名'),
      render: (r) => <InlineText value={r.storeName} onSave={(v) => save(r, { corporateName: v })} style={{ fontWeight: 600 }} />,
      copyValue: (r) => r.storeName ?? '',
      pasteValue: (r, text) => save(r, { corporateName: text }),
    },
    {
      key: 'memo',
      label: '備考(アポ詳細)',
      width: 180,
      renderHeader: filterHeader('memo', '備考'),
      render: (r) => <InlineText value={r.memo} onSave={(v) => save(r, { memo: v })} expand />,
      copyValue: (r) => r.memo ?? '',
      pasteValue: (r, text) => save(r, { memo: text }),
    },
    dateColumn('importantMattersOkAt', '重説OK日'),
    dateColumn('electronicContractAt', 'ET日'),
    dateColumn('nextActionAt', '決着予定日'),
    {
      key: 'contactName',
      label: '担当者名',
      width: 96,
      renderHeader: filterHeader('contactName', '担当者名'),
      render: (r) => <InlineText value={r.customer?.contactName ?? null} onSave={(v) => save(r, { contactName: v })} />,
      copyValue: (r) => r.customer?.contactName ?? '',
      pasteValue: (r, text) => save(r, { contactName: text }),
    },
    {
      key: 'phone',
      label: '店舗連絡先',
      width: 108,
      renderHeader: filterHeader('phone', '店舗連絡先'),
      render: (r) => <InlineText value={r.customer?.phone ?? null} onSave={(v) => save(r, { phone: v })} />,
      copyValue: (r) => r.customer?.phone ?? '',
      pasteValue: (r, text) => save(r, { phone: text }),
    },
    {
      key: 'prefecture',
      label: '地域',
      render: (r) => r.prefecture ?? '-',
      width: 72,
      renderHeader: filterHeader('prefecture', '地域'),
      copyValue: (r) => r.prefecture ?? '',
    },
    {
      key: 'address',
      label: '住所',
      width: 160,
      renderHeader: filterHeader('address', '住所'),
      render: (r) => <InlineText value={r.customer?.address ?? null} onSave={(v) => save(r, { address: v })} />,
      copyValue: (r) => r.customer?.address ?? '',
      pasteValue: (r, text) => save(r, { address: text }),
    },
    selectColumn('typeStatusId', '種別', typeOptions, 90),
    // 進捗は商談ステータスと同じ色付きの枠(ピル)で表示(要望)
    {
      ...selectColumn('progressStatusId', '進捗', progressOptions, 110),
      render: (r) => (
        <InlineSelect
          // 選択肢に無い進捗(無効化された値など)はIDをそのまま出さず空欄にする
          value={progressOptions?.some((s) => s.id === r.progressStatusId) ? r.progressStatusId : null}
          options={progressOptions?.map((s) => ({ id: s.id, label: s.displayName, color: s.color })) ?? []}
          onSave={(v) => save(r, { progressStatusId: v })}
          colored
          style={{ borderRadius: 999, padding: '2px 6px', fontSize: 11, fontWeight: 600, textAlign: 'center' }}
        />
      ),
    },
    textColumn('listName', 'リスト', 96),
    selectColumn('acquisitionMethodStatusId', '獲得方法', acquisitionMethodOptions, 100),
    labelColumn('proposalLocation', '提案場所', proposalOptions, 100),
    labelColumn('existingContract', '既契約', existingContractOptions, 110),
    checkboxColumn('anshinBizProposed', 'あんしんBiz(提案)', 90),
    selectColumn('anshinBizStatusId', 'あんしんBiz', anshinBizStatusOptions, 100),
    selectColumn('anshinBizLostReasonStatusId', 'あんしんBiz失注理由', anshinBizLostReasonOptions, 130),
    {
      key: 'anshinBizPoints',
      label: 'あんしんBiz Pt',
      width: 90,
      renderHeader: filterHeader('anshinBizPoints', 'あんしんBiz Pt'),
      render: (r) => (
        <input
          type="text"
          inputMode="numeric"
          defaultValue={r.anshinBizPoints != null ? String(r.anshinBizPoints) : ''}
          onClick={stop}
          onBlur={(e) => {
            const raw = e.target.value.trim();
            const current = r.anshinBizPoints != null ? String(r.anshinBizPoints) : '';
            if (raw === current) return;
            if (raw === '') {
              save(r, { anshinBizPoints: null });
              return;
            }
            const num = Number(raw);
            if (!Number.isFinite(num)) {
              setError('あんしんBiz Ptは数値で入力してください');
              e.target.value = current;
              return;
            }
            save(r, { anshinBizPoints: num });
          }}
          style={inlineInputStyle}
        />
      ),
      copyValue: (r) => (r.anshinBizPoints != null ? String(r.anshinBizPoints) : ''),
      pasteValue: (r, text) => {
        const t = text.trim();
        if (!t) return save(r, { anshinBizPoints: null });
        const num = Number(t);
        if (Number.isFinite(num)) save(r, { anshinBizPoints: num });
      },
    },
    checkboxColumn('mobileProposed', 'モバイル（提案）', 90),
    selectColumn('mobileStatusId', 'モバイル', mobileStatusOptions, 100),
    selectColumn('mobileLostReasonStatusId', 'モバイル失注理由', mobileLostReasonOptions, 130),
    checkboxColumn('funfoProposed', 'funfo（提案）', 90),
    selectColumn('funfoStatusId', 'funfo', funfoStatusOptions, 90),
    selectColumn('funfoLostReasonStatusId', 'funfo失注理由', funfoLostReasonOptions, 120),
    textColumn('deductionNote', '※減算※', 100),
    selectColumn('consentFormTypeStatusId', '同意書種別', consentFormTypeOptions, 110),
    textColumn('acquiredCompanyName', '獲得社名', 110),
    selectColumn('deliveryMethodStatusId', '交付方法', deliveryMethodOptions, 100),
    selectColumn('deliveryStatusStatusId', '交付状況', deliveryStatusOptions, 100),
    dateColumn('deliveredAt', '交付日'),
    {
      key: 'email',
      label: 'メールアドレス',
      width: 150,
      renderHeader: filterHeader('email', 'メールアドレス'),
      render: (r) => <InlineText value={r.customer?.email ?? null} onSave={(v) => save(r, { email: v })} />,
      copyValue: (r) => r.customer?.email ?? '',
      pasteValue: (r, text) => save(r, { email: text }),
    },
    textColumn('specialNotes', 'メモ・特記事項', 150),
  ];
  // 見出しは元シートと同じ濃い紺に白文字(要望)
  const columns = baseColumns.map((c) => ({ ...c, headerBackground: '#073763', headerColor: '#ffffff' }));

  // 進捗のグループ(ET→成約→保留A→保留B→新規→その他→NG/失注)順に並べ、グループ内は商談日時昇順(要望)。
  // 手動並び替えモード時は manualOrder 昇順にする。
  // ET実績(要望): 部署ごとのET・成約・重説OKの件数。進捗がETになった案件が自動で数字に入る
  const etSummary = useMemo(() => {
    const etId = progressOptions?.find((s) => s.internalCode === 'PROG_ET')?.id;
    const dealId = progressOptions?.find((s) => s.displayName === '成約')?.id;
    // 部署名は「CH東」「CH 直販【東】」など表記が違っても、会社(CH/CT)と東/西で見分ける
    const depts = (departmentOptions ?? []).filter((d) => /^(CH|CT)/i.test(d.displayName.normalize('NFKC').replace(/\s/g, '')));
    const line = (label: string, match: (r: AppointmentListItem) => boolean) => {
      const rs = rawRows.filter(match);
      return {
        label,
        et: etId ? rs.filter((r) => r.progressStatusId === etId).length : 0,
        deal: dealId ? rs.filter((r) => r.progressStatusId === dealId).length : 0,
        okCount: rs.filter((r) => r.importantMattersOkAt).length,
      };
    };
    const lines = depts.map((d) => line(d.displayName, (r) => r.department === d.id || r.department === d.displayName));
    const all = {
      label: '直販ALL',
      et: lines.reduce((a, l) => a + l.et, 0),
      deal: lines.reduce((a, l) => a + l.deal, 0),
      okCount: lines.reduce((a, l) => a + l.okCount, 0),
    };
    return [...lines, all];
  }, [rawRows, progressOptions, departmentOptions]);

  const rows = useMemo(() => {
    const filtered = rawRows.filter((r) =>
      Object.entries(filters).every(([key, sel]) => {
        if (!sel) return true;
        const fn = filterValueFns[key];
        return fn ? sel.has(fn(r)) : true;
      }),
    );
    if (manualSort.manual) return manualSort.applySort(filtered);
    return [...filtered].sort((a, b) =>
      compareByRankThenTime(
        appointmentProgressRank(progressOptions, a.progressStatusId),
        appointmentProgressRank(progressOptions, b.progressStatusId),
        a.meetingStartAt,
        b.meetingStartAt,
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawRows, filters, progressOptions, manualSort.manual]);

  return (
    <AppLayout>
      <div className="page">
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1 className="page-title">アポ実績</h1>
            <MonthSwitcher />
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <a href="/api/appointments/export" style={{ fontSize: 13 }}>
              CSV出力
            </a>
            <button onClick={() => setBulkImportOpen(true)} style={{ fontSize: 13 }}>
              一括投入
            </button>
          </div>
        </div>

        {error && <p style={{ color: 'var(--color-danger)', fontSize: 13, marginBottom: 12 }}>{error}</p>}

        <PresenceBar viewers={presence.viewers} />

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          {manualSort.manual && (
            <button onClick={manualSort.resetToAuto} style={{ fontSize: 12 }}>
              自動並びに戻す
            </button>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer', color: 'var(--color-text-muted)' }}>
            <input type="checkbox" checked={includePrevMonth} onChange={(e) => setIncludePrevMonth(e.target.checked)} />
            前月の未完了も表示
          </label>
        </div>

        <table style={{ borderCollapse: 'collapse', fontSize: 12, marginBottom: 8, textAlign: 'center' }}>
          <thead>
            <tr>
              {['ET実績', 'ET', '成約', '重説OK'].map((h) => (
                <th key={h} style={{ background: '#073763', color: '#fff', padding: '2px 12px', border: '1px solid var(--color-border)' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {etSummary.map((l) => (
              <tr key={l.label} style={l.label === '直販ALL' ? { background: '#ffff00', fontWeight: 600 } : undefined}>
                <td style={{ padding: '2px 12px', border: '1px solid var(--color-border)' }}>{l.label}</td>
                <td style={{ padding: '2px 12px', border: '1px solid var(--color-border)' }}>{l.et}</td>
                <td style={{ padding: '2px 12px', border: '1px solid var(--color-border)' }}>{l.deal}</td>
                <td style={{ padding: '2px 12px', border: '1px solid var(--color-border)' }}>{l.okCount}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <DataTable
          tableKey="appointments"
          plainGutter
          columns={columns}
          mobileCard={{
            title: 'storeName',
            badge: 'progressStatusId',
            badgeColor: (r) => progressOptions?.find((s) => s.id === r.progressStatusId)?.color,
            meta: ['meetingDate', 'meetingTime', 'hook', 'closerStatusId', 'apStaffName'],
          }}
          rows={rows}
          total={data?.total ?? 0}
          page={page}
          pageSize={pageSize}
          loading={isLoading}
          onPageChange={setPage}
          getRowId={(r) => r.id}
          rowStyle={(r) => {
            // 文字色は全部黒(要望): マスタの文字色は使わず、塗りつぶしだけ使う
            const st = masterRowColors(r);
            return st ? { ...st, color: '#000' } : st;
          }}
          onCellFocus={presence.notifyFocus}
          onCellBlur={presence.notifyBlur}
          cellCursor={presence.cellCursor}
          onReorder={manualSort.reorder}
          onDeleteRows={(ids) => deleteMutation.mutate(ids)}
          extraRowMenuItems={[
            {
              label: (n) => `選択した ${n} 行を${formatPeriodMonth(periodMonth)}へ移動`,
              onClick: (ids) => periodMoveMutation.mutate(ids),
            },
          ]}
        />
      </div>

      {bulkImportOpen && (
        <BulkImportAppointmentsModal
          periodMonth={periodMonth}
          preConfirmOptions={preConfirmOptions ?? []}
          preContactOptions={preContactOptions ?? []}
          closerOptions={closerOptions ?? []}
          departmentOptions={departmentOptions ?? []}
          typeOptions={typeOptions ?? []}
          progressOptions={progressOptions ?? []}
          acquisitionMethodOptions={acquisitionMethodOptions ?? []}
          anshinBizStatusOptions={anshinBizStatusOptions ?? []}
          anshinBizLostReasonOptions={anshinBizLostReasonOptions ?? []}
          mobileStatusOptions={mobileStatusOptions ?? []}
          mobileLostReasonOptions={mobileLostReasonOptions ?? []}
          funfoStatusOptions={funfoStatusOptions ?? []}
          funfoLostReasonOptions={funfoLostReasonOptions ?? []}
          consentFormTypeOptions={consentFormTypeOptions ?? []}
          deliveryMethodOptions={deliveryMethodOptions ?? []}
          deliveryStatusOptions={deliveryStatusOptions ?? []}
          onClose={() => setBulkImportOpen(false)}
          onImported={() => queryClient.invalidateQueries({ queryKey: ['appointments'] })}
        />
      )}
    </AppLayout>
  );
}
