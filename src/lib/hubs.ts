import type { Edge } from '@xyflow/react';
import type { EdgeData } from './graph';

/** A sheet with this many links on one side is a hub: drawn in full, its fan of links crosses everything else. */
export const HUB_LINKS = 12;

/** How many links a hub's chips stand for, on the side that has enough of them. */
export interface HubCount {
  feeds?: number;
  reads?: number;
}

export interface Hubs {
  /** By node id, only the sheets that are hubs. */
  counts: Map<string, HubCount>;
  /** Links in some hub's fan, by edge id: the ones a chip stands for. */
  linkIds: Set<string>;
}

/** Finds the hubs among these links: an assumptions sheet every month reads, a summary that reads every month. */
export function findHubs(edges: Edge<EdgeData>[]): Hubs {
  const links = edges.filter((e) => e.source !== e.target);
  const out = new Map<string, number>();
  const into = new Map<string, number>();
  for (const e of links) {
    out.set(e.source, (out.get(e.source) ?? 0) + 1);
    into.set(e.target, (into.get(e.target) ?? 0) + 1);
  }
  const counts = new Map<string, HubCount>();
  for (const [id, n] of out) if (n >= HUB_LINKS) counts.set(id, { feeds: n });
  for (const [id, n] of into) if (n >= HUB_LINKS) counts.set(id, { ...counts.get(id), reads: n });
  const linkIds = new Set(links
    .filter((e) => counts.get(e.source)?.feeds !== undefined || counts.get(e.target)?.reads !== undefined)
    .map((e) => e.id));
  return { counts, linkIds };
}

/** What a chip counts, in words. A link into an Access table can be a query writing to it, so those say in and out. */
export function hubLabel(side: 'feeds' | 'reads', count: number, access: boolean): string {
  if (access) return side === 'feeds' ? `${count} links out` : `${count} links in`;
  return side === 'feeds' ? `Feeds ${count} others` : `Reads ${count} others`;
}
