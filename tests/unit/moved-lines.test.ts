// Rows and columns added or removed between two versions, and the formulas that only moved with them.
import { describe, expect, it } from 'vitest';
import { compareVersions, type Change } from '../../src/lib/changes';
import { parseWorkbookFromBuffer } from '../../src/lib/parser';
import { rewriteReferences } from '../../src/lib/shiftFormula';
import { Book, colName, toXlsx } from '../fixtures/models/xlsx-writer';
import type { WorkbookFile } from '../../src/types';

function parse(build: (b: Book) => void): WorkbookFile {
  const b = new Book('Plan.xlsx');
  build(b);
  return parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file);
}
const compare = (a: (b: Book) => void, b: (b: Book) => void) => compareVersions(parse(a), parse(b));
const brief = (c: Change) => `${c.kind} ${c.sheet}|${c.cell}|${c.before ?? c.detail}|${c.after ?? ''}`;

/** Inputs with a label and a rate on each line, and a model that reads each rate by its address. */
const inputs = (labels: string[], reading = labels, factor: Record<string, number> = {}) => (b: Book) => {
  const rates = b.sheet('Inputs');
  labels.forEach((label, i) => rates.set(`A${i + 1}`, label).set(`B${i + 1}`, i * 3 + label.length));
  const model = b.sheet('Model');
  reading.forEach((label, i) => model.set(`A${i + 1}`, label).set(`B${i + 1}`, `=Inputs!B${labels.indexOf(label) + 1}*${factor[label] ?? 2}`));
  model.set('D1', `=SUM(Inputs!$B$1:$B$${labels.length})`);
};
const six = ['Growth', 'Inflation', 'Tax', 'Churn', 'Price', 'Volume'];

describe('added and removed lines', () => {
  it('lists a row added to an inputs sheet once, not every formula that reads below it', () => {
    const next = [...six.slice(0, 2), 'Discount', ...six.slice(2)];
    expect(compare(inputs(six), inputs(next, six)).map(brief)).toEqual(['lines Inputs||Row 3 added|']);
  });

  it('lists removed rows by their old numbers', () => {
    const next = six.filter((l) => l !== 'Tax' && l !== 'Churn');
    const before = (b: Book) => inputs(six, next)(b);
    expect(compare(before, inputs(next)).map(brief)).toEqual(['lines Inputs||Rows 3 to 4 of the old version removed|']);
  });

  it('still lists the formula that really changed', () => {
    const next = [...six.slice(0, 2), 'Discount', ...six.slice(2)];
    expect(compare(inputs(six), inputs(next, six, { Price: 3 })).map(brief)).toEqual(['lines Inputs||Row 3 added|', 'formula Model|B5|Inputs!B6*2|Inputs!B6*3']);
  });

  it('follows two places on one sheet, and names that point below them', () => {
    const next = ['Start', ...six.slice(0, 3), 'Discount', 'Rebate', ...six.slice(3)];
    const named = (labels: string[]) => (b: Book) => { inputs(labels, six)(b); b.name('Volume', `Inputs!$B$${labels.indexOf('Volume') + 1}`); };
    expect(compare(named(six), named(next)).map(brief)).toEqual([
      'lines Inputs||Row 1 added|', 'lines Inputs||Rows 5 to 6 added|',
      // Excel starts the range a row lower too when a row is put above it; here it starts at row 1 still
      'formula Model|D1|SUM(Inputs!$B$2:$B$9)|SUM(Inputs!$B$1:$B$9)',
    ]);
  });

  /** Months across the top, and a line of formulas for each item under them. */
  const months = (names: string[]) => (b: Book) => {
    const s = b.sheet('Budget');
    names.forEach((name, i) => {
      const c = colName(i + 1);
      s.set(`${c}1`, name).set(`${c}2`, name.length * 7 + i).set(`${c}3`, `=${c}2*1.1`).set(`${c}4`, `=${c}3-${c}2`);
    });
    const end = colName(names.length);
    s.set(`${colName(names.length + 1)}1`, 'Year').set(`${colName(names.length + 1)}3`, `=SUM(B3:${end}3)`);
  };

  it('knows an added column, whose own formulas are new', () => {
    const changes = compare(months(['January', 'March', 'April', 'May']), months(['January', 'February', 'March', 'April', 'May']));
    expect(changes[0]).toMatchObject({ kind: 'lines', sheet: 'Budget', detail: 'Column C added' });
    expect(changes.slice(1).map(brief)).toEqual(['own-formula Budget|C3|New formula|C2*1.1', 'own-formula Budget|C4|New formula|C3-C2', 'count Budget||11 formulas, was 9|']);
  });

  /** A table of lines with a formula each and a total under them. */
  const table = (items: string[], total = items.length + 1) => (b: Book) => {
    const s = b.sheet('Lines').set('A1', 'Item');
    items.forEach((item, i) => s.set(`A${i + 2}`, item).set(`B${i + 2}`, item.length).set(`C${i + 2}`, `=B${i + 2}*2`));
    s.set(`A${items.length + 2}`, 'Total').set(`C${items.length + 2}`, `=SUM(C2:C${total})`);
  };

  it('lists a total that leaves the added row out', () => {
    const next = [...six, 'Freight'];
    expect(compare(table(six), table(next)).map((c) => c.kind)).toEqual(['lines', 'own-formula', 'own-formula', 'count']);
    expect(compare(table(six), table(next, six.length + 1)).filter((c) => c.kind === 'lines').map((c) => c.detail)).toEqual(['Row 8 added']);
  });

  it('knows a row and a column added at once', () => {
    /** Items down the side, months across, each month growing on the one before, and a total under them. */
    const grid = (side: string[], top: string[]) => (b: Book) => {
      const s = b.sheet('Plan');
      const col = (name: string) => colName(top.indexOf(name)), row = (item: string) => side.indexOf(item) + 1;
      for (const month of ['Jan', 'Feb', 'Mar', 'Apr']) s.set(`${col(month)}${row('Head')}`, month);
      for (const item of six) {
        s.set(`${col('Item')}${row(item)}`, item).set(`${col('Jan')}${row(item)}`, item.length);
        for (const [was, is] of [['Jan', 'Feb'], ['Feb', 'Mar'], ['Mar', 'Apr']]) s.set(`${col(is)}${row(item)}`, `=${col(was)}${row(item)}*1.1`);
      }
      if (side[0] === 'New') s.set('A1', 'Plan for next year');
    };
    const side = ['Head', ...six], top = ['Item', 'Jan', 'Feb', 'Mar', 'Apr'];
    expect(compare(grid(side, top), grid(['New', ...side], ['New', ...top])).map(brief)).toEqual(['lines Plan||Row 1 added|', 'lines Plan||Column A added|']);
    expect(compare(grid(['New', ...side], ['New', ...top]), grid(side, top)).map(brief)).toEqual(['lines Plan||Row 1 of the old version removed|', 'lines Plan||Column A of the old version removed|']);
  });

  it('names the sheet as the new version does, so the entry can open it', () => {
    const next = [...six.slice(0, 2), 'Discount', ...six.slice(2)];
    const after = parse(inputs(next, six));
    after.sheets[0].sheetName = 'INPUTS';
    expect(compareVersions(parse(inputs(six)), after).filter((c) => c.kind === 'lines').map((c) => c.sheet)).toEqual(['INPUTS']);
  });

  it('does not take formulas that slipped by a row for a moved row', () => {
    const slipped = (by: number) => (b: Book) => {
      const data = b.sheet('Data'), model = b.sheet('Model');
      for (let r = 1; r <= 12; r++) data.set(`A${r}`, `Item ${r}`).set(`B${r}`, r);
      for (let r = 2; r <= 10; r++) model.set(`A${r}`, `Item ${r}`).set(`B${r}`, `=Data!B${r + by}`);
    };
    const changes = compare(slipped(0), slipped(1));
    expect(changes.map(brief)).toEqual(['formula Model|B2:B10|Data!B2|Data!B3']);
    expect(compare(slipped(1), slipped(0)).map(brief)).toEqual(['formula Model|B2:B10|Data!B3|Data!B2']);
  });

  it('does not take a window that rolled forward for a moved row', () => {
    const rolled = (last: number) => (b: Book) => {
      const data = b.sheet('Data'), model = b.sheet('Model');
      for (let r = 1; r <= last; r++) data.set(`A${r}`, `Month ${r}`).set(`B${r}`, r * r);
      for (let i = 0; i < 6; i++) model.set(`B${i + 2}`, `=Data!B${last - i}`);
    };
    expect(compare(rolled(20), rolled(21)).map((c) => c.kind)).toEqual(Array(6).fill('formula'));
  });

  it('ends a range that names its sheet twice on the nearest line left', () => {
    const range = (first: number, last: number) => `=SUM(Inputs!B${first}:Inputs!B${last})`;
    const plan = (labels: string[], total: string) => (b: Book) => { inputs(labels, six.filter((l) => l !== 'Tax'))(b); b.sheets.find((s) => s.name === 'Model')!.set('F1', total); };
    expect(compare(plan(six, range(3, 6)), plan(six.filter((l) => l !== 'Tax'), range(3, 5))).map(brief)).toEqual(['lines Inputs||Row 3 of the old version removed|']);
  });

  it('follows running ranges whose ends were on removed rows', () => {
    /** Running sums over the last 11 lines; Excel ends a range on the nearest line left when one of its ends is removed. */
    const running = (kept: number[], change = '') => (b: Book) => {
      const s = b.sheet('Data');
      kept.forEach((line, i) => {
        s.set(`A${i + 1}`, `Line ${line}`).set(`B${i + 1}`, line);
        const first = kept.findIndex((k) => k >= line - 19) + 1, last = kept.findLastIndex((k) => k <= line - 9) + 1;
        if (line >= 20) s.set(`C${i + 1}`, `=SUM(B${first}:B${last})`);
      });
      if (change) s.set('C17', change);
    };
    const all = Array.from({ length: 30 }, (_, i) => i + 1), left = all.filter((l) => l < 2 || l > 4);
    const removed = 'lines Data||Rows 2 to 4 of the old version removed|';
    expect(compare(running(all), running(left)).map(brief)).toEqual([removed]);
    expect(compare(running(all), running(left, '=SUM(B1:B9)')).map(brief)).toEqual([removed, 'own-formula Data|C17|SUM(B1:B8)|SUM(B1:B9)']);
  });

  it('finds nothing but the added and removed rows of a random sheet', () => {
    let seed = 5;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    for (let round = 0; round < 25; round++) {
      // Lines known by an id; formulas point at ids, so moving them is only a matter of numbering
      const lines = Array.from({ length: 30 }, (_, i) => i);
      const formulas = lines.map(() => ({ to: next(30), from: next(30), fixed: next(2) === 1, other: next(3) }));
      const at = next(28) + 1, count = 1 + next(3), removes = next(2) === 1;
      const kept = removes ? lines.filter((i) => i < at || i >= at + count) : lines;
      // What the removed rows were read by would turn into #REF!, so nothing reads them
      const read = (i: number) => (removes && i >= at && i < at + count ? 0 : i);
      const order: Array<number | null> = removes ? kept : [...lines.slice(0, at), ...Array<null>(count).fill(null), ...lines.slice(at)];
      const build = (numbering: Array<number | null>) => (b: Book) => {
        const row = (i: number) => numbering.indexOf(i) + 1;
        const s = b.sheet('Data'), m = b.sheet('Model');
        numbering.forEach((id, i) => {
          s.set(`A${i + 1}`, id === null ? 'New line' : `Line ${id}`);
          if (id === null) return;
          const f = formulas[id];
          const d = f.fixed ? '$' : '';
          if (f.other > 0) s.set(`C${i + 1}`, `=B${d}${row(read(f.to))}+B${row(read(f.from))}*$B$${row(0)}`);
        });
        kept.forEach((id, i) => m.set(`B${i + 1}`, `=Data!A${row(read(formulas[id].to))}&Data!$A${row(id)}`));
      };
      const kinds = compare(build(lines), build(order));
      expect(kinds.filter((c) => c.kind !== 'count').map(brief)).toEqual([expect.stringMatching(removes ? /^lines Data\|\|Rows? .* removed\|$/ : /^lines Data\|\|Rows? .* added\|$/)]);
    }
  });
});

describe('rewriteReferences', () => {
  const seen = (formula: string) => {
    const refs: string[] = [];
    const same = rewriteReferences(formula, (ref, sheet) => { refs.push(sheet === null ? ref : `${sheet}|${ref}`); return ref; });
    expect(same).toBe(formula);
    return refs;
  };

  it('finds each reference with its sheet', () => {
    expect(seen("SUM(A1:$B$2,Jan!C3:D4)+'My ''own'' sheet'!E5*F6")).toEqual(['A1:$B$2', 'Jan|C3:D4', "My 'own' sheet|E5", 'F6']);
    expect(seen('SUM(B:B)+SUM(Jan!$3:4)')).toEqual(['B:B', 'Jan|$3:4']);
    expect(seen("SUM(Jan!A1:Jan!B2)+SUM('My sheet'!A1:'My sheet'!B$2)")).toEqual(['Jan|A1:B2', 'My sheet|A1:B$2']);
    expect(rewriteReferences('SUM(Jan!A1:Jan!B2)*2', () => '#REF!')).toBe('SUM(Jan!#REF!)*2');
  });

  it('leaves other files, runs of sheets, text, names and tables alone', () => {
    expect(seen("[Rates.xlsx]Jan!A1+'[My rates.xlsx]Jan'!B2:B3+SUM(Jan:Mar!C4)+SUM('Jan':'Mar'!C4)+SUM(Jan:'Mar'!C4)+LOG10(D5)&\"E6\"+Sales[Q1]+XFE7+Tax2024x")).toEqual(['D5']);
  });
});
