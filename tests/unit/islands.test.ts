// tests/unit/islands.test.ts
// Covers the islands layout: one region per workbook, no overlaps, stable output.
import { describe, it, expect } from 'vitest'
import type { SheetReference, WorkbookFile } from '../../src/types'
import { applyLayoutAlgorithm, buildGraph } from '../../src/lib/graph'
import { ARC_ROOM, CAPSULE_H, CAPSULE_W, ISLAND_PAD, PHONE_ASPECT, flowDepths, forwardEdges, islandBounds, islandsLayout, layoutScore, packRows, titleBox } from '../../src/lib/islands'
import { compareSheets } from '../../src/lib/sheetOrder'

function ref(targetWorkbook: string | null, targetSheet: string): SheetReference {
  return { targetWorkbook, targetSheet, cells: ['A1'], formula: `${targetSheet}!A1`, sourceCell: 'B1' }
}

function workbook(name: string, sheets: Record<string, SheetReference[]>): WorkbookFile {
  return {
    id: name, name, originalName: name, namedRanges: [], tables: [],
    sheets: Object.entries(sheets).map(([sheetName, references]) => ({
      workbookName: name, sheetName, references,
      workload: { totalFormulas: references.length, withinSheetRefs: 0, crossSheetRefs: 0, crossFileRefs: 0, brokenRefs: 0, indirectRefs: 0 },
    })),
  }
}

const model = [
  workbook('Drivers.xlsx', { Macro: [ref('Market.xlsx', 'Prices')], FX: [] }),
  workbook('Model.xlsx', {
    Inputs: [ref('Drivers.xlsx', 'Macro'), ref('Drivers.xlsx', 'FX')],
    Revenue: [ref(null, 'Inputs')],
    Costs: [ref(null, 'Inputs')],
    Summary: [ref(null, 'Revenue'), ref(null, 'Costs'), ref(null, 'Inputs')],
  }),
  workbook('Report.xlsx', { Dashboard: [ref('Model.xlsx', 'Summary')] }),
]

const size = () => ({ width: CAPSULE_W, height: CAPSULE_H })

function laidOut() {
  const { nodes, edges } = buildGraph(model)
  return { nodes: islandsLayout(nodes, edges), edges }
}

describe('islandsLayout', () => {
  it('ISL-01: draws one island per workbook, external files included', () => {
    const { nodes, edges } = laidOut()
    const islands = islandBounds(nodes, edges, size)
    expect(islands.map((i) => i.title)).toEqual(['Drivers.xlsx', 'Market.xlsx', 'Model.xlsx', 'Report.xlsx'])
    expect(islands.find((i) => i.title === 'Market.xlsx')!.external).toBe(true)
    expect(islands.find((i) => i.title === 'Model.xlsx')!.external).toBe(false)
    expect(islands.find((i) => i.title === 'Model.xlsx')!.note).toBe('4 sheets')
    expect(islands.find((i) => i.title === 'Market.xlsx')!.note).toBe('not loaded')
  })

  it('ISL-02: islands never overlap', () => {
    const { nodes, edges } = laidOut()
    const islands = islandBounds(nodes, edges, size)
    for (const a of islands) {
      for (const b of islands) {
        if (a === b) continue
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
        expect(apart, `${a.title} overlaps ${b.title}`).toBe(true)
      }
    }
  })

  it('ISL-03: inside an island, a sheet sits right of the sheets it reads', () => {
    const { nodes } = laidOut()
    const at = (sheet: string) => nodes.find((n) => n.data.sheetName === sheet)!.position
    expect(at('Revenue').x).toBeGreaterThan(at('Inputs').x)
    expect(at('Summary').x).toBeGreaterThan(at('Revenue').x)
  })

  it('ISL-04: gives the same positions for the same input, in any order', () => {
    const { nodes, edges } = buildGraph(model)
    const first = islandsLayout(nodes, edges).map((n) => [n.id, n.position])
    const shuffled = islandsLayout([...nodes].reverse(), [...edges].reverse())
    const second = new Map(shuffled.map((n) => [n.id, n.position]))
    for (const [id, position] of first) expect(second.get(id as string)).toEqual(position)
  })

  it('ISL-05: leaves room above an island for links that arc over its sheets', () => {
    // Summary reads Inputs two columns away in the same row, so that link arcs.
    const { nodes, edges } = laidOut()
    const island = islandBounds(nodes, edges, size).find((i) => i.title === 'Model.xlsx')!
    const top = Math.min(...nodes.filter((n) => n.data.workbookName === 'Model.xlsx').map((n) => n.position.y))
    expect(top - island.y).toBe(ISLAND_PAD.top + ARC_ROOM)
  })

  it('ISL-06: survives a circular reference', () => {
    const loop = [workbook('Loop.xlsx', { A: [ref(null, 'B')], B: [ref(null, 'A')] })]
    const { nodes, edges } = buildGraph(loop)
    const placed = applyLayoutAlgorithm(nodes, edges, 'islands')
    expect(placed.every((n) => Number.isFinite(n.position.x) && Number.isFinite(n.position.y))).toBe(true)
    expect(placed[0].position).not.toEqual(placed[1].position)
  })

  it('ISL-07: top to bottom stacks an island\'s chain downwards', () => {
    const { nodes, edges } = buildGraph(model)
    const placed = islandsLayout(nodes, edges, 'TB')
    const at = (sheet: string) => placed.find((n) => n.data.sheetName === sheet)!.position
    expect(at('Revenue').y).toBeGreaterThan(at('Inputs').y)
  })

  it('ISL-08: a cycle lays out the same whatever order its edges come in', () => {
    // A feeds B and C; B and C read each other.
    const { nodes, edges } = buildGraph([
      workbook('Loop.xlsx', { A: [], B: [ref(null, 'A'), ref(null, 'C')], C: [ref(null, 'A'), ref(null, 'B')] }),
    ])
    const pos = (es: typeof edges) =>
      Object.fromEntries(islandsLayout(nodes, es).map((n) => [n.id, n.position]))
    expect(pos([...edges].reverse())).toEqual(pos(edges))
  })

  it('ISL-09: the biggest workbook leads, and an external file sits just before the workbook that reads it', () => {
    const { nodes, edges } = buildGraph([
      workbook('a-small.xlsx', { One: [], Two: [ref(null, 'One')] }),
      workbook('z-main.xlsx', { In: [], Calc: [ref(null, 'In')], Out: [ref(null, 'Calc')], Notes: [] }),
      workbook('m-reader.xlsx', { Sheet1: [ref('Ext.xlsx', 'Data')] }),
    ])
    const islands = islandBounds(islandsLayout(nodes, edges), edges, size)
    const at = (name: string) => islands.find((i) => i.title === name)!
    // Reading order: left to right along a row, rows top to bottom.
    const order = [...islands].sort((p, q) => p.y - q.y || p.x - q.x).map((i) => i.title)
    expect(order[0]).toBe('z-main.xlsx')
    expect(order.indexOf('Ext.xlsx')).toBe(order.indexOf('m-reader.xlsx') - 1)
    expect(at('Ext.xlsx').external).toBe(true)
  })

  it('ISL-12: a loop is cut at its weakest link, not at the sheet whose name sorts first', () => {
    // Income reads Balance once (the interest loop); Balance reads Income ten times.
    const heavy = Array.from({ length: 10 }, (_, i) => ({ ...ref(null, 'Income'), sourceCell: `B${i + 1}` }))
    const { nodes, edges } = buildGraph([
      workbook('Model.xlsx', { Balance: heavy, Income: [ref(null, 'Balance')] }),
    ])
    const depth = flowDepths(nodes, edges)
    const at = (sheet: string) => depth.get(nodes.find((n) => n.data.sheetName === sheet)!.id)!
    expect(at('Income')).toBeLessThan(at('Balance'))
  })

  it('ISL-14: a one-way link between two loops is never treated as closing a loop', () => {
    const e = (source: string, target: string, refCount = 1) =>
      ({ id: `${source}->${target}`, source, target, data: { refCount } }) as unknown as Parameters<typeof forwardEdges>[1][number]
    const nodes = ['A', 'B', 'C', 'D'].map((id) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: 'W' } })) as unknown as Parameters<typeof forwardEdges>[0]
    const edges = [e('A', 'B'), e('B', 'A'), e('B', 'C'), e('D', 'C'), e('C', 'D', 10)]
    expect(forwardEdges(nodes, edges).map((x) => x.id)).toContain('B->C')
  })

  it('ISL-15: a sheet that reads itself does not stop the chain after it', () => {
    const e = (source: string, target: string) =>
      ({ id: `${source}->${target}`, source, target, data: { refCount: 1 } }) as unknown as Parameters<typeof forwardEdges>[1][number]
    const nodes = ['Z', 'Y', 'A'].map((id) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: id } })) as unknown as Parameters<typeof forwardEdges>[0]
    const depth = flowDepths(nodes, [e('Z', 'Z'), e('Z', 'Y'), e('Y', 'A')])
    expect([depth.get('Z'), depth.get('Y'), depth.get('A')]).toEqual([0, 1, 2])
  })

  it('ISL-16: a long chain with no loops lays out quickly', () => {
    const ids = Array.from({ length: 10000 }, (_, i) => `n${String((i * 7919) % 10000).padStart(5, '0')}`)
    const nodes = ids.map((id) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: 'W' } })) as unknown as Parameters<typeof forwardEdges>[0]
    const edges = ids.slice(1).map((id, i) => ({ id: `e${i}`, source: ids[i], target: id, data: { refCount: 1 } })) as unknown as Parameters<typeof forwardEdges>[1]
    const t = performance.now()
    const depth = flowDepths(nodes, edges)
    expect(performance.now() - t).toBeLessThan(500)
    expect(depth.get(ids[9999])).toBe(9999)
  })

  it('ISL-17: many small loops in a chain lay out quickly', () => {
    // 5000 two-sheet loops a <-> b, each b feeding the next a: 10,000 links inside loops.
    const ids: string[] = []
    for (let i = 0; i < 5000; i++) ids.push(`a${String(i).padStart(4, '0')}`, `b${String(i).padStart(4, '0')}`)
    const nodes = ids.map((id) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: 'W' } })) as unknown as Parameters<typeof forwardEdges>[0]
    const raw: [string, string][] = []
    for (let i = 0; i < 5000; i++) {
      raw.push([ids[2 * i], ids[2 * i + 1]], [ids[2 * i + 1], ids[2 * i]])
      if (i < 4999) raw.push([ids[2 * i + 1], ids[2 * i + 2]])
    }
    const edges = raw.map(([source, target], i) => ({ id: `e${i}`, source, target, data: { refCount: 1 } })) as unknown as Parameters<typeof forwardEdges>[1]
    const t = performance.now()
    const depth = flowDepths(nodes, edges)
    expect(performance.now() - t).toBeLessThan(500)
    // Each loop is cut once, so every loop adds two columns.
    expect(depth.get(ids[9999])).toBe(9999)
  })

  it('ISL-18: many sheets feeding one summary sheet lay out quickly', () => {
    const nodes = Array.from({ length: 20001 }, (_, i) => ({ id: `n${i}`, position: { x: 0, y: 0 }, data: { workbookName: 'W', sheetName: `S${i}` } })) as unknown as Parameters<typeof islandsLayout>[0]
    const edges = Array.from({ length: 20000 }, (_, i) => ({ id: `e${i}`, source: `n${i + 1}`, target: 'n0', data: { refCount: 1 } })) as unknown as Parameters<typeof islandsLayout>[1]
    const t = performance.now()
    const placed = islandsLayout(nodes, edges)
    expect(performance.now() - t).toBeLessThan(3000)
    expect(placed).toHaveLength(20001)
  })

  it('ISL-19: one big loop of shuffled sheets lays out quickly', () => {
    const ids = Array.from({ length: 20000 }, (_, i) => `n${String((i * 7919) % 20000).padStart(5, '0')}`)
    const nodes = ids.map((id) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: 'W' } })) as unknown as Parameters<typeof forwardEdges>[0]
    const edges = ids.map((id, i) => ({ id: `e${i}`, source: id, target: ids[(i + 1) % ids.length], data: { refCount: 1 } })) as unknown as Parameters<typeof forwardEdges>[1]
    const t = performance.now()
    const depth = flowDepths(nodes, edges)
    expect(performance.now() - t).toBeLessThan(3000)
    // Cut once, the ring becomes one chain 20,000 sheets deep.
    expect(Math.max(...depth.values())).toBe(19999)
  })

  it('ISL-20: hundreds of workbooks lay out quickly', () => {
    const raw: { id: string; wb: string }[] = []
    const links: [string, string][] = []
    for (let w = 0; w < 600; w++) {
      const n = 5 + (w % 3)
      for (let i = 0; i < n; i++) raw.push({ id: `w${w}s${i}`, wb: `W${w}` })
      for (let i = 1; i < n - 1; i++) links.push([`w${w}s${i}`, `w${w}s${i + 1}`])
    }
    const nodes = raw.map(({ id, wb }) => ({ id, position: { x: 0, y: 0 }, data: { workbookName: wb, sheetName: id } })) as unknown as Parameters<typeof islandsLayout>[0]
    const edges = links.map(([source, target], i) => ({ id: `e${i}`, source, target, data: { refCount: 1 } })) as unknown as Parameters<typeof islandsLayout>[1]
    const t = performance.now()
    const placed = islandsLayout(nodes, edges)
    expect(performance.now() - t).toBeLessThan(3000)
    expect(placed).toHaveLength(raw.length)
  })

  it('ISL-13: sheets in a column are ordered so their links do not cross', () => {
    // In id order, A sits above B and C above D, so A -> D and B -> C would cross.
    const { nodes, edges } = buildGraph([
      workbook('Model.xlsx', { A: [], B: [], C: [ref(null, 'B')], D: [ref(null, 'A')] }),
    ])
    const placed = islandsLayout(nodes, edges)
    const position = new Map(placed.map((n) => [n.id, n.position]))
    expect(layoutScore(position, edges)).toBe(0)
  })
})

describe('island titles', () => {
  const lay = (books: WorkbookFile[]) => {
    const { nodes, edges } = buildGraph(books)
    return islandBounds(islandsLayout(nodes, edges), edges, size)
  }

  it('ISL-27: a one-sheet island is wide enough for its file name, and still overlaps nothing', () => {
    const names = ['CashValue-Assumptions-FY2026.xlsx', 'CashValue-Economic-Scenarios.xlsx', 'B.xlsx']
    const islands = lay(names.map((n) => workbook(n, { Sheet1: [] })))
    const width = (n: string) => islands.find((i) => i.title === n)!.width
    expect(width(names[0])).toBeGreaterThan(280)
    expect(width('B.xlsx')).toBe(CAPSULE_W + ISLAND_PAD.x * 2)
    for (const a of islands) for (const b of islands) {
      if (a !== b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
    }
  })

  it('ISL-28: a very long file name does not stretch its island without limit', () => {
    expect(lay([workbook(`${'Very long name '.repeat(15)}.xlsx`, { Sheet1: [] })])[0].width).toBeLessThan(400)
  })

  it('ISL-29: an Access database counts objects, not sheets', () => {
    const db = workbook('Claims.accdb', { tblClaim: [], tblPolicy: [] })
    db.format = 'access'
    for (const s of db.sheets) s.access = { kind: 'table' }
    expect(lay([db])[0].note).toBe('2 objects')
  })

  it('ISL-51: a sheet that formulas name but the file doesn’t have isn’t counted', () => {
    const book = workbook('Plan.xlsx', { Inputs: [], Calc: [ref(null, 'Inputs'), ref(null, 'Gone')] })
    expect(lay([book])[0].note).toBe('2 sheets')
  })
})

describe('islands in tab order', () => {
  const column = (sheets: Record<string, SheetReference[]>, reverse = false) => {
    const { nodes, edges } = buildGraph([workbook('Book.xlsx', sheets)])
    const laid = islandsLayout(reverse ? [...nodes].reverse() : nodes, edges)
    return laid.filter((n) => n.data.sheetName !== 'Ledger').sort((a, b) => a.position.y - b.position.y).map((n) => n.data.sheetName)
  }

  it('ISL-25: months at the same step run in tab order, not by name', () => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Aug', 'Dec']
    const sheets = { Ledger: [], ...Object.fromEntries(months.map((m) => [m, [ref(null, 'Ledger')]])) }
    expect(column(sheets)).toEqual(months)
    expect(column(sheets, true)).toEqual(months)
  })
})

describe('sheets without a tab', () => {
  it('ISL-26: files not loaded sort by name with numbers in number order, after the tabs', () => {
    const { nodes } = buildGraph([workbook('Book.xlsx', { B: [ref('Data 10.xlsx', 'S'), ref('Data 2.xlsx', 'S')], A: [] })])
    expect([...nodes].sort(compareSheets).map((n) => n.data.label)).toEqual(['B', 'A', 'Data 2', 'Data 10'])
  })
})

describe('islands with long columns', () => {
  const box = (sheets: Record<string, SheetReference[]>, direction: 'LR' | 'TB' = 'LR') => {
    const { nodes, edges } = buildGraph([workbook('Big.xlsx', sheets)])
    const laid = islandsLayout(nodes, edges, direction)
    const spots = new Set(laid.map((n) => `${n.position.x},${n.position.y}`))
    expect(spots.size).toBe(nodes.length)
    return { laid, island: islandBounds(laid, edges, size)[0] }
  }
  const pad = (i: number) => String(i).padStart(3, '0')

  it.each(['LR', 'TB'] as const)('ISL-21: hundreds of tables make an island shaped like the canvas, not a strip (%s)', (direction) => {
    const sheets: Record<string, SheetReference[]> = {}
    for (let i = 0; i < 40; i++) sheets[`T${pad(i)}`] = []
    for (let i = 0; i < 300; i++) sheets[`Q${pad(i)}`] = [ref(null, i < 200 ? `T${pad(i % 40)}` : `Q${pad(i - 200)}`)]
    const { island } = box(sheets, direction)
    const shape = island.width / island.height
    expect(shape).toBeGreaterThan(0.8)
    expect(shape).toBeLessThan(2.6)
  })

  it('ISL-22: sheets with no links at all wrap too', () => {
    const { island } = box(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`S${pad(i)}`, []])))
    expect(island.width / island.height).toBeGreaterThan(0.8)
  })

  it('ISL-23: a split column still sits right of every sheet it reads in the same band', () => {
    const sheets: Record<string, SheetReference[]> = { Input: [] }
    for (let i = 0; i < 40; i++) sheets[`M${pad(i)}`] = [ref(null, 'Input')]
    const { laid } = box(sheets)
    const x = (label: string) => laid.find((n) => n.data.sheetName === label)!.position.x
    for (let i = 0; i < 40; i++) expect(x(`M${pad(i)}`)).toBeGreaterThan(x('Input'))
  })

  it('ISL-24: twelve months stay in one column', () => {
    const sheets: Record<string, SheetReference[]> = { Ledger: [] }
    for (let i = 1; i <= 12; i++) sheets[`M${pad(i)}`] = [ref(null, 'Ledger')]
    const { laid } = box(sheets)
    expect(new Set(laid.filter((n) => n.data.sheetName.startsWith('M')).map((n) => n.position.x)).size).toBe(1)
  })
})

describe('packRows', () => {
  it('ISL-10: islands go side by side when one tall stack would be drawn smaller', () => {
    const boxes = [{ width: 400, height: 200 }, { width: 700, height: 150 }, { width: 400, height: 120 }, { width: 900, height: 300 }]
    const packed = packRows(boxes, 1.45)
    // Stacking all four would be 900 wide and over 800 tall; rows that share width come out nearer the canvas's shape.
    expect(new Set(packed.rowOf).size).toBeLessThan(boxes.length)
    expect(packed.width / packed.height).toBeGreaterThan(1)
    // Order is kept: rows only ever move forward.
    expect(packed.rowOf).toEqual([...packed.rowOf].sort((a, b) => a - b))
  })

  it('ISL-11: a long run of small islands wraps instead of making one thin strip', () => {
    const boxes = Array.from({ length: 8 }, () => ({ width: 300, height: 120 }))
    const packed = packRows(boxes, 1.45)
    expect(new Set(packed.rowOf).size).toBeGreaterThan(1)
    expect(packed.width / packed.height).toBeLessThan(4)
  })

  /** Boxes that sit closer than 40 px, the gap between islands. */
  const tooClose = (boxes: { width: number; height: number }[], at: { x: number; y: number }[]) =>
    boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b, k) => {
      const j = i + 1 + k
      const apart = at[i].x + a.width + 40 <= at[j].x || at[j].x + b.width + 40 <= at[i].x || at[i].y + a.height + 40 <= at[j].y || at[j].y + b.height + 40 <= at[i].y
      return apart ? [] : [`${i} and ${j}`]
    }))

  it('ISL-30: an island under a short neighbour moves up beside the tall one', () => {
    const boxes = [{ width: 800, height: 300 }, { width: 500, height: 700 }, { width: 400, height: 200 }]
    const { rowOf, at, height } = packRows(boxes, 1.8)
    expect(rowOf).toEqual([0, 0, 1])
    expect(at).toEqual([{ x: 0, y: 0 }, { x: 840, y: 0 }, { x: 0, y: 340 }])
    expect(height).toBe(700)
  })

  it('ISL-31: islands of nearly the same height keep an even row', () => {
    const boxes = [{ width: 500, height: 200 }, { width: 500, height: 230 }, { width: 500, height: 200 }, { width: 500, height: 200 }]
    const { rowOf, at } = packRows(boxes, 2)
    expect(rowOf).toEqual([0, 0, 1, 1])
    expect(at[2].y).toBe(at[3].y)
  })

  it('ISL-32: islands of any size never come closer than the gap', () => {
    let seed = 7
    const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
    for (let run = 0; run < 60; run++) {
      const boxes = Array.from({ length: 2 + next(20) }, () => ({ width: 150 + next(900), height: 90 + next(700) }))
      const packed = packRows(boxes, 0.6 + next(20) / 10)
      expect(tooClose(boxes, packed.at)).toEqual([])
      expect(packed.height).toBe(Math.max(...boxes.map((b, i) => packed.at[i].y + b.height)))
      expect(packed.width).toBe(Math.max(...boxes.map((b, i) => packed.at[i].x + b.width)))
    }
  })
})

describe('islandsLayout for a phone', () => {
  // A chain of twelve sheets reading each other, read by a second workbook's chain
  const chain = (name: string, first: SheetReference[]) => workbook(name, Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`S${i}`, i === 0 ? first : [ref(null, `S${i - 1}`)]]),
  ))
  const { nodes, edges } = buildGraph([chain('A.xlsx', []), chain('B.xlsx', [ref('A.xlsx', 'S11')])])
  const extent = (aspect?: number) => {
    const islands = islandBounds(islandsLayout(nodes, edges, 'LR', aspect), edges, size)
    return {
      width: Math.max(...islands.map((i) => i.x + i.width)) - Math.min(...islands.map((i) => i.x)),
      height: Math.max(...islands.map((i) => i.y + i.height)) - Math.min(...islands.map((i) => i.y)),
    }
  }

  it('ISL-33: is taller than wide, with at most three columns, and fits larger', () => {
    const wide = extent(), upright = extent(PHONE_ASPECT)
    expect(upright.height).toBeGreaterThan(upright.width)
    expect(upright.width).toBeLessThan(4 * CAPSULE_W + 3 * 44)
    const fit = (e: { width: number; height: number }) => Math.max(e.width / PHONE_ASPECT, e.height)
    expect(fit(upright)).toBeLessThan(fit(wide) * 0.8)
  })
})

describe('layoutScore', () => {
  type P = { x: number; y: number }
  const side = (p: P, q: P, r: P) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  const cross = (a: P, b: P, c: P, d: P) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0

  /** Like cross, but touching counts, as it does for a link that grazes a sheet. */
  const touch = (a: P, b: P, c: P, d: P) => side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0
    && Math.min(a.x, b.x) <= Math.max(c.x, d.x) && Math.max(a.x, b.x) >= Math.min(c.x, d.x)
    && Math.min(a.y, b.y) <= Math.max(c.y, d.y) && Math.max(a.y, b.y) >= Math.min(c.y, d.y)

  it('ISL-SCORE-02: a link that only touches a sheet\'s corner counts', () => {
    // From (-10, 18) to (18, -10), past the corner at (4, 4)
    const at = (x: number, y: number) => ({ x: x - CAPSULE_W / 2, y: y - CAPSULE_H / 2 })
    const link = [{ id: 'e', source: 'a', target: 'b' }] as unknown as Parameters<typeof layoutScore>[1]
    expect(layoutScore(new Map([['a', at(-10, 18)], ['b', at(18, -10)], ['c', { x: 0, y: 0 }]]), link)).toBe(1)
    expect(layoutScore(new Map([['a', at(-11, 18)], ['b', at(17, -10)], ['c', { x: 0, y: 0 }]]), link)).toBe(0)
  })

  it('ISL-SCORE: counts crossing links and links over sheets, as checking every pair one by one does', () => {
    // A fixed pseudo-random spread, some links level or upright
    let seed = 7
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let round = 0; round < 5; round++) {
      const ids = Array.from({ length: 30 }, (_, i) => `s${i}`)
      const position = new Map(ids.map((id) => [id, { x: next(6) * 220, y: next(9) * 62 }]))
      const links = Array.from({ length: 60 }, (_, i) => ({ id: `e${i}`, source: ids[next(30)], target: ids[next(30)] })).filter((e) => e.source !== e.target)
      const mid = (id: string) => ({ x: position.get(id)!.x + CAPSULE_W / 2, y: position.get(id)!.y + CAPSULE_H / 2 })
      let expected = 0
      links.forEach((e, i) => {
        const a = mid(e.source), b = mid(e.target)
        for (const f of links.slice(i + 1)) {
          if (![f.source, f.target].some((id) => id === e.source || id === e.target) && cross(a, b, mid(f.source), mid(f.target))) expected++
        }
        for (const [id, p] of position) {
          if (id === e.source || id === e.target) continue
          const [x0, x1, y0, y1] = [p.x + 4, p.x + CAPSULE_W - 4, p.y + 4, p.y + CAPSULE_H - 4]
          const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
          // An end never lies inside another sheet unless they share a place
          const inside = (q: P) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1
          if (inside(a) || inside(b) || corners.some((c, k) => touch(a, b, c, corners[(k + 1) % 4]))) expected++
        }
      })
      expect(expected).toBeGreaterThan(50)
      expect(layoutScore(position, links as unknown as Parameters<typeof layoutScore>[1])).toBe(expected)
    }
  })
})

describe('files not loaded that the same workbooks use', () => {
  /** A formula that reads a file, without naming a sheet of it. */
  const uses = (...files: string[]) => files.map((file) => ref(file, ''))
  const named = (books: WorkbookFile[]) => {
    const { nodes, edges } = buildGraph(books)
    return islandBounds(islandsLayout(nodes, edges), edges, size).map(({ title, note, external }) => ({ title, note, external }))
  }

  it('share an island from three on', () => {
    expect(named([workbook('Model.xlsx', { Inputs: uses('a.xlsx', 'b.xlsx'), Costs: uses('c.xlsx') })])).toEqual([
      { title: 'Files not loaded', note: '3 files', external: true },
      { title: 'Model.xlsx', note: '2 sheets', external: false },
    ])
    expect(named([workbook('Model.xlsx', { Inputs: uses('a.xlsx', 'b.xlsx') })]).map((i) => i.title)).toEqual(['a.xlsx', 'b.xlsx', 'Model.xlsx'])
  })

  it('go by their whole names where two would read the same', () => {
    const { nodes } = buildGraph([workbook('Model.xlsx', { Inputs: uses('Rates.xlsx', 'rates.xlsm', 'Costs.xlsx') })])
    expect(nodes.filter((n) => n.data.shelf).map((n) => n.data.label)).toEqual(['Rates.xlsx', 'rates.xlsm', 'Costs.xlsx'])
  })

  it('stand apart from those that other workbooks use', () => {
    const islands = named([
      workbook('Model.xlsx', { Inputs: uses('a.xlsx', 'b.xlsx', 'c.xlsx', 'both.xlsx') }),
      workbook('Report.xlsx', { Summary: uses('d.xlsx', 'e.xlsx', 'f.xlsx', 'both.xlsx') }),
    ])
    expect(islands.filter((i) => i.title === 'Files not loaded').map((i) => i.note)).toEqual(['3 files', '3 files'])
    expect(islands).toContainEqual({ title: 'both.xlsx', note: 'not loaded', external: true })
  })
})

describe('titleBox', () => {
  const island = { id: 'a', external: false, note: '3 sheets', x: 0, y: 0, height: 200 };
  const long = `${'Quarterly consolidation '.repeat(4)}.xlsx`;

  it('covers the whole of a long name on an island wide enough to show it', () => {
    expect(titleBox({ ...island, title: long, width: 1200 }).width).toBeGreaterThan(600);
  });
  it('ends with the island where the name is cut short', () => {
    const box = titleBox({ ...island, title: long, width: 300 });
    expect(box.x + box.width).toBeLessThanOrEqual(300);
  });
});
