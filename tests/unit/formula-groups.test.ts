// tests/unit/formula-groups.test.ts
// Covers the formulas behind a link: copies of one formula become one entry with the cells it fills.
import { describe, it, expect } from 'vitest'
import type { EdgeReference } from '../../src/types'
import { compactRanges, groupFormulas } from '../../src/lib/formulaGroups'

const ref = (sourceCell: string, formula: string, ...targetCells: string[]): EdgeReference => ({ sourceCell, formula, targetCells })

describe('groupFormulas', () => {
  it('shows a formula copied across and down once, with the cells it fills and reads', () => {
    const refs = ['C', 'D', 'E'].flatMap((c) => [6, 7].map((r) => ref(`${c}${r}`, `Drivers!${c}${r}*$B$1`, `${c}${r}`)))
    expect(groupFormulas(refs)).toEqual([{ formula: 'Drivers!C6*$B$1', cells: ['C6:E7'], count: 6, reads: ['C6:E7'] }])
  })

  it('keeps a formula that breaks the pattern apart, in the order the sheet has them', () => {
    const groups = groupFormulas([
      ref('B2', 'Data!A2', 'A2'), ref('B3', 'Data!A3*1.1', 'A3'), ref('B4', 'Data!A4', 'A4'),
    ])
    expect(groups.map((g) => [g.formula, g.cells, g.count])).toEqual([
      ['Data!A2', ['B2', 'B4'], 2],
      ['Data!A3*1.1', ['B3'], 1],
    ])
  })

  it('tells an anchored reference from one that moves', () => {
    const groups = groupFormulas([ref('B2', 'Data!$A$2', '$A$2'), ref('B3', 'Data!$A$2', '$A$2'), ref('B4', 'Data!A4', 'A4')])
    expect(groups.map((g) => g.cells)).toEqual([['B2:B3'], ['B4']])
    expect(groups[0].reads).toEqual(['A2'])
  })

  it('leaves text, sheet names that look like cells, and functions out of the comparison', () => {
    const groups = groupFormulas([
      ref('B2', 'IF(FY24!A2="A2",LOG10(1),0)', 'A2'), ref('B3', 'IF(FY24!A3="A2",LOG10(1),0)', 'A3'),
      ref('B4', 'IF(FY24!A4="A4",LOG10(1),0)', 'A4'),
    ])
    expect(groups.map((g) => g.count)).toEqual([2, 1])
  })

  it('does not mix up references that would leave the sheet', () => {
    // From E5, A1 is four columns left; from A5, a reference to its own column is not that
    expect(groupFormulas([ref('E5', 'Data!A1', 'A1'), ref('A5', 'Data!A1', 'A1'), ref('B5', 'Data!A1', 'A1')])).toHaveLength(3)
  })

  it('counts a cell once when it reads the same sheet twice', () => {
    expect(groupFormulas([ref('B2', 'Rate+Data!A1', 'A1'), ref('B2', 'Rate+Data!A1', 'C9')]))
      .toEqual([{ formula: 'Rate+Data!A1', cells: ['B2'], count: 1, reads: ['A1', 'C9'] }])
  })

  it('keeps Access queries, which have clauses instead of cells', () => {
    expect(groupFormulas([ref('SET', 'UPDATE a SET b = 1'), ref('linked table', '')])).toEqual([
      { formula: 'UPDATE a SET b = 1', cells: ['SET'], count: 1, reads: [] },
      { formula: '', cells: ['linked table'], count: 1, reads: [] },
    ])
  })

  it('reads lower-case references as Excel does, but not lower-case text', () => {
    // B3 is not B2 filled down: a1 would have become a2
    expect(groupFormulas([ref('B2', 'Data!A2+a1', 'A2'), ref('B3', 'Data!A3+a1', 'A3')])).toHaveLength(2)
    expect(groupFormulas([ref('B2', 'Data!A2+a1', 'A2'), ref('B3', 'data!A3+A2', 'A3')])).toMatchObject([{ formula: 'Data!A2+a1', count: 2 }])
    expect(groupFormulas([ref('B2', 'Data!A2&"x"', 'A2'), ref('B3', 'Data!A3&"X"', 'A3')])).toHaveLength(2)
  })

  it('keeps the sheets apart where a name or table gathers several', () => {
    const on = (sheet: string, cell: string) => ({ ...ref(cell, 'Rate*2', '$A$1'), sourceNode: sheet })
    expect(groupFormulas([on('Jan', 'B2'), on('Feb', 'B2'), on('Feb', 'B3')])).toEqual([
      { formula: 'Rate*2', cells: ['B2'], count: 1, reads: ['A1'], sheet: 'Jan' },
      { formula: 'Rate*2', cells: ['B2:B3'], count: 2, reads: ['A1'], sheet: 'Feb' },
    ])
  })

  it('has nothing to show for a link without formulas', () => {
    expect(groupFormulas([])).toEqual([])
  })
})

describe('compactRanges', () => {
  it('joins cells and ranges that touch or overlap', () => {
    expect(compactRanges(['A1:A10', 'A2:A11', 'B1:B11', 'D4'])).toEqual(['A1:B11', 'D4'])
  })
  it('keeps whole columns and rows', () => {
    expect(compactRanges(['$A:$A', 'B:B', '5:5'])).toEqual(['A:B', '5:5'])
  })
  it('does not take a short name for a column', () => {
    expect(compactRanges(['Tax', 'FX', 'A:A'])).toEqual(['A:A', 'Tax', 'FX'])
  })
  it('keeps what is not a range, once', () => {
    expect(compactRanges(['WHERE', 'WHERE', 'A1'])).toEqual(['A1', 'WHERE'])
  })
})
