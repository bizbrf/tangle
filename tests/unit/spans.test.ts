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
