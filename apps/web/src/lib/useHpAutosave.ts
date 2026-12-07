import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** 保存する内容(変えたところだけ) */
export interface HpPatch {
  shopName?: string;
  memo?: string;
  answers?: Record<string, string>;
  appendPasted?: string;
}

export type SaveState = 'saved' | 'saving' | 'pending' | 'error';

const mergePatch = (a: HpPatch, b: HpPatch): HpPatch => ({
  ...a,
  ...b,
  answers: { ...(a.answers ?? {}), ...(b.answers ?? {}) },
  ...(a.appendPasted || b.appendPasted ? { appendPasted: `${a.appendPasted ?? ''}${b.appendPasted ?? ''}` } : {}),
});

/**
 * HP制作情報の自動保存(要望: 途中でも常に自動保存・消えるのが一番まずい)。
 * 入力のたびにまず端末へ控えを書き(通信できなくても残る)、少し待ってサーバーへ送る。
 * 失敗したら5秒おきに再送し、送れるまで控えを消さない。画面を開き直したときも控えが残っていれば送る。
 */
export function useHpAutosave(projectId: string) {
  const key = `hpProject.pending:${projectId}`;
  const [state, setState] = useState<SaveState>('saved');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const pending = useRef<HpPatch | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const sending = useRef(false);

  const readBackup = (): HpPatch | null => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as HpPatch) : null;
    } catch {
      return null;
    }
  };
  const writeBackup = (p: HpPatch | null) => {
    try {
      if (p) localStorage.setItem(key, JSON.stringify(p));
      else localStorage.removeItem(key);
    } catch {
      /* 容量いっぱいなどでも入力は止めない */
    }
  };

  const send = useCallback(async () => {
    if (sending.current || !pending.current) return;
    const patch = pending.current;
    pending.current = null;
    sending.current = true;
    setState('saving');
    try {
      await api.patch(`/hp-projects/${projectId}`, patch);
      sending.current = false;
      if (pending.current) {
        // 送っている間に増えた分(控えは増えた分も含んでいるので、まず送れた分を差し引く)
        writeBackup(pending.current);
        void send();
      } else {
        writeBackup(null);
        setState('saved');
        setSavedAt(new Date());
      }
    } catch {
      sending.current = false;
      // 送れなかった分を戻して再送(控えは残したまま)
      pending.current = pending.current ? mergePatch(patch, pending.current) : patch;
      writeBackup(pending.current);
      setState('error');
      timer.current = window.setTimeout(() => void send(), 5000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const queue = useCallback(
    (patch: HpPatch) => {
      pending.current = pending.current ? mergePatch(pending.current, patch) : patch;
      writeBackup(pending.current);
      setState('pending');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void send(), 700);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [send],
  );

  // 開き直したとき、前回送れなかった控えがあれば送る
  useEffect(() => {
    const backup = readBackup();
    if (backup) {
      pending.current = backup;
      setState('pending');
      void send();
    }
    const flush = () => {
      window.clearTimeout(timer.current);
      void send();
    };
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('online', flush);
      flush(); // 画面を閉じる/案件を切り替えるときも送る
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  /** 控えが残っているか(画面で「未保存の内容あり」を出す用) */
  return { state, savedAt, queue, backup: readBackup };
}
