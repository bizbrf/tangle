import type { EdgeKind } from '../../lib/graph';

export interface Section<T> {
  title: string;
  items: T[];
  /** Shown when `items` is empty. */
  empty: string;
}

/**
 * The detail panel's lists for an Access object, by what each link does: the
 * queries that write a table are not what it reads, and the tables a query
 * writes are not what it feeds. Lists with nothing in them are left out,
 * except Read by, and Reads for an object nothing writes, which say so.
 */
export function accessSections<T extends { edgeKind: EdgeKind }>(reads: T[], feeds: T[]): Section<T>[] {
  const writes = (n: T) => n.edgeKind === 'writes';
  const sections: Section<T>[] = [
    { title: 'Written by', items: reads.filter(writes), empty: '' },
    // A table that queries write usually reads nothing: no need to say so
    { title: 'Reads', items: reads.filter((n) => !writes(n)), empty: reads.some(writes) ? '' : 'Nothing. It reads no other table or query.' },
    { title: 'Writes to', items: feeds.filter(writes), empty: '' },
    { title: 'Read by', items: feeds.filter((n) => !writes(n)), empty: 'No query reads it.' },
  ];
  return sections.filter((s) => s.items.length > 0 || s.empty);
}
