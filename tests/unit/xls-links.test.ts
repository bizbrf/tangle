import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';
import { parseFileFromBuffer } from '../../src/lib/importFile';
import { linkPath, numberXlsLinks, tidySheetRuns } from '../../src/lib/xlsLinks';
import { buildGraph } from '../../src/lib/graph';

const bytes = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, '../fixtures/xls', name)));
const load = (name: string) => parseFileFromBuffer(bytes(name).slice().buffer, name, name);

describe('links to other files in an old .xls', () => {
  it('names the file each formula reads', () => {
    const model = load('Model.xls');
    const refs = model.sheets.find((s) => s.sheetName === 'Model')!.references;
    expect(refs.filter((r) => !r.namedRangeName).map((r) => [r.sourceCell, r.targetWorkbook, r.targetSheet, r.cells.join()])).toEqual([
      ['A1', 'Rates.xls', 'FX Rates', 'A1'],
      ['B1', null, 'Inputs', 'A1'],
      ['C1', 'Rates.xls', 'FX Rates', 'A1:B2'],
      ['A2', 'Rates.xls', 'Q1', 'A1'],
      ['B2', 'Other Book.xls', 'Data', 'B2'],
    ]);
  });

  it('follows a name into the other file', () => {
    expect(load('Model.xls').namedRanges.find((n) => n.name === 'FirstRate')).toMatchObject({ targetWorkbook: 'Rates.xls', targetSheet: 'FX Rates' });
  });

  it('draws links between the files, and no sheets that are not there', () => {
    const { nodes, edges } = buildGraph([load('Model.xls'), load('Rates.xls')]);
    expect(edges.map((e) => `${e.source} > ${e.target}`).sort()).toMatchInlineSnapshot(`
      [
        "Model.xls::Inputs > Model.xls::Model",
        "Rates.xls::FX Rates > Model.xls::Model",
        "Rates.xls::Q1 > Model.xls::Model",
        "[file]Other Book.xls > Model.xls::Model",
      ]
    `);
    expect(nodes.filter((n) => n.data.isExternal).map((n) => n.id)).toEqual(['[file]Other Book.xls']);
  });

  it('lists where the linked files are stored', () => {
    expect(load('Model.xls').linkTargets?.map((l) => l.file)).toEqual(['Rates.xls', 'Other Book.xls']);
  });

  it('leaves a file without links to other files alone', () => {
    expect(numberXlsLinks(bytes('Rates.xls'))).toBeNull();
    expect(numberXlsLinks(new Uint8Array([0x50, 0x4b, 3, 4]))).toBeNull();
    expect(numberXlsLinks(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))).toBeNull();
  });

  it('keeps every value and formula of the file', () => {
    const plain = XLSX.read(bytes('Model.xls'), { cellFormula: true });
    const linked = XLSX.read(numberXlsLinks(bytes('Model.xls'))!.stream, { type: 'array', cellFormula: true });
    expect(linked.SheetNames).toEqual(plain.SheetNames);
    for (const name of plain.SheetNames) {
      expect(Object.keys(linked.Sheets[name])).toEqual(Object.keys(plain.Sheets[name]));
      for (const [cell, value] of Object.entries(plain.Sheets[name])) if (!cell.startsWith('!')) expect(linked.Sheets[name][cell].v).toEqual(value.v);
    }
  });
});

it('names the file once for a run of its sheets', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, { '!ref': 'A1:A2', A1: { t: 'n', v: 1, f: "SUM('[1]Jan:[1]Mar'!B2)+Q1!A1" }, A2: { t: 'n', v: 1, f: "'[1]Jan'!A1:'[2]Mar'!A1" } }, 'S');
  wb.Workbook = { Names: [{ Name: 'Quarter', Ref: "'[2]Jan 1:[2]Mar 1'!$A$1" }] };
  tidySheetRuns(wb);
  expect([wb.Sheets.S.A1.f, wb.Sheets.S.A2.f, wb.Workbook.Names![0].Ref]).toEqual(["SUM('[1]Jan:Mar'!B2)+Q1!A1", "'[1]Jan'!A1:'[2]Mar'!A1", "'[2]Jan 1:Mar 1'!$A$1"]);
});

it('reads sheet names with an apostrophe in a run, and leaves text alone', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, { '!ref': 'A1', A1: { t: 'n', v: 1, f: `SUM('[1]O''Brien:[1]Mar'!B2)&"'[1]Jan:[1]Mar'"` } }, 'S');
  wb.Workbook = { Names: [{ Name: 'Quarter', Ref: "'[2]Jan''s:[2]Mar''s'!$A$1" }] };
  tidySheetRuns(wb);
  expect([wb.Sheets.S.A1.f, wb.Workbook.Names![0].Ref]).toEqual([`SUM('[1]O''Brien:Mar'!B2)&"'[1]Jan:[1]Mar'"`, "'[2]Jan''s:Mar''s'!$A$1"]);
});

it('reads the workbook itself, not one embedded in it', () => {
  const zip = XLSX.CFB.read(bytes('Rates.xls'), { type: 'array' });
  const embedded = XLSX.CFB.find(XLSX.CFB.read(bytes('Model.xls'), { type: 'array' }), '/Workbook')!;
  const host = XLSX.CFB.utils.cfb_new() as typeof zip;
  XLSX.CFB.utils.cfb_add(host, '/MBD12345/Workbook', embedded.content);
  XLSX.CFB.utils.cfb_add(host, '/Workbook', XLSX.CFB.find(zip, '/Workbook')!.content);
  const file = new Uint8Array(XLSX.CFB.write(host, { type: 'array' }) as unknown as ArrayLike<number>);
  expect(numberXlsLinks(file)).toBeNull();
  expect(parseFileFromBuffer(file.buffer, 'Rates.xls', 'r').sheets.map((s) => s.sheetName)).toEqual(['FX Rates', 'Q1', 'Q2']);
});

describe('paths of linked files in an old .xls', () => {
  it.each([
    ['\x01Rates.xls', 'Rates.xls'],
    ['\x01\x01CModels\x03FX\x03Rates.xls', 'C:\\Models\\FX\\Rates.xls'],
    ['\x01\x01@server\x03share\x03Rates.xls', '\\\\server\\share\\Rates.xls'],
    ['\x01\x04\x04Old\x03Rates.xls', '..\\..\\Old\\Rates.xls'],
    ['\x01\x02Models\x03Rates.xls', '\\Models\\Rates.xls'],
    ['\x01\x05\x1ahttp://x.test/a%20b/R.xls', 'http://x.test/a b/R.xls'],
    ['\x01\x01CFX 5%20.xls', 'C:\\FX 5%20.xls'],
    ['Rates.xls', 'Rates.xls'],
  ])('reads %j', (stored, path) => expect(linkPath(stored)).toBe(path));
});

describe('names for a value in an old .xls', () => {
  it('opens a file whose names are numbers or TRUE, and still follows the others', () => {
    const file = load('Constants.xls');
    expect(file.namedRanges.map((n) => [n.name, n.ref])).toEqual([['Closed', 'TRUE'], ['Months', '12'], ['Offset', '0'], ['Rate_Cell', 'Inputs!$A$1'], ['Tax_Rate', '0.25']]);
    const calc = file.sheets.find((s) => s.sheetName === 'Calc')!;
    expect(calc.references.map((r) => [r.sourceCell, r.targetSheet, r.cells.join()])).toEqual([['A1', 'Inputs', 'A1'], ['A2', 'Inputs', '$A$1']]);
  });
});
