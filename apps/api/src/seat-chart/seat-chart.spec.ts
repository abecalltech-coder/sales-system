import { sanitizeBlocks, seatExists } from './seat-chart.module';

describe('座席表の配置', () => {
  it('固定のボックスが抜けていたら元に戻る(A/B/C/喫煙所/小会議室)', () => {
    const out = sanitizeBlocks([]);
    expect(out.map((b) => b.id).sort()).toEqual(['A', 'B', 'C', 'r1', 'r2']);
    expect(out.every((b) => b.fixed)).toBe(true);
  });

  it('固定のボックスは席数を変えられない・位置は動かせる', () => {
    const out = sanitizeBlocks([{ id: 'A', kind: 'room', rows: 1, cols: 1, head: false, x: 40, y: 56 }]);
    const a = out.find((b) => b.id === 'A')!;
    expect(a).toMatchObject({ kind: 'seat', rows: 6, cols: 2, head: true, x: 40, y: 56 });
  });

  it('追加の席ブロックは名前なし・範囲外の値は丸める、部屋は名前必須の既定', () => {
    const out = sanitizeBlocks([
      { id: 'n1', kind: 'seat', label: 'いらない', rows: 99, cols: 9, head: true, x: -5, y: 10 },
      { id: 'n2', kind: 'room', label: '  ', w: 10, h: 9999, x: 0, y: 0 },
    ]);
    expect(out.find((b) => b.id === 'n1')).toMatchObject({ label: '', rows: 12, cols: 3, head: true, fixed: false, x: 0 });
    expect(out.find((b) => b.id === 'n2')).toMatchObject({ label: '部屋', w: 24, h: 600 });
  });

  it('席の存在確認: 責任者席・席番号の範囲・部屋は席ではない', () => {
    const blocks = sanitizeBlocks([{ id: 'n1', kind: 'seat', rows: 1, cols: 1, head: false, x: 0, y: 0 }]);
    expect(seatExists(blocks, 'A:h')).toBe(true);
    expect(seatExists(blocks, 'A:11')).toBe(true);
    expect(seatExists(blocks, 'A:12')).toBe(false);
    expect(seatExists(blocks, 'n1:0')).toBe(true);
    expect(seatExists(blocks, 'n1:h')).toBe(false);
    expect(seatExists(blocks, 'r1:0')).toBe(false);
    expect(seatExists(blocks, 'zzz:0')).toBe(false);
  });
});
