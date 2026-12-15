import type { StatusMasterItem } from '../hooks/useApi';

/**
 * トス実績・アポ実績の自動並び(進捗グループの表示優先順位)。
 * マスタの order ではなく要望の固定順で並べる。マスタ管理で追加された値にも効くよう
 * internalCode に加えて表示名でも照合する。どれにも当たらない進捗は NG の直前に置く。
 */
interface PriorityGroup {
  codes?: string[];
  names?: string[];
  /** 表示名がこれを含めば該当(失注系など) */
  includes?: string[];
  /** 進捗未設定の行をこのグループとして扱う */
  includesEmpty?: boolean;
  /** グループ内をさらに進捗の種類ごとにまとめる(NGの種類別など) */
  subgroupByStatus?: boolean;
}

// 前確OK → 折り返し待ち → メール対応中 → 新規/追い/不在 → (その他) → NG
const TOSS_GROUPS: PriorityGroup[] = [
  { codes: ['PROGRESS_PRE_CONFIRM_OK'], names: ['前確OK'] },
  { codes: ['PROGRESS_CALLBACK_WAIT'], names: ['折り返し待ち'] },
  { codes: ['PROGRESS_EMAIL_IN_PROGRESS'], names: ['メール対応中'] },
  {
    codes: ['PROGRESS_NEW', 'PROGRESS_FOLLOWING', 'PROGRESS_ABSENT'],
    names: ['新規', '追い', '追い中', '不在'],
    includesEmpty: true,
  },
  { codes: ['PROGRESS_NG'], names: ['NG'] },
];

// ET → 成約 → 保留A → 保留B → 失注系(期限超過が一番上、NG・取次不可。種類ごとにまとめる) → AP戻し → リスケ → 新規 → (その他) (要望: 元シートと同じ並び)
const APPOINTMENT_GROUPS: PriorityGroup[] = [
  { codes: ['PROG_ET'], names: ['ET'] },
  { codes: ['PROG_CONTRACTED'], names: ['成約'] },
  { codes: ['PROG_HOLD_A'], names: ['保留A'] },
  { codes: ['PROG_HOLD_B'], names: ['保留B'] },
  { codes: [], names: ['NG'], includes: ['NG', '失注', '取次不可', '期限超過'], subgroupByStatus: true },
  { codes: [], names: ['AP戻し'] },
  { codes: ['PROG_RESCHEDULE'], names: ['リスケ'] },
  { codes: ['PROG_NEW_VISIT'], names: ['新規', '新規訪問'], includesEmpty: true },
];

function matches(g: PriorityGroup, s: StatusMasterItem): boolean {
  if (g.codes?.includes(s.internalCode)) return true;
  const name = s.displayName.trim();
  if (g.names?.includes(name)) return true;
  return !!g.includes?.some((w) => name.includes(w));
}

function makeRank(groups: PriorityGroup[], opts: { otherAfterEmpty?: boolean } = {}) {
  const last = groups.length - 1; // 既定: NG は最後のグループ
  return (options: StatusMasterItem[] | undefined, id: string | null | undefined): number => {
    const s = id ? options?.find((o) => o.id === id) : undefined;
    if (!s) {
      const emptyIdx = groups.findIndex((g) => g.includesEmpty);
      return emptyIdx >= 0 ? emptyIdx * 1000 : last * 1000 - 1;
    }
    const idx = groups.findIndex((g) => matches(g, s));
    // 未分類の進捗は 既定では NG の直前、otherAfterEmpty のときは「新規」グループの直後。その中ではマスタの order 順
    if (idx < 0 && opts.otherAfterEmpty) {
      const emptyIdx = groups.findIndex((g) => g.includesEmpty);
      return emptyIdx * 1000 + 500 + Math.min(Math.max(s.order ?? 0, 0), 499);
    }
    if (idx < 0) return (last - 1) * 1000 + 500 + Math.min(Math.max(s.order ?? 0, 0), 499);
    // NGは種類ごとにまとめる(マスタの並び順→表示名順)。各種類の中は日時順
    if (groups[idx].subgroupByStatus && options) {
      // 期限超過は失注系の一番上(要望)
      if (s.displayName.includes('期限超過')) return idx * 1000;
      const sorted = [...options].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.displayName.localeCompare(b.displayName, 'ja'));
      return idx * 1000 + 1 + Math.min(sorted.findIndex((o) => o.id === s.id), 998);
    }
    return idx * 1000;
  };
}

export const tossProgressRank = makeRank(TOSS_GROUPS);
export const appointmentProgressRank = makeRank(APPOINTMENT_GROUPS, { otherAfterEmpty: true });

/** グループ順 → 日時昇順(日時なしはグループ末尾) */
export function compareByRankThenTime(rankA: number, rankB: number, isoA: string | null | undefined, isoB: string | null | undefined): number {
  if (rankA !== rankB) return rankA - rankB;
  const at = isoA ? new Date(isoA).getTime() : Infinity;
  const bt = isoB ? new Date(isoB).getTime() : Infinity;
  if (at === bt) return 0;
  return at - bt;
}
