// Search over sheets, workbooks, names and tables, drawn as nodes or not.
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../src/lib/graph';
import { parseWorkbookFromBuffer } from '../../src/lib/parser';
import { searchModel } from '../../src/lib/search';
import { Book, toXlsx } from '../fixtures/models/xlsx-writer';
import type { WorkbookFile } from '../../src/types';

const parse = (b: Book): WorkbookFile => parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file);

function model(): WorkbookFile {
  const b = new Book('Model.xlsx');
  b.sheet('Inputs').set('A1', 1);
  b.sheet('Debt Schedule').set('A1', '=Inputs!A1*DebtRate').set('A2', "='[Prior.xlsx]Old Debt'!A1");
  b.sheet('Net Debt').set('A1', "='Debt Schedule'!A1");
  b.sheet('Indebted').set('A1', 1);
  b.sheet('Debt').set('A1', 1);
  b.name('DebtRate', 'Inputs!$A$1');
  b.name('DebtCap', '0.6');
  return parse(b);
}
const search = (wbs: WorkbookFile[], query: string, names = false) => {
  const { nodes } = buildGraph(wbs, 'graph', new Set(), names, false, 'LR');
  return searchModel(wbs, nodes, query);
};

describe('searchModel', () => {
  it('puts the whole name first, then its start, then a word in it, then the rest, and sheets before names', () => {
    expect(search([model()], 'debt').map((r) => `${r.kind} ${r.label}`)).toEqual([
      'sheet Debt', 'sheet Debt Schedule', 'name DebtCap', 'name DebtRate', 'sheet Net Debt', 'sheet Indebted',
    ]);
    expect(search([model()], 'debt')[0].nodeIds).toEqual(['Model.xlsx::Debt']);
  });

  it('finds a name while names are not drawn, and leads to the sheet it points at', () => {
    const [rate] = search([model()], 'debtrate');
    expect(rate).toMatchObject({ kind: 'name', label: 'DebtRate', nodeIds: ['Model.xlsx::Inputs'] });
    expect(rate.detail).toContain('Model.xlsx');
  });

  it('follows a name into the loaded workbook it points at, and shows that file for the link number', () => {
    const reader = new Book('Reader.xlsx');
    reader.sheet('Out').set('A1', '=Base');
    reader.name('Base', "'[Model.xlsx]Net Debt'!$A$1");
    const [base] = search([parse(reader), model()], 'base');
    expect(base.nodeIds).toEqual(['Model.xlsx::Net Debt']);
    expect(base.detail).toBe("'[Model.xlsx]Net Debt'!$A$1 · Reader.xlsx");
  });

  it('leads to the name itself once names are drawn', () => {
    const [rate] = search([model()], 'DebtRate', true);
    expect(rate.nodeIds).toHaveLength(1);
    expect(rate.nodeIds[0]).toMatch(/^\[nr\]/);
  });

  it('leads to the node of a name that belongs to one sheet, not to the sheet it points at', () => {
    const b = new Book('Months.xlsx');
    b.sheet('Inputs').set('A1', 1);
    b.sheet('Jan').set('A1', '=Rate');
    b.sheet('Out').set('A1', '=Jan!Rate');
    b.name('Rate', 'Inputs!$A$1', { scope: 'Jan' });
    const [rate] = search([parse(b)], 'rate', true);
    expect(rate).toMatchObject({ kind: 'name', label: 'Rate', nodeIds: ['[nr]Months.xlsx::Jan!Rate'] });
    expect(rate.detail).toContain('only on Jan');
  });

  it('finds a drawn name of a file that is not loaded', () => {
    const b = new Book('Report.xlsx');
    b.sheet('Out').set('A1', "='[Rates.xlsx]'!TaxRate");
    expect(search([parse(b)], 'taxrate')).toEqual([]);
    expect(search([parse(b)], 'taxrate', true)).toMatchObject([{ kind: 'name', label: 'TaxRate', detail: 'Rates.xlsx (not loaded)', nodeIds: ['[nr]Rates.xlsx::TaxRate'] }]);
  });

  it('matches a linked file however its accents are encoded', () => {
    const reader = new Book('Reader.xlsx');
    reader.sheet('Out').set('A1', '=Base');
    reader.name('Base', "'[Cafe\u0301.xlsx]Inputs'!$A$1");
    const cafe = new Book('Caf\u00e9.xlsx');
    cafe.sheet('Inputs').set('A1', 1);
    expect(search([parse(reader), parse(cafe)], 'base')[0].nodeIds).toEqual(['Caf\u00e9.xlsx::Inputs']);
  });

  it('keeps files whose names differ only by case apart', () => {
    const book = (file: string, target: string) => {
      const b = new Book(file);
      b.sheet('Inputs').set('A1', 1);
      b.sheet('Out').set('A1', `=${target}`);
      b.name(target, 'Inputs!$A$1');
      return parse(b);
    };
    const both = [book('Model.xlsx', 'UpperRate'), book('model.xlsx', 'LowerRate')];
    expect(search(both, 'upperrate')[0].nodeIds).toEqual(['Model.xlsx::Inputs']);
    expect(search(both, 'lowerrate')[0].nodeIds).toEqual(['model.xlsx::Inputs']);
    expect(search(both, 'upperrate', true)[0].nodeIds).toEqual(['[nr]Model.xlsx::UpperRate']);
  });

  it('follows a name that stands for a name in another loaded workbook', () => {
    const rates = new Book('Rates.xlsx');
    rates.sheet('Inputs').set('A1', 0.2);
    rates.name('TaxRate', 'Inputs!$A$1');
    const reader = new Book('Reader.xlsx');
    reader.sheet('Out').set('A1', '=Base');
    reader.name('Base', '[Rates.xlsx]!TaxRate');
    expect(search([parse(reader), parse(rates)], 'base')[0].nodeIds).toEqual(['Rates.xlsx::Inputs']);
  });

  it('leads a name of a file that is not loaded to that file, found by its full name', () => {
    const reader = new Book('Reader.xlsx');
    reader.sheet('Out').set('A1', '=Base');
    reader.name('Base', "'[Rates.xlsx]Inputs'!$A$1");
    const only = [parse(reader)];
    expect(search(only, 'base')[0].nodeIds).toEqual(['[file]Rates.xlsx']);
    expect(search(only, 'rates.xlsx')[0]).toMatchObject({ kind: 'file', label: 'Rates.xlsx', nodeIds: ['[file]Rates.xlsx'] });
  });

  it('leads a constant to its whole workbook', () => {
    expect(search([model()], 'debtcap')[0].nodeIds.length).toBeGreaterThan(1);
  });

  it('finds a workbook and a file that is not loaded', () => {
    expect(search([model()], 'model')[0]).toMatchObject({ kind: 'workbook', label: 'Model.xlsx', detail: '5 sheets' });
    expect(search([model()], 'prior')[0]).toMatchObject({ detail: 'Not loaded' });
  });

  it('finds nothing for an empty or unknown query, and reads symbols as text', () => {
    expect(search([model()], '  ')).toEqual([]);
    expect(search([model()], 'zzz')).toEqual([]);
    expect(search([model()], '(.*')).toEqual([]);
    expect(search([], 'debt')).toEqual([]);
  });

  it('counts sheets of one name in two workbooks as two results', () => {
    const other = new Book('Other.xlsx');
    other.sheet('Debt').set('A1', 1);
    expect(search([model(), parse(other)], 'debt').slice(0, 2).map((r) => r.detail)).toEqual(['Model.xlsx', 'Other.xlsx']);
  });

  it('finds a cell by its sheet, as a formula writes it or by part of the name', () => {
    expect(search([model()], "'Debt Schedule'!$A$1")).toEqual([
      { key: 'Model.xlsx::Debt Schedule cell', kind: 'cell', label: 'Debt Schedule!A1', detail: 'Model.xlsx', nodeIds: ['Model.xlsx::Debt Schedule'], cells: 'A1' },
    ]);
    expect(search([model()], 'debt!b2:c4').map((r) => r.label)).toEqual(['Debt!B2:C4', 'Debt Schedule!B2:C4', 'Net Debt!B2:C4', 'Indebted!B2:C4']);
    expect(search([model()], '=inputs!a1')[0]).toMatchObject({ kind: 'cell', label: 'Inputs!A1' });
  });

  it('finds a cell in the file named in brackets only', () => {
    const other = new Book('Other.xlsx');
    other.sheet('Debt').set('A1', 1);
    const both = [model(), parse(other)];
    expect(search(both, 'debt!a1').slice(0, 2).map((r) => r.detail)).toEqual(['Model.xlsx', 'Other.xlsx']);
    for (const typed of ['[Other.xlsx]Debt!A1', "'[other]Debt'!A1"]) expect(search(both, typed).map((r) => r.detail)).toEqual(['Other.xlsx']);
  });

  it('finds a cell in every loaded copy of the file a formula names', () => {
    const copy = { ...model(), name: 'Model (2).xlsx' };
    expect(search([model(), copy], '[Model.xlsx]Inputs!A1').map((r) => r.detail).sort()).toEqual(['Model (2).xlsx', 'Model.xlsx']);
    expect(search([model(), copy], '[Model (2).xlsx]Inputs!A1').map((r) => r.detail)).toEqual(['Model (2).xlsx']);
  });

  it('finds no cell in a file that is not loaded, or where there is none', () => {
    expect(search([model()], 'prior!a1')).toEqual([]);
    for (const typed of ['inputs!', 'inputs!zzzz', '!a1']) expect(search([model()], typed)).toEqual([]);
  });
});
