import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { useIsPhone } from '../../lib/useIsPhone';
import { api, ApiError } from '../../lib/api';

interface SeatBlock {
  id: string;
  kind: 'seat' | 'room';
  label: string;
  rows: number;
  cols: number;
  head: boolean;
  fixed: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SeatChartData {
  canEdit: boolean;
  blocks: SeatBlock[];
  /** 席のキー("<ボックスID>:h" / "<ボックスID>:<席番号>") → ユーザーID */
  seats: Record<string, string>;
  /** 手打ちの名前の席(登録ユーザー以外) */
  labels: Record<string, string>;
  users: { id: string; name: string }[];
}

const FLOOR_W = 680;
const GRID = 8;
const CELL_W = 64;
const MIN_FLOOR_H = 330;

const blockW = (b: SeatBlock) => (b.kind === 'room' ? b.w : b.cols * CELL_W + (b.cols - 1) * 3 + 20);
const blockH = (b: SeatBlock) => (b.kind === 'room' ? b.h : (b.head ? 35 : 0) + b.rows * 34 + (b.rows - 1) * 5);

/**
 * 座席表(要望: 管理タブの座席表。表は固定で、人員名を入れる。表外の登録ユーザーをドラッグして席へ入れる。
 * 入っている席へ別の人を入れたら前の人は表外へ戻る。席は名前なし・部屋だけ名前。ボックスは好きな場所に作れる)。
 * 名前を入れるのは全員、ボックスの追加・移動・削除は「座席表の編集」を許可した人(管理者は常に可)。
 * ドラッグは iPhone でも動くよう、HTML5 のドラッグではなくポインター操作で自前実装している。
 */
export function SeatChartPage() {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['seat-chart'], queryFn: () => api.get<SeatChartData>('/seat-chart') });
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [q, setQ] = useState('');

  // 画面上の配置・着席(ドラッグ中に滑らかに動かすため手元にも持つ。サーバーの値が来たら置き換える)
  const [blocks, setBlocks] = useState<SeatBlock[]>([]);
  const [seats, setSeats] = useState<Record<string, string>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [typing, setTyping] = useState<string | null>(null); // 名前を手打ち中の席
  const blocksRef = useRef<SeatBlock[]>([]);
  const movingRef = useRef(false);
  useEffect(() => {
    if (!data) return;
    if (!movingRef.current) {
      setBlocks(data.blocks);
      blocksRef.current = data.blocks;
    }
    setSeats(data.seats);
    setLabels(data.labels ?? {});
  }, [data]);

  const canEdit = !!data?.canEdit;
  const users = data?.users ?? [];
  const nameOfFull = (id: string) => users.find((u) => u.id === id)?.name ?? '(退職者)';
  // 席は狭いので名字だけ。同じ名字がいるときは全体を出す
  const familyCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of users) {
      const f = u.name.split(/[\s\u3000]/)[0];
      m.set(f, (m.get(f) ?? 0) + 1);
    }
    return m;
  }, [users]);
  const short = (id: string) => {
    const full = nameOfFull(id);
    const f = full.split(/[\s\u3000]/)[0];
    return (familyCount.get(f) ?? 0) > 1 ? full.replace(/[\s\u3000]+/g, '') : f;
  };

  const onErr = (e: unknown) => {
    setError(e instanceof ApiError ? e.message : '保存に失敗しました');
    queryClient.invalidateQueries({ queryKey: ['seat-chart'] });
  };
  const assignMutation = useMutation({
    mutationFn: (v: { seatKey: string; userId: string | null; label?: string }) => api.put('/seat-chart/assign', v),
    onError: onErr,
  });
  const layoutMutation = useMutation({
    mutationFn: (b: SeatBlock[]) => api.put('/seat-chart/layout', { blocks: b }),
    onSuccess: () => setError(null),
    onError: onErr,
  });

  // 席へ入れる/外す(画面はすぐ変え、サーバーへ送る。入れた先にいた人は席が無くなる=表外へ戻る)
  const assign = (seatKey: string, userId: string | null) => {
    setSeats((cur) => {
      const next = { ...cur };
      if (userId) for (const k of Object.keys(next)) if (next[k] === userId) delete next[k];
      if (userId) next[seatKey] = userId;
      else delete next[seatKey];
      return next;
    });
    setLabels((cur) => {
      if (!(seatKey in cur)) return cur;
      const next = { ...cur };
      delete next[seatKey];
      return next;
    });
    assignMutation.mutate({ seatKey, userId });
  };
  // 名前を手打ちで入れる(空にすると席が空く。入っていた登録ユーザーは表外へ戻る)
  const typeName = (seatKey: string, text: string) => {
    const label = text.replace(/[\s\u3000]+/g, ' ').trim().slice(0, 20);
    setTyping(null);
    setSeats((cur) => {
      if (!(seatKey in cur)) return cur;
      const next = { ...cur };
      delete next[seatKey];
      return next;
    });
    setLabels((cur) => {
      const next = { ...cur };
      if (label) next[seatKey] = label;
      else delete next[seatKey];
      return next;
    });
    assignMutation.mutate({ seatKey, userId: null, label });
  };

  // ---- 名前のドラッグ(マウス・指どちらでも) ----
  const [ghost, setGhost] = useState<{ name: string; x: number; y: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const targetAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const seat = el?.closest('[data-seat]') as HTMLElement | null;
    if (seat) return seat.dataset.seat ?? null;
    return el?.closest('[data-pool]') ? 'pool' : null;
  };
  const beginNameDrag = (e: React.PointerEvent, userId: string, fromKey: string | null) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const label = short(userId);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      moved = true;
      setGhost({ name: label, x: ev.clientX, y: ev.clientY });
      setOver(targetAt(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setGhost(null);
      setOver(null);
      if (!moved || ev.type === 'pointercancel') return;
      const t = targetAt(ev.clientX, ev.clientY);
      if (t === 'pool') {
        if (fromKey) assign(fromKey, null);
      } else if (t && t !== fromKey) {
        assign(t, userId);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // ---- ボックスの追加・移動・削除(編集権限のある人) ----
  const saveBlocks = (next: SeatBlock[]) => {
    blocksRef.current = next;
    setBlocks(next);
    layoutMutation.mutate(next);
  };
  const bottom = (list: SeatBlock[]) => list.reduce((m, b) => Math.max(m, b.y + blockH(b)), 0);
  const [addRows, setAddRows] = useState(1);
  const [addCols, setAddCols] = useState(1);
  const [addHead, setAddHead] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomW, setRoomW] = useState(104);
  const [roomH, setRoomH] = useState(64);
  const newId = () => `n${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const addSeatBlock = () => {
    const cur = blocksRef.current;
    saveBlocks([...cur, { id: newId(), kind: 'seat', label: '', rows: addRows, cols: addCols, head: addHead, fixed: false, x: 16, y: bottom(cur) + 16, w: 0, h: 0 }]);
  };
  const addRoom = () => {
    const label = roomName.trim();
    if (!label) {
      setError('部屋の名前を入力してください');
      return;
    }
    setError(null);
    const cur = blocksRef.current;
    saveBlocks([...cur, { id: newId(), kind: 'room', label, rows: 0, cols: 0, head: false, fixed: false, x: 16, y: bottom(cur) + 16, w: roomW, h: roomH }]);
    setRoomName('');
  };
  const removeBlock = (b: SeatBlock) => {
    const n = Object.keys(seats).filter((k) => k.startsWith(`${b.id}:`)).length;
    const msg = b.kind === 'room' ? `「${b.label}」を削除しますか?` : `この席ブロックを削除しますか?${n > 0 ? `(中の${n}人は表外へ戻ります)` : ''}`;
    if (!window.confirm(msg)) return;
    setSeats((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => !k.startsWith(`${b.id}:`))));
    saveBlocks(blocksRef.current.filter((x) => x.id !== b.id));
  };
  const beginMove = (e: React.PointerEvent<HTMLButtonElement>, b: SeatBlock) => {
    e.preventDefault();
    const btn = e.currentTarget;
    btn.setPointerCapture(e.pointerId);
    movingRef.current = true;
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = b.x;
    const oy = b.y;
    const move = (ev: PointerEvent) => {
      const nx = Math.round((ox + ev.clientX - sx) / GRID) * GRID;
      const ny = Math.round((oy + ev.clientY - sy) / GRID) * GRID;
      const x = Math.max(8, Math.min(FLOOR_W - blockW(b) - 8, nx));
      const y = Math.max(8, ny);
      setBlocks((cur) => {
        const next = cur.map((c) => (c.id === b.id ? { ...c, x, y } : c));
        blocksRef.current = next;
        return next;
      });
    };
    const up = () => {
      btn.removeEventListener('pointermove', move);
      btn.removeEventListener('pointerup', up);
      btn.removeEventListener('pointercancel', up);
      movingRef.current = false;
      layoutMutation.mutate(blocksRef.current);
    };
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
  };

  // ---- 描画 ----
  const seated = new Set(Object.values(seats));
  const pool = users.filter((u) => !seated.has(u.id) && (!q.trim() || u.name.includes(q.trim())));
  const floorH = Math.max(MIN_FLOOR_H, bottom(blocks) + 24);

  const seatCell = (key: string, cls: string, placeholder: string) => {
    const uid = seats[key];
    const label = labels[key];
    return (
      <div
        key={key}
        data-seat={key}
        className={`seat-cell ${cls}${uid || label ? ' occ' : ''}${over === key ? ' over' : ''}`}
        style={cls.includes('head') ? { gridColumn: '1 / -1' } : undefined}
        title={uid || label ? undefined : 'ここを押すと名前を手打ちできます'}
        onClick={() => !uid && !label && typing !== key && setTyping(key)}
      >
        {typing === key ? (
          <input
            autoFocus
            defaultValue={label ?? ''}
            maxLength={20}
            aria-label="名前を入力"
            className="seat-input"
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => typeName(key, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
              if (e.key === 'Escape') setTyping(null);
            }}
          />
        ) : label ? (
          <>
            <span className="seat-name" style={{ cursor: 'text' }} title="押すと直せます" onClick={() => setTyping(key)}>
              {label}
            </span>
            <button type="button" className="seat-x" aria-label="席から外す" onClick={() => typeName(key, '')}>
              ×
            </button>
          </>
        ) : uid ? (
          <>
            <span className="seat-name" title={nameOfFull(uid)} onPointerDown={(e) => beginNameDrag(e, uid, key)}>
              {short(uid)}
            </span>
            <button type="button" className="seat-x" aria-label="席から外す" onClick={() => assign(key, null)}>
              ×
            </button>
          </>
        ) : (
          placeholder && <span className="seat-ph">{placeholder}</span>
        )}
      </div>
    );
  };

  const renderBlock = (b: SeatBlock) => {
    const ctl = edit && canEdit && (
      <>
        <button type="button" className="seat-ctl mv" aria-label="移動" title="ドラッグして移動" onPointerDown={(e) => beginMove(e, b)}>
          ✥
        </button>
        {!b.fixed && (
          <button type="button" className="seat-ctl dl" aria-label="削除" onClick={() => removeBlock(b)}>
            ×
          </button>
        )}
      </>
    );
    if (b.kind === 'room') {
      return (
        <div key={b.id} className="seat-room" style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
          {b.label}
          {ctl}
        </div>
      );
    }
    const cells: JSX.Element[] = [];
    if (b.head) cells.push(seatCell(`${b.id}:h`, 'head', b.label || '責任者'));
    for (let i = 0; i < b.rows * b.cols; i++) cells.push(seatCell(`${b.id}:${i}`, b.cols === 1 || i % b.cols === 0 ? 'l' : 'r', ''));
    return (
      <div key={b.id} className="seat-blk" style={{ left: b.x, top: b.y }}>
        <div className="seat-isl" style={{ gridTemplateColumns: `repeat(${b.cols}, ${CELL_W}px)` }}>
          {cells}
        </div>
        {ctl}
      </div>
    );
  };

  const numInput = (value: number, set: (n: number) => void, min: number, max: number, step = 1) => (
    <input type="number" value={value} min={min} max={max} step={step} onChange={(e) => set(Math.max(min, Math.min(max, Number(e.target.value) || min)))} style={{ width: 60, padding: '4px 6px', fontSize: 12 }} />
  );
  const lbl = { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--color-text-muted)' } as const;

  return (
    <AppLayout>
      <div className="page" style={{ padding: isPhone ? '16px 16px 24px' : undefined }}>
        <div className="page-header" style={{ gap: 8, flexWrap: 'wrap' }}>
          <h1 className="page-title" style={{ flex: 1 }}>
            座席表
          </h1>
          {canEdit && (
            <button className={edit ? 'btn-primary' : undefined} aria-pressed={edit} onClick={() => setEdit((v) => !v)}>
              {edit ? '編集を終わる' : '編集モード(席・部屋を追加/移動)'}
            </button>
          )}
        </div>
        {error && <p style={{ color: 'var(--color-danger)', fontSize: 12, marginBottom: 8 }}>{error}</p>}

        {edit && canEdit && (
          <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end', padding: '10px 12px', marginBottom: 10 }}>
            <label style={lbl}>行{numInput(addRows, setAddRows, 1, 12)}</label>
            <label style={lbl}>
              列
              <select value={addCols} onChange={(e) => setAddCols(Number(e.target.value))} style={{ padding: '4px 6px', fontSize: 12 }}>
                <option value={1}>1</option>
                <option value={2}>2</option>
                <option value={3}>3</option>
              </select>
            </label>
            <label style={{ ...lbl, flexDirection: 'row', alignItems: 'center', gap: 4, height: 28 }}>
              <input type="checkbox" checked={addHead} onChange={(e) => setAddHead(e.target.checked)} />
              責任者席
            </label>
            <button onClick={addSeatBlock}>＋ 席ブロック</button>
            <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--color-border)' }} />
            <label style={lbl}>
              部屋の名前
              <input value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="例: 応接室" style={{ width: 110, padding: '4px 6px', fontSize: 12 }} />
            </label>
            <label style={lbl}>幅{numInput(roomW, setRoomW, 40, 400, 8)}</label>
            <label style={lbl}>高さ{numInput(roomH, setRoomH, 24, 300, 8)}</label>
            <button onClick={addRoom}>＋ 部屋</button>
          </div>
        )}

        {isLoading ? (
          <p style={{ fontSize: 12, color: 'var(--color-text-faint)' }}>読み込み中...</p>
        ) : (
          <>
            {/* 横が足りない画面(スマホ)は左右に動かして見る */}
            <div style={{ overflowX: 'auto', paddingTop: 12 }}>
              <div className={`seat-floor${edit && canEdit ? ' editing' : ''}`} style={{ width: FLOOR_W, height: floorH }}>
                {blocks.map(renderBlock)}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '14px 0 6px', flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 12 }}>表外(席に入っていないユーザー {users.length - seated.size}人)</strong>
              <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>名前を席へドラッグ。席から表外へ戻してもOK</span>
              <input placeholder="名前で探す" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginLeft: 'auto', width: 140, padding: '4px 7px', fontSize: 12 }} />
            </div>
            <div data-pool className={`seat-pool${over === 'pool' ? ' over' : ''}`}>
              {pool.map((u) => (
                <span key={u.id} className="seat-chip" onPointerDown={(e) => beginNameDrag(e, u.id, null)}>
                  {u.name}
                </span>
              ))}
              {pool.length === 0 && <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>{q.trim() ? '該当なし' : '全員が席に入っています'}</span>}
            </div>
          </>
        )}
      </div>
      {ghost && (
        <div className="seat-ghost" style={{ left: ghost.x, top: ghost.y }}>
          {ghost.name}
        </div>
      )}
    </AppLayout>
  );
}
