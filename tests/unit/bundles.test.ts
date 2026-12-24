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
})
