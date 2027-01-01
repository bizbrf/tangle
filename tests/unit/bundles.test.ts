import { describe, it, expect } from 'vitest'
import type { Edge, Node } from '@xyflow/react'
import type { EdgeData, NodeData } from '../../src/lib/graph'
import { bundleLinks, bundlePath, type Trunk } from '../../src/lib/bundles'

const node = (workbookName: string, name: string, x: number, y: number) =>
  ({ id: `${workbookName}::${name}`, position: { x, y }, measured: { width: 100, height: 40 }, data: { workbookName } }) as unknown as Node<NodeData>
const edge = (source: string, target: string) =>
  ({ id: `${source}>${target}`, source, target, data: { edgeKind: 'cross-file', refCount: 1, references: [] } }) as Edge<EdgeData>
const island = (workbookName: string, x: number, y: number, width = 400, height = 200) => ({ workbookName, x, y, width, height })

/** Three sheets of workbook `from` each read by the same-numbered sheet of `to`. */
const links = (from: string, to: string, count = 3) => Array.from({ length: count }, (_, i) => edge(`${from}::${i}`, `${to}::${i}`))
const sheets = (wb: string, x: number, y: number) => [0, 1, 2].map((i) => node(wb, String(i), x + 20 + i * 120, y + 80))

describe('bundleLinks', () => {
  it('gives the links between two workbooks one straight trunk between their facing edges', () => {
    const trunks = bundleLinks([...sheets('A', 0, 0), ...sheets('B', 0, 300)], links('A', 'B'), [island('A', 0, 0), island('B', 0, 300)])
    expect(trunks.size).toBe(3)
    const [first, ...rest] = trunks.values()
    expect(first.axis).toBe('y')
    expect(first.from.y).toBe(200)
    expect(first.to.y).toBe(300)
    expect(first.from.x).toBe(first.to.x)
    for (const other of rest) expect(other).toBe(first)
  })

  it('leaves a few links, and links inside a workbook, as they are', () => {
    const nodes = [...sheets('A', 0, 0), ...sheets('B', 0, 300)]
    const islands = [island('A', 0, 0), island('B', 0, 300)]
    expect(bundleLinks(nodes, links('A', 'B', 2), islands).size).toBe(0)
    expect(bundleLinks(nodes, [edge('A::0', 'A::1'), edge('A::1', 'A::2'), edge('A::0', 'A::2')], islands).size).toBe(0)
  })

  it('runs sideways between islands beside each other, from right to left too', () => {
    const nodes = [...sheets('A', 600, 0), ...sheets('B', 0, 0)]
    const [trunk] = bundleLinks(nodes, links('A', 'B'), [island('A', 600, 0), island('B', 0, 0)]).values()
    expect(trunk).toMatchObject({ axis: 'x', from: { x: 600 }, to: { x: 400 } })
    expect(trunk.from.y).toBe(trunk.to.y)
  })

  it('keeps trunks into the same edge apart, so two do not read as one', () => {
    // A above B above C: both A and B feed C, and A's trunk passes B
    const nodes = [...sheets('A', 0, 0), ...sheets('B', 0, 300), ...sheets('C', 0, 600)]
    const trunks = bundleLinks(nodes, [...links('A', 'C'), ...links('B', 'C')], [island('A', 0, 0), island('B', 0, 300), island('C', 0, 600)])
    const x = [...new Set([...trunks.values()].map((t) => t.to.x))]
    expect(x).toHaveLength(2)
    expect(Math.abs(x[0] - x[1])).toBeGreaterThanOrEqual(24)
  })

  it('keeps trunks apart at an island placed diagonally from both workbooks that feed it', () => {
    const nodes = [...sheets('A', 0, 0), ...sheets('B', 500, 0), ...sheets('C', 1000, 300)]
    const trunks = bundleLinks(nodes, [...links('A', 'C'), ...links('B', 'C')], [island('A', 0, 0), island('B', 500, 0), island('C', 1000, 300)])
    const x = [...new Set([...trunks.values()].map((t) => t.to.x))]
    expect(x).toHaveLength(2)
    expect(Math.abs(x[0] - x[1])).toBeGreaterThanOrEqual(24)
    for (const at of x) expect(at > 1000 && at < 1400).toBe(true)
  })

  /** Whether a trunk's lane runs through an island. */
  const laneHits = ({ lane }: Trunk, i: ReturnType<typeof island>) => lane![0].x > i.x && lane![0].x < i.x + i.width
  const stack = [island('A', 0, 0), island('B', 0, 240), island('C', 0, 480)]
  const stacked = [...sheets('A', 0, 0), ...sheets('B', 0, 240), ...sheets('C', 0, 480)]

  it('leads links beside a workbook that stands in the way, even a single one', () => {
    const [trunk] = bundleLinks(stacked, [edge('A::0', 'C::0')], stack).values()
    expect(laneHits(trunk, stack[1])).toBe(false)
    expect(trunk.lane![0].x).toBe(trunk.lane![1].x)
    // Along the whole of B, from the gap above it to the gap below
    expect(trunk.lane![0].y).toBeLessThanOrEqual(240)
    expect(trunk.lane![1].y).toBeGreaterThanOrEqual(440)
    // Sideways past islands in a row too
    const row = [island('A', 0, 0), island('B', 440, 0), island('C', 880, 0)]
    const [across] = bundleLinks([...sheets('A', 0, 0), ...sheets('C', 880, 0)], [edge('A::0', 'C::0')], row).values()
    expect(across.axis).toBe('x')
    expect(across.lane![0].y < 0 || across.lane![0].y > 200).toBe(true)
  })

  it('takes the gap between two islands rather than going round both', () => {
    const wide = [island('A', 0, 0, 900), island('B', 0, 240, 430), island('D', 470, 240, 430), island('C', 0, 480, 900)]
    const nodes = [...sheets('A', 0, 0), ...sheets('C', 0, 480)]
    const [trunk] = bundleLinks(nodes, links('A', 'C'), wide).values()
    expect(trunk.lane![0].x).toBe(450)
  })

  it('shares a lane between trunks of one workbook, and keeps those of others apart', () => {
    const four = [...stack, island('D', 0, 720)]
    const nodes = [...stacked, ...sheets('D', 0, 720)]
    const lane = (trunks: Map<string, Trunk>, id: string) => trunks.get(id)!.lane![0].x
    const one = bundleLinks(nodes, [...links('A', 'C'), ...links('A', 'D')], four)
    expect(lane(one, 'A::0>C::0')).toBe(lane(one, 'A::0>D::0'))
    const two = bundleLinks(nodes, [...links('A', 'C'), ...links('B', 'D')], four)
    expect(Math.abs(lane(two, 'A::0>C::0') - lane(two, 'B::0>D::0'))).toBeGreaterThanOrEqual(8)
  })

  it('sees an island in the way of a very long trunk', () => {
    const [trunk] = bundleLinks([...sheets('A', 0, 0), ...sheets('C', 0, 5000)], links('A', 'C'), [island('A', 0, 0), island('B', 0, 240, 400, 110), island('C', 0, 5000)]).values()
    expect(trunk.lane).toBeDefined()
  })

  it('gives each of many unrelated pairs past the same workbooks a lane of its own', () => {
    // Seven workbooks above the wall, each read by its own one below
    const names = [0, 1, 2, 3, 4, 5, 6]
    const above = names.map((i) => island(`A${i}`, 0, i * -240)), below = names.map((i) => island(`B${i}`, 0, 480 + i * 240))
    const nodes = [...names.flatMap((i) => sheets(`A${i}`, 0, i * -240)), ...names.flatMap((i) => sheets(`B${i}`, 0, 480 + i * 240))]
    const trunks = bundleLinks(nodes, names.flatMap((i) => links(`A${i}`, `B${i}`)), [...above, island('Wall', 0, 240), ...below])
    const at = names.map((i) => trunks.get(`A${i}::0>B${i}::0`)!.lane![0].x).sort((p, q) => p - q)
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(8)
  })

  it('looks at each of a few links, not at their average', () => {
    const wide = [island('A', 0, 0, 800), island('B', 0, 240, 300), island('C', 0, 480, 800)]
    const nodes = [node('A', '0', 50, 80), node('A', '1', 650, 80), node('C', '0', 50, 560), node('C', '1', 650, 560)]
    const trunks = bundleLinks(nodes, links('A', 'C', 2), wide)
    expect(trunks.size).toBe(2)
    expect(laneHits([...trunks.values()][0], wide[1])).toBe(false)
    expect(bundleLinks(nodes, [edge('A::1', 'C::1')], wide).size).toBe(0)
  })

  it('runs straight where no gap goes all the way', () => {
    const staggered = [island('A', 0, 0, 900), island('B', -300, 240, 800), island('D', 400, 480, 800), island('C', 0, 720, 900)]
    const wall = [...staggered, island('E', 540, 240, 5000), island('F', -5000, 480, 5360)]
    const [trunk] = bundleLinks([...sheets('A', 0, 0), ...sheets('C', 0, 720)], links('A', 'C'), wall).values()
    expect(trunk.lane).toBeUndefined()
  })

  it('does not bundle islands dragged over each other, or links to nodes not drawn', () => {
    const nodes = [...sheets('A', 0, 0), ...sheets('B', 100, 100)]
    const islands = [island('A', 0, 0), island('B', 100, 100)]
    expect(bundleLinks(nodes, links('A', 'B'), islands).size).toBe(0)
    expect(bundleLinks(nodes, links('A', 'Gone'), islands).size).toBe(0)
  })

  it('stays finite for islands narrower than their corners', () => {
    const nodes = [...sheets('A', 0, 0), ...sheets('B', 0, 300)]
    const [trunk] = bundleLinks(nodes, links('A', 'B'), [island('A', 0, 0, 40), island('B', 500, 300, 40)]).values()
    expect(trunk.from.x).toBe(20)
    expect(trunk.to.x).toBe(520)
  })
})

describe('bundlePath', () => {
  const trunk: Trunk = { axis: 'y', from: { x: 200, y: 200 }, to: { x: 200, y: 300 } }
  it('leaves one sheet, passes both ends of the trunk and ends at the other sheet', () => {
    const { path, ends, label } = bundlePath({ x: 20, y: 80, width: 100, height: 40 }, { x: 260, y: 380, width: 100, height: 40 }, trunk)
    expect(path).toMatch(/^M70 120 C.* 200 200 C.* 200 300 C.* 310 380$/)
    expect(ends.match(/M/g)).toHaveLength(2)
    expect(label).toEqual({ x: 200, y: 250 })
  })

  it('runs down the lane, with its count halfway along it', () => {
    const lane: Trunk['lane'] = [{ x: 420, y: 240 }, { x: 420, y: 440 }]
    const { path, label } = bundlePath({ x: 20, y: 80, width: 100, height: 40 }, { x: 260, y: 580, width: 100, height: 40 }, { ...trunk, to: { x: 200, y: 480 }, lane })
    expect(path).toMatch(/200 200 C.* 420 240 L420 440 C.* 200 480 C/)
    expect(label).toEqual({ x: 420, y: 340 })
  })

  /** Points along a path of lines and curves. */
  const pointsOf = (path: string) => {
    const out: Array<{ x: number; y: number }> = []
    for (const [, mark, rest] of path.matchAll(/([MCL])([^MCL]*)/g)) {
      const n = rest.trim().split(/\s+/).map(Number)
      const p = mark === 'C' ? [out.at(-1)!, ...[0, 2, 4].map((i) => ({ x: n[i], y: n[i + 1] }))] : null
      if (!p) { out.push({ x: n[0], y: n[1] }); continue }
      for (let i = 1; i <= 200; i++) {
        const t = i / 200, u = 1 - t
        const mix = (axis: 'x' | 'y') => u ** 3 * p[0][axis] + 3 * u * u * t * p[1][axis] + 3 * u * t * t * p[2][axis] + t ** 3 * p[3][axis]
        out.push({ x: mix('x'), y: mix('y') })
      }
    }
    return out
  }
  const size = { width: 100, height: 40 }
  const behind = (path: string, { position: { x, y } }: Node<NodeData>) => pointsOf(path).some((p) => p.x > x && p.x < x + 100 && p.y > y && p.y < y + 40)

  // Three sheets on top of each other in each workbook
  const column = (wb: string, x: number, y: number) => [0, 1, 2].map((i) => node(wb, String(i), x, y + i * 64))

  it('goes around the sheets between its own and the edge, downwards, upwards and sideways', () => {
    for (const [name, nodes, islands] of [
      ['down', [...column('A', 50, 50), ...column('B', 50, 350)], [island('A', 0, 0, 200, 240), island('B', 0, 300, 200, 240)]],
      ['up', [...column('A', 50, 350), ...column('B', 50, 50)], [island('A', 0, 300, 200, 240), island('B', 0, 0, 200, 240)]],
      ['sideways', [...sheets('A', 0, 0), ...sheets('B', 440, 0)], [island('A', 0, 0), island('B', 440, 0)]],
    ] as const) {
      const trunks = bundleLinks([...nodes], links('A', 'B'), [...islands])
      for (const [id, trunk] of trunks) {
        const [source, target] = id.split('>').map((end) => nodes.find((n) => n.id === end)!)
        const { path, ends } = bundlePath({ ...source.position, ...size }, { ...target.position, ...size }, trunk)
        expect(path).not.toContain('NaN')
        for (const other of nodes) expect(behind(path, other) && other !== source && other !== target, `${name}: ${id} behind ${other.id}`).toBe(false)
        // From the border of one sheet to the border of the other, through both ends of the trunk
        const points = pointsOf(ends)
        for (const [at, sheet] of [[points[0], source], [points.at(-1)!, target]] as const) {
          const dx = at.x - sheet.position.x, dy = at.y - sheet.position.y
          expect((dx === 50 && (dy === 0 || dy === 40)) || (dy === 20 && (dx === 0 || dx === 100))).toBe(true)
        }
        expect(points).toContainEqual(trunk.from)
        expect(points).toContainEqual(trunk.to)
      }
      expect([...trunks.values()].some((t) => t.fans), name).toBe(true)
    }
  })

  it('sees the sheets in the way on a long run to the edge', () => {
    // From the top of a tall island down to its edge, past a sheet at either end of the way
    const nodes = [node('A', '0', 50, 50), node('A', 'near', 50, 112), node('A', 'far', 50, 1942), node('A', '1', 200, 50), node('A', '2', 350, 50), ...sheets('B', 0, 2300)]
    const trunk = bundleLinks(nodes, links('A', 'B'), [island('A', 0, 0, 500, 2000), island('B', 0, 2300)]).get('A::0>B::0')!
    const { ends } = bundlePath({ ...nodes[0].position, ...size }, { ...nodes[5].position, ...size }, trunk)
    for (const other of [nodes[1], nodes[2]]) expect(behind(ends, other), other.id).toBe(false)
  })

  it('goes straight where no sheet is in the way, and in a graph too big to follow', () => {
    const row = bundleLinks([...sheets('A', 0, 0), ...sheets('B', 0, 300)], links('A', 'B'), [island('A', 0, 0), island('B', 0, 300)])
    expect([...row.values()].every((t) => !t.fans)).toBe(true)
    const many = Array.from({ length: 7000 }, (_, i) => node('A', `x${i}`, 50, 50))
    const big = bundleLinks([...many, ...column('A', 50, 50), ...column('B', 50, 350)], links('A', 'B'), [island('A', 0, 0, 200, 240), island('B', 0, 300, 200, 240)])
    expect([...big.values()].every((t) => !t.fans)).toBe(true)
  })
})
