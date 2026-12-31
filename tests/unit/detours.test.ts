import type { Edge, Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { detourPath, findDetours, sheetsBehind } from '../../src/components/Graph/detours'
import type { EdgeData, NodeData } from '../../src/lib/graph'

const size = { width: 160, height: 36 }
const node = (id: string, x: number, y: number, workbookName = 'Book.xlsx') => ({ id, position: { x, y }, measured: size, data: { workbookName } }) as unknown as Node<NodeData>
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, data: { references: [], refCount: 1, edgeKind: 'internal' } }) as Edge<EdgeData>
const rect = (n: Node) => ({ ...n.position, ...size })
const ends = (path: string) => { const n = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number); return [n.slice(0, 2), n.slice(-2)] }

describe('links around other sheets', () => {
  it('leaves a link alone that has nothing in its way', () => {
    expect(findDetours([node('a', 0, 0), node('b', 300, 80), node('far', 0, 400)], [edge('a', 'b')]).size).toBe(0)
  })

  it('leads a link past the sheets below its own', () => {
    const nodes = [node('a', 0, 0), node('under', 0, 60), node('under2', 0, 120), node('target', 200, 300, 'Other.xlsx')]
    const way = findDetours(nodes, [edge('a', 'target')]).get('a-target')
    expect(way).toBeDefined()
    expect(sheetsBehind(detourPath(rect(nodes[0]), rect(nodes[3]), way!).path, nodes.slice(1, 3).map(rect))).toBe(0)
  })

  it('leaves a link that is walled in as it was', () => {
    const wall = Array.from({ length: 40 }, (_, i) => node(`w${i}`, 300, -1000 + i * 50))
    expect(findDetours([node('a', 0, 0), node('b', 600, 0, 'Other.xlsx'), ...wall], [edge('a', 'b')]).get('a-b')).toBeUndefined()
  })

  it('starts and ends on the edge of a sheet, never beside a rounded corner', () => {
    const a = { x: 0, y: 0, ...size }
    for (let way = 0; way < 32; way++) {
      for (const [x, y] of [[300, 0], [300, 200], [10, 300], [-250, 90]]) {
        const [[sx, sy]] = ends(detourPath(a, { x, y, ...size }, way).path)
        const onEnd = (sx === 0 || sx === 160) && sy === 18
        const onFlat = (sy === 0 || sy === 36) && sx >= 18 && sx <= 142
        expect(onEnd || onFlat, `way ${way} to ${x},${y}: ${sx},${sy}`).toBe(true)
      }
    }
  })

  it('skips a graph too big to follow, and links to a sheet that isn’t drawn', () => {
    const many = Array.from({ length: 201 }, (_, i) => node(`n${i}`, 0, i * 50))
    expect(findDetours(many, Array.from({ length: 200 }, (_, i) => edge('n0', `n${i + 1}`))).size).toBe(0)
    expect(findDetours([node('a', 0, 0)], [edge('a', 'gone')]).size).toBe(0)
  })
})
