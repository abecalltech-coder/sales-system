import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { useIsPhone } from '../../lib/useIsPhone';
import { api, ApiError } from '../../lib/api';
import { NoteImageList, uploadNoteImages, useImageDrop } from '../../components/NoteImages';

interface Memo {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** 貼った画像(要望) */
  imageIds: string[];
  /** フォルダ(要望)。null=フォルダに入っていない */
  folderId: string | null;
  /** 貼ったファイル(エクセル・PDFなど。要望) */
  files: NoteFileItem[];
}

interface NoteFileItem {
  id: string;
  name: string;
  size: number;
  mimeType: string;
}

interface Folder {
  id: string;
  name: string;
  parentId: string | null;
}

/** フォルダの場所(親 > 子)。PCのフォルダと同じ見え方 */
function folderPath(folders: Folder[], id: string | null): Folder[] {
  const out: Folder[] = [];
  let cur = id ? folders.find((f) => f.id === id) : undefined;
  while (cur && out.length < 20) {
    out.unshift(cur);
    cur = cur.parentId ? folders.find((f) => f.id === cur!.parentId) : undefined;
  }
  return out;
}

const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

/** ファイルを base64 にして送る(10MBまで) */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('読み込めませんでした'));
    r.readAsDataURL(file);
  });
}

const fmt = (iso: string) => new Date(iso).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * メモ(要望: いろいろな内容を題名ごとに作成できる)。自分専用。
 * PCは左に題名の一覧・右に本文、携帯は一覧 → 本文の画面遷移。入力は自動で保存する。
 */
export function MemosPage() {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const { data: memos, isLoading } = useQuery({ queryKey: ['memos'], queryFn: () => api.get<Memo[]>('/memos') });
  const { data: folders } = useQuery({ queryKey: ['memo-folders'], queryFn: () => api.get<Folder[]>('/memos/folders') });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // いま開いているフォルダ(null=一番上)。はじめはフォルダ表示(要望)
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api.post<Memo>('/memos', { title: '無題のノート', body: '', folderId: currentId }),
    onSuccess: (m) => {
      queryClient.setQueryData<Memo[]>(['memos'], (cur) => [{ ...m, imageIds: [], files: [] }, ...(cur ?? [])]);
      setSelectedId(m.id);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'ノートを作成できませんでした'),
  });

  const selected = memos?.find((m) => m.id === selectedId) ?? null;
  const allFolders = folders ?? [];
  const searching = q.trim() !== '';
  // 検索中はフォルダを問わず該当するノートを一覧にする。それ以外は、いま開いているフォルダの中身だけ
  const list = (memos ?? []).filter((m) => (searching ? m.title.includes(q) || m.body.includes(q) : (m.folderId ?? null) === currentId));
  const subFolders = searching ? [] : allFolders.filter((f) => (f.parentId ?? null) === currentId);
  const currentFolder = allFolders.find((f) => f.id === currentId) ?? null;
  const path = folderPath(allFolders, currentId);
  const countIn = (fid: string) => (memos ?? []).filter((m) => m.folderId === fid).length + allFolders.filter((f) => f.parentId === fid).length;
  const addFolder = async () => {
    const name = window.prompt('フォルダの名前');
    if (!name?.trim()) return;
    try {
      await api.post<Folder>('/memos/folders', { name: name.trim(), parentId: currentId });
      await queryClient.invalidateQueries({ queryKey: ['memo-folders'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'フォルダを作成できませんでした');
    }
  };
  const renameFolder = async () => {
    if (!currentFolder) return;
    const name = window.prompt('フォルダの新しい名前', currentFolder.name);
    if (!name?.trim()) return;
    await api.patch(`/memos/folders/${currentFolder.id}`, { name: name.trim() });
    await queryClient.invalidateQueries({ queryKey: ['memo-folders'] });
  };
  const removeFolder = async () => {
    if (!currentFolder || !window.confirm(`フォルダ「${currentFolder.name}」を削除しますか？(中のノート・フォルダは消えず、ひとつ上に移ります)`)) return;
    await api.delete(`/memos/folders/${currentFolder.id}`);
    setCurrentId(currentFolder.parentId);
    await queryClient.invalidateQueries({ queryKey: ['memo-folders'] });
    await queryClient.invalidateQueries({ queryKey: ['memos'] });
  };

  // PCは最初のメモを開いておく
  useEffect(() => {
    if (!isPhone && !selectedId && list.length > 0) setSelectedId(list[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone, selectedId, memos]);

  const showList = !isPhone || !selected;
  const showEditor = !isPhone || !!selected;

  return (
    <AppLayout>
      <div style={{ display: 'flex', height: isPhone ? 'calc(var(--viewport-height, 100vh) - 36px - env(safe-area-inset-top) - 64px)' : 'calc(var(--viewport-height, 100vh) - 36px)', minHeight: 0 }}>
        {showList && (
          <section
            aria-label="ノート一覧"
            style={{
              width: isPhone ? '100%' : 280,
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--color-surface)',
              borderRight: isPhone ? 'none' : '1px solid var(--color-border)',
              minHeight: 0,
            }}
          >
            <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h1 style={{ margin: 0, fontSize: 16, fontWeight: 900 }}>ノート</h1>
                <button type="button" className="btn-primary" disabled={create.isPending} onClick={() => create.mutate()} style={{ fontSize: 12, padding: '4px 12px', borderRadius: 16 }}>
                  ＋ 新しいノート
                </button>
              </div>
              {/* PCのフォルダと同じ: 「ノート > フォルダ > …」の場所表示。押すとその階層へ戻る */}
              <div style={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
                <button type="button" onClick={() => setCurrentId(null)} style={{ fontSize: 12, padding: '1px 6px', border: 'none', boxShadow: 'none', background: 'transparent', fontWeight: currentId ? 400 : 900 }}>
                  📁 ノート
                </button>
                {path.map((f, i) => (
                  <span key={f.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <span style={{ color: 'var(--color-text-faint)' }}>›</span>
                    <button type="button" onClick={() => setCurrentId(f.id)} style={{ fontSize: 12, padding: '1px 6px', border: 'none', boxShadow: 'none', background: 'transparent', fontWeight: i === path.length - 1 ? 900 : 400 }}>
                      {f.name}
                    </button>
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => void addFolder()} style={{ fontSize: 11, padding: '2px 9px' }}>
                  ＋ フォルダ
                </button>
                {currentFolder && (
                  <>
                    <button type="button" onClick={() => void renameFolder()} style={{ fontSize: 11, padding: '2px 9px' }}>
                      名前を変更
                    </button>
                    <button type="button" onClick={() => void removeFolder()} style={{ fontSize: 11, padding: '2px 9px', color: 'var(--color-danger)' }}>
                      フォルダを削除
                    </button>
                  </>
                )}
              </div>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="題名・本文で検索" style={{ height: 30, fontSize: 13 }} />
              {error && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-danger)' }}>{error}</p>}
            </div>
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {isLoading && <p style={{ padding: 16, fontSize: 12, color: 'var(--color-text-faint)' }}>読み込み中...</p>}
              {subFolders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCurrentId(f.id)}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: 'none', borderBottom: '1px solid var(--color-sunken)', borderRadius: 0, boxShadow: 'none', background: 'transparent', textAlign: 'left', font: 'inherit', color: 'var(--color-text)' }}
                >
                  <span aria-hidden style={{ fontSize: 18 }}>📁</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>{countIn(f.id)}件</span>
                </button>
              ))}
              {!isLoading && list.length === 0 && subFolders.length === 0 && (
                <p style={{ padding: 16, fontSize: 12, color: 'var(--color-text-faint)' }}>{searching ? '該当するノートはありません' : 'このフォルダは空です。「＋ 新しいノート」「＋ フォルダ」から作れます。'}</p>
              )}
              {list.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedId(m.id)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    padding: '7px 12px',
                    border: 'none',
                    borderBottom: '1px solid var(--color-sunken)',
                    borderRadius: 0,
                    boxShadow: 'none',
                    background: m.id === selectedId && !isPhone ? 'var(--color-primary-soft)' : 'transparent',
                    textAlign: 'left',
                    font: 'inherit',
                    color: 'var(--color-text)',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                    <span aria-hidden style={{ fontSize: 15 }}>📄</span>
                    {m.pinned && (
                      <span title="ピン留め" style={{ fontSize: 10, color: 'var(--color-primary)' }}>
                        ●
                      </span>
                    )}
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.title}</span>
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>
                    {searching && m.folderId ? `📁 ${folderPath(allFolders, m.folderId).map((f) => f.name).join(' › ')}　` : ''}
                    {fmt(m.updatedAt)} {m.body.replace(/\s+/g, ' ').slice(0, 60)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        {showEditor &&
          (selected ? (
            <MemoEditor key={selected.id} memo={selected} folders={folders ?? []} showBack={isPhone} onBack={() => setSelectedId(null)} onDeleted={() => setSelectedId(null)} />
          ) : (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-faint)', fontSize: 13 }}>ノートを選ぶか、新しく作ってください</div>
          ))}
      </div>
    </AppLayout>
  );
}

/** 本文の編集。入力が止まったら自動で保存する */
function MemoEditor({ memo, folders, showBack, onBack, onDeleted }: { memo: Memo; folders: Folder[]; showBack: boolean; onBack: () => void; onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(memo.title);
  const [body, setBody] = useState(memo.body);
  const [status, setStatus] = useState<'saved' | 'saving' | 'dirty' | 'error'>('saved');
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ title, body });
  latest.current = { title, body };

  const save = async (patch: Partial<Memo>) => {
    setStatus('saving');
    try {
      const m = await api.patch<Memo>(`/memos/${memo.id}`, patch);
      // 保存の返り値には画像が無いので、画像は手元のものを残す
      queryClient.setQueryData<Memo[]>(['memos'], (cur) => (cur ?? []).map((x) => (x.id === m.id ? { ...m, imageIds: x.imageIds, files: x.files } : x)));
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  const schedule = () => {
    setStatus('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(latest.current), 700);
  };

  // 画面を離れるときに未保存があれば保存
  useEffect(
    () => () => {
      if (timer.current) {
        window.clearTimeout(timer.current);
        void api.patch(`/memos/${memo.id}`, latest.current).then(() => queryClient.invalidateQueries({ queryKey: ['memos'] }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // 画像(要望: PCはファイル・ドロップ、携帯は撮影・写真・ファイルから)
  const [uploading, setUploading] = useState(false);
  const addImages = async (files: File[]) => {
    setUploading(true);
    const { error } = await uploadNoteImages('MEMO', memo.id, files);
    setUploading(false);
    await queryClient.invalidateQueries({ queryKey: ['memos'] });
    if (error) alert(error);
  };
  const removeImage = async (id: string) => {
    try {
      await api.delete(`/note-images/${id}`);
    } catch {
      alert('画像を削除できませんでした');
    }
    await queryClient.invalidateQueries({ queryKey: ['memos'] });
  };
  // 画像以外のファイル(エクセル・PDFなど。要望)
  const addFiles = async (files: File[]) => {
    setUploading(true);
    const errors: string[] = [];
    for (const f of files) {
      if (f.size > 10 * 1024 * 1024) {
        errors.push(`${f.name}: 10MBを超えています`);
        continue;
      }
      try {
        await api.post('/memos/files', { memoId: memo.id, name: f.name, mimeType: f.type || 'application/octet-stream', data: await readBase64(f) });
      } catch (e) {
        errors.push(`${f.name}: ${e instanceof ApiError ? e.message : '貼り付けできませんでした'}`);
      }
    }
    setUploading(false);
    await queryClient.invalidateQueries({ queryKey: ['memos'] });
    if (errors.length) alert(errors.join('\n'));
  };
  const removeFile = async (id: string) => {
    try {
      await api.delete(`/memos/files/${id}`);
    } catch {
      alert('ファイルを削除できませんでした');
    }
    await queryClient.invalidateQueries({ queryKey: ['memos'] });
  };
  // ドロップ・ファイル選択は、画像なら画像として、それ以外はファイルとして貼る
  const addAny = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    const others = files.filter((f) => !f.type.startsWith('image/'));
    if (imgs.length) void addImages(imgs);
    if (others.length) void addFiles(others);
  };
  const drop = useImageDrop((files) => addAny(files), true);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const anyFile = useRef<HTMLInputElement>(null);
  const [insertOpen, setInsertOpen] = useState(false);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    setInsertOpen(false);
    if (list.length) addAny(list);
  };
  const fileItems = memo.files ?? [];
  const imageIds = memo.imageIds ?? [];

  const remove = useMutation({
    mutationFn: () => api.delete(`/memos/${memo.id}`),
    onSuccess: () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      queryClient.setQueryData<Memo[]>(['memos'], (cur) => (cur ?? []).filter((x) => x.id !== memo.id));
      onDeleted();
    },
  });

  const statusText = { saved: '保存済み', saving: '保存中...', dirty: '入力中', error: '保存に失敗しました(通信を確認してください)' }[status];

  return (
    <section
      aria-label="ノートの内容"
      {...drop.handlers}
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        background: drop.over ? 'var(--color-primary-soft)' : 'var(--color-surface)',
        outline: drop.over ? '2px dashed var(--color-primary)' : undefined,
        outlineOffset: -4,
        minHeight: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderBottom: '1px solid var(--color-border)', flexWrap: 'wrap' }}>
        {showBack && (
          <button
            type="button"
            onClick={() => {
              if (timer.current) {
                window.clearTimeout(timer.current);
                timer.current = undefined;
                void save(latest.current);
              }
              onBack();
            }}
            aria-label="一覧へ戻る"
            style={{ width: 32, height: 32, padding: 0, border: 'none', background: 'transparent', boxShadow: 'none' }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        )}
        <span style={{ fontSize: 11, color: status === 'error' ? 'var(--color-danger)' : 'var(--color-text-faint)' }}>{statusText}</span>
        <span style={{ flex: 1 }} />
        <select
          value={memo.folderId ?? ''}
          onChange={(e) => void save({ folderId: e.target.value || null } as Partial<Memo>)}
          aria-label="フォルダ"
          style={{ fontSize: 11, padding: '2px 6px', maxWidth: 140 }}
        >
          <option value="">フォルダなし</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {folderPath(folders, f.id).map((x) => x.name).join(' › ')}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void save({ pinned: !memo.pinned })} style={{ fontSize: 11, padding: '3px 10px' }}>
          {memo.pinned ? 'ピン留めを外す' : 'ピン留め'}
        </button>
        <button type="button" onClick={() => window.confirm(`「${title}」を削除しますか？`) && remove.mutate()} style={{ fontSize: 11, padding: '3px 10px', color: 'var(--color-danger)' }}>
          削除
        </button>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '10px 14px', gap: 8, minHeight: 0, overflowY: 'auto' }}>
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            schedule();
          }}
          placeholder="題名"
          aria-label="題名"
          style={{ fontSize: 17, fontWeight: 900, border: 'none', boxShadow: 'none', padding: '4px 0', background: 'transparent' }}
        />
        <div style={{ fontSize: 10.5, color: 'var(--color-text-faint)' }}>
          作成 {fmt(memo.createdAt)} ・ 更新 {fmt(memo.updatedAt)}
        </div>
        <textarea
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            schedule();
          }}
          placeholder="内容を入力(自動で保存されます)"
          aria-label="内容"
          style={{
            // 画像があるときは本文欄を固定の高さにして、下の画像まで続けて見られるように
            flex: imageIds.length ? '0 0 auto' : 1,
            minHeight: imageIds.length ? 220 : 200,
            fontSize: 14,
            lineHeight: 1.7,
            resize: imageIds.length ? 'vertical' : 'none',
            border: '1px solid var(--color-border)',
            borderRadius: 8,
            padding: '10px 12px',
          }}
        />
        <NoteImageList ids={imageIds} onRemove={(id) => void removeImage(id)} />
        {fileItems.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {fileItems.map((f) => (
              <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', border: '1px solid var(--color-border)', borderRadius: 6, fontSize: 12 }}>
                <span aria-hidden>📎</span>
                <a href={`/api/memos/files/${f.id}`} download={f.name} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.name}
                </a>
                <span style={{ color: 'var(--color-text-faint)', fontSize: 11 }}>{sizeText(f.size)}</span>
                <button type="button" onClick={() => window.confirm(`「${f.name}」を削除しますか？`) && void removeFile(f.id)} style={{ fontSize: 11, padding: '2px 8px', color: 'var(--color-danger)' }}>
                  削除
                </button>
              </div>
            ))}
          </div>
        )}
        {/* 挿入ボタン(要望): 画像・ファイル(エクセル/PDFなど)をここから入れる。入れたものは本文の下に並ぶ */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8 }}>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
          <input ref={photos} type="file" accept="image/*" multiple hidden onChange={pick} />
          <input ref={anyFile} type="file" multiple hidden onChange={pick} />
          <button type="button" className="btn-primary" disabled={uploading} onClick={() => setInsertOpen((v) => !v)} style={{ fontSize: 13, padding: '6px 16px' }}>
            ＋ 挿入
          </button>
          {uploading && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>貼り付け中...</span>}
          {!uploading && <span style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>画像・エクセル・PDFなどを入れられます{drop.canDrop ? '(ここにドロップも可)' : ''}</span>}
          {insertOpen && (
            <>
              <div onClick={() => setInsertOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
              <div className="popover" style={{ position: 'absolute', bottom: '110%', left: 0, zIndex: 41, display: 'flex', flexDirection: 'column', minWidth: 220, padding: 4 }}>
                <button type="button" onClick={() => photos.current?.click()} style={{ textAlign: 'left', border: 'none', boxShadow: 'none', background: 'transparent', padding: '8px 10px', fontSize: 13 }}>
                  🖼 画像を挿入(写真から選ぶ)
                </button>
                <button type="button" onClick={() => camera.current?.click()} style={{ textAlign: 'left', border: 'none', boxShadow: 'none', background: 'transparent', padding: '8px 10px', fontSize: 13 }}>
                  📷 写真を撮って挿入
                </button>
                <button type="button" onClick={() => anyFile.current?.click()} style={{ textAlign: 'left', border: 'none', boxShadow: 'none', background: 'transparent', padding: '8px 10px', fontSize: 13 }}>
                  📎 ファイルを挿入(エクセル・PDFなど)
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
