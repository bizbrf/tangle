// External 3D spans ([Budget.xlsx]Jan:Mar!A1) on the graph: the sheets between come
// from the loaded workbook's own sheet order.
import { describe, expect, it } from 'vitest'
import type { SheetReference, SheetWorkload, WorkbookFile } from '../../src/types'
import { buildGraph } from '../../src/lib/graph'

const zero: SheetWorkload = { totalFormulas: 0, withinSheetRefs: 0, crossSheetRefs: 0, crossFileRefs: 0, brokenRefs: 0, indirectRefs: 0 }

function book(name: string, sheets: string[], refs: Record<string, SheetReference[]> = {}, originalName = name): WorkbookFile {
  return {
    id: name, name, originalName, namedRanges: [], tables: [],
    sheets: sheets.map((sheetName) => ({ workbookName: name, sheetName, references: refs[sheetName] ?? [], workload: { ...zero } })),
  }
}

const spanRef = (cells: string[], spanCells: string[], extra: Partial<SheetReference> = {}): SheetReference => ({
  targetWorkbook: 'Budget.xlsx', targetSheet: 'Jan', cells, formula: 'f', sourceCell: 'A1',
  spanThrough: [{ sheet: 'Mar', cells: spanCells }], ...extra,
})

const edgesInto = (books: WorkbookFile[], source: string) =>
  buildGraph(books, 'graph', new Set(), false, false, 'LR').edges.filter((e) => e.target === source)

describe('external 3D spans on the graph', () => {
  it('links each sheet between the ends, from the loaded workbook', () => {
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1'], ['A1']), { ...spanRef(['A1'], []), targetSheet: 'Mar', spanThrough: undefined }] })
    const budget = book('Budget.xlsx', ['Jan', 'Feb', 'Mar', 'Apr'])
    const sources = edgesInto([report, budget], 'Report.xlsx::Sum').map((e) => e.source).sort()
    expect(sources).toEqual(['Budget.xlsx::Feb', 'Budget.xlsx::Jan', 'Budget.xlsx::Mar'])
  })

  it('expands the span in each loaded copy by its own sheet order', () => {
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1'], ['A1'])] })
    const one = book('Budget.xlsx', ['Jan', 'Feb', 'Mar'])
    const two = book('Budget (2).xlsx', ['Jan', 'Extra', 'Mar'], {}, 'Budget.xlsx')
    const sources = new Set(edgesInto([report, one, two], 'Report.xlsx::Sum').map((e) => e.source))
    expect(sources).toContain('Budget.xlsx::Feb')
    expect(sources).toContain('Budget (2).xlsx::Extra')
    expect(sources).not.toContain('Budget (2).xlsx::Feb')
    expect(sources).not.toContain('Budget.xlsx::Extra')
  })

  it('gives a sheet between only the span ranges, not other reads of the start sheet', () => {
    // SUM([Budget.xlsx]Jan:Mar!A1, [Budget.xlsx]Jan!B2): Feb is read at A1 only.
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1', 'B2'], ['A1'])] })
    const budget = book('Budget.xlsx', ['Jan', 'Feb', 'Mar'])
    const feb = edgesInto([report, budget], 'Report.xlsx::Sum').find((e) => e.source === 'Budget.xlsx::Feb')!
    expect(feb.data!.references.map((r) => r.targetCells)).toEqual([['A1']])
  })
})

describe('external 3D spans that meet other reads of the same cell', () => {
  const refsInto = (books: WorkbookFile[], sheet: string) =>
    edgesInto(books, 'Report.xlsx::Sum').find((e) => e.source === `Budget.xlsx::${sheet}`)!.data!.references.map((r) => [...r.targetCells].sort())

  it('adds the span ranges to a middle sheet the formula also names', () => {
    // SUM([Budget.xlsx]Jan:Mar!A1, [Budget.xlsx]Feb!B2)
    const feb: SheetReference = { targetWorkbook: 'Budget.xlsx', targetSheet: 'Feb', cells: ['B2'], formula: 'f', sourceCell: 'A1' }
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1'], ['A1']), feb] })
    expect(refsInto([report, book('Budget.xlsx', ['Jan', 'Feb', 'Mar'])], 'Feb')).toEqual([['A1', 'B2']])
  })

  it('gives a sheet inside two spans of one formula a single reference', () => {
    // SUM([Budget.xlsx]Jan:Apr!A1, [Budget.xlsx]Feb:Apr!B2)
    const a = { ...spanRef(['A1'], ['A1']), spanThrough: [{ sheet: 'Apr', cells: ['A1'] }] }
    const b: SheetReference = { targetWorkbook: 'Budget.xlsx', targetSheet: 'Feb', cells: ['B2'], formula: 'f', sourceCell: 'A1', spanThrough: [{ sheet: 'Apr', cells: ['B2'] }] }
    const report = book('Report.xlsx', ['Sum'], { Sum: [a, b] })
    expect(refsInto([report, book('Budget.xlsx', ['Jan', 'Feb', 'Mar', 'Apr'])], 'Mar')).toEqual([['A1', 'B2']])
  })
})

describe('external 3D spans next to names from the same workbook', () => {
  it('keeps each external name its own reference', () => {
    // SUM([Budget.xlsx]Jan:Mar!A1, [Budget.xlsx]!Rate, [Budget.xlsx]!Tax)
    const name = (n: string): SheetReference => ({ targetWorkbook: 'Budget.xlsx', targetSheet: '', cells: [n], formula: 'f', sourceCell: 'A1', namedRangeName: n, externalName: true })
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1'], ['A1']), name('Rate'), name('Tax')] })
    const budget: WorkbookFile = {
      ...book('Budget.xlsx', ['Jan', 'Feb', 'Mar', 'Rates', 'Taxes']),
      namedRanges: [
        { name: 'Rate', ref: 'Rates!$A$1', targetSheet: 'Rates', targetWorkbook: null, cells: 'A1', scope: 'workbook' },
        { name: 'Tax', ref: 'Taxes!$A$1', targetSheet: 'Taxes', targetWorkbook: null, cells: 'A1', scope: 'workbook' },
      ],
    }
    const sources = new Set(edgesInto([report, budget], 'Report.xlsx::Sum').map((e) => e.source))
    expect(sources).toContain('Budget.xlsx::Rates')
    expect(sources).toContain('Budget.xlsx::Taxes')
    expect(sources).toContain('Budget.xlsx::Feb')
  })
})

describe('external 3D spans and the same workbook spelled another way', () => {
  it('merges [Budget]Feb!B2 into the span through [Budget.xlsx]Jan:Mar', () => {
    const feb: SheetReference = { targetWorkbook: 'Budget', targetSheet: 'Feb', cells: ['B2'], formula: 'f', sourceCell: 'A1' }
    const report = book('Report.xlsx', ['Sum'], { Sum: [spanRef(['A1'], ['A1']), feb] })
    const edge = edgesInto([report, book('Budget.xlsx', ['Jan', 'Feb', 'Mar'])], 'Report.xlsx::Sum').find((e) => e.source === 'Budget.xlsx::Feb')!
    expect(edge.data!.references.map((r) => [...r.targetCells].sort())).toEqual([['A1', 'B2']])
  })

  it('pins a sheet spelled feb to the loaded Feb sheet', () => {
    // SUM([Budget.xlsx]feb!B2, [Budget.xlsx]Jan:Feb!A1): no phantom "feb" node.
    const feb: SheetReference = { targetWorkbook: 'Budget.xlsx', targetSheet: 'feb', cells: ['B2'], formula: 'f', sourceCell: 'A1' }
    const span = spanRef(['A1'], ['A1'], { spanThrough: [{ sheet: 'Feb', cells: ['A1'] }] })
    const report = book('Report.xlsx', ['Sum'], { Sum: [feb, span] })
    const edges = edgesInto([report, book('Budget.xlsx', ['Jan', 'Feb', 'Mar'])], 'Report.xlsx::Sum')
    expect(edges.map((e) => e.source).sort()).toEqual(['Budget.xlsx::Feb', 'Budget.xlsx::Jan'])
  })
})
