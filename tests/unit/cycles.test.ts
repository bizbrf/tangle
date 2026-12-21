// tests/unit/cycles.test.ts
// Covers: cycle detection over the built graph's edges
import { describe, it, expect } from 'vitest'
import type { WorkbookFile, SheetReference, SheetWorkload } from '../../src/types'
import { detectCycles, loopGroups } from '../../src/lib/pathfinder'
import { buildGraph } from '../../src/lib/graph'

const zeroWorkload: SheetWorkload = {
  totalFormulas: 0, withinSheetRefs: 0, crossSheetRefs: 0, crossFileRefs: 0, brokenRefs: 0, indirectRefs: 0,
}

function makeRef(targetSheet: string, targetWorkbook: string | null = null): SheetReference {
  return { targetWorkbook, targetSheet, cells: ['A1'], formula: `${targetSheet}!A1`, sourceCell: 'A1' }
}

function makeWorkbook(name: string, sheetsWithRefs: { sheetName: string; refs?: SheetReference[] }[]): WorkbookFile {
  return {
    id: name,
    name,
    originalName: name,
    namedRanges: [],
    tables: [],
    sheets: sheetsWithRefs.map(({ sheetName, refs = [] }) => ({
      workbookName: name,
      sheetName,
      references: refs,
      workload: { ...zeroWorkload },
    })),
  }
}

const e = (source: string, target: string) => ({ source, target })

describe('detectCycles', () => {
  it('returns empty array for an acyclic graph', () => {
    expect(detectCycles([e('A', 'B'), e('B', 'C')])).toHaveLength(0)
  })

  it('detects a simple two-node cycle A → B → A', () => {
    expect(detectCycles([e('A', 'B'), e('B', 'A')])).toEqual([['A', 'B']])
  })

  it('detects a three-node cycle A → B → C → A', () => {
    expect(detectCycles([e('A', 'B'), e('B', 'C'), e('C', 'A')])).toEqual([['A', 'B', 'C']])
  })

  it('does not detect a cycle in a diamond graph (no back-edge)', () => {
    expect(detectCycles([e('A', 'B'), e('A', 'C'), e('B', 'D'), e('C', 'D')])).toHaveLength(0)
  })

  it('handles empty graph gracefully', () => {
    expect(detectCycles([])).toHaveLength(0)
  })

  it('handles a self-loop A → A', () => {
    expect(detectCycles([e('A', 'A')])).toEqual([['A']])
  })

  it('canonicalizes by rotation so the same cycle found from different entry points is deduplicated', () => {
    const cycles = detectCycles([e('B', 'C'), e('C', 'A'), e('A', 'B')])
    expect(cycles).toEqual([['A', 'B', 'C']])
  })

  it('does NOT merge two distinct cycles sharing the same nodes (different edge sets)', () => {
    const cycles = detectCycles([e('A', 'B'), e('B', 'A'), e('A', 'C'), e('C', 'A')])
    expect(cycles).toHaveLength(2)
    expect(cycles.some((c) => c.includes('B'))).toBe(true)
    expect(cycles.some((c) => c.includes('C'))).toBe(true)
  })
})

describe('detectCycles on built graphs', () => {
  const cycleIds = (workbooks: WorkbookFile[], mode: 'graph' | 'overview' = 'graph', hidden = new Set<string>()) => {
    const { nodes, edges } = buildGraph(workbooks, mode, hidden)
    const ids = new Set(nodes.map((n) => n.id))
    const cycles = detectCycles(edges)
    // Every cycle node is a node on the canvas, so highlighting always finds it.
    for (const id of cycles.flat()) expect(ids.has(id)).toBe(true)
    return cycles
  }

  it('CYC-01: Sheet1 ↔ Sheet2 in one workbook', () => {
    const wb = makeWorkbook('FileA.xlsx', [
      { sheetName: 'Sheet1', refs: [makeRef('Sheet2')] },
      { sheetName: 'Sheet2', refs: [makeRef('Sheet1')] },
    ])
    expect(cycleIds([wb])).toEqual([['FileA.xlsx::Sheet1', 'FileA.xlsx::Sheet2']])
  })

  it('CYC-02: two mutually-dependent workbooks', () => {
    const wbA = makeWorkbook('A.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'B.xlsx')] }])
    const wbB = makeWorkbook('B.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'A.xlsx')] }])
    expect(cycleIds([wbA, wbB])).toEqual([['A.xlsx::S1', 'B.xlsx::S1']])
  })

  it('CYC-03 (B5): a cross-file cycle is found when a formula names the file differently', () => {
    // Excel formulas may differ in case or omit the extension; the graph resolves
    // both to the uploaded workbook, so the cycle must be found on those nodes.
    const wbA = makeWorkbook('A.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'b.XLSX')] }])
    const wbB = makeWorkbook('B.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', '[a]')] }])
    expect(cycleIds([wbA, wbB])).toEqual([['A.xlsx::S1', 'B.xlsx::S1']])
  })

  it('CYC-04: overview mode reports the file-level cycle', () => {
    const wbA = makeWorkbook('A.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'B.xlsx')] }])
    const wbB = makeWorkbook('B.xlsx', [{ sheetName: 'S2', refs: [makeRef('S9', 'A.xlsx')] }])
    expect(cycleIds([wbA, wbB], 'overview')).toEqual([['[file]A.xlsx', '[file]B.xlsx']])
  })

  it('CYC-05: hiding a file removes cycles through it', () => {
    const wbA = makeWorkbook('A.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'B.xlsx')] }])
    const wbB = makeWorkbook('B.xlsx', [{ sheetName: 'S1', refs: [makeRef('S1', 'A.xlsx')] }])
    expect(cycleIds([wbA, wbB], 'graph', new Set(['B.xlsx']))).toEqual([])
  })

  it('CYC-06: the loops found do not depend on the order of the edges', () => {
    // Overlapping loops: which ones a depth-first search meets depends on where it starts,
    // so the same model loaded in another order used to report a different number of loops.
    const edges = [
      e('A', 'B'), e('B', 'C'), e('C', 'A'), e('C', 'D'), e('D', 'B'),
      e('D', 'E'), e('E', 'C'), e('E', 'A'), e('B', 'E'),
    ]
    const expected = detectCycles(edges)
    let seed = 7
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let round = 0; round < 40; round++) {
      const shuffled = [...edges].sort(() => rand() - 0.5)
      expect(detectCycles(shuffled)).toEqual(expected)
    }
  })
})

describe('loopGroups', () => {
  it('lists a ring of sheets once, in its order', () => {
    expect(loopGroups([e('B', 'C'), e('C', 'A'), e('A', 'B')])).toEqual([{ ids: ['A', 'B', 'C'], ring: true }])
  })

  it('groups sheets that loop in several ways, however many loops run through them', () => {
    // A↔B, B↔C, A→C→A: many loops, one tangle
    const edges = [e('A', 'B'), e('B', 'A'), e('B', 'C'), e('C', 'B'), e('A', 'C'), e('C', 'A')]
    expect(loopGroups(edges)).toEqual([{ ids: ['A', 'B', 'C'], ring: false }])
  })

  it('keeps separate tangles apart and leaves sheets outside any loop out', () => {
    const edges = [e('A', 'B'), e('B', 'A'), e('B', 'X'), e('X', 'Y'), e('Y', 'Z'), e('Z', 'X'), e('Q', 'A')]
    expect(loopGroups(edges)).toEqual([{ ids: ['A', 'B'], ring: true }, { ids: ['X', 'Y', 'Z'], ring: true }])
  })

  it('counts two links between the same sheets as one', () => {
    expect(loopGroups([e('A', 'B'), e('A', 'B'), e('B', 'A')])).toEqual([{ ids: ['A', 'B'], ring: true }])
  })

  it('finds every looping sheet whatever order the links come in', () => {
    const edges = [e('A', 'B'), e('B', 'C'), e('C', 'A'), e('C', 'D'), e('D', 'C'), e('E', 'F')]
    const forward = loopGroups(edges)
    expect(loopGroups([...edges].reverse())).toEqual(forward)
    expect(forward.flatMap((g) => g.ids).sort()).toEqual(['A', 'B', 'C', 'D'])
  })

  it('is fast on a 2,000-sheet ring', () => {
    const edges = Array.from({ length: 2000 }, (_, i) => e(`S${i}`, `S${(i + 1) % 2000}`))
    const start = performance.now()
    expect(loopGroups(edges)).toHaveLength(1)
    expect(performance.now() - start).toBeLessThan(200)
  })
})
