// tests/unit/cell-links.test.ts
// Covers looking up a cell: the formulas on other sheets that read it, and what it reads from them.
import { describe, it, expect } from 'vitest'
import { buildGraph } from '../../src/lib/graph'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { parseCells, traceCells } from '../../src/lib/cellLinks'
import { Book, toXlsx } from '../fixtures/models/xlsx-writer'

const graphOf = (books: Book[], names = false) => buildGraph(
  books.map((b) => parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file)), 'graph', undefined, names,
)

const inputs = () => {
  const b = new Book('Model.xlsx')
  b.sheet('Inputs').set('B4', 0.05).set('B5', 2).set('B6', "='[Rates.xlsx]Curve'!C3")
  b.sheet('Sales').set('A1', '=Inputs!B4').set('A2', '=Inputs!B5').set('A3', '=SUM(Inputs!B1:B9)').set('B1', '=Growth')
  b.sheet('Costs').set('C7', '=Inputs!$B$4*2').set('C8', '=Inputs!$B:$B')
  b.sheet('Quiet').set('A1', 1)
  b.name('Growth', 'Inputs!$B$4')
  return b
}
const rates = () => {
  const b = new Book('Rates.xlsx')
  b.sheet('Curve').set('C3', 0.02)
  return b
}
const at = (range: string) => parseCells(range)!

describe('traceCells', () => {
  const readers = (found: ReturnType<typeof traceCells>) => found.readBy.map((l) => [l.id, l.formulas.map((f) => `${f.cells.join()}: ${f.formula}`)])

  it('finds every formula on other sheets that reads the cell: by itself, in a range, a whole column or a name', () => {
    const { edges } = graphOf([inputs()])
    expect(readers(traceCells('Model.xlsx::Inputs', at('B4'), edges))).toEqual([
      ['Model.xlsx::Sales', ['A1: Inputs!B4', 'B1: Growth', 'A3: SUM(Inputs!B1:B9)']],
      ['Model.xlsx::Costs', ['C7: Inputs!$B$4*2', 'C8: Inputs!$B:$B']],
    ])
  })

  it('finds the same with named ranges drawn as nodes of their own', () => {
    const plain = graphOf([inputs()])
    const named = graphOf([inputs()], true)
    const sorted = (edges: typeof plain.edges) => readers(traceCells('Model.xlsx::Inputs', at('B4'), edges)).map(([id, f]) => [id, [...f].sort()]).sort()
    expect(sorted(named.edges)).toEqual(sorted(plain.edges))
  })

  it('follows a cell to and from another file', () => {
    const { edges } = graphOf([inputs(), rates()])
    expect(traceCells('Rates.xlsx::Curve', at('C3'), edges).readBy.map((l) => l.id)).toEqual(['Model.xlsx::Inputs'])
    expect(traceCells('Model.xlsx::Inputs', at('B6'), edges).reads).toMatchObject([{ id: 'Rates.xlsx::Curve', formulas: [{ reads: ['C3'] }] }])
  })

  it('looks up a range, and says nothing for cells no other sheet touches', () => {
    const { edges } = graphOf([inputs()])
    expect(traceCells('Model.xlsx::Inputs', at('B4:B5'), edges).readBy.flatMap((l) => l.formulas.map((f) => f.cells.join()))).toEqual(['A1:A2', 'B1', 'A3', 'C7', 'C8'])
    expect(traceCells('Model.xlsx::Quiet', at('A1'), edges)).toEqual({ readBy: [], reads: [], unsure: 0 })
  })

  it.each([false, true])('knows which cell a name in another loaded file is (names drawn: %s)', (names) => {
    const other = rates()
    other.name('Base', 'Curve!$C$3')
    const reader = new Book('Reader.xlsx')
    reader.sheet('Out').set('A1', '=[Rates.xlsx]!Base')
    const { edges } = graphOf([reader, other], names)
    expect(traceCells('Rates.xlsx::Curve', at('C3'), edges)).toMatchObject({ readBy: [{ id: 'Reader.xlsx::Out', formulas: [{ cells: ['A1'], reads: ['C3'] }] }], unsure: 0 })
    expect(traceCells('Rates.xlsx::Curve', at('C4'), edges)).toMatchObject({ readBy: [], unsure: 0 })
    if (names) for (const { data } of edges) expect(data!.references[0].sourceNode).toBe('Reader.xlsx::Out')
  })

  it('knows the cells of a name for several areas', () => {
    const other = rates()
    other.sheet('Curve').set('C9', 1)
    other.name('Ends', 'Curve!$C$3,Curve!$C$9')
    const reader = new Book('Reader.xlsx')
    reader.sheet('Out').set('A1', '=SUM([Rates.xlsx]!Ends)')
    reader.sheet('Same').set('A1', '=1')
    const { edges } = graphOf([reader, other])
    expect(traceCells('Rates.xlsx::Curve', at('C9'), edges)).toMatchObject({ readBy: [{ id: 'Reader.xlsx::Out' }], unsure: 0 })
    expect(traceCells('Rates.xlsx::Curve', at('C5'), edges)).toMatchObject({ readBy: [], unsure: 0 })
  })

  it('does not take a short name for a column', () => {
    const edge = { id: 'e', source: 'S', target: 'T', data: { edgeKind: 'cross-file' as const, refCount: 1, references: [{ sourceCell: 'A1', formula: '[Rates.xlsx]!Tax', targetCells: ['Tax'] }] } }
    expect(traceCells('S', at('TAX4'), [edge])).toEqual({ readBy: [], reads: [], unsure: 1 })
  })

  it('counts formulas that read the sheet through a name whose cells the link did not say', () => {
    const edge = { id: 'e', source: 'S', target: 'T', data: { edgeKind: 'cross-file' as const, refCount: 1, references: [{ sourceCell: 'A1', formula: '[Rates.xlsx]!Base', targetCells: ['BaseRate'] }] } }
    expect(traceCells('S', at('B4'), [edge])).toEqual({ readBy: [], reads: [], unsure: 1 })
  })
})

describe('parseCells', () => {
  it('reads a cell or range as people type it', () => {
    for (const typed of ['b4', ' B4 ', '$B$4', '=B4']) expect(parseCells(typed)).toEqual({ c1: 2, r1: 4, c2: 2, r2: 4 })
    expect(parseCells('B4:D2')).toEqual({ c1: 2, r1: 2, c2: 4, r2: 4 })
    expect(parseCells('B:B')).toMatchObject({ c1: 2, c2: 2 })
  })
  it('refuses what is not on a sheet', () => {
    for (const typed of ['', 'B', '4', 'Rate', 'XFE1', 'A0', 'A1048577', 'B4,C5']) expect(parseCells(typed)).toBeNull()
  })
})
