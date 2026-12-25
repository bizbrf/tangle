// tests/unit/unplaced-graph.test.ts
// connectSheets leaves placing to applyLayoutAlgorithm, so a layout nobody shows is never computed.
import { describe, it, expect, vi } from 'vitest'
import Dagre from '@dagrejs/dagre'
import type { SheetReference, WorkbookFile } from '../../src/types'
import { applyLayoutAlgorithm, buildGraph, connectSheets, type LayoutAlgorithm } from '../../src/lib/graph'

const read = (targetSheet: string): SheetReference => ({ targetWorkbook: null, targetSheet, cells: ['A1'], formula: `${targetSheet}!A1`, sourceCell: 'B1' })
const sheets: Record<string, SheetReference[]> = {
  Inputs: [], Revenue: [read('Inputs')], Costs: [read('Inputs')], Tax: [read('Revenue')],
  Summary: [read('Revenue'), read('Costs'), read('Tax')], Unused: [],
}
const workbook: WorkbookFile = {
  id: 'm', name: 'Model.xlsx', originalName: 'Model.xlsx', namedRanges: [], tables: [],
  sheets: Object.entries(sheets).map(([sheetName, references]) => ({
    workbookName: 'Model.xlsx', sheetName, references,
    workload: { totalFormulas: references.length, withinSheetRefs: 0, crossSheetRefs: 0, crossFileRefs: 0, brokenRefs: 0, indirectRefs: 0 },
  })),
}

describe('connectSheets', () => {
  it('runs no layered layout, and neither does the islands layout', () => {
    const layered = vi.spyOn(Dagre, 'layout')
    const { nodes, edges } = connectSheets([workbook])
    applyLayoutAlgorithm(nodes, edges, 'islands')
    expect(layered).not.toHaveBeenCalled()
    layered.mockRestore()
  })

  it.each(['islands', 'structured', 'classic', 'organic', 'radial'] satisfies LayoutAlgorithm[])('gives %s the same positions as a graph already laid out', (algorithm) => {
    for (const direction of ['LR', 'TB'] as const) {
      const placed = buildGraph([workbook], 'graph', undefined, false, false, direction)
      const unplaced = connectSheets([workbook])
      expect(unplaced.edges).toEqual(placed.edges)
      expect(applyLayoutAlgorithm(unplaced.nodes, unplaced.edges, algorithm, direction, 7))
        .toEqual(applyLayoutAlgorithm(placed.nodes, placed.edges, algorithm, direction, 7))
    }
  })
})
