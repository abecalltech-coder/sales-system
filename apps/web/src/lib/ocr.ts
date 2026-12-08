import type { Worker } from 'tesseract.js';

/**
 * 明細読み取り(要望: 電気明細の写真を完全無料でテキスト化)。
 * 文字認識はブラウザ内(Tesseract.js / WebAssembly)で行い、写真も文字も外部へ送らない。
 * エンジンと日本語データは自サーバーの /ocr/ から配る(初回のみ約10MBを読み込み、以降は端末に保存)。
 */
let workerPromise: Promise<Worker> | null = null;
let progressHandler: ((p: number, status: string) => void) | null = null;

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      const worker = await createWorker('jpn', OEM.LSTM_ONLY, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr',
        gzip: true,
        // blob: のワーカーはCSPで禁止されているため、自サーバーのファイルを直接使う
        workerBlobURL: false,
        logger: (m: { status: string; progress: number }) => progressHandler?.(m.progress, m.status),
      });
      // 明細は表組みが多いので、ブロック単位で自動判定させる
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

/** 画像の読み込み(長辺 2400px 前後にそろえる。小さい画面写真は拡大、大きい写真は縮小) */
async function loadGray(file: File): Promise<{ w: number; h: number; gray: Uint8ClampedArray }> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('写真を読み込めませんでした'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('この写真の形式は読み込めませんでした(JPEG/PNGをお試しください)'));
    el.src = url;
  });
  const scale = Math.min(2.5, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('写真を処理できませんでした');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) gray[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  return { w, h, gray };
}

function toCanvas(w: number, h: number, gray: Uint8ClampedArray): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const data = ctx.createImageData(w, h);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
    data.data[i] = data.data[i + 1] = data.data[i + 2] = gray[j];
    data.data[i + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/**
 * 写真を読み取りやすく整える(要望: 精度向上)。2種類を作る:
 * - norm: 影・色付きの背景を均した白黒(写真・文章向け)
 * - clean: さらに2値化し、表の罫線を消したもの(表・画面の写真向け。罫線が文字と誤認されるのを防ぐ)
 */
async function prepare(file: File): Promise<{ norm: HTMLCanvasElement; clean: HTMLCanvasElement; plain: HTMLCanvasElement }> {
  const { w, h, gray } = await loadGray(file);
  // 背景の明るさ(大きな窓の平均。積分画像で高速に)を求めて割り算で均す
  const k = (Math.floor(Math.max(w, h) / 12) | 1) >> 1; // 窓の半径
  const W = w + 1;
  const integral = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const norm = new Uint8ClampedArray(w * h);
  const hist = new Array<number>(256).fill(0);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - k);
    const y1 = Math.min(h, y + k + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - k);
      const x1 = Math.min(w, x + k + 1);
      const sum = integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0];
      const bg = Math.max(1, sum / ((x1 - x0) * (y1 - y0)));
      const v = Math.min(255, (gray[y * w + x] / bg) * 235);
      norm[y * w + x] = v;
      hist[v | 0]++;
    }
  }
  // 大津の方法で白黒の境目を決める
  const total = w * h;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const between = wB * wF * (sumB / wB - (sumAll - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  const ink = new Uint8Array(total); // 1=文字(黒)
  for (let i = 0; i < total; i++) ink[i] = norm[i] <= thr ? 1 : 0;
  // 長い横線・縦線(表の罫線)を消す
  const mask = new Uint8Array(total);
  const minH = Math.max(25, Math.floor(w / 25));
  const minV = Math.max(25, Math.floor(h / 25));
  for (let y = 0; y < h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const on = x < w && ink[y * w + x] === 1;
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        if (x - start >= minH) for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) mask.fill(1, yy * w + start, yy * w + x);
        start = -1;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && ink[y * w + x] === 1;
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (y - start >= minV) for (let yy = start; yy < y; yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) mask[yy * w + xx] = 1;
        start = -1;
      }
    }
  }
  const clean = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i++) clean[i] = ink[i] && !mask[i] ? 0 : 255;
  return { norm: toCanvas(w, h, norm), clean: toCanvas(w, h, clean), plain: toCanvas(w, h, gray) };
}

/** 認識結果の整形: 日本語の文字間に入る余計な空白を詰め、全角英数字を半角にする */
export function normalizeOcrText(raw: string): string {
  const cjk = '\\u3000-\\u30ff\\u3400-\\u9fff\\uff01-\\uff60';
  return raw
    // 読み間違いが多い所を直す: 「量」が似た字に、年(2926→2026)・月(16月→10月)の0が別の数字に
    .replace(/(電力|使用)[暑旦塁墨呈最]/g, '$1量')
    .replace(/(?<![\d])2[0-9]([23]\d)\s*年/g, '20$1年')
    .replace(/(?<![\d])1[6-9](?=\s*月)/g, '10')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(new RegExp(`([${cjk}]) +(?=[${cjk}])`, 'g'), '$1')
    .replace(new RegExp(`([${cjk}]) +(?=[0-9])`, 'g'), '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type OcrLine = { text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; words?: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }[] };

/** 名前の行の候補か(ご使用者・ご契約者などの見出しの行、または「○○ 様」の行) */
function isNameRow(text: string): boolean {
  if (/担当|送付先|番号|住所|電話/.test(text)) return false;
  if (/ご?使用者|契約者|契約名義|名義人|お客(?:さま|様)名|[用者]員/.test(text)) return true;
  // 文字の間に空白が入って読まれることがあるので、空白を除いて見る
  return /[一-龥ぁ-んァ-ヶ]{3,}[様殿]$/.test(text.replace(/\s+/g, ''));
}

/**
 * 名前の読み直し(要望: 斜めに撮った写真でも名前を読めるように)。
 * 名前の行を見つけて、見出しの右の名前の部分だけを切り出し、文字の高さをそろえて1行として読み直す。
 * 画面全体を読むより、1行だけのほうが崩れにくい。結果は「@@名義:」で始まる行として返す。
 */
async function rereadName(worker: Worker, sources: { canvas: HTMLCanvasElement; lines: OcrLine[] }[], psm: unknown, plain: HTMLCanvasElement): Promise<string | null> {
  const NAME = /^[一-龥々ぁ-んァ-ヶー]{1,6}[\s\u3000]?[一-龥々ぁ-んァ-ヶー]{1,6}$/;
  // 行の位置はどの読み方でも同じ座標。切り出しは加工していない白黒から行う(2値化したものからだと字が崩れる)
  for (const { lines } of sources) {
    const canvas = plain;
    for (const line of lines.filter((l) => isNameRow(l.text)).slice(0, 3)) {
      const { x0, y0, x1, y1 } = line.bbox;
      const height = y1 - y0;
      const words = (line.words ?? []).filter((w) => w.text.trim() && !/^[|｜]$/.test(w.text.trim())).sort((p, q) => p.bbox.x0 - q.bbox.x0);
      // 名前の始まり: 見出しとの間でいちばん広い隙間のあと。隙間が見つからなければ、見出しらしい単語の右
      let left = x0;
      let gapAt = -1;
      let widest = height * 0.8;
      for (let i = 0; i < Math.min(words.length - 1, 4); i++) {
        const gap = words[i + 1].bbox.x0 - words[i].bbox.x1;
        if (gap > widest) {
          widest = gap;
          gapAt = i;
        }
      }
      if (gapAt >= 0) left = words[gapAt + 1].bbox.x0;
      else for (const w of words.slice(0, 3)) if (/[使用者員契約名義]/.test(w.text)) left = Math.max(left, w.bbox.x1);
      const pad = Math.round(height * 0.25);
      const cx = Math.max(0, left - pad);
      const cy = Math.max(0, y0 - pad);
      const cw = Math.min(canvas.width, x1 + pad) - cx;
      const ch = Math.min(canvas.height, y1 + pad) - cy;
      if (cw < 20 || ch < 10) continue;
      // 大きさ・白黒を変えて何回か読み、いちばん多くの読みと一致するものを使う(1回では崩れる字があるため)
      const base = Math.max(1, Math.min(3, 85 / ch));
      const reads: string[] = [];
      for (const [mul, bw] of [[0.55, false], [0.7, false], [0.85, false], [1, false], [0.7, true]] as const) {
        const sc = Math.max(0.4, base * mul);
        const crop = document.createElement('canvas');
        crop.width = Math.round(cw * sc);
        crop.height = Math.round(ch * sc);
        const ctx = crop.getContext('2d', { willReadFrequently: true });
        if (!ctx) continue;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, cx, cy, cw, ch, 0, 0, crop.width, crop.height);
        if (bw) {
          const img = ctx.getImageData(0, 0, crop.width, crop.height);
          let mean = 0;
          for (let i = 0; i < img.data.length; i += 4) mean += img.data[i];
          mean /= img.data.length / 4;
          for (let i = 0; i < img.data.length; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = img.data[i] < mean * 0.8 ? 0 : 255;
          ctx.putImageData(img, 0, 0);
        }
        await worker.setParameters({ tessedit_pageseg_mode: psm as never });
        const t = (await worker.recognize(crop)).data.text.replace(/[|｜]/g, ' ').replace(/\s*[様殿]\s*$/, '').replace(/^[^一-龥ぁ-んァ-ヶ]+/, '').trim().replace(/\s+/g, ' ');
        if (NAME.test(t)) reads.push(t);
      }
      if (!reads.length) continue;
      // 同じ読みが多いものを優先し、同数なら他の読みと共通の字が多く、長すぎないものを使う
      const same = (a: string) => reads.filter((b) => b === a).length;
      const overlap = (a: string) => reads.reduce((sum, b) => sum + [...a].filter((ch2) => b.includes(ch2)).length, 0) - a.length;
      return reads.slice().sort((a, b) => same(b) - same(a) || overlap(b) - overlap(a))[0];
    }
  }
  return null;
}

/** 2〜3回に分けて読む(要望: 精度向上)。結果は改ページ文字(\f)でつなぎ、項目の拾い出しで1回ごとに見て合わせる */
export async function recognizeBill(file: File, onProgress: (p: number, status: string) => void): Promise<string> {
  progressHandler = onProgress;
  try {
    onProgress(0, '写真を整えています');
    const { norm, clean, plain } = await prepare(file);
    const worker = await getWorker();
    const { PSM } = await import('tesseract.js');
    const texts: string[] = [];
    const sources: { canvas: HTMLCanvasElement; lines: OcrLine[] }[] = [];
    const read = async (canvas: HTMLCanvasElement, psm: (typeof PSM)[keyof typeof PSM]) => {
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      const { data } = await worker.recognize(canvas);
      texts.push(normalizeOcrText(data.text));
      sources.push({ canvas, lines: ((data as unknown as { lines?: OcrLine[] }).lines ?? []) as OcrLine[] });
    };
    // 1回目: 影を均した写真。段落ごとに自動判定(写真・文章向け)
    await read(norm, PSM.AUTO);
    // 2回目: 罫線を消した白黒。1つのまとまりとして行ごとに読む(表・画面の写真向け)
    await read(clean, PSM.SINGLE_BLOCK);
    // 拾えた項目が少ないときは、加工しない白黒でも読む(大きな太字の金額などは加工しないほうが読める)
    // 読み方を変えて、必要な項目(料金・契約容量・使用量・住所・明細月・名義・お客さま番号)が揃うまで追加で読む(要望: 今後の明細も全部反映)。
    // 揃えば打ち切るので、読みやすい写真は待ち時間が増えない
    const KEYS = ['請求金額', '契約容量・電力', '使用量', '住所', '明細月', 'ご契約名義', 'お客さま番号'];
    const missing = () => {
      const got = new Set(extractBillFields(texts.join('\n\f\n')).map((f) => f.label));
      return KEYS.filter((k) => !got.has(k));
    };
    const extra: [HTMLCanvasElement, (typeof PSM)[keyof typeof PSM]][] = [
      [plain, PSM.SINGLE_BLOCK],
      [norm, PSM.SPARSE_TEXT], // 枠や欄が点在する払込票・請求書向け(文字を拾えるだけ拾う)
      [plain, PSM.SPARSE_TEXT],
      [clean, PSM.AUTO],
    ];
    for (const [canvas, mode] of extra) {
      const n = extractBillFields(texts.join('\n\f\n')).length;
      const miss = missing().length;
      // 全部揃った、またはほぼ揃った(拾えた項目が9以上で不足1つ)なら打ち切る(待ち時間を増やさない)
      if (n >= 7 && (miss === 0 || (n >= 9 && miss <= 1))) break;
      onProgress(0, '読み取りを重ねています');
      await read(canvas, mode);
    }
    // 名前は行だけ切り出して読み直す(斜めの写真・小さい字で崩れやすいため)
    const fields = extractBillFields(texts.join('\n\f\n'));
    const name = fields.find((f) => f.label === 'ご契約名義')?.value;
    if (!name || !/^[一-龥々ぁ-んァ-ヶー]{1,6}[\s\u3000]?[一-龥々ぁ-んァ-ヶー]{1,6}$/.test(name)) {
      const v = await rereadName(worker, sources, PSM.SINGLE_LINE, plain);
      if (v) texts.push(`@@名義:${v}`);
    }
    return texts.join('\n\f\n');
  } finally {
    progressHandler = null;
  }
}

export interface BillField {
  label: string;
  value: string;
}

/**
 * 電気明細でよく使う項目を、読み取ったテキストから拾う(見つかったものだけ)。
 * 明細の書式は電力会社ごとに違うため、あくまで候補。必ず元のテキストと見比べて使う。
 */
export function extractBillFields(text: string): BillField[] {
  const all = text.split('\f').map((p) => p.trim()).filter(Boolean);
  // 名前の読み直しの結果(@@名義:)は他の読み取りより優先する
  const override = all.find((p) => p.startsWith('@@名義:'))?.slice(5).trim();
  const parts = all.filter((p) => !p.startsWith('@@名義:'));
  const withName = (fields: BillField[]) => (override ? [...fields.filter((f) => f.label !== 'ご契約名義'), { label: 'ご契約名義', value: override }] : fields);
  if (parts.length <= 1) return withName(extractFromOne(parts[0] ?? ''));
  // 読み方の違う結果ごとに拾い、多く拾えたものを優先して、足りない項目を他から補う。番号は桁数が合うものを優先
  const results = parts.map((p) => extractFromOne(p)).sort((a, b) => b.length - a.length);
  // 項目ごとに「もっともらしさ」の点が高いほうを使う(番号は桁数、住所は番地の形、名前は変な記号が無いこと)
  const score = (label: string, v: string) => {
    if (label === '供給地点特定番号') return v.length === 22 ? 2 : 0;
    if (label === '住所') return (/問い合わせ|ー{2}|[|｜]/.test(v) ? -3 : 0) + (/\d+-\d+|\d+丁目|\d+番/.test(v) ? 2 : 0) + (/[ぁ-んァ-ヶ]{3,}.?\./.test(v) || /\.\s?\S?$/.test(v) ? -1 : 0);
    if (label === 'ご契約名義') return /[|｜\d]/.test(v) ? 0 : 1;
    return 1;
  };
  const merged = new Map<string, string>();
  const VOTE = ['使用量', '請求金額', '契約容量・電力', 'お客さま番号', '明細月'];
  const votes = (label: string) => {
    const c = new Map<string, number>();
    for (const fields of results) for (const f of fields) if (f.label === label) c.set(f.value, (c.get(f.value) ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1])[0];
  };
  for (const fields of results) {
    for (const f of fields) {
      const cur = merged.get(f.label);
      if (cur === undefined || score(f.label, f.value) > score(f.label, cur)) merged.set(f.label, f.value);
    }
  }
  for (const label of VOTE) {
    const top = votes(label);
    // 2回以上同じ値が読めたものだけ、多数決を優先する
    if (top && top[1] >= 2) merged.set(label, top[0]);
  }
  return withName([...merged].map(([label, value]) => ({ label, value })));
}

function extractFromOne(text: string): BillField[] {
  const flat = text.replace(/\n/g, ' ');
  const out: BillField[] = [];
  const add = (label: string, re: RegExp, fmt: (m: RegExpMatchArray) => string = (m) => m[1]) => {
    const m = flat.match(re);
    if (m) out.push({ label, value: fmt(m).trim() });
  };
  // 供給地点特定番号(22桁。区切りの空白・ハイフンが入ることがある)
  {
    // 供給地点特定番号は必ず0から始まる(他の番号を巻き込んだものは使わない)
    const m = flat.match(/供給地点特定番号[^0-9]{0,10}((?:\d[\s-]?){21}\d)/);
    const d = m?.[1].replace(/[\s-]/g, '');
    if (d && d.startsWith('0')) out.push({ label: '供給地点特定番号', value: d });
  }
  // ラベルが無い・読み崩れたときは、22桁の数字(0始まり)をそのまま拾う
  if (!out.some((f) => f.label === '供給地点特定番号')) {
    // 空白で区切った塊を、1つ・または数字だけの連続する塊をつなげて22桁(0始まり)になるものを探す
    const toks = flat.split(/\s+/).map((t) => t.replace(/-/g, ''));
    outer: for (let i = 0; i < toks.length; i++) {
      let d = '';
      for (let j = i; j < Math.min(toks.length, i + 6); j++) {
        if (!/^\d+$/.test(toks[j])) break;
        d += toks[j];
        if (d.length === 22 && d.startsWith('0')) {
          out.push({ label: '供給地点特定番号', value: d });
          break outer;
        }
        if (d.length > 22) break;
      }
    }
  }
  add('お客さま番号', /お客(?:さま|様)(?:番号|No\.?)[^0-9A-Za-z]{0,20}([0-9A-Za-z][0-9A-Za-z\s-]{4,24}[0-9A-Za-z])/, (m) => m[1].replace(/\s/g, ''));
  // 電力会社によっては「契約番号」がお客さま番号にあたる
  if (!out.some((f) => f.label === 'お客さま番号')) {
    add('お客さま番号', /(?<!請求先)契約番号[^0-9A-Za-z]{0,20}(\d[\d\s-]{4,20}\d)/, (m) => m[1].replace(/\s/g, ''));
  }
  if (!out.some((f) => f.label === 'お客さま番号')) add('お客さま番号', /(?<![\d-])(\d{4}-\d{3}-\d{4})(?![\d-])/);
  add('契約種別', /(?:ご?契約種別|契約メニュー|料金プラン|ご契約)[\s:：]*([^\s]{2,20}(?:電灯|電力|プラン|コース)[A-Za-zＡ-Ｚ]?)/);
  // 契約電流 40A / ご契約容量等 12kW(間に「変更」などのボタン文字が入ることがある)/ 20kVA
  add('契約容量・電力', /(?:契約(?:容量|電力|アンペア|電流)[^0-9]{0,24})(\d+(?:\.\d+)?\s*(?:kVA|kW|A)(?![A-Za-z]))/i, (m) => m[1].replace(/\s/g, ''));
  if (!out.some((f) => f.label === '契約容量・電力')) {
    add('契約容量・電力', /(?:基本[A-Z]?|プラン|でんき)[^0-9]{0,24}(\d{2,3}\s?A)(?![A-Za-z])/, (m) => m[1].replace(/\s/g, ''));
  }
  // 読み取りで1文字崩れることがある(例: 使用和量)ので「使用」と「量」の間に1〜2文字を許す
  add('使用量', /(?:使用.{0,2}量(?:合計)?|使用電力量(?:合計)?)[^0-9]{0,10}([\d,.]+)\s*kWh/i, (m) => `${m[1].replace(/\.$/, '')} kWh`);
  if (!out.some((f) => f.label === '使用量')) add('使用量', /([\d,]+)\s*kWh/i, (m) => `${m[1]} kWh`);
  // 金額のカンマがピリオドに読まれることがあるので直す(電気料金に小数は無い)
  add('請求金額', /(?:請求.{0,3}金額|請求額|今月の(?:電気)?料金|お支払.{0,2}金額|ご?利用金額)[^0-9]{0,12}([\d,.]+)\s*円/, (m) => `${m[1].replace(/\./g, ',')} 円`);
  if (!out.some((f) => f.label === '請求金額')) add('請求金額', /(?:請求.{0,3}金額|ご?利用金額)[^0-9]{0,30}(\d{1,3}(?:,\d{3})+)/, (m) => `${m[1]} 円`);
  // 見出し(ご請求金額)と金額の間に番号などが挟まる表(※4,169円)。見出しより後ろで最初の「○,○○○円」を使う
  if (!out.some((f) => f.label === '請求金額')) {
    const at = flat.search(/[請諸]求.{0,3}金額/);
    if (at >= 0) {
      const m = flat.slice(at).match(/(\d{1,3}(?:,\d{3})+)\s*円/);
      if (m) out.push({ label: '請求金額', value: `${m[1]} 円` });
    }
  }
  // 明細の表の「料金合計 2,934」(円の字が付かない)
  if (!out.some((f) => f.label === '請求金額')) add('請求金額', /料金合計[^0-9]{0,10}(\d[\d,.]*)/, (m) => `${m[1].replace(/[.,]+(?=\d{3}\b)/g, ',')} 円`);
  // 「2026年9月28日 ~ 2026年10月25日」「9月28日〜10月25日」「8/26〜9/25」(年は付けずに M月D日〜M月D日 で出す)
  {
    const m =
      flat.match(/(?:\d{4,5}年\s*)?(\d{1,2})月\s*(\d{1,2})日\s*[~〜～ー一-]+\s*(?:\d{4,5}年\s*)?(\d{1,2})月\s*(\d{1,2})日/) ??
      flat.match(/(?:使用|算定)期間[^0-9]{0,6}(\d{1,2})\/(\d{1,2})\s*[~〜～ー一-]+\s*(\d{1,2})\/(\d{1,2})/);
    if (m) {
      const sm = Number(m[1]);
      const sd = Number(m[2]);
      const ed = Number(m[4]);
      // 使用期間は約1か月。読み間違い(10月→1月)で合わないときは、10・11・12月に直して合うものを使う
      const span = (a: number, b: number) => {
        const days = (new Date(2001, b - 1, ed).getTime() - new Date(2001, a - 1, sd).getTime()) / 86400000;
        return days < 0 ? days + 365 : days;
      };
      let em = Number(m[3]);
      if (!(span(sm, em) >= 20 && span(sm, em) <= 45)) {
        const fix = [em + 10, 10, 11, 12].find((c) => c >= 1 && c <= 12 && span(sm, c) >= 20 && span(sm, c) <= 45);
        if (fix) em = fix;
      }
      if (sm >= 1 && sm <= 12 && em >= 1 && em <= 12) out.push({ label: '使用期間', value: `${sm}月${sd}日~${em}月${ed}日` });
    }
  }
  add('検針日', /検針(?:日|月日)[\s:：]*((?:\d{4}年)?\d{1,2}月\d{1,2}日)/);
  // 契約電力会社(要望: 電力会社名と思われるものを拾う)。主要な社名を優先し、無ければ「○○電力/でんき/エナジー」などの社名らしい語
  {
    const known = [
      '東京電力エナジーパートナー', '東京電力', '関西電力', '中部電力ミライズ', '中部電力', '九州電力', '東北電力', '北海道電力', '北陸電力', '中国電力', '四国電力', '沖縄電力',
      'エネット', 'ENEOSでんき', 'ENEOS', '東京ガス', '大阪ガス', '東邦ガス', '西部ガス', 'Looopでんき', 'Looop', 'auでんき', 'ソフトバンクでんき', '楽天でんき', 'idemitsuでんき',
      'HTBエナジー', 'イーレックス', 'エバーグリーン', 'シン・エナジー', 'ハルエネ', 'CDエナジー', 'ミツウロコでんき', 'オクトパスエナジー',
    ];
    const hit = known.find((c) => flat.includes(c));
    if (hit) {
      out.push({ label: '契約電力会社', value: hit });
    } else {
      // 社名でない電力の用語(使用電力量・契約電力など)は除外する
      const NOT_COMPANY = /^(?:ご?使用|契約|基本|最大|最低|従量|電力量|発電|再エネ|燃料|託送|供給|お?支払|今月|前月|前年|合計|請求|料金|低圧|高圧|動力|電灯|夜間|昼間|力率|割引|検針|計量|需要|購入|ご)/;
      const re = /((?:株式会社|[(（]株[)）])?\s*[^\s:：、。・,0-9()（）「」【】]{1,14}(?:電力|エナジー|パワー|ガス)(?:株式会社|[(（]株[)）])?)/g;
      for (const m of flat.matchAll(re)) {
        const name = m[1].replace(/\s+/g, '').replace(/^(?:株式会社|[(（]株[)）])/, '').replace(/(?:株式会社|[(（]株[)）])$/, '');
        // 文章の一部(「…以降に電気」「再生可能エネルギー」など)を社名と間違えない: 助詞を含むもの・ふつうの言葉は除く
        if (name.length >= 3 && !NOT_COMPANY.test(name) && !/(?:電力量|使用電力|契約電力|再生|可能|以降|廃止|見直し|ご使用|エネルギー$)/.test(name) && !/[にをがはの]/.test(name)) {
          out.push({ label: '契約電力会社', value: name });
          break;
        }
      }
    }
  }
  // ご契約名義(要望)。「ご契約名義」「ご契約者さま名義(漢字)」「ご使用者」などの見出しの後ろ(次の行のこともある)、無ければ「○○ 様」の行。
  // (カナ) の見出しは別項目としてフリガナへ入れる
  {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const LABEL = /(?:ご?契約名義|ご?契約者(?:さま|様)?(?:氏?名義?)?|お客(?:さま|様)(?:名|氏名)|ご?名義(?:人)?|ご使用者|お名前)\s*(?:[(（][^)）]{1,4}[)）])?\s*[:：]?\s*/;
    const strip = (v: string) => v.replace(/\s*(?:様|殿)\s*$/, '').trim();
    const bad = /番号|住所|電話|\d{4,}|プラン|契約情報|電流|容量|電力|料金|供給|地点|[|｜]|^\s*[(（]/;
    let name: string | null = null;
    let kana: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(LABEL);
      // 担当者・送付先の名前は契約名義ではない
      if (!m || /担当|送付先/.test(lines[i])) continue;
      const isKana = /[(（](?:カナ|フリガナ|ふりがな)[)）]/.test(lines[i]);
      const rest = strip(lines[i].slice((m.index ?? 0) + m[0].length));
      let cand = rest || strip(lines[i + 1] ?? '');
      // 表の形(見出しの行がまとまって並び、名前は少し下)のときは、見出しでない漢字だけの行を探す
      if (!isKana && !name && (!cand || bad.test(cand))) {
        const near = lines.slice(i + 1, i + 6).find((l) => /^[一-龥ぁ-んァ-ヶー々\s]{2,12}$/.test(l) && !/契約|電流|容量|電力|番号|料金|供給|地点|情報|プラン|でんき|ご|使用|場所|名義|住所/.test(l));
        if (near) cand = near;
      }
      if (!cand || bad.test(cand)) continue;
      const v = cand.split(/\s{3,}/)[0].trim();
      // フリガナはカタカナが大半のものだけ(読み崩れた文字列は入れない)
      if (isKana) {
        const k = v.replace(/\s/g, '');
        if (k && (k.match(/[ァ-ヶー]/g)?.length ?? 0) / k.length >= 0.8) kana ??= v;
      } else name ??= v;
    }
    if (!name) {
      const sama = lines.find((l) => /(?:様|殿)\s*$/.test(l) && !/[|｜]/.test(l) && !/^ご/.test(l) && !/お客(?:さま|様)$|皆様|各位/.test(l) && l.replace(/\s*(?:様|殿)\s*$/, '').length >= 2);
      if (sama) name = strip(sama).replace(/^.*?[:：]\s*/, '').trim();
    }
    if (name) out.push({ label: 'ご契約名義', value: name.slice(0, 40) });
    if (kana) out.push({ label: 'ご契約名義(フリガナ)', value: kana.slice(0, 40) });
  }
  add('力率', /力率[^0-9]{0,4}(\d{2,3})\s*%/, (m) => `${m[1]}%`);
  // 明細月: 「10月分」「令和8年10月分」「2026年8月ご利用金額」「2026年8月のご請求分」。年が無ければ使用期間の終わり、無ければ直近の過去月から補う
  {
    let year: number | null = null;
    let month: number | null = null;
    // 「令和8年10月分」。支払期限の「令和8年11月19日」を取らないよう「分」までを条件にし、年・月の字が読み崩れても(令→信、月→8など)数字の並びで拾う
    const reiwa = flat.match(/[令信]和\D{0,3}(\d{1,2})\D{0,6}?(\d{1,2})[^\d]{0,2}\d?\s?分/);
    const full = flat.match(/(20\d{2})年\s*(\d{1,2})月(?:\s*の?\s*(?:ご?請求分|ご?利用金額|分))/) ?? flat.match(/(20\d{2})年\s*(\d{1,2})月分/);
    const short = flat.match(/(?<!\d)(\d{1,2})月分/);
    if (reiwa) [year, month] = [2018 + Number(reiwa[1]), Number(reiwa[2])];
    else if (full) [year, month] = [Number(full[1]), Number(full[2])];
    else if (short) {
      month = Number(short[1]);
      const endYear = flat.match(/\d{4}年\s*\d{1,2}月\s*\d{1,2}日\s*[~〜～ー一-]+\s*(\d{4})年\s*(\d{1,2})月/);
      if (endYear) year = Number(endYear[1]) - (month > Number(endYear[2]) ? 1 : 0);
      else {
        const now = new Date();
        year = now.getFullYear() - (month > now.getMonth() + 1 ? 1 : 0);
      }
    }
    if (year && month && month >= 1 && month <= 12) out.push({ label: '明細月', value: `${year}年${month}月` });
  }
  // 年月日の欄(要望): 「令和8年7月23日」「平成30年7月」などの和暦の日付から明細月を拾い、西暦に直す(「○月分」などで拾えなかったときだけ)
  if (!out.some((f) => f.label === '明細月')) {
    // 支払期限の日付は明細月ではないので除く
    const m = [...flat.matchAll(/(令和|平成|[RH])\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月/g)].find((x) => !/期限/.test(flat.slice(Math.max(0, (x.index ?? 0) - 8), x.index)));
    if (m) {
      const base = m[1] === '令和' || m[1] === 'R' ? 2018 : 1988;
      const month = Number(m[3]);
      if (month >= 1 && month <= 12) out.push({ label: '明細月', value: `${base + Number(m[2])}年${month}月` });
    }
  }
  {
    const addr = extractAddress(text);
    if (addr) out.push({ label: '住所', value: addr });
  }
  // 東電の払込票(項目名が値の上にある書式)。表として読めないので、項目名の近くと数字の並びの特徴で拾う
  {
    const has = (l: string) => out.some((f) => f.label === l);
    // 読み取り結果が正しいと見て置き換える(一般的な拾い方が別の数字を拾っていることがあるため)
    const put = (label: string, value: string) => {
      const i = out.findIndex((f) => f.label === label);
      if (i >= 0) out[i] = { label, value };
      else out.push({ label, value });
    };
    const tepco = /東京電力|54208\s*-?\s*11356|従量電灯|払込金受入票|郵便振替払込/.test(flat);
    if (tepco) {
      if (!has('お客さま番号')) {
        const m = flat.match(/(5\d{4})\s*-?\s*(\d{5})\s*-\s*(\d)\s*-\s*(\d{2})/);
        if (m) out.push({ label: 'お客さま番号', value: `${m[1]}-${m[2]}-${m[3]}-${m[4]}` });
      }
      // 金額(要望: 金額の欄=料金)。枠の中で「¥ 1 2 5 2 5」と1文字ずつ離れて読まれるので、空白をつないで数える。
      // 受入票と領収証の2か所に同じ金額があるので、いちばん多く読めた値を使う
      {
        const counts = new Map<string, number>();
        for (const m of flat.matchAll(/[\\¥￥]\s*((?:\d[\s,.]{0,2}){3,6})/g)) {
          const d = m[1].replace(/\D/g, '');
          if (d.length >= 3 && d.length <= 6) counts.set(d, (counts.get(d) ?? 0) + 1);
        }
        const best = [...counts].sort((x, y) => y[1] - x[1] || y[0].length - x[0].length)[0];
        if (best) put('請求金額', best[0]);
      }
      // 年月分「8-7」(令和8年7月)
      {
        const ym = flat.match(/(?<![\d])([5-9])\s*[ー\-―－]\s*(1[0-2]|[1-9])(?!\d)\s*(?:[\\¥￥]|払|金)/) ?? flat.match(/年\s*月\s*分\D{0,8}([5-9])\s*[ー\-―－]\s*(1[0-2]|[1-9])(?!\d)/);
        if (ym && !has('明細月')) out.push({ label: '明細月', value: `${2018 + Number(ym[1])}年${Number(ym[2])}月` });
      }
      // 契約容量(要望: 「ご契約」の欄=契約容量)。「60 A」。0がOに読まれることがある
      let capEnd = -1;
      let capStart = -1;
      {
        const m =
          flat.match(/ご?契約[^\dA-Za-z]{0,6}([0-9Oo]{2,3})\s?[AＡ](?![A-Za-z])/) ??
          flat.match(/(?<![\d.])(\d{1,3})\s*(kW|kVA)(?![A-Za-z])/i) ??
          flat.match(/(?<![\d.A-Za-z])([1-9][0-9Oo]|[1-9][0-9Oo]{2})\s?[AＡ](?![A-Za-z])/);
        if (m) capEnd = (m.index ?? 0) + m[0].length;
        if (m) capStart = m.index ?? 0;
        if (m) put('契約容量・電力', m[2] ? `${m[1]}${m[2].replace(/^kw$/i, 'kW')}` : `${m[1].replace(/[Oo]/g, '0')}A`);
      }
      // 使用量(要望: 「ご使用量kWh」の欄)。項目名の後ろに数字が来る。読めないときは契約容量の行の次の数字
      {
        const m = flat.match(/使用.{0,2}量\s*[kKkＫ][wWＷ]?.{0,1}[hHnNｈ]?\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d{1,5})(?!\d)/);
        let v = m?.[1];
        if (!v && capEnd >= 0) {
          // 欄の並びで契約容量の前後どちらかに出る(読み方により順が入れ替わる)。日付(月・年の直後)・番号の一部は除く。
          // 実写真(払込票)では「338 / 60 A」と「60 A / 338」の両方があった(要望: 精度向上)
          const pick = (seg: string, last: boolean) => {
            const all = [...seg.matchAll(/(?<![\d\-月年.,])(\d{2,4})(?![\d\-日月年.,])/g)].map((x) => x[1]);
            return (last ? all[all.length - 1] : all[0]) as string | undefined;
          };
          v = pick(flat.slice(capEnd, capEnd + 30), false) ?? pick(flat.slice(Math.max(0, capStart - 14), capStart), true);
        }
        if (v) put('使用量', `${v} kWh`);
      }
      if (!has('契約種別')) {
        const m = flat.match(/従量電灯\s*[A-C]|低圧電力/);
        if (m) out.push({ label: '契約種別', value: m[0].replace(/\s/g, '') });
      }
      // 住所・名義(要望: 「ご使用場所/ご契約名義」の欄)。縦書きの見出しは読めないので、
      // 都道府県の無い「○○市」から始まる行〜「様」で終わる行までを住所、その最後の「様」の行を名義とする
      {
        const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
        const start = lines.findIndex((l) => {
          const t = l.replace(/\s+/g, '');
          return /^[一-龥ぁ-んァ-ヶ]{1,5}[市区町村郡]/.test(t) && t.length <= 14 && !/番号|金額|年月|地区|電話|カスタマー|問い合わせ|口座|加入者/.test(t);
        });
        if (start >= 0) {
          const addrParts: string[] = [];
          let name = '';
          // 住所らしい行だけ残す(読み崩れの文字・別の欄の文字を混ぜない。実写真で「問い合わせ先」などが混ざった)
          const addrLike = (l: string, k: number) => {
            const t = l.replace(/[|｜]/g, ' ').replace(/^[ぁ-んァ-ヶー]{1,3}\s+(?=[一-龥])/, '').trim();
            if (/問い合わせ|カスタマー|名所|約場|場所|電話|0120|\d{2,4}-\d{2,4}-\d{3,4}/.test(t)) return '';
            // 「に区」のような短い読み崩れは除く(数字を含むか、3文字以上の行だけ)
            if (/[市区町村郡丁目番号棟階]|\d+\s*F|ビル|マンション|ハイツ|コーポ/.test(t) && !/^[ぁ-んァ-ヶー]+$/.test(t) && !/[(（](?!地)/.test(t) && (k === 0 || /\d/.test(t) || t.length >= 3)) return t;
            // 市の直後の町名(新狭山など)は、漢字だけの短い行なら残す
            return k <= 3 && /^[一-龥]{2,5}$/.test(t) ? t : '';
          };
          for (let i = start; i < Math.min(lines.length, start + 40); i++) {
            const l = lines[i];
            if (/お支払人|氏名|期限|コンビニ/.test(l)) {
              // 氏名の欄: 「お支払人氏名」の次の行から、「様」までのカタカナ・漢字の行をつなげて名義にする
              // (実写真では「オーヒ゛ー / ウル / キジ゛ツト / 様」と1語ずつ別の行に読まれた)
              const parts: string[] = [];
              for (let j = i + (/氏名/.test(l) ? 1 : 0); j < Math.min(lines.length, i + 8); j++) {
                const w = lines[j].replace(/[|｜'’゛゜]/g, '').trim();
                if (/^[様殿]$/.test(w) || /[様殿]\s*$/.test(w)) {
                  const last = w.replace(/\s*[様殿]\s*$/, '').trim();
                  if (last) parts.push(last);
                  break;
                }
                if (/^[ァ-ヶー一-龥々ぁ-ん\s]{1,12}$/.test(w) && !/期限|上記|お支払|コンビニ/.test(w)) parts.push(w);
                else break;
              }
              if (parts.length && !name) name = parts.join(' ');
              break;
            }
            if (/[様殿]\s*$/.test(l)) {
              name = l.replace(/\s*[様殿]\s*$/, '').trim();
              break;
            }
            const a = addrLike(l, i - start);
            if (a) addrParts.push(a);
          }
          const addr = addrParts.join('').replace(/\s+/g, '').replace(/\(地\)|（地）/g, '');
          if (addr.length >= 4) put('住所', addr);
          if (name && !/[|｜\d]/.test(name)) put('ご契約名義', name.replace(/\s+/g, ' '));
        }
        if (!out.some((f) => f.label === 'ご契約名義')) {
          const m = flat.match(/お支払人氏名\s*(\S[^様殿]{1,20}?)\s*[様殿]/);
          if (m) out.push({ label: 'ご契約名義', value: m[1].trim() });
        }
      }
    }
  }
  add('電話番号', /(0\d{1,4}-\d{1,4}-\d{3,4})/);
  // 前後に数字・ハイフンが続くもの(お客さま番号の一部など)は郵便番号とみなさない
  add('郵便番号', /(?:〒\s*|(?<![\d-]))(\d{3}-\d{4})(?![\d-])/);
  return out;
}

const PREF = '(?:北海道|東京都|(?:京都|大阪)府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県)';
// 住所の見出し(電気の使用場所を優先)
const ADDRESS_LABEL = /(?:ご?使用場所|需要場所|供給場所|設置場所|ご?住所|所在地|ご?契約住所)\s*[:：]?\s*/;
// 住所の後ろに続く別項目の見出し(ここで住所を打ち切る)
const ADDRESS_STOP = /\s*(?:電話|TEL|Tel|℡|お客(?:さま|様)番号|供給地点|ご?契約|検針|ご?使用量|ご?請求|お支払|メーター|計器)/;

/** 住所らしい続きの行か(建物名・部屋番号・番地の続きなど) */
function isAddressContinuation(line: string): boolean {
  if (!line || line.length > 40) return false;
  if (ADDRESS_LABEL.test(line) || ADDRESS_STOP.test(line) || /[:：]/.test(line)) return false;
  if (/(?:様|殿)$/.test(line) || /円|kWh|%/.test(line)) return false;
  return /(?:ビル|マンション|ハイツ|コーポ|荘|館|棟|号室|階|F$|\d+-\d+|\d+号|丁目|番地?)/i.test(line);
}

/**
 * 住所(要望: 途中までしか拾えない → 番地・建物名まで拾う)。
 * 1) 「ご使用場所」「需要場所」「住所」などの見出しの後ろ 2) 都道府県から始まる行、の順に探し、
 *    行末まで(別項目の見出しが出たらそこまで)+ 建物名などの続きの行もつなげる。
 */
export function extractAddress(text: string): string | null {
  const lines = text
    .split('\n')
    .map((l) => l.replace(/[−ー‐－–—]/g, (c, i, s) => (/\d/.test(s[i - 1] ?? '') ? '-' : c)).trim())
    .filter(Boolean);
  const cut = (s: string) => {
    const m = s.match(ADDRESS_STOP);
    return (m ? s.slice(0, m.index) : s).replace(/^〒?\s*\d{3}-?\d{4}\s*/, '').trim();
  };
  const withContinuation = (i: number, first: string) => {
    // 同じ行に続く別の文字(使用量の数字など)は切り、「2 2」のように割れた数字はつなぐ
    let addr = first.split(/\s{3,}/)[0].replace(/(\d)\s(?=\d)/g, '$1').replace(/(\d)\s*[-ー−－‐]\s*(?=\d)/g, '$1-');
    const next = lines[i + 1];
    if (next && isAddressContinuation(next)) addr += ` ${next}`;
    return addr.trim();
  };

  // 0) 項目ごとに分かれた形(都道府県・市区町村 / 町名・丁目・番地・号 / 建物名・部屋番号)。最初に出る組を使う
  {
    const idx = lines.findIndex((l) => /都道府県.?市区町村/.test(l));
    if (idx >= 0) {
      const after = (pat: RegExp, from: number) => {
        const j = lines.findIndex((l, k) => k >= from && pat.test(l));
        if (j < 0) return '';
        const inline = lines[j].replace(pat, '').trim();
        return inline || (lines[j + 1] && !/[:：]|番号|名義/.test(lines[j + 1]) && !/都道府県|町名|建物名|郵便/.test(lines[j + 1]) ? lines[j + 1].trim() : '');
      };
      const city = after(/都道府県.?市区町村/, idx);
      const town = after(/町名.?丁目.?番地.?号/, idx);
      const bldg = after(/建物名.?部屋番号/, idx);
      const joined = `${city}${town}`.replace(/\s+/g, '');
      if (joined && new RegExp(PREF).test(joined)) return `${joined}${bldg ? ` ${bldg}` : ''}`.replace(/(\d)[ーｰ−－‐一](?=\d)/g, '$1-');
    }
  }
  // 1) 見出しつき
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ADDRESS_LABEL);
    if (!m) continue;
    let rest = cut(lines[i].slice((m.index ?? 0) + m[0].length));
    let at = i;
    if (!rest && lines[i + 1]) {
      at = i + 1;
      rest = cut(lines[i + 1]);
    }
    if (rest && (new RegExp(PREF).test(rest) || /[市区町村郡]/.test(rest))) return withContinuation(at, rest);
  }
  // 2) 都道府県から始まる行
  const prefRe = new RegExp(`(${PREF}.*)`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(prefRe);
    if (m && /[市区町村郡]/.test(m[1])) return withContinuation(i, cut(m[1]));
  }
  return null;
}

