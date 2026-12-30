import { Position, type InternalNode } from '@xyflow/react';
import type { EdgeKind } from '../../lib/graph';
import { LANE_GAP, type LinkLanes, type Lane } from '../../lib/focus';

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

type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };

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

/** How far off the middle of a gap between two sheets of a lane, 18 high, a link runs at most. */
const IN_GAP_SHIFT = 5;

/** The points a link goes through from the side of a sheet out of its column, along the gaps in the `passed` lanes beside it. */
function leadOut(sheet: Rect, dir: 1 | -1, shift: number, passed: number, half: number): Point[] {
  let x = dir > 0 ? sheet.x + sheet.width : sheet.x;
  const middle = sheet.y + sheet.height / 2;
  const points = [{ x, y: middle + shift }];
  // Two links side by side stand closer together where they share a gap
  let y = middle + Math.max(-IN_GAP_SHIFT, Math.min(IN_GAP_SHIFT, shift));
  for (let i = 0; i < passed; i++) {
    x += dir * LANE_GAP;
    // The next lane is half a row off, so its gap is level with the sheet; the one after that isn't
    if (i > 0) y += half;
    points.push({ x, y });
    x += dir * sheet.width;
    points.push({ x, y });
  }
  return points;
}

/**
 * columnPath for sheets that may stand behind other lanes of their column: the link passes between the
 * sheets there. Its count stands beside the sheet that is behind. Null when no lane is in the way, or
 * a sheet was dragged so far that there is no way through.
 */
export function lanePath(source: Rect, target: Rect, shift: number, lanes: LinkLanes): ReturnType<typeof columnPath> {
  const dir = target.x > source.x ? 1 : -1;
  const passed = (lane: Lane | undefined, way: 1 | -1) => (lane ? (way > 0 ? lane.right : lane.left) : 0);
  const [out, into] = [passed(lanes.source, dir), passed(lanes.target, dir > 0 ? -1 : 1)];
  if (!out && !into) return null;
  const from = leadOut(source, dir, shift, out, lanes.source?.half ?? 0);
  const to = leadOut(target, dir > 0 ? -1 : 1, shift, into, lanes.target?.half ?? 0).reverse();
  if ((to[0].x - from[from.length - 1].x) * dir <= 0) return null;
  const points = [...from, ...to];
  const path = points.slice(1).reduce((d, { x, y }, i) => {
    const before = points[i], mid = (before.x + x) / 2;
    return `${d} C${mid} ${before.y} ${mid} ${y} ${x} ${y}`;
  }, `M${points[0].x} ${points[0].y}`);
  const [end, way] = out ? [points[0], dir] : [points[points.length - 1], -dir];
  return { path, label: { x: end.x + (way * LANE_GAP) / 2, y: end.y } };
}

const PATH_STEPS = 40;

/** The points along a link drawn as cubic curves end to end, `M x y C x y x y x y C ...`; null for any other shape. */
function pointsAlong(path: string): ((t: number) => Point) | null {
  const n = path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number) ?? [];
  if (n.length < 8 || n.length % 6 !== 2 || path.includes('L')) return null;
  const curves = (n.length - 2) / 6;
  return (along) => {
    const curve = Math.min(curves - 1, Math.floor(along * curves));
    const t = along * curves - curve, u = 1 - t;
    const mix = (axis: number) => {
      const i = curve * 6 + axis;
      return u * u * u * n[i] + 3 * u * u * t * n[i + 2] + 3 * u * t * t * n[i + 4] + t * t * t * n[i + 6];
    };
    return { x: mix(0), y: mix(1) };
  };
}

/**
 * Where a link's label can stand clear of `box`: the middle of the longest part
 * of the curve outside it. Null when the box
 * covers none of the curve, so the label can stay where it is, or all of it.
 */
export function labelOutside(path: string, box: Rect): { x: number; y: number } | null {
  const at = pointsAlong(path);
  if (!at) return null;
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

/** With more counts than this on show there is no room to sort them out, and looking for it would hold up a drag. */
const MAX_PLACED = 150;
/** A count never slides onto a link's arrowhead, or its very start. */
const END_STEPS = 4;

/** The room a link's count takes up, for the widest font systems fall back to, with a little air. */
function countBox({ x, y }: Point, text: string): Rect {
  const width = 20 + text.length * 7.5, height = 22;
  return { x: x - width / 2, y: y - height / 2, width, height };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where the counts of the lit links stand. Each keeps its own place `at` when that is free, and otherwise
 * slides along its link to the nearest place clear of the counts before it, of `keepOff` (titles, the open
 * card) and of the sheets. Where a link has no such place its count may stand on a sheet, and
 * failing that stays put.
 */
export function placeCounts(links: { id: string; path: string; at: Point; text: string }[], keepOff: Rect[], sheets: Rect[]): Map<string, Point> {
  const places = new Map<string, Point>();
  if (links.length > MAX_PLACED) return places;
  const taken = [...keepOff];
  for (const { id, path, at, text } of links) {
    const along = pointsAlong(path);
    const spots = [at];
    if (along) {
      const steps = Array.from({ length: PATH_STEPS + 1 - 2 * END_STEPS }, (_, i) => along((i + END_STEPS) / PATH_STEPS));
      const far = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y);
      spots.push(...steps.sort((p, q) => far(p) - far(q)));
    }
    const free = spots.filter((p) => !taken.some((r) => overlaps(countBox(p, text), r)));
    const spot = free.find((p) => !sheets.some((r) => overlaps(countBox(p, text), r))) ?? free[0] ?? at;
    places.set(id, spot);
    taken.push(countBox(spot, text));
  }
  return places;
}
