import { describe, expect, it } from 'vitest';
import { analyzeCells, CellIndex, rangeBox, type FormulaDeps } from '../../src/lib/cellGraph';

describe('rangeBox', () => {
  it('reads cells, ranges, whole columns and whole rows', () => {
    expect(rangeBox('B5')).toEqual({ c1: 2, c2: 2, r1: 5, r2: 5 });
    expect(rangeBox('$A$1:$AB$20')).toEqual({ c1: 1, c2: 28, r1: 1, r2: 20 });
    expect(rangeBox('XFD1048576')).toEqual({ c1: 16384, c2: 16384, r1: 1048576, r2: 1048576 });
    expect(rangeBox('A:C')).toEqual({ c1: 1, c2: 3, r1: 1, r2: Infinity });
    expect(rangeBox('$5:$7')).toEqual({ c1: 1, c2: Infinity, r1: 5, r2: 7 });
  });

  it('puts the ends in order and ignores case', () => {
    expect(rangeBox('c9:a2')).toEqual({ c1: 1, c2: 3, r1: 2, r2: 9 });
  });

  it.each(['', '$', ':', 'A1:', ':A1', 'A1:B2:C3', 'ABCD1', '1A', 'Rate_1', '#REF!', 'A1,B2', 'A 1'])('refuses %j', (text) => {
    expect(rangeBox(text)).toBeNull();
  });
});

describe('CellIndex', () => {
  const index = new CellIndex();
  ['A1', 'A3', 'B2', 'D1'].forEach((cell, id) => index.add('S', cell, id));
  index.sort();
  const inside = (range: string) => { const ids: number[] = []; index.each('s', range, (id) => { ids.push(id); }); return ids.sort(); };

  it('finds the cells of narrow and wide ranges', () => {
    expect(inside('A3')).toEqual([1]);
    expect(inside('A1:B2')).toEqual([0, 2]);
    expect(inside('A:XFD')).toEqual([0, 1, 2, 3]);
    expect(inside('1:1')).toEqual([0, 3]);
    expect(inside('C1:C9')).toEqual([]);
  });

  it.each(['A1:B9', 'A:XFD'])('stops as soon as the visitor says so (%s)', (range) => {
    let visits = 0;
    index.each('S', range, () => { visits++; return false; });
    expect(visits).toBe(1);
  });
});

it('counts a cell read twice by one formula as one link, for every formula that reads it', () => {
  const formula = (cell: string, ...ranges: string[]): FormulaDeps => ({ sheet: 'S', cell, reads: ranges.map((range) => ({ sheet: 'S', range })), external: [] });
  const check = analyzeCells([formula('A1', 'B1', 'B1:B2'), formula('B1', 'A1', 'A1'), formula('B2', 'B1')]);
  expect(check.circular).toEqual([[{ sheet: 'S', cell: 'A1' }, { sheet: 'S', cell: 'B1' }]]);
});
