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

  const salesBook = () => {
    const b = new Book('Data.xlsx')
    b.sheet('Data').table({ name: 'Sales', topLeft: 'A1', columns: ['Item', 'Amount', 'Rate'], rows: [['a', 1, 2], ['b', 3, 4]] })
    return b
  }

  it.each([false, true])('takes the column a formula names, not its whole table (names and tables drawn: %s)', (drawn) => {
    const here = salesBook()
    here.sheet('Out').set('A1', '=SUM(Sales[Amount])').set('A2', '=SUM(Sales[Amount])/SUM(Sales[Rate])')
    const reader = new Book('Reader.xlsx')
    reader.sheet('Far').set('A1', '=SUM([Data.xlsx]!Sales[Amount])*MAX([Data.xlsx]!Sales[Rate])')
    const books = [here, reader].map((b) => parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file))
    const { edges } = buildGraph(books, 'graph', undefined, drawn, drawn)
    const found = (cell: string) => traceCells('Data.xlsx::Data', at(cell), edges).readBy.flatMap((l) => l.formulas.map((f) => `${l.id} ${f.cells.join()} reads ${f.reads.join()}`)).sort()
    expect(found('B2')).toEqual(['Data.xlsx::Out A1 reads B2:B3', 'Data.xlsx::Out A2 reads B2:C3', 'Reader.xlsx::Far A1 reads B2:C3'])
    expect(found('C3')).toEqual(['Data.xlsx::Out A2 reads B2:C3', 'Reader.xlsx::Far A1 reads B2:C3'])
    expect([...found('A2'), ...found('B1')]).toEqual([])
  })

  it('finds what every cell of an array formula reads', () => {
    const b = new Book('Model.xlsx')
    b.sheet('Inputs').set('B1', 1).set('B2', 2)
    b.sheet('Out').array('A1:A2', '=Inputs!B1:B2')
    const { edges } = graphOf([b])
    for (const cell of ['A1', 'A2']) expect(traceCells('Model.xlsx::Out', at(cell), edges).reads).toMatchObject([{ id: 'Model.xlsx::Inputs', formulas: [{ cells: ['A1:A2'], reads: ['B1:B2'] }] }])
    expect(traceCells('Model.xlsx::Out', at('A3'), edges).reads).toEqual([])
  })

  it('lists a formula once when it reads the cell by itself and through a drawn name', () => {
    const b = new Book('Model.xlsx')
    b.sheet('Inputs').set('B4', 1)
    b.sheet('Out').set('A1', '=Inputs!B4+Growth')
    b.name('Growth', 'Inputs!$B$4')
    expect(readers(traceCells('Model.xlsx::Inputs', at('B4'), graphOf([b], true).edges))).toEqual([['Model.xlsx::Out', ['A1: Inputs!B4+Growth']]])
  })

  it.each([false, true])('follows a name in another file to every sheet it reads (names drawn: %s)', (names) => {
    const model = new Book('Model.xlsx')
    model.sheet('Data').set('B1', 1)
    model.sheet('Lookup').set('A1', 2)
    model.name('Pair', 'Data!$B$1+Lookup!$A$1')
    const reader = new Book('Reader.xlsx')
    reader.sheet('Out').set('A1', '=[Model.xlsx]!Pair')
    const { edges } = graphOf([reader, model], names)
    for (const [sheet, cell] of [['Data', 'B1'], ['Lookup', 'A1']]) expect(traceCells(`Model.xlsx::${sheet}`, at(cell), edges).readBy.map((l) => l.id)).toEqual(['Reader.xlsx::Out'])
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
