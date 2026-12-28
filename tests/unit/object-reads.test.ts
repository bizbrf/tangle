import { describe, expect, it } from 'vitest'
import { compareVersions } from '../../src/lib/changes'
import { parseCells, traceCells } from '../../src/lib/cellLinks'
import { groupFormulas } from '../../src/lib/formulaGroups'
import { buildGraph } from '../../src/lib/graph'
import { linksToCsv } from '../../src/lib/linksCsv'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { findProblems } from '../../src/lib/problems'
import type { Book } from '../fixtures/models/xlsx-writer'
import { toXlsx } from '../fixtures/models/xlsx-writer'
import { dashboardBook } from '../fixtures/dashboard'

const parse = (book: Book) => {
  const { bytes } = toXlsx(book)
  return parseWorkbookFromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, book.file, 'id')
}
const book = parse(dashboardBook())
const dashboard = book.sheets.find((s) => s.sheetName === 'Dashboard')!
const reads = (label: string) => dashboard.references.filter((r) => r.sourceCell === label).map((r) => [r.targetWorkbook, r.targetSheet, r.cells.join(' ')])

describe('charts, PivotTables and linked text boxes', () => {
  it('links a chart to what its series read, also through a name', () => {
    expect(reads('Chart “Revenue & cost” at F2')).toEqual([
      [null, 'Sales Data', '$B$1 $A$2:$A$4 $B$2:$B$4 $C$1'],
      [null, 'Sales Data', '$C$2:$C$4'],
    ])
    expect(dashboard.references.find((r) => r.namedRangeName)?.namedRangeName).toBe('CostRange')
  })

  it('names a chart without a title by its place, never by an axis title', () => {
    expect(reads('Chart at F21').map(([, sheet]) => sheet)).toEqual(['Targets', 'Sales Data'])
  })

  it('follows the hidden names of a newer chart without listing them', () => {
    expect(reads('Chart “Bridge” at N2')).toEqual([[null, 'Targets', '$A$2:$A$4']])
    expect(book.namedRanges.map((n) => n.name)).toEqual(['CostRange'])
    expect(dashboard.references.some((r) => r.namedRangeName?.startsWith('_xlchart'))).toBe(false)
  })

  it('links a PivotTable to its table or to a range in another file', () => {
    expect(reads('PivotTable “ByMonth” at A20')[0].slice(0, 2)).toEqual([null, 'Sales Data'])
    expect(reads('PivotTable “Ledger” at A30')).toEqual([['Ledger 2026.xlsx', 'GL Lines', 'A1:F900']])
  })

  it('links a text box to its cell, and passes over pictures and plain shapes', () => {
    expect(reads('Text box at A1')).toEqual([[null, 'Sales Data', '$B$4']])
    expect(new Set(dashboard.references.map((r) => r.sourceCell)).size).toBe(6)
  })

  it('links a sheet to what its dropdown lists, validation and conditional formats read', () => {
    const entry = book.sheets.find((s) => s.sheetName === 'Entry')!
    expect(entry.references.map((r) => [r.sourceCell, r.targetSheet, r.cells.join(' ')])).toEqual([
      ['Conditional format at B2:B9', 'Sales Data', '$C$2:$C$4'],
      // The same list in four places
      ['Dropdown list at A2:A9, A12, A14 and 1 more', 'Sales Data', '$A$2:$A$4'],
      // From the extension, where Excel keeps the ones that read another sheet
      ['Conditional format at D2:D9', 'Targets', '$A$2'],
      ['Data validation at B2:B9', 'Targets', '$A$2 $A$4'],
    ])
  })

  it('counts no formulas and finds no circular references in them', () => {
    expect(dashboard.workload.totalFormulas).toBe(0)
    expect(book.cellCheck?.circular).toEqual([])
  })

  it('says who reads: in a link, a cell lookup, the CSV and Problems', () => {
    const { nodes, edges } = buildGraph([book])
    const link = edges.find((e) => e.id === 'Sales.xlsx::Sales Data->Sales.xlsx::Dashboard')!
    expect(groupFormulas(link.data!.references).map((g) => [g.formula, g.cells])).toContainEqual(['', ['Chart “Revenue & cost” at F2']])
    const trace = traceCells('Sales.xlsx::Sales Data', parseCells('B4')!, edges)
    expect(trace.readBy.flatMap((l) => l.formulas.flatMap((f) => f.cells))).toEqual(expect.arrayContaining(['Chart “Revenue & cost” at F2', 'Text box at A1']))
    expect(linksToCsv(nodes, edges, (k) => k)).toContain('PivotTable “Ledger” at A30')
    expect(findProblems([book], { circular: [], unchecked: [] }).find((p) => p.kind === 'missing-file')?.detail).toContain('Ledger 2026.xlsx')
  })

  it('names the chart that brought a new link when a version changes', () => {
    const old = dashboardBook()
    old.parts['xl/charts/chart2.xml'] = ''
    old.parts['xl/charts/chartEx1.xml'] = ''
    expect(compareVersions(parse(old), book).map((c) => c.detail)).toEqual(['Now reads Targets (Chart at F21, Chart “Bridge” at N2)'])
  })
})
