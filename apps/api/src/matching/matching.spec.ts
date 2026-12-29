import { monthOfDay, etMonthOf, CsvLite, mergeState, pickCsv, stateOf } from './matching.module';

const c = (code: string, app: string, values: Record<string, string> = {}, point = ''): CsvLite => ({ contractCode: code, applicationNo: app, supplyPointNo: point, values });
const index = (rows: CsvLite[]) => {
  const byApp = new Map<string, CsvLite[]>();
  for (const r of rows) byApp.set(r.applicationNo, [...(byApp.get(r.applicationNo) ?? []), r]);
  return { byCode: new Map(rows.map((r) => [r.contractCode, r])), byPoint: new Map(rows.filter((r) => r.supplyPointNo).map((r) => [r.supplyPointNo, r])), byApp };
};

describe('マッチング実績', () => {
  it('状態: マッチングOK日あり=済み / エラー内容あり=エラー / "-"や0000-00-00は無し扱い', () => {
    expect(stateOf(c('A', 'X', { マッチングOK日: '2026-12-10' }))).toBe('done');
    expect(stateOf(c('A', 'X', { 'マッチングエラー内容(廃止エラー)': '名義不一致エラー' }))).toBe('error');
    expect(stateOf(c('A', 'X', { 'マッチングエラー内容(廃止エラー)': '-', マッチングOK日: '0000-00-00' }))).toBe('wait');
    expect(stateOf(c('A', 'X', { 'マッチングエラー内容(廃止エラー)': '名義不一致エラー', マッチングOK日: '2026-12-10' }))).toBe('done');
  });
  it('突き合わせ: EC番号 → 地点番号 → 申込番号が1行だけなら その行', () => {
    const idx = index([c('EC1', 'ENEEAS1', {}, '0401'), c('EC2', 'ENEEAS2', {}), c('EC3', 'ENEEAS2', {})]);
    expect(pickCsv({ EC番号: 'ec2' }, idx).rows[0].contractCode).toBe('EC2');
    expect(pickCsv({ 地点番号: '0401' }, idx).rows[0].contractCode).toBe('EC1');
    expect(pickCsv({ 申込番号: 'eneeas1' }, idx).rows[0].contractCode).toBe('EC1');
    expect(pickCsv({ 申込番号: 'ENEEAS2' }, idx)).toEqual({ rows: expect.any(Array), ambiguous: true });
    expect(pickCsv({ 申込番号: 'NONE' }, idx).rows).toHaveLength(0);
  });
  it('複数行の状態: 全部済み=済み / 1つでもエラー=エラー', () => {
    const done = c('A', 'X', { マッチングOK日: '2026-12-10' });
    const err = c('B', 'X', { 'マッチングエラー内容(廃止エラー)': 'e' });
    expect(mergeState([done, done])).toBe('done');
    expect(mergeState([done, err])).toBe('error');
    expect(mergeState([done, c('C', 'X')])).toBe('wait');
    expect(mergeState([])).toBe('none');
  });
});

describe('etMonthOf(ET日の月)', () => {
  it('年あり・年なし・読めない値', () => {
    expect(etMonthOf('2026/12/15', '2026-12')).toBe('2026-12');
    expect(etMonthOf('2026年1月5日', '2026-12')).toBe('2026-01');
    expect(etMonthOf('12/15', '2026-12')).toBe('2026-12');
    expect(etMonthOf('', '2026-12')).toBe('');
    expect(etMonthOf('-', '2026-12')).toBe('');
  });
});

describe('monthOfDay', () => {
  it('マッチングOK日から月を取り出す', () => {
    expect(monthOfDay('2026-12-28')).toBe('2026-12');
    expect(monthOfDay('2026/1/5')).toBe('2026-01');
    expect(monthOfDay('0000-00-00')).toBe('');
    expect(monthOfDay('-')).toBe('');
    expect(monthOfDay('')).toBe('');
  });
});
