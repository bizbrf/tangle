// tests/unit/own-formulas.test.ts
// Covers looking up a cell among the formulas of its own sheet.
import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { parseCells } from '../../src/lib/cellLinks'
import { rangeBox } from '../../src/lib/cellGraph'
import { MAX_OWN_FORMULAS, OwnFormulaList, traceOwn } from '../../src/lib/ownFormulas'
import { Book, toXlsx } from '../fixtures/models/xlsx-writer'

const parse = (b: Book) => parseWorkbookFromBuffer(new Uint8Array(toXlsx(b).bytes).buffer, b.file, b.file)
const own = (b: Book, sheet = 'S') => parse(b).sheets.find((s) => s.sheetName === sheet)!.ownFormulas
const look = (b: Book, cells: string) => traceOwn(own(b), parseCells(cells)!)
const say = (found: ReturnType<typeof traceOwn>['readBy']) => found.map((g) => `${g.cells.join()} (${g.count}): ${g.formula} < ${g.reads.join()}`)

const model = () => {
  const b = new Book('Model.xlsx')
  const s = b.sheet('S')
  s.set('A1', 0.1)
  for (let r = 2; r <= 11; r++) s.set(`A${r}`, r).set(`B${r}`, `=A${r}*$A$1`).set(`C${r}`, `=SUM($B$2:B${r})`)
  s.set('D1', '=Rate*2').set('D2', '="A5"&A3').set('D3', '=Other!A1')
  b.sheet('Other').set('A1', '=S!A5')
  b.name('Rate', 'S!$A$1')
  return b
}

describe('traceOwn', () => {
  it('OWN-01: finds the copy that reads the cell, written as that copy has it', () => {
    expect(say(look(model(), 'A7').readBy)).toEqual(['B7 (1): A7*$A$1 < A1,A7'])
  })

  it('OWN-02: an anchored cell is read by every copy, and by formulas that use its name', () => {
    expect(say(look(model(), 'A1').readBy)).toEqual(['D1 (1): Rate*2 < A1', 'B2:B11 (10): A2*$A$1 < A1:A11'])
  })

  it('OWN-03: a running total reads a cell from its row on', () => {
    expect(say(look(model(), 'B9').readBy)).toEqual(['C9:C11 (3): SUM($B$2:B9) < B2:B11'])
  })

  it('OWN-04: says what a cell reads on its sheet', () => {
    expect(say(look(model(), 'C4').reads)).toEqual(['C4 (1): SUM($B$2:B4) < B2:B4'])
    expect(say(look(model(), 'D3').reads)).toEqual([])
  })

  it('OWN-05: keeps copies as one formula, and none for a sheet that reads only others', () => {
    expect(own(model())!.formulas.map((f) => f.cells.join())).toEqual(['D1', 'B2:B11', 'C2:C11', 'D2'])
    expect(own(model(), 'Other')).toBeUndefined()
  })

  it('OWN-06: a text address stays put in every copy', () => {
    const b = new Book('Text.xlsx')
    b.sheet('S').set('A1', 1).set('A2', 1).set('C1', '=INDIRECT("A1")').set('C2', '=INDIRECT("A1")').set('C3', '=INDIRECT("A1")')
    expect(look(b, 'A1').readBy.flatMap((g) => g.cells)).toEqual(['C1', 'C2', 'C3'])
    expect(look(b, 'A2').readBy).toEqual([])
  })

  it('OWN-07: whole columns and rows, anchored or not', () => {
    const b = new Book('Whole.xlsx')
    b.sheet('S').set('A5', 1).set('D1', '=SUM(A:A)').set('E1', '=SUM(B:B)').set('D2', '=SUM($A:$A)').set('E2', '=SUM($A:$A)').set('G1', '=SUM($5:$5)').set('G2', '=SUM($5:$5)').set('H1', '=SUM(5:5)').set('H2', '=SUM(6:6)')
    expect(look(b, 'A5').readBy.map((g) => g.cells.join()).sort()).toEqual(['D1', 'D2:E2', 'G1:G2', 'H1'])
  })

  it('OWN-08: reads the row of a table reference with @ and the whole column without', () => {
    const list = new OwnFormulaList()
    list.add('C2', '[@Rate]*2', [], ['$B2:$B2'])
    list.add('C3', '[@Rate]*2', [], ['$B3:$B3'])
    list.add('H3', '[@Rate]*2', [], ['$G3:$G3'])
    expect(traceOwn(list.result(), parseCells('B3')!).readBy.map((g) => [g.cells, g.formula])).toEqual([[['C3'], '[@Rate]*2']])
    expect(traceOwn(list.result(), parseCells('G3')!).readBy.map((g) => g.cells)).toEqual([['H3']])
  })

  it('OWN-09: an array formula reads the same cells wherever it spills', () => {
    const list = new OwnFormulaList()
    list.add('C1', 'A1:A3*2', ['A1:A3'], [], 'C1:C3')
    expect(say(traceOwn(list.result(), parseCells('A2')!).readBy)).toEqual(['C1:C3 (3): A1:A3*2 < A1:A3'])
    expect(say(traceOwn(list.result(), parseCells('C3')!).reads)).toEqual(['C3 (1): A1:A3*2 < A1:A3'])
  })

  it('OWN-10: a range turned round by copying still counts both ways', () => {
    const list = new OwnFormulaList()
    for (const r of [2, 3, 4, 5, 6, 7, 8]) list.add(`C${r}`, `SUM(B$5:B${r})`, [`B$5:B${r}`], [])
    expect(traceOwn(list.result(), parseCells('B3')!).readBy.map((g) => g.cells)).toEqual([['C2:C3']])
    expect(traceOwn(list.result(), parseCells('B7')!).readBy.map((g) => g.cells)).toEqual([['C7:C8']])
    expect(traceOwn(list.result(), parseCells('B5')!).readBy.map((g) => [g.cells, g.count])).toEqual([[['C2:C8'], 7]])
  })

  it('OWN-11: stops at a limit and says so', () => {
    const list = new OwnFormulaList()
    for (let r = 1; r <= MAX_OWN_FORMULAS + 1; r++) list.add(`B${r}`, `$A$${r}+${r}`, [`$A$${r}`], [])
    expect(list.result()).toMatchObject({ cut: true })
    expect(list.result()!.formulas).toHaveLength(MAX_OWN_FORMULAS)
  })

  // Every answer on real models against reading each formula one by one
  it.each(['models/three-statement/Operating-Model.xlsx', 'models/annual-budget/Budget-FY2026.xlsx', 'real-world/basic_term_sample.xlsx'])('OWN-12: agrees with each formula read by itself: %s', (file) => {
    const bytes = readFileSync(join(__dirname, '../fixtures', file))
    const data = new Uint8Array(bytes).buffer
    const book = parseWorkbookFromBuffer(data, 'Book.xlsx', 'Book.xlsx')
    const raw = XLSX.read(data, { type: 'array', cellFormula: true })
    const plain = /(?<![\p{L}\p{N}_.!'\]$:#])(?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3})(?![\p{L}\p{N}_.(![:])/gu
    let checked = 0
    for (const sheet of book.sheets) {
      const formulas = Object.entries(raw.Sheets[sheet.sheetName]).flatMap(([cell, c]) => (!cell.startsWith('!') && (c as XLSX.CellObject).f ? [[cell, (c as XLSX.CellObject).f!] as const] : []))
      const reads = formulas.slice(0, 20_000).map(([cell, f]) => ({ cell, at: rangeBox(cell)!, boxes: (f.replace(/"[^"]*"/g, '""').match(plain) ?? []).map((r) => rangeBox(r)!) }))
      if (formulas.length > 20_000) continue
      for (let i = 0; i < reads.length; i += Math.max(1, Math.floor(reads.length / 25))) {
        const target = reads[i].boxes[0]
        if (!target || !Number.isFinite(target.r2)) continue
        const t = { c1: target.c1, c2: target.c1, r1: target.r1, r2: target.r1 }
        const expected = reads.filter((r) => r.boxes.some((b) => b.c1 <= t.c2 && b.c2 >= t.c1 && b.r1 <= t.r2 && b.r2 >= t.r1))
        const found = traceOwn(sheet.ownFormulas, t).readBy
        const inFound = (at: typeof t) => found.some((g) => g.cells.some((c) => { const b = rangeBox(c)!; return b.c1 <= at.c1 && b.c2 >= at.c1 && b.r1 <= at.r1 && b.r2 >= at.r1 }))
        expect(expected.filter((r) => !inFound(r.at)).map((r) => r.cell)).toEqual([])
        const count = found.reduce((n, g) => n + g.count, 0)
        // Names and tables reach cells the plain pattern doesn't see
        if (book.namedRanges.length + book.tables.length === 0) expect(count).toBe(expected.length)
        else expect(count).toBeGreaterThanOrEqual(expected.length)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(20)
  })
})
