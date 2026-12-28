// tests/unit/parser.extra.test.ts
// Environment: node
// Covers additional branches not hit by parser.test.ts:
//   - extractNamedRanges: sheet-scoped named range (scope='sheet' path)
//   - extractNamedRanges: built-in name filter (_xlnm.)
//   - extractNamedRanges: named range ref without '!' (no sheet part)
//   - extractNamedRanges: quoted sheet name in ref
//   - extractReferences: named range that targets the same sheet (within-sheet skip)
//   - extractReferences: self-workbook + self-sheet via explicit workbook prefix
//   - extractReferences: plain within-sheet ref (no workbook prefix, same sheet)
import * as XLSX from 'xlsx'
import { describe, it, expect } from 'vitest'
import { withoutOwnNumber } from '../../src/lib/formulaText'
import { buildGraph } from '../../src/lib/graph'
import { extractNamedRanges, extractReferences, parseWorkbookFromBuffer } from '../../src/lib/parser'
import type { NamedRange } from '../../src/types'

// ── PARSE-14: extractNamedRanges — sheet-scoped named ranges ─────────────────

describe('extractNamedRanges — sheet-scoped named range (PARSE-14)', () => {
  it('PARSE-14: sheet-scoped named range has scope="sheet" and correct scopeSheet', () => {
    // Build a workbook with a sheet-scoped named range (entry.Sheet = 0 → Sheet1)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet1')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet2')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    // Sheet: 0 means this named range is scoped to SheetNames[0] = 'Sheet1'
    wb.Workbook.Names = [{ Name: 'LocalRange', Ref: 'Sheet2!B1:B5', Sheet: 0 }]

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].scope).toBe('sheet')
    expect(ranges[0].scopeSheet).toBe('Sheet1')
    expect(ranges[0].name).toBe('LocalRange')
    expect(ranges[0].targetSheet).toBe('Sheet2')
  })

  it('PARSE-14: workbook-scoped named range has scope="workbook" and no scopeSheet', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet1')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    wb.Workbook.Names = [{ Name: 'GlobalRange', Ref: 'Sheet1!A1:A10', Sheet: undefined }]

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].scope).toBe('workbook')
    expect(ranges[0].scopeSheet).toBeUndefined()
  })

  it('PARSE-14: built-in _xlnm. names are filtered out', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet1')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    wb.Workbook.Names = [
      { Name: '_xlnm.Print_Area', Ref: 'Sheet1!A1:D10', Sheet: undefined },
      { Name: 'ValidRange', Ref: 'Sheet1!A1:A5', Sheet: undefined },
    ]

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].name).toBe('ValidRange')
  })

  it('PARSE-14: named range ref without "!" has empty targetSheet and full ref as cells', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet1')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    // Ref with no "!" — unusual but should be handled gracefully
    wb.Workbook.Names = [{ Name: 'FlatRange', Ref: 'A1:A10', Sheet: undefined }]

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].targetSheet).toBe('')
    expect(ranges[0].cells).toBe('A1:A10')
  })

  it('PARSE-14: named range ref with quoted sheet name strips surrounding quotes', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'My Sheet')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    // Sheet name with spaces must be quoted in the Ref
    wb.Workbook.Names = [{ Name: 'QuotedRange', Ref: "'My Sheet'!C1:C5", Sheet: undefined }]

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].targetSheet).toBe('My Sheet')
    expect(ranges[0].cells).toBe('C1:C5')
  })

  it('PARSE-14: entry without Name or Ref is skipped', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['val']]), 'Sheet1')
    if (!wb.Workbook) wb.Workbook = { Names: [], Views: [], WBProps: {} }
    // Missing Name and missing Ref — both should be skipped
    wb.Workbook.Names = [
      { Name: undefined, Ref: 'Sheet1!A1', Sheet: undefined },
      { Name: 'NoRef', Ref: undefined, Sheet: undefined },
      { Name: 'Valid', Ref: 'Sheet1!B1', Sheet: undefined },
    ] as unknown as XLSX.DefinedName[] // malformed on purpose

    const ranges = extractNamedRanges(wb)
    expect(ranges).toHaveLength(1)
    expect(ranges[0].name).toBe('Valid')
  })
})

// ── PARSE-15: extractReferences — named range within-sheet skip ───────────────

describe('extractReferences — named range within-sheet skip (PARSE-15)', () => {
  it('PARSE-15: named range targeting the same sheet is skipped and counted as withinSheetRef', () => {
    const sheet: XLSX.WorkSheet = {}
    sheet['A1'] = { t: 'n', v: 0, f: 'LocalRange' }
    sheet['!ref'] = 'A1:A1'

    // LocalRange targets Sheet1 (same as source sheet)
    const namedRangeMap = new Map<string, NamedRange>([
      ['localrange', {
        name: 'LocalRange',
        ref: 'Sheet1!A1:A5',
        targetSheet: 'Sheet1',
        targetWorkbook: null,
        cells: 'A1:A5',
        scope: 'workbook',
        scopeSheet: undefined,
      }],
    ])

    const { references, workload } = extractReferences(
      sheet, 'Sheet1', 'test.xlsx', new Map(), namedRangeMap,
    )
    // Named range targets same sheet → within-sheet ref, not emitted as a cross-sheet reference
    expect(references.find(r => r.namedRangeName === 'LocalRange')).toBeUndefined()
    expect(workload.withinSheetRefs).toBe(1)
  })

  it('PARSE-15: named range targeting a different sheet IS emitted as a cross-sheet reference', () => {
    const sheet: XLSX.WorkSheet = {}
    sheet['A1'] = { t: 'n', v: 0, f: 'CrossRange' }
    sheet['!ref'] = 'A1:A1'

    const namedRangeMap = new Map<string, NamedRange>([
      ['crossrange', {
        name: 'CrossRange',
        ref: 'Sheet2!B1:B5',
        targetSheet: 'Sheet2',
        targetWorkbook: null,
        cells: 'B1:B5',
        scope: 'workbook',
        scopeSheet: undefined,
      }],
    ])

    const { references } = extractReferences(
      sheet, 'Sheet1', 'test.xlsx', new Map(), namedRangeMap,
    )
    const ref = references.find(r => r.namedRangeName === 'CrossRange')
    expect(ref).toBeDefined()
    expect(ref?.targetSheet).toBe('Sheet2')
  })
})

// ── PARSE-16: extractReferences — self-workbook+sheet via explicit prefix ──────

describe('extractReferences — self-workbook self-sheet skip (PARSE-16)', () => {
  it('PARSE-16: ref with explicit workbook prefix matching source workbook + sheet is counted as withinSheetRef', () => {
    const sheet: XLSX.WorkSheet = {}
    // Formula references the same workbook (by name) and same sheet
    sheet['A1'] = { t: 'n', v: 0, f: '[Source.xlsx]Sheet1!B2' }
    sheet['!ref'] = 'A1:A1'

    const { references, workload } = extractReferences(
      sheet, 'Sheet1', 'Source.xlsx', new Map(), new Map(),
    )
    // Self-reference: source wb + sheet = target wb + sheet → within-sheet, not emitted
    expect(references).toHaveLength(0)
    expect(workload.withinSheetRefs).toBe(1)
  })
})

// ── PARSE-17: extractReferences — plain same-sheet ref (no workbook prefix) ───

describe('extractReferences — plain same-sheet cell ref (PARSE-17)', () => {
  it('PARSE-17: formula referencing same sheet without workbook prefix is counted as withinSheetRef', () => {
    const sheet: XLSX.WorkSheet = {}
    // Formula: Sheet1!A2 when source sheet is Sheet1 → within-sheet
    sheet['B1'] = { t: 'n', v: 0, f: 'Sheet1!A2' }
    sheet['!ref'] = 'B1:B1'

    const { references, workload } = extractReferences(
      sheet, 'Sheet1', 'test.xlsx', new Map(), new Map(),
    )
    expect(references).toHaveLength(0)
    expect(workload.withinSheetRefs).toBe(1)
    expect(workload.crossSheetRefs).toBe(0)
    expect(workload.totalFormulas).toBe(1)
  })

  it('PARSE-17: formula referencing a DIFFERENT sheet without workbook prefix is emitted as cross-sheet ref', () => {
    const sheet: XLSX.WorkSheet = {}
    sheet['B1'] = { t: 'n', v: 0, f: 'Sheet2!A2' }
    sheet['!ref'] = 'B1:B1'

    const { references, workload } = extractReferences(
      sheet, 'Sheet1', 'test.xlsx', new Map(), new Map(),
    )
    expect(references).toHaveLength(1)
    expect(references[0].targetSheet).toBe('Sheet2')
    expect(workload.crossSheetRefs).toBe(1)
    expect(workload.withinSheetRefs).toBe(0)
  })
})

// ── PARSE-18: extractReferences — sheet passed as null/undefined ──────────────

describe('extractReferences — null sheet guard (PARSE-18)', () => {
  it('PARSE-18: returns empty refs and zero workload when sheet is null/undefined', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { references, workload } = extractReferences(null as any, 'Sheet1', 'test.xlsx', new Map(), new Map())
    expect(references).toHaveLength(0)
    expect(workload.totalFormulas).toBe(0)
  })
})

describe('links to a file the workbook only numbers', () => {
  const book = (file: string) => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, { A1: { t: 'n', v: 1, f: '[1]Data!A1+[1]!Rate' }, '!ref': 'A1' }, 'Out')
    wb.Workbook = { Names: [{ Name: 'Far', Ref: '[1]Data!$B$1' }] }
    return parseWorkbookFromBuffer(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, file, file)
  }

  it('PARSE-22: says whose link it is, for references and names, and keeps the formula as written', () => {
    const { sheets, namedRanges } = book('Report.xlsx')
    expect(new Set(sheets[0].references.map((r) => r.targetWorkbook))).toEqual(new Set(['Unknown file 1 (Report.xlsx)']))
    expect(sheets[0].references[0].formula).toBe('[1]Data!A1+[1]!Rate')
    expect(namedRanges[0].targetWorkbook).toBe('Unknown file 1 (Report.xlsx)')
  })

  it('PARSE-23: two workbooks do not share a file because both number it 1', () => {
    const { nodes, edges } = buildGraph([book('Report.xlsx'), book('Budget.xlsx')])
    const unknown = nodes.filter((n) => n.data.isExternal).map((n) => n.data.workbookName)
    expect(new Set(unknown)).toEqual(new Set(['Unknown file 1 (Report.xlsx)', 'Unknown file 1 (Budget.xlsx)']))
    expect(edges.every((e) => e.source.includes(e.target.split('::')[0]))).toBe(true)
  })

  it('PARSE-24: a year in brackets in the file name is not another loaded file', () => {
    const other = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(other, { A1: { t: 'n', v: 1 }, '!ref': 'A1' }, 'Data')
    const loaded = parseWorkbookFromBuffer(XLSX.write(other, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, '2024.xlsx', '2024.xlsx')
    const { edges } = buildGraph([book('Report [2024].xlsx'), loaded])
    expect(new Set(edges.map((e) => e.source))).toEqual(new Set(['[file]Unknown file 1 (Report (2024).xlsx)']))
  })
})

describe('the number 0 for the workbook itself', () => {
  it('reads [0]!Name and [0]Sheet!A1 as its own name and sheet', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[1]]), 'Defines')
    XLSX.utils.book_append_sheet(wb, {
      '!ref': 'A1:A5',
      A1: { t: 'n', v: 1, f: 'IF(A9=1,[0]!Rate,-1)' },
      A2: { t: 'n', v: 1, f: '[0]Defines!B7' },
      A3: { t: 's', v: '', f: '"[0]Defines!B8"' },
      A4: { t: 'n', v: 1, f: "'[0]$Inputs'!B9" },
      A5: { t: 'n', v: 1, f: "'[0]'!Rate" },
    }, 'Uses')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[1]]), '$Inputs')
    // The sheet's own name of the same spelling isn't the one meant
    wb.Workbook = { Names: [{ Name: 'Rate', Ref: 'Defines!$B$2' }, { Name: 'Rate', Ref: 'Uses!$B$9', Sheet: 1 }, { Name: 'Twice', Ref: '[0]!Rate*2', Sheet: 1 }, { Name: 'Same', Ref: '[0]!Rate', Sheet: 1 }] }
    const file = parseWorkbookFromBuffer(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer, "This year's.xlsx", 'id')
    expect(file.sheets[1].references.map((r) => [r.sourceCell, r.targetWorkbook, r.targetSheet, r.cells.join(), r.formula])).toEqual([
      ['A1', null, 'Defines', '$B$2', "IF(A9=1,'This year''s.xlsx'!Rate,-1)"],
      ['A2', null, 'Defines', 'B7', 'Defines!B7'],
      ['A4', null, '$Inputs', 'B9', "'$Inputs'!B9"],
      ['A5', null, 'Defines', '$B$2', "'This year''s.xlsx'!Rate"],
    ])
    expect(buildGraph([file]).nodes).toHaveLength(3)
    expect(file.namedRanges.filter((n) => /Twice|Same/.test(n.name)).map((n) => [n.name, n.targetWorkbook, n.targetSheet, n.cells])).toEqual([
      ['Twice', null, 'Defines', '$B$2'], ['Same', null, 'Defines', '$B$2'],
    ])
  })

  it('leaves a column called 0 alone', () => {
    for (const formula of ['SUM(Sales[0])', 'SUM(Sales[[#All],[0]])', 'Sales[[#This Row],[0]]*2']) expect(withoutOwnNumber(formula)).toBe(formula)
  })
})
