import { useMemo, useState } from 'react';
import { HpField } from '../../lib/hpProject';
import { MOCK_COLORS, MOCK_FONTS, MOCK_KEYS, MOCK_LAYOUTS, MOCK_TONES, MockPhoto, buildContent, buildMockHtml, exampleNoOf, pickPhotos, readMockSettings } from '../../lib/hpMock';
import { HP_EXAMPLES } from '../../lib/hpExamples';
import { AutoTextarea } from './HpProjectsPage';

/**
 * モックアップ(お客様に見せる用の見本ページ)。選んだ設定は案件に保存(answers の `mock.*`)。
 * 入力内容・写真・「こだわり」から画面の中で組み立てる(無料。AIは使わない)。
 */
export function MockupPanel({
  shopName,
  fields,
  answers,
  setAnswer,
  memo,
  imageIds,
  isPhone,
  card,
  lab,
}: {
  shopName: string;
  fields: HpField[];
  answers: Record<string, string>;
  setAnswer: (key: string, value: string) => void;
  memo: string;
  imageIds: string[];
  isPhone: boolean;
  card: React.CSSProperties;
  lab: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(!isPhone);
  const [busy, setBusy] = useState(false);
  const designField = fields.find((f) => /事例番号/.test(f.label));
  const exampleNo = exampleNoOf(designField ? answers[designField.key] ?? '' : '');
  const s = readMockSettings(answers, exampleNo, memo);
  const content = useMemo(() => buildContent(shopName, fields, answers, s.kodawari), [shopName, fields, answers, s.kodawari]);
  const ownUrls = imageIds.map((id) => `${window.location.origin}/api/note-images/${id}`);
  const html = useMemo(
    () => (open ? buildMockHtml({ settings: s, content, photos: pickPhotos(ownUrls, s.photo, s.color) }) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, s.layout, s.tone, s.color, s.font, s.photo, content, imageIds.join(',')],
  );

  const download = async () => {
    setBusy(true);
    try {
      // 保存するHTMLは1ファイルで開けるよう、写真も埋め込む(最大8枚)
      const own: string[] = [];
      for (const id of imageIds.slice(0, 8)) {
        try {
          const blob = await (await fetch(`/api/note-images/${id}`, { credentials: 'include' })).blob();
          own.push(await new Promise<string>((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result));
            r.onerror = rej;
            r.readAsDataURL(blob);
          }));
        } catch {
          /* 取れない写真は飛ばす(ダミーで補う) */
        }
      }
      const out = buildMockHtml({ settings: s, content, photos: pickPhotos(own, s.photo, s.color), forDownload: true });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([out], { type: 'text/html' }));
      a.download = `${(shopName || 'mockup').replace(/[\\/:*?"<>|]/g, '')}_モックアップ.html`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean): React.CSSProperties => ({ fontSize: 12, padding: '4px 10px', borderRadius: 14, border: `1px solid ${on ? 'var(--color-primary)' : 'var(--color-border-strong)'}`, background: on ? 'var(--color-primary)' : 'var(--color-surface)', color: on ? 'var(--color-surface)' : 'var(--color-text)', boxShadow: 'none' });
  const row: React.CSSProperties = { marginBottom: 10 };
  const ex = exampleNo ? HP_EXAMPLES.find((e) => e.no === exampleNo) : undefined;

  return (
    <div style={card}>
      <div style={lab}>モックアップ(お客様に見せる用)</div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 8px', lineHeight: 1.5 }}>
        入力した内容と下の選択から、見本のページを自動で作ります(無料・AI不使用)。
        {ex ? `「事例${String(ex.no).padStart(2, '0')}｜${ex.name}」の雰囲気に寄せた初期値が入っています。` : '「選んだデザイン(事例番号)」を選ぶと、その雰囲気に寄せた初期値が入ります。'}
        事例サイトそのものの複製ではなく、近い雰囲気の型です。
      </p>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>レイアウト</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {MOCK_LAYOUTS.map((l) => (
            <button key={l.value} title={l.note} onClick={() => setAnswer(MOCK_KEYS.layout, l.value)} style={chip(s.layout === l.value)}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>テイスト(明るさ)</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {MOCK_TONES.map((t) => (
            <button key={t.value} onClick={() => setAnswer(MOCK_KEYS.tone, t.value)} style={chip(s.tone === t.value)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>メインカラー</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {MOCK_COLORS.map((c) => (
            <button key={c} aria-label={c} onClick={() => setAnswer(MOCK_KEYS.color, c)} style={{ width: 26, height: 26, borderRadius: 13, background: c, padding: 0, boxShadow: 'none', border: s.color.toLowerCase() === c ? '3px solid var(--color-text)' : '1px solid var(--color-border-strong)' }} />
          ))}
          <input type="color" value={s.color} onChange={(e) => setAnswer(MOCK_KEYS.color, e.target.value)} aria-label="好きな色" style={{ width: 34, height: 28, padding: 0 }} />
        </div>
      </div>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>フォント</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {MOCK_FONTS.map((f) => (
            <button key={f.value} onClick={() => setAnswer(MOCK_KEYS.font, f.value)} style={{ ...chip(s.font === f.value), fontFamily: f.stack }}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>写真</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {([['auto', '自動(あれば案件の写真、足りない分はダミー)'], ['own', '案件の写真だけ'], ['dummy', 'ダミーだけ']] as [MockPhoto, string][]).map(([v, label]) => (
            <button key={v} onClick={() => setAnswer(MOCK_KEYS.photo, v)} style={chip(s.photo === v)}>
              {label}
            </button>
          ))}
        </div>
        <div style={{ fontSize: 11, color: 'var(--color-text-faint)', marginTop: 3 }}>案件の写真: {imageIds.length}枚(上の「写真・ロゴ」に入れたもの)</div>
      </div>
      <div style={row}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>こだわり(ページに「こだわり」として載せます。1行ずつ)</div>
        <AutoTextarea
          value={s.kodawari}
          onChange={(v) => setAnswer(MOCK_KEYS.kodawari, v)}
          placeholder={'例：\n自家製のタレ\n全席個室\n季節限定メニューあり'}
          minRows={3}
          style={{ width: '100%', boxSizing: 'border-box', padding: isPhone ? '9px 10px' : '6px 8px', fontSize: isPhone ? 14 : 13, borderRadius: 6 }}
        />
        <div style={{ fontSize: 11, color: 'var(--color-text-faint)', marginTop: 3 }}>まだ書いていないときは、下のメモ欄の内容を使います。</div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="btn-primary" onClick={() => setOpen(!open)}>
          {open ? 'プレビューを閉じる' : 'モックアップを見る'}
        </button>
        <button onClick={() => void download()} disabled={busy}>
          {busy ? '作成中…' : 'HTMLで保存'}
        </button>
        {open && (
          <span style={{ display: 'inline-flex', gap: 4 }}>
            <button onClick={() => setWide(false)} style={chip(!wide)}>スマホ幅</button>
            <button onClick={() => setWide(true)} style={chip(wide)}>PC幅</button>
          </span>
        )}
      </div>
      {open && (
        <div style={{ marginTop: 10, background: 'var(--color-sunken)', borderRadius: 8, padding: 8, display: 'flex', justifyContent: 'center' }}>
          <iframe
            title="モックアップ"
            srcDoc={html}
            sandbox="allow-same-origin"
            style={{ width: wide ? '100%' : 390, maxWidth: '100%', height: 560, border: '1px solid var(--color-border)', background: '#fff', borderRadius: 6 }}
          />
        </div>
      )}
    </div>
  );
}
