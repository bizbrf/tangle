import { describe, expect, it } from 'vitest'
import { accessSections } from '../../src/components/Graph/neighbourSections'
import type { EdgeKind } from '../../src/lib/graph'

const n = (id: string, edgeKind: EdgeKind) => ({ id, edgeKind })
const titles = (s: Array<{ title: string; items: Array<{ id: string }> }>) => s.map((x) => `${x.title} (${x.items.map((i) => i.id).join(', ')})`)

describe('Access detail lists', () => {
  it('says when an object reads nothing and nothing writes it', () => {
    expect(titles(accessSections([], []))).toEqual(['Reads ()', 'Read by ()'])
  })

  it('lists the queries that write a table apart from the ones that read it', () => {
    // factBalance: written by two append queries, read by two queries
    const reads = [n('08_app_factBalance', 'writes'), n('qddl_IndexFact', 'writes')]
    const feeds = [n('09_app_logLoad', 'query'), n('qryFactVsSQL', 'query')]
    expect(titles(accessSections(reads, feeds))).toEqual([
      'Written by (08_app_factBalance, qddl_IndexFact)',
      'Read by (09_app_logLoad, qryFactVsSQL)',
    ])
  })

  it('lists what a query reads, the table it writes and the queries that read it', () => {
    const reads = [n('tblClaim', 'query'), n('Claims-Data', 'cross-file')]
    const feeds = [n('tblReserve', 'writes'), n('qryUltimate', 'query')]
    expect(titles(accessSections(reads, feeds))).toEqual([
      'Reads (tblClaim, Claims-Data)',
      'Writes to (tblReserve)',
      'Read by (qryUltimate)',
    ])
  })
})
