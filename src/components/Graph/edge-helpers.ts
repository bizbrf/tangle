import { Position, type InternalNode } from '@xyflow/react';
import type { EdgeKind } from '../../lib/graph';
import type { LinkLanes } from '../../lib/focus';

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

/** How round the corners are where a link joins the line it shares. */
const TURN = 10;
/** How far a link runs level out of a sheet that is in no lane. */
const STUB = 20;
/** How far from the end of a link its count stands, to leave the arrowhead free. */
const ARROW_LABEL = 22;
/** The same at its start: halfway to the line it joins. */
const START_LABEL = 20;
/** Of the way apart that two sheets' links to each other stand at the sheets: along the shared lines. */
const SHARED_SHIFT = 0.4;

type Curve = [Point, Point, Point, Point];

const drawn = (curves: Curve[]) => curves.reduce((d, [, a, b, end]) => `${d} C${a.x} ${a.y} ${b.x} ${b.y} ${end.x} ${end.y}`, `M${curves[0][0].x} ${curves[0][0].y}`);

/** Straight stretches from point to point with rounded corners, all as curves: every other one is a corner. */
function rounded(points: Point[]): Curve[] {
  const p = points.filter((q, i) => i === 0 || Math.hypot(q.x - points[i - 1].x, q.y - points[i - 1].y) > 0.5);
  const curves: Curve[] = [];
  let from = p[0];
  for (let i = 1; i < p.length; i++) {
    const [before, corner, after] = [p[i - 1], p[i], p[i + 1]];
    const inLength = Math.hypot(corner.x - before.x, corner.y - before.y);
    const outLength = after ? Math.hypot(after.x - corner.x, after.y - corner.y) : 0;
    const r = Math.min(TURN, inLength / 2, outLength / 2);
    const towards = (q: Point, length: number): Point => ({ x: corner.x + ((q.x - corner.x) * r) / length, y: corner.y + ((q.y - corner.y) * r) / length });
    const stop = after ? towards(before, inLength) : corner;
    curves.push([from, from, stop, stop]);
    if (after) {
      from = towards(after, outLength);
      curves.push([stop, corner, corner, from]);
    }
  }
  return curves;
}

/** A link from or to a sheet in a lane. */
export interface LanePath {
  path: string;
  /** Its own stretch at each sheet that stands in a lane, and the stretch it shares with the other links there. */
  ends?: string;
  shared?: string;
  label: Point;
}

/**
 * columnPath for sheets in the lanes of a split column: level out of the sheet to the line that the lane's
 * links share, along it to the gap through the middle of the column, and through that. Its count, `labelWidth`
 * wide, stands beside the sheet. Null when a sheet was dragged past the line beside it.
 */
export function lanePath(source: Rect, target: Rect, shift: number, lanes: LinkLanes, labelWidth: number): LanePath | null {
  if (source.x < target.x + target.width && target.x < source.x + source.width) return null;
  const dir = target.x > source.x ? 1 : -1;
  const acrossY = lanes.overY ?? (lanes.source ?? lanes.target)!.channelY;
  const start = { x: dir > 0 ? source.x + source.width : source.x, y: source.y + source.height / 2 + shift };
  const end = { x: dir > 0 ? target.x : target.x + target.width, y: target.y + target.height / 2 + shift };
  const aside = shift * SHARED_SHIFT;
  // A sheet in no lane, such as the focused one, is entered level with the gap where it reaches that far
  const level = (sheet: Rect) => acrossY > sheet.y + TURN && acrossY < sheet.y + sheet.height - TURN;
  if (!lanes.source && level(source)) start.y = acrossY + aside;
  if (!lanes.target && level(target)) end.y = acrossY + aside;
  // Two links side by side keep their order around a corner, whichever way each goes
  const upright = (x: number, fromY: number, toY: number) => x - Math.sign(toY - fromY) * dir * aside;
  let points: Point[];
  if (lanes.beside) {
    const x = upright((start.x + end.x) / 2, start.y, end.y);
    points = [start, { x, y: start.y }, { x, y: end.y }, end];
  } else {
    const across = acrossY + aside;
    const x0 = upright(lanes.source ? (dir > 0 ? lanes.source.rightX : lanes.source.leftX) : start.x + dir * STUB, start.y, across);
    const x1 = upright(lanes.target ? (dir > 0 ? lanes.target.leftX : lanes.target.rightX) : end.x - dir * STUB, across, end.y);
    const inOrder = [start.x, x0, x1, end.x].every((x, i, all) => i === 0 || (x - all[i - 1]) * dir >= (i === 2 ? -Math.abs(2 * aside) - 1 : 1));
    if (!inOrder) return null;
    points = [start, { x: x0, y: start.y }, { x: x0, y: across }, { x: x1, y: across }, { x: x1, y: end.y }, end];
  }
  const curves = rounded(points);
  // Beside the sheet in a lane; clear of the arrowhead where the link ends there
  const label = lanes.source
    ? { x: start.x + dir * Math.max(labelWidth / 2 + 1, START_LABEL), y: start.y }
    : { x: end.x - dir * Math.max(labelWidth / 2 + 1, ARROW_LABEL), y: end.y };
  const own = [lanes.source ? curves[0] : null, lanes.target ? curves[curves.length - 1] : null].flatMap((c) => (c ? [c] : []));
  const shared = curves.slice(lanes.source ? 1 : 0, lanes.target ? -1 : undefined);
  if (lanes.beside || shared.length === 0 || curves.length < 3) return { path: drawn(curves), label };
  return { path: drawn(curves), ends: own.map((c) => drawn([c])).join(' '), shared: drawn(shared), label };
}

const PATH_STEPS = 40;

/** The points along a link drawn as cubic curves end to end, `M x y C x y x y x y C ...`; null for any other shape. */
export function pointsAlong(path: string): ((t: number) => Point) | null {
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

/** The width of a link's count, for the widest font systems fall back to, with a little air. */
export const countWidth = (text: string) => 20 + text.length * 7.5;

/** The room a link's count takes up. */
function countBox({ x, y }: Point, text: string): Rect {
  const width = countWidth(text), height = 22;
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
