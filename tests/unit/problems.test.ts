// The problems list: everything in the loaded workbooks that needs a look.
import { describe, expect, it } from 'vitest';
import { findCircularReferences } from '../../src/lib/circular';
import { MAX_ISSUE_CELLS, parseWorkbookFromBuffer } from '../../src/lib/parser';
import { findProblems, PROBLEM_KINDS, problemPlace, problemRows, problemsToCsv, type Problem } from '../../src/lib/problems';
import { Book, toXlsx } from '../fixtures/models/xlsx-writer';
import type { WorkbookFile } from '../../src/types';

function parse(b: Book): WorkbookFile {
  return parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file);
}

function problems(...wbs: WorkbookFile[]): Problem[] {
  return findProblems(wbs, findCircularReferences(wbs));
}

const brief = (p: Problem) => `${p.kind} ${p.workbook}|${p.sheet}|${p.cell}`;

describe('findProblems', () => {
  it('lists #REF! cells and names, and INDIRECT built from other cells, with their formulas', () => {
    const b = new Book('Books.xlsx');
    b.sheet('Taxes').set('B3', '=#REF!*0.2').set('B4', '=INDIRECT("\'"&A1&"\'!B4")').set('B5', '=INDIRECT("Taxes!B3")');
    b.name('Old', '#REF!');
    const list = problems(parse(b));
    expect(list.map(brief)).toEqual([
      'broken Books.xlsx||',
      'broken Books.xlsx|Taxes|B3',
      'indirect Books.xlsx|Taxes|B4',
    ]);
    expect(list[0].detail).toBe('The name Old refers to #REF!');
    expect(list[1].formula).toBe('#REF!*0.2');
  });

  it('lists circular references with their cells', () => {
    const b = new Book('Model.xlsx');
    b.sheet('Debt').set('E12', '=Model!C20*0.05');
    b.sheet('Model').set('C18', 100).set('C19', '=Debt!E12').set('C20', '=C18-C19');
    const [p] = problems(parse(b));
    expect(brief(p)).toBe('circular Model.xlsx|Debt|E12');
    expect(p.detail).toBe('Debt!E12 → Model!C20 → C19 → Debt!E12');
  });

  it('lists each sheet that reads a file that isn’t loaded, once per file, with the stored path', () => {
    const b = new Book('Plan.xlsx');
    b.sheet('P').set('B2', '=[Prior.xlsx]S!A1+[Prior.xlsx]S!A2').set('B3', '=[Prior.xlsx]T!A1').set('B4', '=[Rates.xlsx]R!C3');
    const wb = parse(b);
    wb.linkTargets = wb.linkTargets!.map((t) => t.file === 'Prior.xlsx' ? { ...t, path: 'C:\\Users\\jo\\Desktop\\Prior.xlsx' } : t);
    const list = problems(wb);
    expect(list.map(brief)).toEqual(['missing-file Plan.xlsx|P|B2', 'missing-file Plan.xlsx|P|B4']);
    expect(list[0].detail).toBe('Reads Prior.xlsx (2 references), stored as C:\\Users\\jo\\Desktop\\Prior.xlsx');
    expect(list[1].detail).toBe('Reads Rates.xlsx (1 reference)');
  });

  it('does not list a linked file once it is loaded', () => {
    const plan = new Book('Plan.xlsx');
    plan.sheet('P').set('B2', '=[Rates.xlsx]R!C3');
    const rates = new Book('Rates.xlsx');
    rates.sheet('R').set('C3', 0.05);
    expect(problems(parse(plan), parse(rates))).toEqual([]);
  });

  it('lists sheets hidden in Excel, and files no other loaded file links to', () => {
    const a = new Book('A.xlsx');
    a.sheet('Front').set('A1', 1);
    a.sheet('Do Not Touch').set('A1', 2).hidden = 1;
    a.sheet('Macro').set('A1', 3).hidden = 2;
    const b = new Book('B.xlsx');
    b.sheet('S').set('A1', 1);
    const list = problems(parse(a), parse(b));
    expect(list.map(brief)).toEqual([
      'hidden-sheet A.xlsx|Do Not Touch|',
      'hidden-sheet A.xlsx|Macro|',
      'unlinked-file A.xlsx||',
      'unlinked-file B.xlsx||',
    ]);
    expect(list[1].detail).toMatch(/^Very hidden/);
  });

  it('does not call a single loaded file unlinked', () => {
    const a = new Book('A.xlsx');
    a.sheet('S').set('A1', 1);
    expect(problems(parse(a))).toEqual([]);
  });
});

describe('problemsToCsv', () => {
  it('writes a header and one row per problem, quoting and defusing fields', () => {
    const csv = problemsToCsv([
      { kind: 'broken', workbook: 'Books.xlsx', sheet: 'Taxes', cell: 'B3', detail: 'The formula has a #REF! error', formula: '#REF!*0.2' },
      { kind: 'missing-file', workbook: 'Plan.xlsx', sheet: 'P, Q', cell: 'B2', detail: 'Reads x', formula: '=SUM(1)' },
    ]);
    expect(csv.split('\r\n')).toEqual([
      'Problem,Workbook,Sheet,Cell,Details,Formula',
      'Broken references (#REF!),Books.xlsx,Taxes,B3,The formula has a #REF! error,#REF!*0.2',
      'Links to files not loaded,Plan.xlsx,"P, Q",B2,Reads x,\'=SUM(1)',
      '',
    ]);
  });
});

describe('many flagged cells', () => {
  it('lists the first cells of a sheet and counts the rest', () => {
    const b = new Book('Big.xlsx');
    const s = b.sheet('S');
    for (let r = 1; r <= MAX_ISSUE_CELLS + 3; r++) s.set(`A${r}`, '=#REF!+#REF!');
    const list = problems(parse(b));
    expect(list).toHaveLength(MAX_ISSUE_CELLS + 1);
    expect(list.at(-1)!.detail).toBe('3 more cells like this on the sheet');
  });
});

describe('what a row says', () => {
  it('shows the formula, or how a sheet is hidden, and leaves the shared explanation to the heading', () => {
    const b = new Book('Book.xlsx');
    b.sheet('S').set('A1', '=INDIRECT(B1)').set('A2', '=#REF!*2');
    b.sheet('Old').set('A1', 1).hidden = 1;
    b.sheet('Macro').set('A1', 1).hidden = 2;
    const list = problems(parse(b));
    expect(list.map((p) => `${p.kind}: ${p.note}`)).toEqual([
      'broken: =#REF!*2', 'indirect: =INDIRECT(B1)', 'hidden-sheet: Hidden', 'hidden-sheet: Very hidden',
    ]);
    // The CSV has no headings, so its rows keep the whole explanation
    expect(problemsToCsv(list)).toContain('INDIRECT reads an address built from other cells');
  });
});

describe('problemRows', () => {
  it('shows a formula filled into other cells once, and keeps the CSV cell by cell', () => {
    const b = new Book('Book.xlsx');
    const s = b.sheet('S');
    for (let r = 5; r <= 14; r++) s.set(`J${r}`, `=INDIRECT($K$3&"!E"&A${r})`);
    s.set('J16', '=INDIRECT(A16)').set('L5', '=INDIRECT($K$3&"!E"&C5)');
    b.sheet('T').set('J5', '=INDIRECT($K$3&"!E"&A5)').set('B1', '=#REF!+1').set('B2', '=#REF!+1');
    b.name('Old', '#REF!');
    const list = problems(parse(b));
    const rows = (kind: string) => problemRows(list.filter((p) => p.kind === kind)).map(({ problem: p, count }) => `${p.sheet}!${p.cell} ${count} ${p.formula}`);
    expect(rows('indirect')).toEqual(['S!J5:J14 10 INDIRECT($K$3&"!E"&A5)', 'S!L5 1 INDIRECT($K$3&"!E"&C5)', 'S!J16 1 INDIRECT(A16)', 'T!J5 1 INDIRECT($K$3&"!E"&A5)']);
    expect(rows('broken')).toEqual(['! 1 #REF!', 'T!B1:B2 2 #REF!+1']);
    expect(problemsToCsv(list).split('\r\n').filter((l) => l.startsWith('INDIRECT'))).toHaveLength(13);
  });
});

describe('problemRows for files not loaded', () => {
  it('shows each file once, with the sheets that read it and where it was', () => {
    const model = new Book('Model.xlsx');
    for (const name of ['P', 'Q', 'R', 'S', 'T']) model.sheet(name).set('B2', '=[Rates.xlsx]R!C3').set('B3', name < 'R' ? '=[Costs.xlsx]C!A1' : 1);
    const report = new Book('Report.xlsx');
    report.sheet('All').set('A1', '=[costs.xlsx]C!A1').set('A2', '=[Übersicht.xlsx]C!A1');
    report.sheet('More').set('A1', `=[${'Übersicht'.normalize('NFD')}.xlsx]C!A1`);
    const books = [parse(model), parse(report)];
    books[0].linkTargets = [{ file: 'Rates.xlsx', path: 'C:\\Group\\Rates.xlsx' }];
    const list = problems(...books).filter((p) => p.kind === 'missing-file');
    expect(problemRows(list).map(({ problem: p, count }) => `${p.missing!.file} ${p.sheet}!${p.cell} ${count}: ${p.note}`)).toEqual([
      'Rates.xlsx P!B2 5: Read by P, Q, R and 2 more in Model.xlsx (5 references). It was at C:\\Group\\Rates.xlsx',
      'Costs.xlsx P!B3 3: Read by Model.xlsx › P, Model.xlsx › Q and Report.xlsx › All (3 references)',
      'Übersicht.xlsx All!A2 2: Read by All and More in Report.xlsx (2 references)',
    ]);
    // The CSV keeps a line for each sheet
    expect(problemsToCsv(list).trimEnd().split('\r\n')).toHaveLength(11);
    expect(problemRows(list.slice(0, 1))[0].problem.note).toMatch(/^Read by P in Model.xlsx \(1 reference\)/);
  });
});

describe('problemRows for circular references', () => {
  it('shows a loop copied across the months once, and one that runs differently apart', () => {
    const b = new Book('Model.xlsx');
    const debt = b.sheet('Debt'), cash = b.sheet('Cash');
    for (const c of 'CDEFGH') {
      debt.set(`${c}5`, `=Cash!${c}9*0.05`);
      cash.set(`${c}8`, `=Debt!${c}5`).set(`${c}9`, c === 'F' ? `=Debt!${c}5+1` : `=${c}8+1`);
    }
    // The same shape on another sheet stands apart
    b.sheet('Tax').set('C5', '=C6').set('C6', '=C5');
    b.sheet('Fees').set('C5', '=C6').set('C6', '=C5').set('C9', '=C10').set('C10', '=C9');
    const list = problems(parse(b));
    expect(list).toHaveLength(9);
    expect(problemRows(list).map(({ problem: p, count }) => `${p.sheet}!${p.cell} ${count} ${p.detail}`)).toEqual([
      'Debt!C5:E5 3 Debt!C5 → Cash!C9 → C8 → Debt!C5',
      'Debt!G5:H5 2 Debt!G5 → Cash!G9 → G8 → Debt!G5',
      'Debt!F5 1 Debt!F5 → Cash!F9 → Debt!F5',
      'Tax!C5 1 Tax!C5 → C6 → C5',
      'Fees!C5 1 Fees!C5 → C6 → C5',
      'Fees!C9 1 Fees!C9 → C10 → C9',
    ]);
    expect(problemsToCsv(list).split('\r\n').filter((l) => l.startsWith('Circular'))).toHaveLength(9);
  });
});

describe('where a problem is', () => {
  it('names an Excel cell as Sheet!B3', () => {
    expect(problemPlace({ workbook: 'Book.xlsx', sheet: 'Data', cell: 'B3' })).toBe('Book.xlsx › Data!B3')
    expect(problemPlace({ workbook: 'Book.xlsx', sheet: 'Data', cell: '' })).toBe('Book.xlsx › Data')
    expect(problemPlace({ workbook: 'Book.xlsx', sheet: '', cell: '' })).toBe('Book.xlsx')
  })

  it('names the part of an Access object that reads, not as a cell', () => {
    expect(problemPlace({ workbook: 'Claims_FE.accdb', sheet: 'xlsExposure', cell: 'linked table' })).toBe('Claims_FE.accdb › xlsExposure (linked\u00a0table)')
    expect(problemPlace({ workbook: 'Claims_FE.accdb', sheet: 'qapp_Archive', cell: 'INSERT INTO' })).toBe('Claims_FE.accdb › qapp_Archive (INSERT\u00a0INTO)')
  })

  it('explains missing files for queries as well as formulas', () => {
    expect(PROBLEM_KINDS['missing-file'].about).not.toMatch(/^Formulas read a workbook/)
  })
})
