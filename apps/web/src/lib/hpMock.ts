import { HpField, groupFields } from './hpProject';

/**
 * HP制作情報のモックアップ(要望: 入力した情報+テイスト・色・フォント・デザイン(事例)を選ぶと、お客様に見せる用の見本ページができる。無料の範囲=AIは使わず画面内で組み立てる)。
 * - 事例サイト24件は外部サイトなので、そのまま写せない。見た目の傾向(型・明暗・色・フォント)を番号ごとに寄せた設定を持つ(HP_PRESETS)
 * - 選んだ設定は案件の answers に `mock.*` のキーで保存(項目一覧には出ない。サーバー側の変更は不要)
 * - 写真は案件の写真/ダミー(色のグラデーション)/自動(足りない分だけダミー)
 * - 表示用のフォントは端末に入っている日本語フォント(外部通信なし)。保存するHTMLには Google Fonts の読み込みも入れる
 */

export type MockLayout = 'hero' | 'split' | 'center' | 'grid' | 'band' | 'line';
export type MockTone = 'light' | 'warm' | 'dark';
export type MockFont = 'gothic' | 'mincho' | 'maru' | 'brush';
export type MockPhoto = 'auto' | 'own' | 'dummy';

export const MOCK_LAYOUTS: { value: MockLayout; label: string; note: string }[] = [
  { value: 'hero', label: '全面写真', note: '大きな写真に店名を重ねる' },
  { value: 'split', label: '左右分割', note: '左に文字、右に写真' },
  { value: 'center', label: '中央そろえ', note: 'すっきり中央に文字' },
  { value: 'grid', label: '写真・カード重視', note: 'カードを並べて見せる' },
  { value: 'band', label: '色帯・ポップ', note: '色の帯で区切る' },
  { value: 'line', label: '細線・上質', note: '英字見出しと細い線' },
];
export const MOCK_TONES: { value: MockTone; label: string; bg: string; text: string; sub: string; line: string }[] = [
  { value: 'light', label: '明るい', bg: '#ffffff', text: '#222222', sub: '#f5f5f2', line: '#e4e4df' },
  { value: 'warm', label: 'ナチュラル', bg: '#fbf6ea', text: '#3a2f25', sub: '#f3ead6', line: '#e2d6bb' },
  { value: 'dark', label: 'ダーク', bg: '#0f0f12', text: '#eeeeee', sub: '#1a1a1f', line: '#33333a' },
];
export const MOCK_FONTS: { value: MockFont; label: string; stack: string; google: string }[] = [
  { value: 'gothic', label: 'ゴシック(現代的)', stack: '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif', google: 'Noto+Sans+JP:wght@400;700' },
  { value: 'mincho', label: '明朝(上品)', stack: '"Hiragino Mincho ProN","Yu Mincho","MS PMincho",serif', google: 'Noto+Serif+JP:wght@400;700' },
  { value: 'maru', label: '丸ゴシック(やさしい)', stack: '"Hiragino Maru Gothic ProN","Yu Gothic","Meiryo",sans-serif', google: 'M+PLUS+Rounded+1c:wght@400;700' },
  { value: 'brush', label: '和風(力強い)', stack: '"Yuji Syuku","Hiragino Mincho ProN","Yu Mincho",serif', google: 'Yuji+Syuku' },
];
export const MOCK_COLORS = ['#c0392b', '#e8590c', '#d4a017', '#2f7d6d', '#1d4ed8', '#6d28d9', '#d6619a', '#8c6d46', '#111827'];

interface Preset {
  layout: MockLayout;
  tone: MockTone;
  color: string;
  font: MockFont;
}
/** 事例番号ごとの見た目の傾向(名前・業態からの目安。事例サイトそのものの複製ではない) */
export const HP_PRESETS: Record<number, Preset> = {
  1: { layout: 'hero', tone: 'dark', color: '#e8590c', font: 'gothic' },
  2: { layout: 'split', tone: 'light', color: '#8c6d46', font: 'gothic' },
  3: { layout: 'center', tone: 'light', color: '#1d4ed8', font: 'gothic' },
  4: { layout: 'line', tone: 'dark', color: '#d4a017', font: 'mincho' },
  5: { layout: 'split', tone: 'warm', color: '#e8590c', font: 'maru' },
  6: { layout: 'grid', tone: 'light', color: '#2f7d6d', font: 'gothic' },
  7: { layout: 'center', tone: 'warm', color: '#c0392b', font: 'mincho' },
  8: { layout: 'center', tone: 'dark', color: '#d4a017', font: 'mincho' },
  9: { layout: 'hero', tone: 'dark', color: '#c0392b', font: 'gothic' },
  10: { layout: 'band', tone: 'light', color: '#c0392b', font: 'gothic' },
  11: { layout: 'band', tone: 'warm', color: '#c0392b', font: 'brush' },
  12: { layout: 'hero', tone: 'dark', color: '#d4a017', font: 'mincho' },
  13: { layout: 'line', tone: 'dark', color: '#d6619a', font: 'mincho' },
  14: { layout: 'grid', tone: 'warm', color: '#e8590c', font: 'maru' },
  15: { layout: 'split', tone: 'warm', color: '#8c6d46', font: 'mincho' },
  16: { layout: 'hero', tone: 'light', color: '#1d4ed8', font: 'mincho' },
  17: { layout: 'center', tone: 'light', color: '#2f7d6d', font: 'gothic' },
  18: { layout: 'split', tone: 'light', color: '#1d4ed8', font: 'gothic' },
  19: { layout: 'hero', tone: 'dark', color: '#2f7d6d', font: 'gothic' },
  20: { layout: 'grid', tone: 'warm', color: '#2f7d6d', font: 'maru' },
  21: { layout: 'center', tone: 'light', color: '#d6619a', font: 'maru' },
  22: { layout: 'grid', tone: 'light', color: '#d6619a', font: 'maru' },
  23: { layout: 'line', tone: 'light', color: '#111827', font: 'gothic' },
  24: { layout: 'split', tone: 'dark', color: '#6d28d9', font: 'gothic' },
};
const DEFAULT_PRESET: Preset = { layout: 'hero', tone: 'light', color: '#2f7d6d', font: 'gothic' };

/** 案件に保存する設定(answers の `mock.*`) */
export interface MockSettings {
  layout: MockLayout;
  tone: MockTone;
  color: string;
  font: MockFont;
  photo: MockPhoto;
  kodawari: string;
  /** hp=ホームページ(複数のまとまりを並べる店の顔) / lp=ランディングページ(1つの行動=予約・問い合わせに絞った縦長の1ページ) */
  kind: MockKind;
  /** 載せるまとまり(順番は固定) */
  sections: string[];
  /** Googleマップに出す住所(空なら「住所」の項目) */
  mapAddress: string;
  /** 問い合わせ・他サイトのボタン。1行=「表示名|URL」(電話は tel:03... でもよい) */
  buttons: string;
  /** よくある質問。「Q：…」「A：…」の並び */
  faq: string;
  /** LP用: 悩み・流れ・特典・お客様の声(1行ずつ) */
  lpPains: string;
  lpSteps: string;
  lpOffer: string;
  lpVoices: string;
}
export type MockKind = 'hp' | 'lp';
export const MOCK_KEYS = {
  layout: 'mock.layout', tone: 'mock.tone', color: 'mock.color', font: 'mock.font', photo: 'mock.photo', kodawari: 'mock.kodawari',
  kind: 'mock.kind', sections: 'mock.sections', mapAddress: 'mock.mapAddress', buttons: 'mock.buttons', faq: 'mock.faq',
  lpPains: 'mock.lpPains', lpSteps: 'mock.lpSteps', lpOffer: 'mock.lpOffer', lpVoices: 'mock.lpVoices',
} as const;

/** 載せるまとまりはジャンルごとに別々に保存する */
export const sectionsKey = (kind: MockKind) => `${MOCK_KEYS.sections}.${kind}`;

/** 載せるまとまりの選択肢(要望: 店名・こだわり・メニュー・お店概要・Googleマップ・問い合わせ/他サイトボタン・よくある質問) */
export const MOCK_SECTIONS: Record<MockKind, { id: string; label: string }[]> = {
  hp: [
    { id: 'about', label: 'こだわり・お店について' },
    { id: 'menu', label: 'メニュー・料金' },
    { id: 'gallery', label: 'ギャラリー' },
    { id: 'info', label: 'お店概要' },
    { id: 'map', label: 'Googleマップ' },
    { id: 'faq', label: 'よくある質問' },
    { id: 'contact', label: '問い合わせ・他サイトのボタン' },
  ],
  lp: [
    { id: 'pains', label: 'こんなお悩みはありませんか' },
    { id: 'reasons', label: '選ばれる理由(こだわり)' },
    { id: 'menu', label: 'プラン・料金' },
    { id: 'voices', label: 'お客様の声' },
    { id: 'steps', label: 'ご利用の流れ' },
    { id: 'faq', label: 'よくある質問' },
    { id: 'info', label: 'お店概要' },
    { id: 'map', label: 'Googleマップ' },
    { id: 'contact', label: '最後のお申し込み(ボタン)' },
  ],
};
/** LPは「悩み → 解決 → 安心 → 行動」の順。お客様の声はまだ無いことが多いので初期はオフ */
export const DEFAULT_SECTIONS: Record<MockKind, string[]> = {
  hp: ['about', 'menu', 'gallery', 'info', 'map', 'faq', 'contact'],
  lp: ['pains', 'reasons', 'menu', 'steps', 'faq', 'info', 'contact'],
};

/** 「事例05｜店名」の番号(選んでいなければ undefined) */
export const exampleNoOf = (value: string): number | undefined => {
  const m = /^事例(\d+)｜/.exec(value.split('\n')[0] ?? '');
  return m ? Number(m[1]) : undefined;
};

export function readMockSettings(answers: Record<string, string>, exampleNo: number | undefined, memo: string): MockSettings {
  const base = (exampleNo && HP_PRESETS[exampleNo]) || DEFAULT_PRESET;
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const v = answers[key] as T | undefined;
    return v && allowed.includes(v) ? v : fallback;
  };
  const kind: MockKind = answers[MOCK_KEYS.kind] === 'lp' ? 'lp' : 'hp';
  return {
    layout: pick(MOCK_KEYS.layout, MOCK_LAYOUTS.map((l) => l.value), base.layout),
    tone: pick(MOCK_KEYS.tone, MOCK_TONES.map((t) => t.value), base.tone),
    color: /^#[0-9a-fA-F]{6}$/.test(answers[MOCK_KEYS.color] ?? '') ? answers[MOCK_KEYS.color] : base.color,
    font: pick(MOCK_KEYS.font, MOCK_FONTS.map((f) => f.value), base.font),
    photo: pick<MockPhoto>(MOCK_KEYS.photo, ['auto', 'own', 'dummy'], 'auto'),
    // こだわりは、まだ書いていなければ案件のメモ(こだわり・おすすめなど)をそのまま使う
    kodawari: answers[MOCK_KEYS.kodawari] ?? memo,
    kind,
    sections: answers[sectionsKey(kind)] != null ? answers[sectionsKey(kind)].split(',').filter(Boolean) : DEFAULT_SECTIONS[kind],
    mapAddress: answers[MOCK_KEYS.mapAddress] ?? '',
    buttons: answers[MOCK_KEYS.buttons] ?? '',
    faq: answers[MOCK_KEYS.faq] ?? '',
    lpPains: answers[MOCK_KEYS.lpPains] ?? '',
    lpSteps: answers[MOCK_KEYS.lpSteps] ?? '',
    lpOffer: answers[MOCK_KEYS.lpOffer] ?? '',
    lpVoices: answers[MOCK_KEYS.lpVoices] ?? '',
  };
}

// ---- 内容の取り出し ----
export interface MockContent {
  name: string;
  tagline: string;
  about: { title: string; text: string }[];
  menu: { name: string; price: string; desc: string }[];
  info: { label: string; value: string }[];
  kodawari: string[];
}
const SKIP = /事例番号|デザイン|店名|店舗名|屋号|会社名|サロン名|事務所名|院名|教室名|施設名|写真|画像|ロゴ/;
const TAGLINE = /キャッチ|コピー|ひとこと|一言|スローガン/;
const ABOUT = /コンセプト|紹介|想い|思い|こだわり|特徴|強み|あいさつ|挨拶|店主|代表|メッセージ|サービス内容/;
const INFO = /営業時間|定休|住所|所在地|アクセス|電話|TEL|予約|席数|駐車|支払|SNS|Instagram|LINE|URL|最寄|料金|価格|対応|エリア/i;

export function buildContent(shopName: string, fields: HpField[], answers: Record<string, string>, kodawari: string): MockContent {
  const val = (f: HpField) => (answers[f.key] ?? '').trim();
  const blocks = groupFields(fields);
  const used = new Set<string>();
  const menu: MockContent['menu'] = [];
  for (const b of blocks) {
    if (b.type !== 'menu') continue;
    const get = (re: RegExp) => b.parts.find((p) => re.test(p.sub));
    const n = get(/名称/);
    const p = get(/料金|条件/);
    const d = get(/説明/);
    b.parts.forEach((x) => used.add(x.field.key));
    const name = n ? val(n.field) : '';
    if (!name || name === '該当なし') continue;
    menu.push({ name, price: p && val(p.field) !== '該当なし' ? val(p.field) : '', desc: d && val(d.field) !== '該当なし' ? val(d.field) : '' });
  }
  let tagline = '';
  const about: MockContent['about'] = [];
  const info: MockContent['info'] = [];
  for (const f of fields) {
    if (used.has(f.key) || SKIP.test(f.label)) continue;
    const v = val(f);
    if (!v || v === '該当なし') continue;
    if (TAGLINE.test(f.label) && !tagline) tagline = v.split('\n')[0];
    else if (INFO.test(f.label) && v.length <= 120) info.push({ label: f.label, value: v });
    else if (ABOUT.test(f.label) || v.length > 60) about.push({ title: f.label, text: v });
    else info.push({ label: f.label, value: v });
  }
  return {
    name: shopName || 'お店の名前',
    tagline,
    about,
    menu,
    info,
    kodawari: kodawari.split('\n').map((l) => l.replace(/^[\s・\-●■◆]+/, '').trim()).filter(Boolean),
  };
}

// ---- 写真 ----
/** ダミーの写真(色のグラデーションに「PHOTO」)。外部に出さず data URI で作る */
export function dummyPhoto(color: string, i: number, label = true): string {
  const hue = [0, 40, -30, 20, -15, 55][i % 6];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".85"/><stop offset="1" stop-color="${color}" stop-opacity=".35"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/><rect width="1200" height="800" fill="hsl(${hue + 200} 30% 50%)" opacity=".18"/>${label ? '<text x="600" y="420" font-family="sans-serif" font-size="72" fill="#fff" fill-opacity=".75" text-anchor="middle" letter-spacing="14">PHOTO</text>' : ''}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 使う写真の並びを決める(自動=案件の写真→足りない分ダミー、案件の写真だけ=無ければダミーを1枚、ダミーだけ) */
export function pickPhotos(own: string[], mode: MockPhoto, color: string, want = 6): string[] {
  if (mode === 'dummy') return Array.from({ length: want }, (_, i) => dummyPhoto(color, i));
  if (mode === 'own') return own.length ? own : [dummyPhoto(color, 0)];
  return Array.from({ length: Math.max(want, own.length) }, (_, i) => own[i] ?? dummyPhoto(color, i)).slice(0, Math.max(want, own.length));
}

// ---- ボタン・よくある質問・地図 ----
export interface MockButton { label: string; url: string }
export function parseButtons(text: string): MockButton[] {
  return text.split('\n').map((l) => {
    const [label, ...rest] = l.split(/[|｜]/);
    const url = rest.join('|').trim();
    return { label: label.trim(), url };
  }).filter((b) => b.label && /^(https?:\/\/|tel:|mailto:)/.test(b.url));
}
export interface MockFaq { q: string; a: string }
/** 「Q：…」「A：…」(Aは次のQまで複数行OK)。答えが空のものは載せない */
export function parseFaq(text: string): MockFaq[] {
  const out: MockFaq[] = [];
  let cur: MockFaq | null = null;
  let inA = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const q = /^Q\s*[：:.．]\s*(.*)$/i.exec(line);
    const a = /^A\s*[：:.．]\s*(.*)$/i.exec(line);
    if (q) { cur = { q: q[1], a: '' }; out.push(cur); inA = false; }
    else if (a && cur) { cur.a = a[1]; inA = true; }
    else if (cur && inA && line) cur.a += `\n${line}`;
  }
  return out.filter((f) => f.q.trim() && f.a.trim());
}
export const faqToText = (list: MockFaq[]) => list.map((f) => `Q：${f.q}\nA：${f.a}`).join('\n\n');

/** 入力済みの項目からよくある質問の下書きを作る(書いていないことは作らない。足りないものは答えを空にして出す) */
export function buildFaqDraft(c: MockContent): MockFaq[] {
  const find = (re: RegExp) => c.info.find((i) => re.test(i.label));
  const defs: [string, RegExp][] = [
    ['営業時間を教えてください。', /営業時間|受付時間/],
    ['定休日はいつですか？', /定休|休業/],
    ['お店の場所・アクセスを教えてください。', /住所|所在地|アクセス|最寄/],
    ['駐車場はありますか？', /駐車/],
    ['予約は必要ですか？', /予約/],
    ['支払い方法は何がありますか？', /支払|決済|カード/],
    ['席数・何名まで入れますか？', /席数|人数|定員/],
    ['連絡先を教えてください。', /電話|TEL/i],
  ];
  const out: MockFaq[] = [];
  for (const [q, re] of defs) {
    const hit = find(re);
    if (hit) out.push({ q, a: hit.value });
  }
  if (c.menu.length) {
    out.push({ q: '料金の目安を教えてください。', a: c.menu.slice(0, 4).map((m) => `${m.name}${m.price ? `：${m.price}` : ''}`).join('\n') });
  }
  // 書いていない項目は答えを空で出す(お客様に聞く・書き足す用。空のままなら見本には載らない)
  const asked = ['お子様連れでも大丈夫ですか？', 'キャンセル・変更はできますか？', '初めてでも大丈夫ですか？'];
  for (const q of asked) out.push({ q, a: '' });
  return out;
}

export function addressOf(c: MockContent, override: string): string {
  if (override.trim()) return override.trim();
  return c.info.find((i) => /住所|所在地/.test(i.label))?.value.split('\n')[0] ?? '';
}
export const mapUrl = (address: string) => `https://www.google.com/maps?q=${encodeURIComponent(address)}&output=embed&hl=ja`;

// ---- HTML ----
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const br = (s: string) => esc(s).replace(/\n/g, '<br>');
const urlOf = (v: string) => (/^https?:\/\/\S+$/.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : br(v));
const lines = (t: string) => t.split('\n').map((l) => l.replace(/^[\s・\-●■◆]+/, '').trim()).filter(Boolean);

export function buildMockHtml(opts: { settings: MockSettings; content: MockContent; photos: string[]; forDownload?: boolean }): string {
  const { settings: s, content: c, photos, forDownload } = opts;
  const isLp = s.kind === 'lp';
  const tone = MOCK_TONES.find((t) => t.value === s.tone)!;
  const font = MOCK_FONTS.find((f) => f.value === s.font)!;
  const accent = s.color;
  // 背景に使う1枚目がダミーのときは「PHOTO」の文字を入れない(店名と重なるため)
  const heroImg = photos[0].startsWith('data:image/svg+xml') ? dummyPhoto(accent, 0, false) : photos[0];
  const gallery = photos.slice(1, 7);
  const lead = c.tagline || c.about[0]?.text.split('\n')[0] || '';
  const on = (id: string) => s.sections.includes(id);
  const buttons = parseButtons(s.buttons);
  const tel = c.info.find((i) => /電話|TEL/i.test(i.label))?.value.match(/[0-9０-９][0-9０-９\-－ー]{8,}/)?.[0];
  if (tel && !buttons.some((b) => b.url.startsWith('tel:'))) buttons.push({ label: '電話で問い合わせ', url: `tel:${tel.normalize('NFKC').replace(/[^0-9]/g, '')}` });
  const mainBtn = buttons[0];
  const ctaLabel = mainBtn?.label ?? (isLp ? 'いますぐ予約・お問い合わせ' : 'お問い合わせ・ご予約');
  const ctaHref = mainBtn?.url ?? '#contact';
  const ext = (u: string) => (u.startsWith('http') ? ' target="_blank" rel="noopener"' : '');
  const h = (en: string, ja: string) => `<h2><span class="en">${en}</span>${ja}</h2>`;
  const sections: string[] = [];

  const about = () =>
    c.about.length || c.kodawari.length
      ? `<section id="about">${h('ABOUT', 'こだわり・お店について')}${c.about.slice(0, 3).map((a) => `<div class="blk"><h3>${esc(a.title)}</h3><p>${br(a.text)}</p></div>`).join('')}${
          c.kodawari.length ? `<div class="blk"><h3>こだわり</h3><ul class="pts">${c.kodawari.slice(0, 8).map((k) => `<li>${esc(k)}</li>`).join('')}</ul></div>` : ''
        }</section>`
      : '';
  const menu = (en: string, ja: string) =>
    c.menu.length
      ? `<section id="menu">${h(en, ja)}<div class="menu">${c.menu.slice(0, 12).map((m) => `<div class="item"><div class="top"><b>${esc(m.name)}</b>${m.price ? `<span class="price">${esc(m.price)}</span>` : ''}</div>${m.desc ? `<p>${br(m.desc)}</p>` : ''}</div>`).join('')}</div></section>`
      : '';
  const info = () => (c.info.length ? `<section id="info">${h('INFO', 'お店概要')}<table>${c.info.map((i) => `<tr><th>${esc(i.label)}</th><td>${urlOf(i.value)}</td></tr>`).join('')}</table></section>` : '');
  const map = () => {
    const addr = addressOf(c, s.mapAddress);
    return addr ? `<section id="map">${h('ACCESS', 'アクセス')}<p style="margin:0 0 12px">${esc(addr)}</p><iframe class="map" title="地図" loading="lazy" src="${esc(mapUrl(addr))}"></iframe></section>` : '';
  };
  const faqList = parseFaq(s.faq);
  const faq = () => (faqList.length ? `<section id="faq">${h('FAQ', 'よくある質問')}${faqList.map((f) => `<details class="qa"><summary>${esc(f.q)}</summary><p>${br(f.a)}</p></details>`).join('')}</section>` : '');
  const contact = (en: string, ja: string) =>
    buttons.length || isLp
      ? `<section id="contact" class="cta-sec">${h(en, ja)}${isLp && s.lpOffer.trim() ? `<p class="offer">${br(s.lpOffer.trim())}</p>` : ''}<div class="btns">${buttons.map((b, i) => `<a class="btn${i ? ' sub' : ''}" href="${esc(b.url)}"${ext(b.url)}>${esc(b.label)}</a>`).join('') || `<span class="btn">ご予約・お問い合わせ（ボタンを追加してください）</span>`}</div></section>`
      : '';

  if (!isLp) {
    if (on('about')) sections.push(about());
    if (on('menu')) sections.push(menu('MENU', 'メニュー・料金'));
    if (on('gallery') && gallery.length) sections.push(`<section id="gallery">${h('GALLERY', 'ギャラリー')}<div class="gal">${gallery.map((p) => `<img src="${esc(p)}" alt="">`).join('')}</div></section>`);
    if (on('info')) sections.push(info());
    if (on('map')) sections.push(map());
    if (on('faq')) sections.push(faq());
    if (on('contact')) sections.push(contact('CONTACT', 'お問い合わせ・ご予約'));
  } else {
    const pains = lines(s.lpPains);
    if (on('pains') && pains.length) sections.push(`<section id="pains" class="pains">${h('PROBLEM', 'こんなお悩みはありませんか？')}<ul class="chk">${pains.slice(0, 6).map((p) => `<li>${esc(p)}</li>`).join('')}</ul><p class="lead2">そのお悩み、${esc(c.name)}にお任せください。</p></section>`);
    if (on('reasons') && c.kodawari.length) sections.push(`<section id="reasons">${h('REASON', `${esc(c.name)}が選ばれる理由`)}<div class="reasons">${c.kodawari.slice(0, 3).map((k, i) => `<div class="rs"><span class="no">POINT ${i + 1}</span><p>${esc(k)}</p></div>`).join('')}</div>${c.about[0] ? `<p style="margin-top:18px">${br(c.about[0].text)}</p>` : ''}</section>`);
    if (on('menu')) sections.push(menu('PLAN', 'プラン・料金'));
    const voices = lines(s.lpVoices);
    if (on('voices') && voices.length) sections.push(`<section id="voices">${h('VOICE', 'お客様の声')}<div class="voices">${voices.slice(0, 4).map((v) => `<blockquote>${esc(v)}</blockquote>`).join('')}</div></section>`);
    const steps = lines(s.lpSteps);
    if (on('steps') && steps.length) sections.push(`<section id="steps">${h('FLOW', 'ご利用の流れ')}<ol class="steps">${steps.slice(0, 6).map((t) => `<li>${esc(t)}</li>`).join('')}</ol></section>`);
    if (on('faq')) sections.push(faq());
    if (on('info')) sections.push(info());
    if (on('map')) sections.push(map());
    if (on('contact')) sections.push(contact('ENTRY', 'いますぐお申し込み'));
  }

  const heroInner = `<div class="hero-txt"><p class="sub">${isLp ? '＼ まずはお気軽に ／' : esc(c.tagline ? '' : 'WELCOME')}</p><h1>${isLp && lead ? esc(lead) : esc(c.name)}</h1>${isLp ? `<p class="lead">${esc(c.name)}</p>` : lead ? `<p class="lead">${esc(lead)}</p>` : ''}<a class="btn" href="${esc(ctaHref)}"${ext(ctaHref)}>${esc(ctaLabel)}</a></div>`;
  const hero =
    s.layout === 'split'
      ? `<header class="hero split"><div class="col">${heroInner}</div><div class="ph" style="background-image:url('${esc(heroImg)}')"></div></header>`
      : s.layout === 'center' || s.layout === 'line'
        ? `<header class="hero ${s.layout}">${heroInner}<div class="strip" style="background-image:url('${esc(heroImg)}')"></div></header>`
        : `<header class="hero ${s.layout === 'hero' || s.layout === 'grid' ? 'full' : s.layout}" style="background-image:linear-gradient(rgba(0,0,0,.38),rgba(0,0,0,.5)),url('${esc(heroImg)}')">${heroInner}</header>`;

  const fontLink = forDownload ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${font.google}&display=swap">` : '';
  const css = `
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:${tone.bg};color:${tone.text};font-family:${font.stack};line-height:1.8;font-size:15px;${isLp ? 'padding-bottom:64px' : ''}}
a{color:${accent}}img{max-width:100%;display:block}
nav{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:14px;padding:10px 18px;background:${tone.bg};border-bottom:1px solid ${tone.line};font-size:13px}
nav b{flex:1;font-size:15px;letter-spacing:.06em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}nav a{color:${tone.text};text-decoration:none;opacity:.8}nav a.navcta{background:${accent};color:#fff;opacity:1;padding:5px 14px;border-radius:999px}
.hero{padding:0}.hero h1{margin:.2em 0;font-size:clamp(${isLp ? '24px,5vw,40px' : '28px,6vw,48px'});letter-spacing:.08em;line-height:1.3}.hero .lead{margin:.6em 0 1.4em;font-size:15px;opacity:.9}.hero .sub{margin:0;font-size:12px;letter-spacing:.3em;opacity:.8}
.btn{display:inline-block;background:${accent};color:#fff;text-decoration:none;padding:11px 26px;border-radius:${s.layout === 'band' ? '999px' : s.layout === 'line' ? '0' : '6px'};font-size:14px;letter-spacing:.08em}
.btn.sub{background:transparent;color:${accent};border:1px solid ${accent}}
.hero.full,.hero.band{background-size:cover;background-position:center;color:#fff;min-height:420px;display:flex;align-items:center;justify-content:center;text-align:center;padding:60px 20px}
.hero.band{background-image:none!important;background:${accent};min-height:300px}.hero.band .btn{background:#fff;color:${accent}}
.hero.split{display:grid;grid-template-columns:1fr 1fr;min-height:420px}.hero.split .col{display:flex;align-items:center;padding:40px 8%}.hero.split .ph{background-size:cover;background-position:center}
.hero.center,.hero.line{text-align:center;padding:56px 20px 0}.hero.center .strip,.hero.line .strip{height:260px;margin:40px -20px 0;background-size:cover;background-position:center}
.hero.line h1{font-weight:400;letter-spacing:.3em}.hero.line .hero-txt{border:1px solid ${accent};padding:36px 20px;max-width:560px;margin:0 auto}
section{max-width:880px;margin:0 auto;padding:56px 20px}
h2{margin:0 0 28px;font-size:22px;text-align:${s.layout === 'line' || s.layout === 'center' || isLp ? 'center' : 'left'};letter-spacing:.1em;${s.layout === 'band' ? `background:${accent};color:#fff;padding:8px 16px;display:inline-block;border-radius:6px` : ''}}
h2 .en{display:block;font-size:11px;letter-spacing:.35em;color:${accent};${s.layout === 'band' ? 'color:#fff;opacity:.85' : ''}}
h3{margin:0 0 6px;font-size:15px;color:${accent}}.blk{margin-bottom:22px}.blk p{margin:0}
.pts{margin:0;padding-left:1.2em}.pts li{margin:.3em 0}
.menu{display:grid;grid-template-columns:${s.layout === 'grid' || isLp ? 'repeat(auto-fill,minmax(240px,1fr))' : '1fr'};gap:${s.layout === 'grid' || isLp ? '14px' : '0'}}
.item{padding:14px ${s.layout === 'grid' || isLp ? '16px' : '0'};${s.layout === 'grid' || isLp ? `background:${tone.sub};border-radius:10px` : `border-bottom:1px solid ${tone.line}`}}
.item .top{display:flex;justify-content:space-between;gap:12px;align-items:baseline}.item .price{color:${accent};font-weight:700;white-space:nowrap}.item p{margin:.3em 0 0;font-size:13px;opacity:.8}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(${s.layout === 'grid' ? '260px' : '200px'},1fr));gap:8px}.gal img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:${s.layout === 'line' ? '0' : '8px'}}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:12px 10px;border-bottom:1px solid ${tone.line};text-align:left;vertical-align:top}th{width:30%;white-space:nowrap;font-weight:700;color:${accent}}
.map{width:100%;height:320px;border:0;border-radius:8px;background:${tone.sub}}
.qa{border-bottom:1px solid ${tone.line};padding:12px 4px}.qa summary{cursor:pointer;font-weight:700;list-style:none}.qa summary::before{content:'Q';display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border-radius:50%;background:${accent};color:#fff;font-size:12px;margin-right:10px}.qa p{margin:.6em 0 0 34px;font-size:14px}
.cta-sec{text-align:center}.btns{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}.offer{display:inline-block;margin:0 0 20px;padding:10px 20px;border:2px dashed ${accent};border-radius:10px;font-weight:700;color:${accent}}
.pains{background:${tone.sub};max-width:none}.pains>*{max-width:640px;margin-left:auto;margin-right:auto}.chk{list-style:none;padding:0;margin:0 auto}.chk li{padding:10px 0 10px 34px;position:relative;border-bottom:1px dashed ${tone.line}}.chk li::before{content:'✔';position:absolute;left:6px;color:${accent};font-weight:700}.lead2{text-align:center;font-weight:700;margin-top:22px;color:${accent}}
.reasons{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.rs{background:${tone.sub};border-radius:12px;padding:18px}.rs .no{display:block;font-size:11px;letter-spacing:.2em;color:${accent};font-weight:700}.rs p{margin:.4em 0 0;font-weight:700}
.voices{display:grid;gap:12px}blockquote{margin:0;padding:16px 18px;background:${tone.sub};border-left:4px solid ${accent};border-radius:6px}
.steps{list-style:none;counter-reset:s;padding:0;margin:0}.steps li{counter-increment:s;position:relative;padding:14px 0 14px 54px;border-bottom:1px solid ${tone.line}}.steps li::before{content:counter(s);position:absolute;left:6px;top:12px;width:32px;height:32px;line-height:32px;text-align:center;border-radius:50%;background:${accent};color:#fff;font-weight:700}
footer{text-align:center;padding:30px 20px 40px;background:${tone.sub};font-size:12px;opacity:.9}
.fixcta{position:fixed;left:0;right:0;bottom:0;z-index:9;padding:8px 12px;background:${tone.bg};border-top:1px solid ${tone.line};text-align:center}.fixcta .btn{display:block;max-width:420px;margin:0 auto}
.note{position:fixed;right:8px;bottom:${isLp ? '72px' : '8px'};background:rgba(0,0,0,.65);color:#fff;font-size:10px;padding:3px 8px;border-radius:4px;letter-spacing:.05em;font-family:sans-serif}
@media(max-width:640px){.hero.split{grid-template-columns:1fr}.hero.split .ph{height:220px;order:-1}.hero.split .col{padding:28px 20px}nav a:not(.navcta){display:none}th{width:36%}section{padding:40px 16px}}`;
  const nav = isLp
    ? `<nav><b>${esc(c.name)}</b><a class="navcta" href="${esc(ctaHref)}"${ext(ctaHref)}>${esc(ctaLabel)}</a></nav>`
    : `<nav><b>${esc(c.name)}</b>${on('about') ? '<a href="#about">お店</a>' : ''}${on('menu') && c.menu.length ? '<a href="#menu">メニュー</a>' : ''}${on('info') ? '<a href="#info">お店概要</a>' : ''}${on('faq') && faqList.length ? '<a href="#faq">FAQ</a>' : ''}${on('contact') && buttons.length ? '<a class="navcta" href="#contact">ご予約・お問い合わせ</a>' : ''}</nav>`;
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.name)}</title>${fontLink}<style>${css}</style></head><body>
${nav}
${hero}
${sections.filter(Boolean).join('\n')}
<footer>© ${esc(c.name)}</footer>
${isLp ? `<div class="fixcta"><a class="btn" href="${esc(ctaHref)}"${ext(ctaHref)}>${esc(ctaLabel)}</a></div>` : ''}
<div class="note">${isLp ? 'LP' : 'ホームページ'}デザイン見本(仮)</div>
</body></html>`;
}
