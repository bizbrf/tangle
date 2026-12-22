// tests/unit/hubs.test.ts
// Covers which sheets count as hubs and which links their chips stand for.
import { describe, expect, it } from 'vitest'
import type { Edge } from '@xyflow/react'
import type { EdgeData } from '../../src/lib/graph'
import { HUB_LINKS, findHubs, hubLabel } from '../../src/lib/hubs'

const link = (source: string, target: string, edgeKind: EdgeData['edgeKind'] = 'internal'): Edge<EdgeData> =>
  ({ id: `${source}->${target}#${edgeKind}`, source, target, data: { references: [], refCount: 1, edgeKind } })
const months = (n: number) => Array.from({ length: n }, (_, i) => `M${i}`)

describe('findHubs', () => {
  it('HUB-01: a sheet many others read, and one that reads many others, are hubs on that side only', () => {
    const ms = months(HUB_LINKS)
    const { counts, linkIds } = findHubs([...ms.map((m) => link('Inputs', m)), ...ms.map((m) => link(m, 'Summary')), link('Summary', 'Cover')])
    expect(Object.fromEntries(counts)).toEqual({ Inputs: { feeds: HUB_LINKS }, Summary: { reads: HUB_LINKS } })
    expect(linkIds.size).toBe(HUB_LINKS * 2)
    expect(linkIds.has('Summary->Cover#internal')).toBe(false)
  })

  it('HUB-02: one link short of the threshold is no hub', () => {
    const { counts, linkIds } = findHubs(months(HUB_LINKS - 1).map((m) => link('Inputs', m)))
    expect(counts.size).toBe(0)
    expect(linkIds.size).toBe(0)
  })

  it('HUB-03: a sheet can be a hub on both sides, and a link to itself does not count', () => {
    const ms = months(HUB_LINKS)
    const { counts, linkIds } = findHubs([link('Hub', 'Hub'), ...ms.map((m) => link('Hub', m)), ...ms.map((m) => link(`${m}x`, 'Hub'))])
    expect(counts.get('Hub')).toEqual({ feeds: HUB_LINKS, reads: HUB_LINKS })
    expect(linkIds.has('Hub->Hub#internal')).toBe(false)
  })

  it('HUB-04: no links, no hubs', () => {
    expect(findHubs([]).counts.size).toBe(0)
  })

  it('HUB-05: an Access object counts links in and out, since a link into a table can be a write', () => {
    expect([hubLabel('feeds', 14, false), hubLabel('reads', 12, false)]).toEqual(['Feeds 14 others', 'Reads 12 others'])
    expect([hubLabel('feeds', 14, true), hubLabel('reads', 12, true)]).toEqual(['14 links out', '12 links in'])
  })
})
