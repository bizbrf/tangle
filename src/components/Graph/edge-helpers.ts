import { Position, type InternalNode } from '@xyflow/react';
import type { EdgeKind } from '../../lib/graph';

// Stroke width scales with ref count using a log curve: thin for 1, moderate for 20+
export function edgeStrokeWidth(refCount: number): number {
  return Math.min(1.2 + Math.log2(refCount + 1) * 0.8, 4.5);
}

// One row per edge kind, in display order. Colors are themed via CSS variables
// defined in :root[data-theme="..."]. Exhaustive Record so adding an EdgeKind
// fails to compile until it has a label and a color here.
export const EDGE_KINDS: Record<EdgeKind, { label: string; color: string }> = {
  internal:      { label: 'Cross-sheet', color: 'var(--tg-edge-cross-sheet)' },
  'cross-file':  { label: 'Cross-file',  color: 'var(--tg-edge-cross-file)' },
  external:      { label: 'External',    color: 'var(--tg-edge-external)' },
  'named-range': { label: 'Named range', color: 'var(--tg-edge-named)' },
  table:         { label: 'Table',       color: 'var(--tg-edge-table)' },
  query:         { label: 'Query reads', color: 'var(--tg-edge-query)' },
  writes:        { label: 'Query writes', color: 'var(--tg-edge-writes)' },
};

export const EDGE_KIND_ORDER = Object.keys(EDGE_KINDS) as EdgeKind[];

/** The link kinds that get a filter chip, in order. */
export function visibleEdgeKinds({ counts, showNamedRanges, showTables, accessOnly }: {
  /** Links of each kind in the graph. */
  counts: Partial<Record<EdgeKind, number>>;
  showNamedRanges?: boolean;
  showTables?: boolean;
  /** Only Access databases are loaded: they have no sheets to link across. */
  accessOnly?: boolean;
}): EdgeKind[] {
  return EDGE_KIND_ORDER.filter((kind) => {
    if (kind === 'named-range') return !!showNamedRanges;
    if (kind === 'table') return !!showTables;
    // Query links only exist in Access databases: no chip for them in a set of workbooks.
    if (kind === 'query' || kind === 'writes') return !!counts[kind];
    if (kind === 'internal' && accessOnly) return !!counts.internal;
    return true;
  });
}

/** A record with the same value for every edge kind. */
export function kindRecord<T>(value: T): Record<EdgeKind, T> {
  return Object.fromEntries(EDGE_KIND_ORDER.map((k) => [k, value])) as Record<EdgeKind, T>;
}

export function edgeAccentColor(kind: EdgeKind): string {
  return EDGE_KINDS[kind].color;
}

// ── Floating edge helpers ────────────────────────────────────────────────────

// Compute the intersection point of a line from the center of `node` toward
// the center of `otherNode` with `node`'s bounding rectangle.
export function getNodeIntersection(node: InternalNode, otherNode: InternalNode): { x: number; y: number } {
  const w = node.measured?.width ?? 190;
  const h = node.measured?.height ?? 88;
  const nx = node.internals.positionAbsolute.x + w / 2;
  const ny = node.internals.positionAbsolute.y + h / 2;

  const ow = otherNode.measured?.width ?? 190;
  const oh = otherNode.measured?.height ?? 88;
  const ox = otherNode.internals.positionAbsolute.x + ow / 2;
  const oy = otherNode.internals.positionAbsolute.y + oh / 2;

  const dx = ox - nx;
  const dy = oy - ny;

  if (dx === 0 && dy === 0) return { x: nx, y: ny };

  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  const hw = w / 2;
  const hh = h / 2;

  // Which edge of the rectangle does the line cross first?
  if (absDx / hw > absDy / hh) {
    // Exits left or right
    const sign = dx > 0 ? 1 : -1;
    return { x: nx + sign * hw, y: ny + (dy * hw) / absDx };
  } else {
    // Exits top or bottom
    const sign = dy > 0 ? 1 : -1;
    return { x: nx + (dx * hh) / absDy, y: ny + sign * hh };
  }
}

// Determine which side of the node an intersection point falls on.
export function getEdgePosition(node: InternalNode, pt: { x: number; y: number }): Position {
  const cx = node.internals.positionAbsolute.x + (node.measured?.width ?? 190) / 2;
  const cy = node.internals.positionAbsolute.y + (node.measured?.height ?? 88) / 2;
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  const hw = (node.measured?.width ?? 190) / 2;
  const hh = (node.measured?.height ?? 88) / 2;
  if (Math.abs(dx / hw) > Math.abs(dy / hh)) {
    return dx > 0 ? Position.Right : Position.Left;
  }
  return dy > 0 ? Position.Bottom : Position.Top;
}

type Rect = { x: number; y: number; width: number; height: number };

/**
 * A link between two of Focus's columns: out of the side of one sheet and level into the facing side of
 * the other, `shift` below the middle, with its label at `labelAt` of the way (0 to 1). Null when the
 * sheets aren't beside each other.
 */
export function columnPath(source: Rect, target: Rect, shift: number, labelAt = 0.5): { path: string; label: { x: number; y: number } } | null {
  const right = target.x > source.x + source.width;
  if (!right && source.x < target.x + target.width) return null;
  const sx = right ? source.x + source.width : source.x, tx = right ? target.x : target.x + target.width;
  const sy = source.y + source.height / 2 + shift, ty = target.y + target.height / 2 + shift;
  const mid = (sx + tx) / 2;
  return { path: `M${sx} ${sy} C${mid} ${sy} ${mid} ${ty} ${tx} ${ty}`, label: { x: sx + (tx - sx) * (1.5 * labelAt * (1 - labelAt) + labelAt ** 3), y: sy + (ty - sy) * labelAt * labelAt * (3 - 2 * labelAt) } };
}

const PATH_STEPS = 40;

/**
 * Where a link's label can stand clear of `box`: the middle of the longest part
 * of the curve outside it. Null when the box
 * covers none of the curve, so the label can stay where it is, or all of it.
 */
export function labelOutside(path: string, box: Rect): { x: number; y: number } | null {
  // Every link is one cubic curve: M x y C x y x y x y
  const n = path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number) ?? [];
  if (n.length !== 8) return null;
  const at = (t: number) => {
    const u = 1 - t;
    const mix = (i: number) => u * u * u * n[i] + 3 * u * u * t * n[i + 2] + 3 * u * t * t * n[i + 4] + t * t * t * n[i + 6];
    return { x: mix(0), y: mix(1) };
  };
  const covered = ({ x, y }: { x: number; y: number }) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  let best: [number, number] | null = null;
  let start: number | null = null;
  let any = false;
  for (let i = 0; i <= PATH_STEPS + 1; i++) {
    const inside = i > PATH_STEPS || covered(at(i / PATH_STEPS));
    if (inside) {
      if (i <= PATH_STEPS) any = true;
      if (start !== null && (!best || i - 1 - start > best[1] - best[0])) best = [start, i - 1];
      start = null;
    } else start ??= i;
  }
  return any && best ? at((best[0] + best[1]) / 2 / PATH_STEPS) : null;
}
