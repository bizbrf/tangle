// What differs between two versions of a workbook.
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { changedLinks, changedSheets, changesToCsv, compareVersions, type Change } from '../../src/lib/changes';
import { rangeBox } from '../../src/lib/cellGraph';
import { connectSheets } from '../../src/lib/graph';
import { OwnFormulaList } from '../../src/lib/ownFormulas';
import { parseWorkbookFromBuffer } from '../../src/lib/parser';
import { Book, toXlsx } from '../fixtures/models/xlsx-writer';
import type { SheetReference, WorkbookFile } from '../../src/types';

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

  it('lists formulas that stay on their sheet, and notices links that become values', () => {
    const next = parse((b) => {
      b.sheet('Inputs').set('A1', 1);
      b.sheet('Model').set('B2', 2);
    });
    const changes = compareVersions(parse(base), next);
    expect(changes.map(brief)).toEqual([
      'link-removed Model||No longer reads Inputs (1 cell)',
      'formula Model|B2|No longer reads another place',
      'own-formula Model|B3|No longer a formula that reads its sheet',
      'count Model||0 formulas, was 2',
    ]);
    expect(changes[1].after).toBeUndefined();
  });

  it('lists a formula that changed in the same way in every copy once, and one that broke the pattern apart', () => {
    const filled = (factor: number, odd: string) => parse((b) => {
      const inputs = b.sheet('Inputs'), model = b.sheet('Model');
      for (let r = 2; r <= 9; r++) {
        inputs.set(`A${r}`, r).set(`B${r}`, r);
        model.set(`B${r}`, `=Inputs!A${r}*${factor}`).set(`C${r}`, `=Inputs!B${r}*${factor}`);
      }
      model.set('B5', odd);
    });
    const changes = compareVersions(filled(2, '=Inputs!A5*2'), filled(3, '=Inputs!A6*3'));
    expect(changes.map((c) => [c.cell, c.before, c.after])).toEqual([
      ['B2:B4', 'Inputs!A2*2', 'Inputs!A2*3'],
      ['C2:C9', 'Inputs!B2*2', 'Inputs!B2*3'],
      ['B6:B9', 'Inputs!A6*2', 'Inputs!A6*3'],
      ['B5', 'Inputs!A5*2', 'Inputs!A6*3'],
    ]);
  });

  it('shows the formula within its sheet that a cell had before it read another, or has now', () => {
    const own = parse((b) => {
      const inputs = b.sheet('Inputs'), model = b.sheet('Model');
      for (let r = 1; r <= 9; r++) {
        inputs.set(`A${r}`, r);
        model.set(`A${r}`, r).set(`B${r}`, `=A${r}*2`).set(`C${r}`, 1).set(`D${r}`, '=2*3');
      }
    });
    const linked = parse((b) => {
      const inputs = b.sheet('Inputs'), model = b.sheet('Model');
      for (let r = 1; r <= 9; r++) {
        inputs.set(`A${r}`, r);
        model.set(`A${r}`, r).set(`B${r}`, r >= 3 && r <= 5 ? `=A${r}*Inputs!A${r}` : `=A${r}*2`).set(`C${r}`, r === 9 ? '=Inputs!A9' : 1).set(`D${r}`, r === 9 ? '=Inputs!A8' : '=2*3');
      }
    });
    const rows = (a: WorkbookFile, b: WorkbookFile) => compareVersions(a, b).filter((c) => c.kind.endsWith('formula')).map((c) => [c.kind, c.cell, c.before, c.after]);
    expect(rows(own, linked)).toEqual([
      ['formula', 'B3:B5', 'A3*2', 'A3*Inputs!A3'],
      ['formula', 'C9', undefined, 'Inputs!A9'],
      ['formula', 'D9', undefined, 'Inputs!A8'],
    ]);
    expect(rows(linked, own)).toEqual([
      ['formula', 'B3:B5', 'A3*Inputs!A3', 'A3*2'],
      ['formula', 'C9', 'Inputs!A9', undefined],
      ['formula', 'D9', 'Inputs!A8', undefined],
    ]);
  });

  it('knows copies written in lower case, and cells that read the same one', () => {
    const lower = (factor: number, copies: boolean) => parse((b) => {
      const inputs = b.sheet('Inputs'), model = b.sheet('Model');
      for (let r = 2; r <= 4; r++) {
        inputs.set(`A${r}`, r);
        model.set(`A${r}`, r).set(`B${r}`, `=Inputs!A${r}+a${copies ? r : 2}*${factor}`);
      }
    });
    const rows = (copies: boolean) => compareVersions(lower(2, copies), lower(3, copies)).map((c) => `${c.cell} ${c.after}`);
    expect(rows(true)).toEqual(['B2:B4 Inputs!A2+a2*3']);
    expect(rows(false)).toEqual(['B2 Inputs!A2+a2*3', 'B3 Inputs!A3+a2*3', 'B4 Inputs!A4+a2*3']);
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

describe('formulas within a sheet', () => {
  const own = (before: (s: ReturnType<Book['sheet']>) => void, after: (s: ReturnType<Book['sheet']>) => void) =>
    compareVersions(parse((b) => before(b.sheet('S'))), parse((b) => after(b.sheet('S')))).filter((c) => c.kind === 'own-formula');
  const column = (s: ReturnType<Book['sheet']>, formula: (r: number) => string, from = 2, to = 20) => {
    for (let r = from; r <= to; r++) s.set(`C${r}`, formula(r));
  };

  it('lists a formula changed down a column once, with both texts', () => {
    const changes = own((s) => column(s, (r) => `=A${r}*$B$1`), (s) => column(s, (r) => `=A${r}*$B$2`));
    expect(changes).toMatchObject([{ cell: 'C2:C20', detail: 'Changed', before: 'A2*$B$1', after: 'A2*$B$2' }]);
  });

  it('finds the one cell that was typed over, and the one that breaks the pattern', () => {
    const changes = own((s) => column(s, (r) => `=A${r}+B${r}`), (s) => { column(s, (r) => `=A${r}+B${r}`); s.set('C7', 100).set('C9', '=A9-B9'); });
    expect(changes.map((c) => [c.cell, c.before, c.after])).toEqual([['C7', 'A7+B7', undefined], ['C9', 'A9+B9', 'A9-B9']]);
  });

  it('shows only the new cells when a column grows', () => {
    const changes = own((s) => column(s, (r) => `=A${r}*2`), (s) => column(s, (r) => `=A${r}*2`, 2, 25));
    expect(changes.map((c) => [c.cell, c.before, c.after, c.detail])).toEqual([['C21:C25', undefined, 'A21*2', 'New formula']]);
  });

  it('leaves formulas that also read another sheet to the other list', () => {
    const book = (f: string) => parse((b) => { b.sheet('Other').set('A1', 1); b.sheet('S').set('C1', f); });
    const kinds = (a: string, b: string) => compareVersions(book(a), book(b)).map((c) => c.kind);
    expect(kinds('=A1+Other!A1', '=A2+Other!A1')).toEqual(['formula']);
    expect(kinds('=A1', '=A1+Other!A1')).toEqual(['link-added', 'formula']);
  });

  it('says so when a sheet differs too much to list', () => {
    const changes = own((s) => column(s, (r) => `=A${r}*${r}`, 1, 2100), (s) => column(s, (r) => `=A${r}*${r + 1}`, 1, 2100));
    expect(changes.map((c) => [c.cell, c.detail])).toEqual([['', 'Too many different formulas to compare']]);
  });

  it('says so when rows of formulas replace columns and nearly every cell is a change of its own', () => {
    const grid = (formula: (c: number, r: number) => string) => (s: ReturnType<Book['sheet']>) => {
      for (let c = 0; c < 50; c++) for (let r = 0; r < 50; r++) s.set(`${XLSX.utils.encode_col(c + 5)}${r + 1}`, formula(c, r));
    };
    const changes = own(grid((c) => `=$A$1*${c}`), grid((_, r) => `=$A$1+${r}`));
    expect(changes.map((c) => [c.cell, c.detail])).toEqual([['', 'Too many different formulas to compare']]);
  });

  describe('array formulas', () => {
    type Arrays = Array<[range: string, formula: string]>;
    const sheet = (arrays: Arrays) => {
      const wb = parse((b) => { b.sheet('Other').set('A1', 1); b.sheet('S').set('A1', 1); });
      const list = new OwnFormulaList();
      const s = wb.sheets.find((x) => x.sheetName === 'S')!;
      const references: SheetReference[] = [];
      for (const [range, formula] of arrays) {
        const cell = range.split(':')[0];
        if (formula.startsWith('Other!')) references.push({ targetWorkbook: null, targetSheet: 'Other', cells: ['A1'], formula, sourceCell: cell, outputCells: range });
        else list.add(cell, formula, [formula.replace(/[*(].*|SUM/g, '')], [], range);
      }
      return { ...wb, sheets: wb.sheets.map((x) => (x === s ? { ...s, references, ownFormulas: list.result() } : x)) };
    };
    const rows = (before: Arrays, after: Arrays) => compareVersions(sheet(before), sheet(after)).filter((c) => c.kind === 'own-formula').map((c) => [c.cell, c.before, c.after]);

    it('shows the text of the array that changed, not of one like it', () => {
      expect(rows([['C1:C2', 'A1:A2'], ['C3:C4', 'A3:A4']], [['C1:C2', 'A1:A2'], ['C3:C4', 'A3:A4*2']])).toEqual([['C3:C4', 'A3:A4', 'A3:A4*2']]);
    });

    it('notices one that moved along with what it reads', () => {
      expect(rows([['C1:C3', 'A1:A3']], [['C2:C4', 'A2:A4']])).toEqual([['C1', 'A1:A3', undefined], ['C2:C3', 'A1:A3', 'A2:A4'], ['C4', undefined, 'A2:A4']]);
    });

    it('leaves all cells of one that now reads another sheet to the other list', () => {
      expect(rows([['C1:C3', 'A1:A3*2']], [['C1:C3', 'Other!A1:A3*2']])).toEqual([]);
      expect(rows([['C1:C3', 'Other!A1:A3*2']], [['C1:C3', 'A1:A3*2']])).toEqual([]);
    });
  });

  it('agrees with comparing cell by cell', () => {
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const kinds = [(c: string, r: number) => `=${c}${r + 30}*$A$40`, (c: string, r: number) => `=SUM(${c}$30:${c}${r + 30})`, () => '=$A$41+1', () => null];
    for (let round = 0; round < 10; round++) {
      const sheet = () => {
        const cells = new Map<string, string>();
        // Blocks of one formula, later ones over earlier ones
        for (let k = 0; k < 6; k++) {
          const kind = kinds[next(4)], c0 = next(5), r0 = 1 + next(12);
          for (let c = c0; c < c0 + 1 + next(3); c++) {
            for (let r = r0; r < r0 + 1 + next(8); r++) {
              const name = 'CDEFGHIJ'[c], text = kind(name, r);
              if (text) cells.set(`${name}${r}`, text); else cells.delete(`${name}${r}`);
            }
          }
        }
        return cells;
      };
      const a = sheet(), b = sheet();
      const fill = (cells: Map<string, string>) => (s: ReturnType<Book['sheet']>) => { s.set('A1', 1); for (const [cell, f] of cells) s.set(cell, f); };
      const changes = own(fill(a), fill(b));
      const expected = [...new Set([...a.keys(), ...b.keys()])].filter((cell) => a.get(cell) !== b.get(cell)).sort();
      const listed = changes.flatMap((c) => {
        const box = rangeBox(c.cell)!;
        return Array.from({ length: box.c2 - box.c1 + 1 }, (_, i) => Array.from({ length: box.r2 - box.r1 + 1 }, (_, j) => `${'ABCDEFGHIJKL'[box.c1 - 1 + i]}${box.r1 + j}`)).flat();
      }).sort();
      expect(listed).toEqual(expected);
      for (const c of changes) {
        const first = c.cell.split(':')[0];
        expect([c.before, c.after]).toEqual([a.get(first)?.slice(1), b.get(first)?.slice(1)]);
      }
    }
  });
});

describe('changedSheets', () => {
  it('counts the changes on each sheet of the new version, and leaves out sheets that are gone and names', () => {
    const before = parse((b) => { base(b); b.sheet('Old').set('A1', '=Inputs!A1'); });
    const next = parse((b) => {
      b.sheet('Inputs').set('A1', 1).set('A2', 2);
      b.sheet('Model').set('B2', '=Inputs!A2*2').set('B3', '=B2+1');
    });
    const changes = compareVersions(before, next);
    expect(changes.some((c) => c.sheet === 'Old')).toBe(true);
    expect([...changedSheets([{ workbook: 'Plan.xlsx', changes }])]).toEqual([['Plan.xlsx::Model', 1]]);
  });
});

describe('changedLinks', () => {
  const marksOf = (before: WorkbookFile, next: WorkbookFile, others: WorkbookFile[] = [], names = false, tables = false) => {
    const { edges } = connectSheets([next, ...others], new Set(), names, tables);
    const short = (id: string) => id.replace('Plan.xlsx::', '');
    const marks = changedLinks([{ workbook: 'Plan.xlsx', changes: compareVersions(before, next) }], edges);
    return Object.fromEntries(edges.flatMap((e) => (marks.has(e.id) ? [[`${short(e.source)} > ${short(e.target)}`, marks.get(e.id)]] : [])));
  };

  it('tells a new link from one with a changed formula, and leaves the rest', () => {
    const before = parse((b) => { base(b); b.sheet('Rates').set('A1', 1); b.sheet('Same').set('A1', '=Inputs!A1'); });
    const next = parse((b) => {
      b.sheet('Inputs').set('A1', 1).set('A2', 2);
      b.sheet('Model').set('B2', '=Inputs!A1*Rates!A1').set('B3', '=B2+1');
      b.sheet('Rates').set('A1', 1);
      b.sheet('Same').set('A1', '=Inputs!A1');
      b.sheet('Report').set('A1', '=Model!B2');
    });
    expect(marksOf(before, next)).toEqual({ 'Inputs > Model': 'changed', 'Rates > Model': 'new', 'Model > Report': 'new' });
    expect(marksOf(next, next)).toEqual({});
  });

  it('marks a changed column that is listed as one range', () => {
    const column = (factor: number) => parse((b) => {
      b.sheet('Inputs').set('A1', 1);
      const model = b.sheet('Model');
      for (let r = 1; r <= 6; r++) model.set(`B${r}`, `=Inputs!A${r}*${factor}`);
    });
    expect(marksOf(column(2), column(3))).toEqual({ 'Inputs > Model': 'changed' });
  });

  it('marks links to other files, and through names on the graph', () => {
    const file = (other: string) => parse((b) => {
      b.sheet('Inputs').set('A1', 1);
      b.sheet('Model').set('A1', other).set('A2', '=Inputs!A1');
      b.name('Rate', 'Inputs!$A$1');
    });
    const rates = { ...parse((b) => { b.sheet('Tax').set('A1', 1); }), id: 'Rates.xlsx', name: 'Rates.xlsx', originalName: 'Rates.xlsx' };
    const before = file('=1+1'), next = file("='[Rates.xlsx]Tax'!A1");
    expect(marksOf(before, next)).toEqual({ '[file]Rates.xlsx > Model': 'new' });
    expect(marksOf(before, next, [rates])).toEqual({ 'Rates.xlsx::Tax > Model': 'new' });
    const named = parse((b) => { b.sheet('Inputs').set('A1', 1); b.sheet('Model').set('A1', '=Rate').set('A2', 1); b.name('Rate', 'Inputs!$A$1'); });
    const none = parse((b) => { b.sheet('Inputs').set('A1', 1); b.sheet('Model').set('A1', 1).set('A2', 1); b.name('Rate', 'Inputs!$A$1'); });
    expect(Object.values(marksOf(none, named, [], true))).toEqual(['new', 'new']);
  });

  it('keeps a link that was there apart from a new one made by the same cell', () => {
    const model = (formula: string) => parse((b) => {
      b.sheet('Inputs').set('A1', 1);
      b.sheet('Costs').set('A1', 1);
      b.sheet('Model').set('A1', formula);
      b.name('Rate', 'Inputs!$A$1');
    });
    expect(marksOf(model('=Rate'), model('=Rate+Costs!A1'), [], true)).toEqual({
      'Inputs > [nr]Rate': 'changed', '[nr]Rate > Model': 'changed', 'Costs > Model': 'new',
    });
    // One node stands for a file that isn't loaded
    const tax = model("='[Rates.xlsx]Tax'!A1"), both = model("='[Rates.xlsx]Tax'!A1+'[Rates.xlsx]Profit'!A1");
    expect(marksOf(tax, both)).toEqual({ '[file]Rates.xlsx > Model': 'changed' });
  });

  it('marks a new link to every sheet between the ends of a span', () => {
    const file = (formula: string) => parse((b) => { b.sheet('Model').set('A1', formula); });
    const budget = { ...parse((b) => { for (const month of ['Jan', 'Feb', 'Mar']) b.sheet(month).set('A1', 1); }), id: 'Budget.xlsx', name: 'Budget.xlsx', originalName: 'Budget.xlsx' };
    expect(marksOf(file('=1+1'), file('=SUM([Budget.xlsx]Jan:Mar!A1)'), [budget])).toEqual({
      'Budget.xlsx::Jan > Model': 'new', 'Budget.xlsx::Feb > Model': 'new', 'Budget.xlsx::Mar > Model': 'new',
    });
  });

  it('marks a new link to each loaded copy of a file', () => {
    const file = (other: string) => parse((b) => { b.sheet('Model').set('A1', other); });
    const copy = (name: string) => ({ ...parse((b) => { b.sheet('Tax').set('A1', 1); }), id: name, name, originalName: 'Rates.xlsx' });
    expect(marksOf(file('=1+1'), file("='[Rates.xlsx]Tax'!A1"), [copy('Rates.xlsx'), copy('Rates (2).xlsx')])).toEqual({
      'Rates.xlsx::Tax > Model': 'new', 'Rates (2).xlsx::Tax > Model': 'new',
    });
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
