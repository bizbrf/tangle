// tests/unit/focus.test.ts
// Covers the focus layout: feeders in columns to the left, readers to the right, the rest parked below.
import { describe, it, expect } from 'vitest'
import type { SheetReference, WorkbookFile } from '../../src/types'
import { buildGraph } from '../../src/lib/graph'
import { lanePath } from '../../src/components/Graph/edge-helpers'
import { FOCUS_CARD_H, FOCUS_CARD_W, focusLayout, lanesOnTheWay, longestChainThrough } from '../../src/lib/focus'
import { CAPSULE_H, CAPSULE_W } from '../../src/lib/islands'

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
  workbook('Notes.xlsx', { Readme: [] }),
]

const { nodes, edges } = buildGraph(model)
const id = (sheet: string) => nodes.find((n) => n.data.sheetName === sheet)!.id

describe('focus in tab order', () => {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const book = workbook('Actuals.xlsx', {
    Ledger: [],
    ...Object.fromEntries(months.map((m) => [m, [ref(null, 'Ledger')]])),
    YTD: months.map((m) => ref(null, m)),
  })
  const g = buildGraph([book])

  it('FOC-TAB-01: the months in a focus column run January to December', () => {
    const f = focusLayout(g.nodes, g.edges, 'Actuals.xlsx::Ledger', 1)
    const column = f.nodes.filter((n) => f.level.get(n.id) === 1).sort((a, b) => a.position.y - b.position.y)
    expect(column.map((n) => n.data.sheetName)).toEqual(months)
  })

  it('FOC-TAB-02: among equally long chains, the first tab wins', () => {
    expect(longestChainThrough(g.nodes, g.edges, 'Actuals.xlsx::Ledger')).toEqual(['Ledger', 'Jan', 'YTD'].map((s) => `Actuals.xlsx::${s}`))
  })
})

describe('focusLayout', () => {
  it('FOC-01: puts sheets that feed the focused one on the left and sheets that read from it on the right', () => {
    const f = focusLayout(nodes, edges, id('Inputs'), 1)
    const at = (sheet: string) => f.nodes.find((n) => n.id === id(sheet))!.position
    const focusX = at('Inputs').x
    for (const s of ['Macro', 'FX']) {
      expect(f.level.get(id(s))).toBe(-1)
      expect(at(s).x).toBeLessThan(focusX)
    }
    for (const s of ['Revenue', 'Costs', 'Summary']) {
      expect(f.level.get(id(s))).toBe(1)
      expect(at(s).x).toBeGreaterThanOrEqual(focusX + FOCUS_CARD_W)
    }
  })

  it('FOC-02: one step parks sheets two steps away; two steps brings them into a further column', () => {
    const one = focusLayout(nodes, edges, id('Inputs'), 1)
    expect(one.parked.has(id('Dashboard'))).toBe(true)
    const two = focusLayout(nodes, edges, id('Inputs'), 2)
    expect(two.level.get(id('Dashboard'))).toBe(2)
    const x = (sheet: string) => two.nodes.find((n) => n.id === id(sheet))!.position.x
    expect(x('Dashboard')).toBeGreaterThan(x('Summary'))
  })

  it('FOC-03: "all" follows links to the end, and unconnected sheets stay parked below', () => {
    const f = focusLayout(nodes, edges, id('Inputs'), 'all')
    expect(f.parked.has(id('Readme'))).toBe(true)
    expect([...f.parked].every((p) => !f.level.has(p))).toBe(true)
    const lowest = Math.max(...f.nodes.filter((n) => f.level.has(n.id)).map((n) => n.position.y))
    expect(f.nodes.find((n) => n.id === id('Readme'))!.position.y).toBeGreaterThan(lowest)
    expect(f.labels.parkedY).not.toBeNull()
  })

  it('FOC-04: a sheet nothing feeds has no "feeds it" column', () => {
    const f = focusLayout(nodes, edges, id('FX'), 'all')
    expect(f.labels.feedsX).toBeNull()
    expect(f.labels.readsX).not.toBeNull()
  })

  it('FOC-05: keeps every node, and gives the same output twice', () => {
    const a = focusLayout(nodes, edges, id('Revenue'), 2)
    const b = focusLayout([...nodes].reverse(), [...edges].reverse(), id('Revenue'), 2)
    expect(a.nodes).toHaveLength(nodes.length)
    const pos = (l: typeof a) => Object.fromEntries(l.nodes.map((n) => [n.id, n.position]))
    expect(pos(b)).toEqual(pos(a))
  })
})

describe('long focus columns', () => {
  const entities = Array.from({ length: 25 }, (_, i) => `Entity ${String(i + 1).padStart(2, '0')}`)
  const star = (feeds: string[], reads: string[]) => buildGraph([workbook('Group.xlsx', {
    ...Object.fromEntries(feeds.map((s) => [s, []])),
    Total: feeds.map((s) => ref(null, s)),
    ...Object.fromEntries(reads.map((s) => [s, [ref(null, 'Total')]])),
  })])
  const total = 'Group.xlsx::Total'
  const box = (n: { position: { x: number; y: number } }) => ({ ...n.position, width: CAPSULE_W, height: CAPSULE_H })

  it('FOC-LANE-01: many sheets stand in lanes in tab order, clear of each other, and a few keep one column', () => {
    const { nodes, edges } = star(entities, ['Report'])
    const f = focusLayout(nodes, edges, total, 1)
    const feeds = f.nodes.filter((n) => f.level.get(n.id) === -1)
    expect(new Set(feeds.map((n) => n.position.x)).size).toBe(2)
    expect(Math.max(...feeds.map((n) => n.position.y)) - Math.min(...feeds.map((n) => n.position.y))).toBeLessThan(600)
    const lanes = new Map(feeds.map((n) => [n.data.sheetName, f.lanes.get(n.id)!]))
    expect(['Entity 01', 'Entity 02', 'Entity 03'].map((s) => lanes.get(s)!.index)).toEqual([0, 1, 0])
    for (const a of f.nodes) for (const b of f.nodes) {
      if (a.id >= b.id) continue
      const clear = Math.abs(a.position.x - b.position.x) >= CAPSULE_W || Math.abs(a.position.y - b.position.y) >= CAPSULE_H
      expect(clear, `${a.id} and ${b.id}`).toBe(true)
    }
    expect(f.labels.feedsX).toBe(Math.min(...feeds.map((n) => n.position.x)))
    expect(f.lanes.has('Group.xlsx::Report')).toBe(false)
    const few = star(entities.slice(0, 9), [])
    expect(focusLayout(few.nodes, few.edges, total, 1).lanes.size).toBe(0)
  })

  /** Every sheet, other than the link's own two, that some point of the link lies on. */
  const crossed = (path: string, own: string[], f: ReturnType<typeof focusLayout>) => {
    const n = [...path.matchAll(/-?[\d.]+(?:e-?\d+)?/g)].map((m) => Number(m[0]))
    const hits = new Set<string>()
    for (let c = 0; c + 8 <= n.length; c += 6) for (let t = 0; t <= 1; t += 0.02) {
      const at = (i: number) => (1 - t) ** 3 * n[c + i] + 3 * (1 - t) ** 2 * t * n[c + i + 2] + 3 * (1 - t) * t * t * n[c + i + 4] + t ** 3 * n[c + i + 6]
      const [x, y] = [at(0), at(1)]
      for (const m of f.nodes) {
        if (own.includes(m.id)) continue
        const b = boxIn(m, f)
        if (x > b.x - 2 && x < b.x + b.width + 2 && y > b.y - 2 && y < b.y + b.height + 2) hits.add(m.id)
      }
    }
    return [...hits]
  }
  const boxIn = (n: ReturnType<typeof focusLayout>['nodes'][number], f: ReturnType<typeof focusLayout>) =>
    (f.level.get(n.id) === 0 ? { ...n.position, width: FOCUS_CARD_W, height: FOCUS_CARD_H } : box(n))
  const linkIn = (f: ReturnType<typeof focusLayout>, source: string, target: string, shift: number) => {
    const rect = (id: string) => boxIn(f.nodes.find((n) => n.id === id)!, f)
    const lanes = lanesOnTheWay(f, source, target)
    return lanes ? lanePath(rect(source), rect(target), shift, lanes, 28) : null
  }

  it.each([12, 25, 60, 200])('FOC-LANE-02: links of %i sheets on either side pass behind no sheet', (count) => {
    const many = Array.from({ length: count }, (_, i) => `S${i} x`)
    for (const [feeds, reads] of [[many, []], [[], many]]) {
      const { nodes, edges } = star(feeds, reads)
      const f = focusLayout(nodes, edges, total, 1)
      const every = Math.ceil(edges.length / 60) * 2 - 1 // of 200 a share will do, from every lane
      for (const e of edges.filter((_, i) => i % every === 0)) for (const shift of [-10, 0, 10]) { // two that read each other are 10 either side
        const link = linkIn(f, e.source, e.target, shift)!
        expect(link.shared).toBeDefined()
        expect(crossed(link.path, [e.source, e.target], f)).toEqual([])
      }
    }
  })

  it('FOC-LANE-03: a link between two sheets of one split column passes behind no other', () => {
    const { nodes, edges } = star([], entities)
    const f = focusLayout(nodes, edges, total, 1)
    const mates = f.nodes.filter((n) => f.lanes.has(n.id))
    for (const a of mates) for (const b of mates) for (const shift of [-10, 0, 10]) {
      if (a.position.x === b.position.x) continue // beside its lane, in the gap
      expect(crossed(linkIn(f, a.id, b.id, shift)!.path, [a.id, b.id], f)).toEqual([])
    }
  })

  it('FOC-LANE-05: a link past the focused sheet, or between two split columns, passes behind no sheet', () => {
    // Every S feeds Total and its own T; every T feeds S's neighbour, and Report reads Total and all the S
    const n = 14, at = (l: string, i: number) => `${l}${i}`
    const S = Array.from({ length: n }, (_, i) => at('S', i)), T = Array.from({ length: n }, (_, i) => at('T', i))
    const { nodes, edges } = buildGraph([workbook('Group.xlsx', {
      Total: S.map((s) => ref(null, s)),
      Report: [ref(null, 'Total'), ...S.map((s) => ref(null, s))],
      ...Object.fromEntries(T.map((t) => [t, []])),
      ...Object.fromEntries(S.map((s, i) => [s, [ref(null, at('T', i)), ref(null, at('T', (i + 3) % n))]])),
    })])
    const f = focusLayout(nodes, edges, 'Group.xlsx::Total', 'all')
    expect(f.lanes.size).toBe(2 * n)
    let through = 0
    for (const e of edges) {
      const link = linkIn(f, e.source, e.target, 0)
      if (!link) continue
      through++
      expect(crossed(link.path, [e.source, e.target], f), e.id).toEqual([])
    }
    expect(through).toBe(4 * n) // all but Total to Report, neither of which is in a lane
  })

  it('FOC-LANE-04: a step without sheets takes no room and breaks nothing', () => {
    // F and A read each other, so A stands one step down, and B, which feeds A, two steps up
    const { nodes, edges } = buildGraph([workbook('Loop.xlsx', { F: [ref(null, 'A')], A: [ref(null, 'F'), ref(null, 'B')], B: [] })])
    const f = focusLayout(nodes, edges, 'Loop.xlsx::F', 2)
    expect(f.level.get('Loop.xlsx::B')).toBe(-2)
    const x = (sheet: string) => f.nodes.find((n) => n.data.sheetName === sheet)!.position.x
    expect([x('B'), x('F') - CAPSULE_W, x('A') - FOCUS_CARD_W]).toEqual([0, 60, CAPSULE_W + 120])
    expect(f.labels.feedsX).toBe(0)
  })
})

describe('longestChainThrough', () => {
  const names = (ids: string[]) => ids.map((i) => nodes.find((n) => n.id === i)!.data.sheetName)

  it('FOC-06: runs from the first input to the last output through the sheet, in flow order', () => {
    expect(names(longestChainThrough(nodes, edges, id('Inputs')))).toEqual(['Market', 'Macro', 'Inputs', 'Revenue', 'Summary', 'Dashboard'])
  })

  it('FOC-07: a sheet at either end still gets the whole chain', () => {
    expect(names(longestChainThrough(nodes, edges, id('Dashboard')))).toEqual(['Market', 'Macro', 'Inputs', 'Revenue', 'Summary', 'Dashboard'])
    expect(names(longestChainThrough(nodes, edges, id('FX')))).toEqual(['FX', 'Inputs', 'Revenue', 'Summary', 'Dashboard'])
  })

  it('FOC-08: an unlinked sheet is a chain of one, and an unknown id gives none', () => {
    expect(longestChainThrough(nodes, edges, id('Readme'))).toEqual([id('Readme')])
    expect(longestChainThrough(nodes, edges, 'nope')).toEqual([])
  })

  it('FOC-09: a loop does not stop the walk', () => {
    const loop = buildGraph([workbook('Loop.xlsx', { A: [ref(null, 'B')], B: [ref(null, 'A')], C: [ref(null, 'B')] })])
    const chain = longestChainThrough(loop.nodes, loop.edges, loop.nodes.find((n) => n.data.sheetName === 'C')!.id)
    expect(chain.length).toBeGreaterThanOrEqual(2)
    expect(new Set(chain).size).toBe(chain.length)
  })
})

describe('focus column order', () => {
  it('FOC-10: orders each column so links to the next column do not cross', () => {
    // Hub feeds A and B; A feeds Y and B feeds X. In id order A, B sit above X, Y, which would cross.
    const g = buildGraph([
      workbook('M.xlsx', { Hub: [], A: [ref(null, 'Hub')], B: [ref(null, 'Hub')], X: [ref(null, 'B')], Y: [ref(null, 'A')] }),
    ])
    const at = (sheet: string) => g.nodes.find((n) => n.data.sheetName === sheet)!.id
    const out = focusLayout(g.nodes, g.edges, at('Hub'), 'all')
    const y = (sheet: string) => out.nodes.find((n) => n.id === at(sheet))!.position.y
    expect(Math.sign(y('A') - y('B'))).toBe(Math.sign(y('Y') - y('X')))
  })
})

