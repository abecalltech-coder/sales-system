import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '../../components/AppLayout';
import { ImageAddButtons, NoteImageList, postNoteImages, shrinkImages, useImageDrop } from '../../components/NoteImages';
import { useIsPhone } from '../../lib/useIsPhone';
import { api, ApiError } from '../../lib/api';
import { MockupPanel } from './MockupPanel';
import { buildRequestText, FieldBlock, groupFields, parseCollected, shopNameFromFound, HpField } from '../../lib/hpProject';
import { SaveState, useHpAutosave } from '../../lib/useHpAutosave';
import { HP_EXAMPLES, exampleLabel } from '../../lib/hpExamples';
import { ExampleList, ExamplePreview } from './ExampleSites';

interface Template {
  id: string;
  name: string;
  fields: HpField[];
}
interface ProjectRow {
  id: string;
  shopName: string;
  industry: string;
  filled: number;
  total: number;
  updatedAt: string;
}
interface Project {
  id: string;
  shopName: string;
  industry: string;
  templateId: string | null;
  fields: HpField[];
  answers: Record<string, string>;
  memo: string;
  pasted: string;
  imageIds: string[];
  updatedAt: string;
}

const fmtTime = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const STATE_LABEL: Record<SaveState, { text: string; color: string }> = {
  saved: { text: '保存済み', color: 'var(--color-success)' },
  saving: { text: '保存中…', color: 'var(--color-text-muted)' },
  pending: { text: '入力中(自動で保存します)', color: 'var(--color-text-muted)' },
  error: { text: '保存できていません(つながり次第、自動で再送します)', color: 'var(--color-danger)' },
};

/** クリップボードへコピー(古い端末でも動くよう textarea 経由も用意) */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/**
 * HP制作情報(要望): お客様から回収するHP掲載情報のメモ。
 * 業種ごとのテンプレートから案件を作り、「この情報ください」の依頼文をコピー、回収した文を貼って項目に振り分け、画像も保存。
 * 入力は常に自動保存(useHpAutosave)。依頼は別のGoogleフォームで行うので、ここは控えと回収用。
 */
export function HpProjectsPage() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'templates' | 'examples'>('list');
  return (
    <AppLayout>
      {view === 'templates' ? (
        <TemplatesManager onBack={() => setView('list')} />
      ) : view === 'examples' ? (
        <ExampleList onBack={() => setView('list')} />
      ) : openId ? (
        <ProjectDetail key={openId} id={openId} onBack={() => setOpenId(null)} />
      ) : (
        <ProjectList onOpen={setOpenId} onTemplates={() => setView('templates')} onExamples={() => setView('examples')} />
      )}
    </AppLayout>
  );
}

// ------------------------------------------------------------ 一覧
function ProjectList({ onOpen, onTemplates, onExamples }: { onOpen: (id: string) => void; onTemplates: () => void; onExamples: () => void }) {
  const isPhone = useIsPhone();
  const { data, isLoading } = useQuery({ queryKey: ['hp-projects'], queryFn: () => api.get<ProjectRow[]>('/hp-projects') });
  const { data: templates } = useQuery({ queryKey: ['hp-templates'], queryFn: () => api.get<Template[]>('/hp-projects/templates') });
  const [keyword, setKeyword] = useState('');
  const [creating, setCreating] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shop, setShop] = useState('');
  const [templateId, setTemplateId] = useState('');
  // 新規作成のしかた: 手打ち(一個ずつ入力) / 貼り付け(回収した文をまとめて振り分け)
  const [mode, setMode] = useState<'manual' | 'paste'>('manual');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // お客様に送る前のフォーマット(依頼文)を、業種を選んでコピー(要望: 新規作成の前に回収するため)
  const copyFormat = async (t: Template) => {
    await copyText(buildRequestText(t.name, '', t.fields));
    setCopiedId(t.id);
    window.setTimeout(() => setCopiedId((c) => (c === t.id ? null : c)), 2500);
  };

  const rows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return (data ?? []).filter((r) => !kw || r.shopName.toLowerCase().includes(kw) || r.industry.toLowerCase().includes(kw));
  }, [data, keyword]);

  const create = async () => {
    const tid = templateId || templates?.[0]?.id;
    if (!tid) return setError('業種がありません。先に「業種を管理」で追加してください');
    const tpl = templates?.find((t) => t.id === tid);
    if (mode === 'paste' && !paste.trim()) return setError('回収した文章を貼り付けてください');
    setBusy(true);
    setError(null);
    try {
      let shopName = shop.trim();
      const text = paste.trim();
      const parsed = mode === 'paste' && tpl ? parseCollected(text, tpl.fields) : null;
      // 店名が空なら、貼った内容の「店舗名」の項目から入れる
      if (!shopName && parsed) shopName = shopNameFromFound(parsed.found, tpl!.fields);
      const p = await api.post<{ id: string }>('/hp-projects', { shopName, templateId: tid });
      if (parsed && text) {
        // 貼った文は項目に入ったかどうかにかかわらず必ず残す(消えるのが一番まずい)。
        // 先に端末へ控えを書き、送れなくても案件を開いたときに自動で再送される
        const keys = Object.keys(parsed.found);
        const memo = keys.length ? (parsed.rest ? `【振り分けできなかった内容】\n${parsed.rest}` : '') : `【貼り付け】\n${text}`;
        const patch = { ...(shopName ? { shopName } : {}), answers: parsed.found, ...(memo ? { memo } : {}), appendPasted: text };
        const backupKey = `hpProject.pending:${p.id}`;
        try {
          localStorage.setItem(backupKey, JSON.stringify(patch));
        } catch {
          /* 控えが書けなくても送信は続ける */
        }
        try {
          await api.patch(`/hp-projects/${p.id}`, patch);
          localStorage.removeItem(backupKey);
        } catch {
          /* 送れなかった分は案件を開いたとき自動で再送される */
        }
      }
      setCreating(false);
      setShop('');
      setPaste('');
      setMode('manual');
      onOpen(p.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '作成できませんでした');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: isPhone ? '8px 10px 80px' : '12px 16px' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <b style={{ fontSize: 15, flex: 1 }}>HP制作情報</b>
        <button onClick={onExamples}>事例サイト</button>
        <button onClick={() => setFormatOpen(true)}>フォーマットコピー</button>
        <button onClick={onTemplates}>業種を管理</button>
        <button className="btn-primary" onClick={() => setCreating(true)}>
          ＋ 新規
        </button>
      </div>
      <input placeholder="店名・業種で検索" value={keyword} onChange={(e) => setKeyword(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', marginBottom: 8, padding: 7 }} />
      {error && <p style={{ color: 'var(--color-danger)', fontSize: 12 }}>{error}</p>}
      {isLoading && <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>読み込み中…</p>}
      {!isLoading && rows.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>案件がありません。「＋ 新規」から作成してください。</p>}
      {rows.map((r) => (
        <button
          key={r.id}
          onClick={() => onOpen(r.id)}
          style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 11px', marginBottom: 6, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <b style={{ flex: 1, fontSize: 13 }}>{r.shopName || '(店名未入力)'}</b>
            <span style={{ fontSize: 11, padding: '1px 8px', borderRadius: 999, background: 'var(--color-primary-soft)', color: 'var(--color-primary)' }}>{r.industry}</span>
          </div>
          <div style={{ display: 'flex', fontSize: 11, marginTop: 3, color: 'var(--color-text-muted)' }}>
            <span style={{ color: r.total > 0 && r.filled >= r.total ? 'var(--color-success)' : 'var(--color-warning)' }}>
              回収 {r.filled}/{r.total}
            </span>
            <span style={{ marginLeft: 'auto' }}>{fmtTime(r.updatedAt)} 保存</span>
          </div>
        </button>
      ))}
      {formatOpen && (
        <div className="modal-backdrop" style={isPhone ? { alignItems: 'flex-end', padding: 0 } : undefined} onClick={() => setFormatOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: isPhone ? '100%' : 380, maxHeight: '80vh', overflow: 'auto', padding: '16px 18px calc(18px + env(safe-area-inset-bottom))', borderRadius: isPhone ? '18px 18px 0 0' : undefined }}>
            <b style={{ fontSize: 14 }}>フォーマットコピー</b>
            <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '6px 0 10px' }}>業種を選ぶと、お客様に送る「この情報ください」の文面をコピーします。</p>
            {(templates ?? []).map((t) => (
              <button key={t.id} onClick={() => void copyFormat(t)} style={{ display: 'flex', width: '100%', textAlign: 'left', padding: '10px 11px', marginBottom: 6, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8 }}>
                <span style={{ flex: 1, fontSize: 13 }}>{t.name}</span>
                <span style={{ fontSize: 12, color: copiedId === t.id ? 'var(--color-success)' : 'var(--color-text-muted)' }}>{copiedId === t.id ? 'コピーしました ✓' : 'コピー'}</span>
              </button>
            ))}
            {(templates ?? []).length === 0 && <p style={{ fontSize: 12 }}>業種がありません。「業種を管理」で追加してください。</p>}
            <div style={{ textAlign: 'right', marginTop: 10 }}>
              <button onClick={() => setFormatOpen(false)}>閉じる</button>
            </div>
          </div>
        </div>
      )}
      {creating && (
        <div className="modal-backdrop" style={isPhone ? { alignItems: 'flex-end', padding: 0 } : undefined}>
          <div className="modal" style={{ width: isPhone ? '100%' : 420, maxHeight: '90vh', overflow: 'auto', padding: '16px 18px calc(18px + env(safe-area-inset-bottom))', borderRadius: isPhone ? '18px 18px 0 0' : undefined }}>
            <b style={{ fontSize: 14 }}>新しいHP制作情報</b>
            <div style={{ display: 'flex', gap: 6, margin: '10px 0 0' }}>
              {([['manual', '一つずつ入力'], ['paste', '回収した情報を貼り付け']] as const).map(([m, label]) => (
                <button key={m} onClick={() => setMode(m)} className={mode === m ? 'btn-primary' : undefined} style={{ flex: 1, fontSize: 12 }}>
                  {label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', margin: '12px 0 4px' }}>業種</div>
            <select value={templateId || templates?.[0]?.id || ''} onChange={(e) => setTemplateId(e.target.value)} style={{ width: '100%', padding: 8 }}>
              {(templates ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', margin: '12px 0 4px' }}>店名(あとからでも入力できます{mode === 'paste' ? '。空なら貼った内容の店舗名から入れます' : ''})</div>
            <input value={shop} onChange={(e) => setShop(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8 }} />
            {mode === 'paste' && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', margin: '12px 0 4px' }}>お客様から届いた文章</div>
                <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={8} placeholder="「項目名：内容」の形の文章をそのまま貼る。項目に振り分けて作成します(貼った全文は履歴にも残ります)" style={{ width: '100%', boxSizing: 'border-box', padding: 8, resize: 'vertical' }} />
              </>
            )}
            {error && <p style={{ color: 'var(--color-danger)', fontSize: 12, margin: '8px 0 0' }}>{error}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
              <button onClick={() => { setCreating(false); setError(null); }}>キャンセル</button>
              <button className="btn-primary" onClick={() => void create()} disabled={busy}>
                {busy ? '作成中…' : mode === 'paste' ? '振り分けて作成' : '作成'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ 案件の詳細
function ProjectDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const { data, isLoading, error: loadError, refetch } = useQuery({
    queryKey: ['hp-project', id],
    queryFn: () => api.get<Project>(`/hp-projects/${id}`),
    staleTime: Infinity, // 入力中の内容を再取得で上書きしない
    refetchOnWindowFocus: false,
  });
  const { state, savedAt, queue, backup } = useHpAutosave(id);
  const [shopName, setShopName] = useState('');
  const [memo, setMemo] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [imgBusy, setImgBusy] = useState(false);
  const [showPasted, setShowPasted] = useState(false);
  const [pastedLog, setPastedLog] = useState('');
  const [fields, setFields] = useState<HpField[]>([]);
  const [industry, setIndustry] = useState('');

  // 最初に読み込んだ内容を入れる。送れていない控えが端末に残っていれば、そちらを優先して表示する
  useEffect(() => {
    if (!data || ready) return;
    const b = backup();
    setShopName(b?.shopName ?? data.shopName);
    setMemo(b?.memo ?? data.memo);
    setAnswers({ ...data.answers, ...(b?.answers ?? {}) });
    setImageIds(data.imageIds);
    setFields(data.fields);
    setIndustry(data.industry);
    setPastedLog(data.pasted + (b?.appendPasted ?? ''));
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const setAnswer = (key: string, value: string) => {
    setAnswers((a) => ({ ...a, [key]: value }));
    queue({ answers: { [key]: value } });
  };

  const requestText = useMemo(() => buildRequestText(industry, shopName, fields), [industry, shopName, fields]);
  const [copied, setCopied] = useState(false);
  const copyRequest = async () => {
    await copyText(requestText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const applyPaste = () => {
    const text = pasteText.trim();
    if (!text) return setNotice('回収した文章を貼り付けてください');
    const { found, rest } = parseCollected(text, fields);
    const keys = Object.keys(found);
    // 貼った文は項目に入れたかどうかにかかわらず履歴に残す(消えるのが一番まずい)
    const patchAnswers: Record<string, string> = {};
    for (const k of keys) {
      // すでに入力がある項目は消さずに、新しい内容を下に足す
      const old = (answers[k] ?? '').trim();
      patchAnswers[k] = old && old !== found[k] ? `${old}\n${found[k]}` : found[k];
    }
    let memoNext = memo;
    if (rest) memoNext = `${memo}${memo ? '\n\n' : ''}【振り分けできなかった内容】\n${rest}`;
    setAnswers((a) => ({ ...a, ...patchAnswers }));
    if (rest) setMemo(memoNext);
    const stamped = `【貼り付け】\n${text}\n\n`;
    setPastedLog((p) => p + stamped);
    queue({ answers: patchAnswers, ...(rest ? { memo: memoNext } : {}), appendPasted: text });
    setPasteText('');
    setNotice(keys.length ? `${keys.length}項目に入れました${rest ? '。入らなかった内容はメモ欄に残しました' : ''}` : '項目名が見つからなかったため、全文をメモ欄に残しました');
    if (!keys.length && !rest) return;
    if (!keys.length) {
      const m = `${memo}${memo ? '\n\n' : ''}【貼り付け】\n${text}`;
      setMemo(m);
      queue({ memo: m });
    }
  };

  const addImages = async (files: File[]) => {
    setImgBusy(true);
    setNotice(null);
    const shrunk = await shrinkImages(files);
    const posted = await postNoteImages('HP_PROJECT', id, shrunk.images);
    setImageIds((ids) => [...ids, ...posted.ids]);
    setImgBusy(false);
    const err = [shrunk.error, posted.error].filter(Boolean).join('\n');
    if (err) setNotice(err);
  };
  const drop = useImageDrop((files) => void addImages(files));

  const removeImage = async (imageId: string) => {
    try {
      await api.delete(`/note-images/${imageId}`);
      setImageIds((ids) => ids.filter((i) => i !== imageId));
    } catch {
      setNotice('画像を削除できませんでした');
    }
  };

  const syncTemplate = async () => {
    if (!window.confirm('業種テンプレートの最新の項目に更新します(入力済みの内容は消えません)。よろしいですか？')) return;
    try {
      await api.patch(`/hp-projects/${id}`, { syncTemplate: true });
      const fresh = await api.get<Project>(`/hp-projects/${id}`);
      setFields(fresh.fields);
      setIndustry(fresh.industry);
    } catch {
      setNotice('更新できませんでした');
    }
  };

  const removeProject = async () => {
    if (!window.confirm('この案件を一覧から削除しますか？(データは消さずに残します)')) return;
    await api.delete(`/hp-projects/${id}`);
    await queryClient.invalidateQueries({ queryKey: ['hp-projects'] });
    onBack();
  };

  const back = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hp-projects'] });
    onBack();
  };

  if (loadError) {
    return (
      <div style={{ padding: 16, fontSize: 13 }}>
        読み込めませんでした。<button onClick={() => refetch()}>再読み込み</button> <button onClick={onBack}>戻る</button>
      </div>
    );
  }
  if (isLoading || !ready) return <div style={{ padding: 16, fontSize: 12, color: 'var(--color-text-muted)' }}>読み込み中…</div>;

  const st = STATE_LABEL[state];
  const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: isPhone ? '9px 10px' : '6px 8px', fontSize: isPhone ? 14 : 13, borderRadius: 6 };
  const card: React.CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8, padding: isPhone ? '10px 10px' : '10px 12px', marginBottom: 10 };
  const lab: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 4 };
  const filled = fields.filter((f) => (answers[f.key] ?? '').trim()).length;
  const blocks = groupFields(fields);

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: isPhone ? '8px 10px 90px' : '12px 16px' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--color-bg)', paddingBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button onClick={back}>← 一覧</button>
          <span style={{ flex: 1, textAlign: 'right', fontSize: 11, color: st.color }}>
            {st.text}
            {state === 'saved' && savedAt && ` ${fmtTime(savedAt)}`}
          </span>
        </div>
      </div>

      <div style={card}>
        <div style={lab}>店名</div>
        <input
          value={shopName}
          placeholder="店名を入力"
          onChange={(e) => {
            setShopName(e.target.value);
            queue({ shopName: e.target.value });
          }}
          style={{ ...input, fontWeight: 700 }}
        />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 11, color: 'var(--color-text-muted)', flexWrap: 'wrap' }}>
          <span>業種: {industry}</span>
          <span>回収 {filled}/{fields.length}</span>
          <button onClick={syncTemplate} style={{ fontSize: 11, padding: '1px 8px' }}>
            項目を最新のテンプレートに更新
          </button>
        </div>
      </div>

      <div style={{ ...card, background: 'var(--color-primary-soft)', borderColor: 'var(--color-primary-border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, fontSize: 12 }}>お客様に送る「この情報ください」の文面</span>
          <button className="btn-primary" onClick={copyRequest}>
            {copied ? 'コピーしました' : 'コピー'}
          </button>
        </div>
      </div>

      <div style={card}>
        <div style={lab}>回収した情報を貼り付け</div>
        <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="お客様から届いた文章(「項目名：内容」の形)をここに貼る" rows={4} style={{ ...input, resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
          <button onClick={applyPaste}>項目に振り分ける</button>
          {notice && <span style={{ fontSize: 11, color: 'var(--color-text-muted)', whiteSpace: 'pre-wrap' }}>{notice}</span>}
        </div>
      </div>

      <div style={card}>
        <div style={{ ...lab, marginBottom: 8 }}>掲載内容</div>
        {blocks.map((b, bi) =>
          b.type === 'field' ? (
            <div key={b.field.key} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700 }}>
                {b.field.label}
                {(answers[b.field.key] ?? '').trim() ? <span style={{ color: 'var(--color-success)', marginLeft: 6, fontSize: 11 }}>✓</span> : <span style={{ color: 'var(--color-warning)', marginLeft: 6, fontSize: 11 }}>未入力</span>}
              </div>
              {b.field.hint && <div style={{ fontSize: 11, color: 'var(--color-text-faint)', marginBottom: 3 }}>{b.field.hint}</div>}
              {/事例番号/.test(b.field.label) && <DesignPicker value={answers[b.field.key] ?? ''} onChange={(v) => setAnswer(b.field.key, v)} />}
              <AutoTextarea value={answers[b.field.key] ?? ''} onChange={(v) => setAnswer(b.field.key, v)} placeholder={b.field.example} style={input} />
            </div>
          ) : (
            <MenuCard
              key={`menu${b.no}`}
              block={b}
              first={!blocks.slice(0, bi).some((x) => x.type === 'menu')}
              answers={answers}
              setAnswer={setAnswer}
              isPhone={isPhone}
              input={input}
            />
          ),
        )}
        {fields.length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>この業種には項目がありません。「業種を管理」で項目を追加してください。</p>}
      </div>

      <div style={card} {...drop.handlers}>
        <div style={lab}>写真・ロゴ</div>
        <ImageAddButtons onFiles={(files) => void addImages(files)} busy={imgBusy} />
        <div style={{ marginTop: 8, outline: drop.over ? '2px dashed var(--color-primary)' : undefined }}>
          <NoteImageList ids={imageIds} onRemove={removeImage} />
        </div>
      </div>

      <div style={card}>
        <div style={lab}>メモ(こだわり・おすすめなど)</div>
        <AutoTextarea
          value={memo}
          placeholder="例：こだわり・おすすめ(自家製のタレ／一番人気は○○／季節限定メニューあり など)"

          onChange={(v) => {
            setMemo(v);
            queue({ memo: v });
          }}
          minRows={4}
          style={input}
        />
      </div>

      <MockupPanel shopName={shopName} fields={fields} answers={answers} setAnswer={setAnswer} memo={memo} imageIds={imageIds} isPhone={isPhone} card={card} lab={lab} />

      {pastedLog && (
        <div style={card}>
          <button onClick={() => setShowPasted((v) => !v)} style={{ fontSize: 12 }}>
            {showPasted ? '▼' : '▶'} 貼り付けた内容の履歴(念のため全文を残しています)
          </button>
          {showPasted && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, margin: '8px 0 0', maxHeight: 300, overflow: 'auto' }}>{pastedLog}</pre>}
        </div>
      )}

      <div style={{ textAlign: 'right' }}>
        <button onClick={removeProject} style={{ fontSize: 11, color: 'var(--color-danger)' }}>
          この案件を削除
        </button>
      </div>
    </div>
  );
}

/**
 * 事例番号の選択(要望: 事例サイトを見ながらデザインを選ぶ)。番号を押すと入力欄の1行目を「事例05｜店名」に入れ替え
 * (色・レイアウトの希望など、2行目以降の書き込みは残す)。「見る」でその事例サイトを画面の中に表示する。
 */
function DesignPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [preview, setPreview] = useState<(typeof HP_EXAMPLES)[number] | null>(null);
  const firstLine = value.split('\n')[0];
  const selected = HP_EXAMPLES.find((e) => firstLine.startsWith(`事例${String(e.no).padStart(2, '0')}｜`));
  const pick = (e: (typeof HP_EXAMPLES)[number]) => {
    const head = exampleLabel(e);
    const hasHead = /^事例\d+｜/.test(firstLine); // 1行目がすでに事例の選択
    const rest = hasHead ? value.split('\n').slice(1).join('\n') : value;
    if (selected?.no === e.no) return onChange(rest); // もう一度押すと選択を外す(ほかの書き込みは残す)
    onChange(rest.trim() ? `${head}\n${rest}` : head);
  };
  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {HP_EXAMPLES.map((e) => (
          <button key={e.no} onClick={() => pick(e)} className={selected?.no === e.no ? 'btn-primary' : undefined} title={e.name} style={{ fontSize: 12, padding: '3px 8px', minWidth: 34 }}>
            {String(e.no).padStart(2, '0')}
          </button>
        ))}
      </div>
      {selected && (
        <div style={{ marginTop: 4, fontSize: 12 }}>
          選択中: <b>{selected.name}</b>{' '}
          <button onClick={() => setPreview(selected)} style={{ fontSize: 11, padding: '1px 8px' }}>
            見る
          </button>{' '}
          <a href={selected.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11 }}>
            別タブ ↗
          </a>
        </div>
      )}
      {preview && <ExamplePreview example={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

/**
 * 掲載項目(メニュー・サービス・商品など)1つ分のカード(要望: 分かりやすいUI)。
 * 名称・料金/条件を横に並べ、説明文は下に。1つ目に入力のしかた(説明)を一度だけ出す。使わない枠は「該当なし」ボタンでまとめて入れる。
 */
function MenuCard({ block, first, answers, setAnswer, isPhone, input }: { block: Extract<FieldBlock, { type: 'menu' }>; first: boolean; answers: Record<string, string>; setAnswer: (key: string, value: string) => void; isPhone: boolean; input: React.CSSProperties }) {
  const val = (key: string) => (answers[key] ?? '').trim();
  const anyFilled = block.parts.some((p) => val(p.field.key));
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? (first || anyFilled);
  const name = block.parts.find((p) => /名称/.test(p.sub));
  const price = block.parts.find((p) => /料金|条件/.test(p.sub));
  const desc = block.parts.find((p) => /説明/.test(p.sub));
  const others = block.parts.filter((p) => p !== name && p !== price && p !== desc);
  const allNone = block.parts.every((p) => val(p.field.key) === '該当なし');
  const done = block.parts.filter((p) => val(p.field.key)).length;
  const subLab: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 2 };
  const one = (p: { field: HpField; sub: string }, multi = false) => (
    <div key={p.field.key}>
      <div style={subLab}>{p.sub}</div>
      {multi ? (
        <AutoTextarea value={answers[p.field.key] ?? ''} onChange={(v) => setAnswer(p.field.key, v)} placeholder={p.field.example} minRows={3} style={input} />
      ) : (
        <input value={answers[p.field.key] ?? ''} onChange={(e) => setAnswer(p.field.key, e.target.value)} placeholder={p.field.example} style={input} />
      )}
    </div>
  );
  return (
    <div style={{ border: '1px solid var(--color-border)', borderRadius: 8, marginBottom: 8, background: 'var(--color-bg)' }}>
      <button onClick={() => setOpen(!isOpen)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 10px', background: 'transparent', border: 'none' }}>
        <b style={{ fontSize: 13 }}>掲載項目{block.no}</b>
        <span style={{ flex: 1, fontSize: 12, color: 'var(--color-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {allNone ? '該当なし' : [name && val(name.field.key), price && val(price.field.key)].filter(Boolean).join('　') || ''}
        </span>
        <span style={{ fontSize: 11, color: done === block.parts.length ? 'var(--color-success)' : done ? 'var(--color-warning)' : 'var(--color-text-faint)' }}>
          {done}/{block.parts.length}
        </span>
        <span style={{ fontSize: 11 }}>{isOpen ? '▲' : '▼'}</span>
      </button>
      {isOpen && (
        <div style={{ padding: '0 10px 10px' }}>
          {first && name && (
            <details style={{ marginBottom: 8 }}>
              <summary style={{ fontSize: 11, color: 'var(--color-primary)', cursor: 'pointer' }}>入力のしかた</summary>
              <div style={{ fontSize: 11, color: 'var(--color-text-faint)', marginTop: 4, lineHeight: 1.5 }}>
                {[name, price, desc].filter(Boolean).map((p) => (
                  <div key={p!.field.key}>
                    <b>{p!.sub}</b>: {p!.field.hint}
                  </div>
                ))}
              </div>
            </details>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: isPhone ? '1fr' : '1fr 1fr', gap: 8 }}>
            {name && one(name)}
            {price && one(price)}
          </div>
          {desc && <div style={{ marginTop: 8 }}>{one(desc, true)}</div>}
          {others.map((p) => (
            <div key={p.field.key} style={{ marginTop: 8 }}>
              {one(p, true)}
            </div>
          ))}
          <div style={{ textAlign: 'right', marginTop: 6 }}>
            <button
              onClick={() => block.parts.forEach((p) => setAnswer(p.field.key, allNone ? '' : '該当なし'))}
              style={{ fontSize: 11, padding: '1px 8px' }}
            >
              {allNone ? '該当なしを取り消す' : 'この枠は該当なし'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 入力に合わせて高さが伸びる入力欄 */
export function AutoTextarea({ value, onChange, style, minRows = 2, placeholder }: { value: string; onChange: (v: string) => void; style?: React.CSSProperties; minRows?: number; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={ref} value={value} rows={minRows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} style={{ ...style, resize: 'none', overflow: 'hidden', display: 'block' }} />;
}

// ------------------------------------------------------------ 業種テンプレートの管理
function TemplatesManager({ onBack }: { onBack: () => void }) {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['hp-templates'], queryFn: () => api.get<Template[]>('/hp-projects/templates') });
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => queryClient.invalidateQueries({ queryKey: ['hp-templates'] });

  const add = async () => {
    try {
      const t = await api.post<Template>('/hp-projects/templates', { name: '新しい業種', fields: [] });
      await reload();
      setEditId(t.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '追加できませんでした');
    }
  };

  const editing = data?.find((t) => t.id === editId);
  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: isPhone ? '8px 10px 80px' : '12px 16px' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <button onClick={editing ? () => setEditId(null) : onBack}>← 戻る</button>
        <b style={{ flex: 1, fontSize: 15 }}>業種テンプレート</b>
        {!editing && (
          <button className="btn-primary" onClick={add}>
            ＋ 業種を追加
          </button>
        )}
      </div>
      {error && <p style={{ color: 'var(--color-danger)', fontSize: 12 }}>{error}</p>}
      {isLoading && <p style={{ fontSize: 12 }}>読み込み中…</p>}
      {editing ? (
        <TemplateEditor key={editing.id} template={editing} onDeleted={() => { setEditId(null); void reload(); }} />
      ) : (
        <>
          {(data ?? []).map((t) => (
            <button key={t.id} onClick={() => setEditId(t.id)} style={{ display: 'flex', width: '100%', textAlign: 'left', padding: '9px 11px', marginBottom: 6, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8 }}>
              <span style={{ flex: 1, fontSize: 13 }}>{t.name}</span>
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>項目 {t.fields.length} ›</span>
            </button>
          ))}
          <p style={{ fontSize: 11, color: 'var(--color-text-faint)' }}>業種を開くと、項目の追加・並び替え・説明の編集ができます。直した内容は、これから作る案件に使われます(作成済みの案件は「項目を最新のテンプレートに更新」で反映)。</p>
        </>
      )}
    </div>
  );
}

function TemplateEditor({ template, onDeleted }: { template: Template; onDeleted: () => void }) {
  const isPhone = useIsPhone();
  const queryClient = useQueryClient();
  const [name, setName] = useState(template.name);
  const [fields, setFields] = useState<HpField[]>(template.fields);
  const [state, setState] = useState<SaveState>('saved');
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ name, fields });
  latest.current = { name, fields };

  // 項目の編集も自動保存(消えないように)
  const save = async () => {
    setState('saving');
    try {
      await api.patch(`/hp-projects/templates/${template.id}`, latest.current);
      setState('saved');
    } catch {
      setState('error');
      timer.current = window.setTimeout(() => void save(), 5000);
    }
  };
  const touch = () => {
    setState('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 700);
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (JSON.stringify(latest.current.fields) !== JSON.stringify(template.fields) || latest.current.name !== template.name) {
        void api.patch(`/hp-projects/templates/${template.id}`, latest.current).then(() => queryClient.invalidateQueries({ queryKey: ['hp-templates'] }));
      } else void queryClient.invalidateQueries({ queryKey: ['hp-templates'] });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const update = (i: number, p: Partial<HpField>) => {
    setFields((fs) => fs.map((f, idx) => (idx === i ? { ...f, ...p } : f)));
    touch();
  };
  const move = (i: number, d: number) => {
    setFields((fs) => {
      const j = i + d;
      if (j < 0 || j >= fs.length) return fs;
      const c = [...fs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
    touch();
  };
  const remove = (i: number) => {
    if (!window.confirm('この項目を削除しますか？(作成済みの案件の入力内容は消えません)')) return;
    setFields((fs) => fs.filter((_, idx) => idx !== i));
    touch();
  };
  const addField = () => {
    setFields((fs) => [...fs, { key: `f${Math.random().toString(36).slice(2, 10)}`, label: '', hint: '', example: '' }]);
    touch();
  };
  const removeTemplate = async () => {
    if (!window.confirm('この業種を削除しますか？(作成済みの案件は残ります)')) return;
    await api.delete(`/hp-projects/templates/${template.id}`);
    onDeleted();
  };

  const st = STATE_LABEL[state];
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: isPhone ? '8px 9px' : '5px 8px', fontSize: isPhone ? 14 : 13 };
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <input value={name} onChange={(e) => { setName(e.target.value); touch(); }} style={{ ...inp, fontWeight: 700, flex: 1 }} />
        <span style={{ fontSize: 11, color: st.color, whiteSpace: 'nowrap' }}>{st.text}</span>
      </div>
      {fields.map((f, i) => (
        <div key={f.key} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8, padding: 8, marginBottom: 6 }}>
          <div style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
            <input value={f.label} placeholder="項目名" onChange={(e) => update(i, { label: e.target.value })} style={{ ...inp, flex: 1 }} />
            <button onClick={() => move(i, -1)} aria-label="上へ">↑</button>
            <button onClick={() => move(i, 1)} aria-label="下へ">↓</button>
            <button onClick={() => remove(i)} style={{ color: 'var(--color-danger)' }} aria-label="削除">✕</button>
          </div>
          <input value={f.hint} placeholder="説明(お客様への依頼文に入ります)" onChange={(e) => update(i, { hint: e.target.value })} style={{ ...inp, fontSize: isPhone ? 13 : 12, marginBottom: 4 }} />
          <input value={f.example ?? ''} placeholder="記入例(入力欄に薄く表示。例：03-1234-5678)" onChange={(e) => update(i, { example: e.target.value })} style={{ ...inp, fontSize: isPhone ? 13 : 12 }} />
        </div>
      ))}
      <button onClick={addField}>＋ 項目を追加</button>
      <div style={{ textAlign: 'right', marginTop: 16 }}>
        <button onClick={removeTemplate} style={{ fontSize: 11, color: 'var(--color-danger)' }}>
          この業種を削除
        </button>
      </div>
    </div>
  );
}
