import { describe, expect, it } from 'vitest'
import { visibleEdgeKinds } from '../../src/components/Graph/edge-helpers'

describe('Link kind chips', () => {
  it('shows Cross-sheet, Cross-file and External for workbooks, even at zero', () => {
    expect(visibleEdgeKinds({ counts: { 'cross-file': 2 } })).toEqual(['internal', 'cross-file', 'external'])
  })

  it('hides Cross-sheet for databases alone, which have no sheets', () => {
    expect(visibleEdgeKinds({ counts: { 'cross-file': 7, external: 2, query: 28, writes: 5 }, accessOnly: true }))
      .toEqual(['cross-file', 'external', 'query', 'writes'])
  })

  it('keeps Cross-sheet for databases if a link of that kind is there', () => {
    expect(visibleEdgeKinds({ counts: { internal: 1, query: 1 }, accessOnly: true })).toContain('internal')
  })

  it('shows named ranges and tables only when they are on', () => {
    expect(visibleEdgeKinds({ counts: {}, showNamedRanges: true, showTables: true })).toEqual(['internal', 'cross-file', 'external', 'named-range', 'table'])
  })
})
