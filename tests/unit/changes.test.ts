// What differs between two versions of a workbook.
import { describe, expect, it } from 'vitest';
import { changesToCsv, compareVersions, type Change } from '../../src/lib/changes';
import { parseWorkbookFromBuffer } from '../../src/lib/parser';
import { Book, toXlsx } from '../fixtures/models/xlsx-writer';
import type { WorkbookFile } from '../../src/types';

function parse(build: (b: Book) => void): WorkbookFile {
  const b = new Book('Plan.xlsx');
  build(b);
  return parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file);
}

const brief = (c: Change) => `${c.kind} ${c.sheet}|${c.cell}|${c.detail}`;

const base = (b: Book) => {
  b.sheet('Inputs').set('A1', 1).set('A2', 2);
  b.sheet('Model').set('B2', '=Inputs!A1*2').set('B3', '=B2+1');
};

describe('compareVersions', () => {
  it('finds nothing between two copies, or when only values differ', () => {
    expect(compareVersions(parse(base), parse(base))).toEqual([]);
    expect(compareVersions(parse(base), parse((b) => { base(b); b.sheet('Notes'); })).map(brief)).toEqual(['sheet Notes||Added']);
    const values = parse((b) => {
      b.sheet('Inputs').set('A1', 9).set('A2', 8);
      b.sheet('Model').set('B2', '=Inputs!A1*2').set('B3', '=B2+1');
    });
    expect(compareVersions(parse(base), values)).toEqual([]);
  });

  it('lists added and removed sheets, and the links that went with them', () => {
    const next = parse((b) => {
      b.sheet('Rates').set('A1', 1);
      b.sheet('Model').set('B2', '=Rates!A1*2').set('B3', '=B2+1');
    });
    const changes = compareVersions(parse(base), next);
    expect(changes.map(brief)).toEqual([
      'sheet Rates||Added',
      'sheet Inputs||Removed',
      'link-added Model||Now reads Rates (1 cell)',
      'link-removed Model||No longer reads Inputs (1 cell)',
      'formula Model|B2|Changed',
    ]);
    expect(changes.map((c) => c.present)).toEqual([true, false, true, true, true]);
    expect(changes[4]).toMatchObject({ before: 'Inputs!A1*2', after: 'Rates!A1*2' });
  });

  it('matches sheets in any case', () => {
    const next = parse((b) => {
      b.sheet('INPUTS').set('A1', 1);
      b.sheet('Model').set('B2', '=INPUTS!A1*2').set('B3', '=B2+1');
    });
    expect(compareVersions(parse(base), next).map((c) => c.kind)).toEqual(['formula']);
  });

  it('counts formulas that stay on their sheet, and notices links that become values', () => {
    const next = parse((b) => {
      b.sheet('Inputs').set('A1', 1);
      b.sheet('Model').set('B2', 2);
    });
    const changes = compareVersions(parse(base), next);
    expect(changes.map(brief)).toEqual([
      'link-removed Model||No longer reads Inputs (1 cell)',
      'formula Model|B2|No longer reads another place',
      'count Model||0 formulas, was 2',
    ]);
    expect(changes[1].after).toBeUndefined();
  });

  it('notices a hidden sheet', () => {
    const shown = parse(base);
    const hidden: WorkbookFile = { ...shown, sheets: shown.sheets.map((s) => (s.sheetName === 'Inputs' ? { ...s, hidden: 'hidden' as const } : s)) };
    expect(compareVersions(shown, hidden).map(brief)).toEqual(['sheet Inputs||Hidden, was shown']);
    expect(compareVersions(hidden, shown).map(brief)).toEqual(['sheet Inputs||Shown, was hidden']);
  });

  it('lists names that were added, removed or point elsewhere', () => {
    const before = parse((b) => { base(b); b.name('Rate', 'Inputs!$A$1'); b.name('Old', 'Inputs!$A$2'); });
    const after = parse((b) => { base(b); b.name('Rate', 'Inputs!$A$2'); b.name('Fresh', 'Inputs!$A$1'); });
    const changes = compareVersions(before, after);
    expect(changes.map((c) => c.detail).sort()).toEqual(['Fresh: added', 'Old: removed', 'Rate: changed']);
    expect(changes.find((c) => c.detail === 'Rate: changed')).toMatchObject({ before: 'Inputs!$A$1', after: 'Inputs!$A$2' });
  });
});

describe('changesToCsv', () => {
  it('has a row for each change, with both formulas', () => {
    const next = parse((b) => {
      b.sheet('Inputs').set('A1', 1).set('A2', 2);
      b.sheet('Model').set('B2', '=Inputs!A2*2').set('B3', '=B2+1');
    });
    const csv = changesToCsv([{ workbook: 'Plan.xlsx', changes: compareVersions(parse(base), next) }]);
    expect(csv.split('\r\n')).toEqual([
      'Change,Workbook,Sheet,Cell,Details,Before,After',
      'Changed formulas,Plan.xlsx,Model,B2,Changed,Inputs!A1*2,Inputs!A2*2',
      '',
    ]);
  });
});
