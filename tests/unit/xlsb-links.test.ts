import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseFileFromBuffer } from '../../src/lib/importFile';
import { numberXlsbLinks } from '../../src/lib/xlsbLinks';

// SheetJS writes no formulas in this format, and no links to other files. So
// these tests have it write a plain workbook, then put formulas in and turn three
// of its sheets into sheets of two linked workbooks, by the record ([MS-XLSB] 2.4).

const bytesOf = (...parts: Array<number[] | Uint8Array>) => Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
const wide = (s: string) => bytesOf(u32(s.length), [...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]));
const record = (type: number, data: Uint8Array | number[] = []) => {
  const size: number[] = [];
  let left = data.length;
  do { size.push((left & 0x7f) | (left > 0x7f ? 0x80 : 0)); left >>= 7; } while (left);
  return bytesOf(type < 0x80 ? [type] : [(type & 0x7f) | 0x80, type >> 7], size, data);
};

function* records(data: Uint8Array) {
  for (let at = 0; at < data.length;) {
    const start = at;
    let type = data[at++];
    if (type & 0x80) type = (type & 0x7f) | ((data[at++] & 0x7f) << 7);
    let size = 0;
    for (let i = 0, more = true; more && i < 4; i++) { more = (data[at] & 0x80) !== 0; size |= (data[at++] & 0x7f) << (7 * i); }
    yield { type, body: data.subarray(at, at + size), whole: data.subarray(start, at + size) };
    at += size;
  }
}

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const u16 = (n: number) => [n & 0xff, n >> 8];
/** Formula tokens ([MS-XLSB] 2.5.97); SheetJS lists the workbook's sheets from the third reference on. */
const cellOn = (sheet: number, row: number, col: number) => [0x5a, ...u16(sheet + 2), ...u32(row), ...u16(col | 0xc000)];
const sumOn = (sheet: number, row: number, col: number) => [0x5b, ...u16(sheet + 2), ...u32(0), ...u32(row), ...u16(0xc000), ...u16(col | 0xc000), 0x19, 0x10, 0, 0];
const TIMES_2 = [0x1e, 2, 0, 0x05];
const formulaCell = (tokens: number[]) => record(0x09, bytesOf(u32(0), u32(0), new Uint8Array(8), [0, 0], u32(tokens.length), tokens, u32(0)));

function linkedWorkbook(external = true, self = true): Uint8Array {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, { '!ref': 'A1', A1: { t: 'n', v: 10 } }, 'Inputs');
  XLSX.utils.book_append_sheet(book, {
    '!ref': 'A1:A4', A1: { t: 'n', v: 1 }, A2: { t: 'n', v: 1 }, A3: { t: 'n', v: 1 }, A4: { t: 'n', v: 1 },
  }, 'Model');
  for (const name of ['FX Rates', 'Q1', 'Data']) XLSX.utils.book_append_sheet(book, { '!ref': 'A1', A1: { t: 'n', v: 1 } }, name);
  book.Workbook = { Names: [{ Name: 'FirstRate', Ref: "'FX Rates'!$A$1" }] };
  const zip = XLSX.CFB.read(new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsb' }) as ArrayBuffer), { type: 'array' });
  // Inputs!A1 or 'FX Rates'!A2, SUM('FX Rates'!A1:B2), Q1!C3*2 and Data!B2
  const formulas = [self ? cellOn(0, 0, 0) : cellOn(2, 1, 0), sumOn(2, 1, 1), [...cellOn(3, 2, 2), ...TIMES_2], cellOn(4, 1, 1)];
  const model = XLSX.CFB.find(zip, '/xl/worksheets/sheet2.bin')!;
  const cells = [...records(Uint8Array.from(model.content as ArrayLike<number>))].map((r) => (r.type === 0x02 || r.type === 0x0d ? formulaCell(formulas.shift()!) : r.whole));
  model.content = bytesOf(...cells) as never;
  model.size = model.content.length;
  if (!external) return Uint8Array.from(XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' }) as unknown as ArrayLike<number>);

  const part = (path: string) => XLSX.CFB.find(zip, path)!;
  const put = (path: string, content: Uint8Array) => {
    const entry = XLSX.CFB.find(zip, path);
    if (entry) { entry.content = content as never; entry.size = content.length; } else XLSX.CFB.utils.cfb_add(zip, path, content);
  };
  const text = (s: string) => new TextEncoder().encode(s);

  const out: Uint8Array[] = [];
  let sheets = 0;
  for (const { type, body, whole } of records(Uint8Array.from(part('/xl/workbook.bin').content as ArrayLike<number>))) {
    if (type === 0x9c && ++sheets > 2) continue;
    if (type === 0x165 && !self) continue;
    if (type === 0x16a) {
      // The linked files' sheets were 2 to 4 of this workbook
      const books = self ? 1 : 0;
      const place: Record<number, number[]> = { 2: [books, 0], 3: [books, 1], 4: [books + 1, 0] };
      const view = new DataView(body.slice().buffer);
      const entries: number[] = [];
      for (let i = 0; i < view.getUint32(0, true); i++) {
        const [, first, last] = [0, 4, 8].map((o) => view.getInt32(4 + i * 12 + o, true));
        const moved = place[first];
        entries.push(...(moved ? [...u32(moved[0]), ...u32(moved[1]), ...u32(moved[1])] : [...u32(0), ...u32(first), ...u32(last)]));
      }
      out.push(record(0x163, wide('rLink1')), record(0x163, wide('rLink2')), record(0x16a, bytesOf(u32(view.getUint32(0, true)), entries)));
    } else out.push(whole);
  }
  put('/xl/workbook.bin', bytesOf(...out));
  const rels = new TextDecoder().decode(Uint8Array.from(part('/xl/_rels/workbook.bin.rels').content as ArrayLike<number>));
  put('/xl/_rels/workbook.bin.rels', text(rels.replace('</Relationships>', [1, 2].map((n) => `<Relationship Id="rLink${n}" Type="${REL}/externalLink" Target="externalLinks/externalLink${n}.bin"/>`).join('') + '</Relationships>')));
  [['file:///C:/Models/Rates.xlsb', 'FX Rates', 'Q1'], ['Other%20Book.xlsx', 'Data']].forEach(([target, ...names], i) => {
    put(`/xl/externalLinks/externalLink${i + 1}.bin`, bytesOf(
      record(0x168, bytesOf([0, 0], wide('rId1'), u32(0xffffffff))), record(0x167, bytesOf(u32(names.length), ...names.map(wide))), record(0x24c),
    ));
    put(`/xl/externalLinks/_rels/externalLink${i + 1}.bin.rels`, text(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"> <Relationship Id="rId2" Type="${REL}/externalLinkPath" Target="file:///elsewhere/Old.xlsb" TargetMode="External"/><Relationship Id="rId1" Type="${REL}/externalLinkPath" Target="${target}" TargetMode="External"/></Relationships>`));
  });
  return Uint8Array.from(XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' }) as unknown as ArrayLike<number>);
}

const load = (bytes: Uint8Array) => parseFileFromBuffer(bytes.slice().buffer, 'Model.xlsb', 'm');
const reads = (bytes: Uint8Array) => load(bytes).sheets.find((s) => s.sheetName === 'Model')!.references.map((r) => [r.sourceCell, r.targetWorkbook, r.targetSheet, r.cells.join()]);

describe('links to other files in an .xlsb', () => {
  it('names the file each formula reads', () => {
    expect(reads(linkedWorkbook())).toEqual([
      ['A1', null, 'Inputs', 'A1'],
      ['A2', 'Rates.xlsb', 'FX Rates', 'A1:B2'],
      ['A3', 'Rates.xlsb', 'Q1', 'C3'],
      ['A4', 'Other Book.xlsx', 'Data', 'B2'],
    ]);
  });

  it('follows a name into the other file', () => {
    expect(load(linkedWorkbook()).namedRanges).toMatchObject([{ name: 'FirstRate', targetWorkbook: 'Rates.xlsb', targetSheet: 'FX Rates', cells: '$A$1' }]);
  });

  it('works when the workbook never reads its own sheets', () => {
    expect(reads(linkedWorkbook(true, false))[0]).toEqual(['A1', 'Rates.xlsb', 'FX Rates', 'A2']);
  });

  it('keeps only the sheets that are in the file', () => {
    const model = load(linkedWorkbook());
    expect(model.sheets.map((s) => s.sheetName)).toEqual(['Inputs', 'Model']);
    expect(model.linkTargets).toEqual([{ file: 'Rates.xlsb', path: 'file:///C:/Models/Rates.xlsb' }, { file: 'Other Book.xlsx', path: 'Other Book.xlsx' }]);
  });

  it('finds the links in a file whose list of parts is long', () => {
    // The first part, listed 20 times more with a long remark each
    const file = linkedWorkbook();
    const end = file.length - 22;
    const view = new DataView(file.buffer);
    const list = view.getUint32(end + 16, true);
    const entry = bytesOf(file.subarray(list, list + 46 + view.getUint16(list + 28, true)), new Uint8Array(60_000));
    new DataView(entry.buffer).setUint16(32, 60_000, true);
    const more = 20;
    const long = new Uint8Array(file.length + more * entry.length);
    long.set(file.subarray(0, end));
    for (let i = 0; i < more; i++) long.set(entry, end + i * entry.length);
    long.set(file.subarray(end), long.length - 22);
    const last = new DataView(long.buffer, long.length - 22);
    const count = view.getUint16(end + 10, true) + more;
    last.setUint16(8, count, true);
    last.setUint16(10, count, true);
    last.setUint32(12, view.getUint32(end + 12, true) + more * entry.length, true);
    expect(numberXlsbLinks(long)?.links.size).toBe(2);
  });

  it('leaves a file without links to other files alone', () => {
    expect(numberXlsbLinks(linkedWorkbook(false))).toBeNull();
    expect(numberXlsbLinks(new Uint8Array([0x50, 0x4b, 3, 4]))).toBeNull();
    const plain = linkedWorkbook(false);
    expect(load(plain).sheets).toHaveLength(5);
    expect(reads(plain).map((r) => r[2])).toEqual(['Inputs', 'FX Rates', 'Q1', 'Data']);
  });
});

describe('charts and text boxes in an .xlsb', () => {
  /** The workbook with a drawing on its Model sheet. */
  const withDrawing = (file: Uint8Array) => {
    const zip = XLSX.CFB.read(file, { type: 'array' });
    const put = (path: string, xml: string) => XLSX.CFB.utils.cfb_add(zip, path, new TextEncoder().encode(xml));
    const rel = (path: string, id: string, type: string, target: string) =>
      put(path, `<Relationships><Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/></Relationships>`);
    const anchor = (col: number, body: string) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:row>1</xdr:row></xdr:from>${body}</xdr:twoCellAnchor>`;
    rel('/xl/worksheets/_rels/sheet2.bin.rels', 'rId1', 'drawing', '../drawings/drawing1.xml');
    rel('/xl/drawings/_rels/drawing1.xml.rels', 'rId1', 'chart', '../charts/chart1.xml');
    put('/xl/drawings/drawing1.xml', `<xdr:wsDr>${anchor(5, '<xdr:graphicFrame><c:chart r:id="rId1"/></xdr:graphicFrame>')}${anchor(1, '<xdr:sp macro="" textlink="Inputs!$A$3"></xdr:sp>')}</xdr:wsDr>`);
    put('/xl/charts/chart1.xml', '<c:chartSpace><c:chart><c:title><a:t>Rates</a:t></c:title><c:plotArea><c:f>Inputs!$A$1:$A$2</c:f><c:f>[1]Q1!$A$1:$A$2</c:f></c:plotArea></c:chart></c:chartSpace>');
    return Uint8Array.from(XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' }) as unknown as ArrayLike<number>);
  };

  it('links the sheet to what they read, in this workbook and in others', () => {
    expect(reads(withDrawing(linkedWorkbook())).filter(([cell]) => cell!.includes(' at '))).toEqual([
      ['Chart “Rates” at F2', null, 'Inputs', '$A$1:$A$2'],
      ['Chart “Rates” at F2', 'Rates.xlsb', 'Q1', '$A$1:$A$2'],
      ['Text box at B2', null, 'Inputs', '$A$3'],
    ]);
  });

  it('reads them in a file without links to other files', () => {
    expect(reads(withDrawing(linkedWorkbook(false))).some(([cell]) => cell === 'Text box at B2')).toBe(true);
  });
});
