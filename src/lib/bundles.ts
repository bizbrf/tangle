import type { Edge, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from './graph';
import { CAPSULE_H, CAPSULE_W } from './islands';

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };

/** The stretch that links between the same two workbooks share, from one island's edge to the other's. */
export interface Trunk {
  from: Point;
  to: Point;
  /** Which way it leaves the first island and enters the second. */
  axis: 'x' | 'y';
}

/** Fewer links than this between two workbooks are drawn one by one. */
export const MIN_BUNDLE = 3;
/** The trunk stays this far from an island's rounded corners. */
const CORNER = 30;
/** Two trunks at the same side of an island stand at least this far apart. */
const SPACING = 24;

const middle = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** The place nearest to `best` that keeps clear of other trunks, or `best` where there is no room. */
function clearOf(best: number, lo: number, hi: number, taken: number[]): number {
  for (let step = 0; best - step * SPACING >= lo || best + step * SPACING <= hi; step++) {
    for (const at of [best + step * SPACING, best - step * SPACING]) {
      if (at >= lo && at <= hi && taken.every((t) => Math.abs(t - at) >= SPACING)) return at;
    }
  }
  return best;
}

/**
 * Where along the two facing edges the trunk leaves and enters: straight across,
 * midway between the sheets at its ends, where the edges face each other; else
 * from each end's own middle. A trunk that lined up with another would read as
 * one long link through both, so it steps aside; `out` and `into` hold the
 * places taken at each island, and gain this one.
 */
function crossings(start: number, end: number, a: number, aSize: number, b: number, bSize: number, out: number[], into: number[]): [number, number] {
  const lo = Math.max(a, b) + CORNER, hi = Math.min(a + aSize, b + bSize) - CORNER;
  let from: number, to: number;
  if (lo <= hi) {
    from = to = clearOf(clamp((start + end) / 2, lo, hi), lo, hi, [...out, ...into]);
  } else {
    const along = (at: number, edge: number, size: number, taken: number[]) =>
      clearOf(clamp(at, edge + CORNER, edge + size - CORNER), edge + CORNER, edge + size - CORNER, taken);
    from = along(start, a, aSize, out);
    to = along(end, b, bSize, into);
  }
  out.push(from);
  into.push(to);
  return [from, to];
}

/**
 * Bundles the links that run from one workbook's island to another's: each
 * leaves its sheet, joins the trunk at the island's edge, and fans out again
 * inside the other island. Links between islands that overlap, which happens
 * once sheets are dragged, stay as they are.
 */
export function bundleLinks(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  islands: (Rect & { workbookName: string })[],
): Map<string, Trunk> {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const islandOf = new Map(islands.map((i) => [i.workbookName, i]));
  const centre = (id: string): Point => {
    const n = nodeById.get(id)!;
    return middle({ ...n.position, width: n.measured?.width ?? CAPSULE_W, height: n.measured?.height ?? CAPSULE_H });
  };
  const groups = new Map<string, { a: Rect; b: Rect; edges: Edge<EdgeData>[] }>();
  for (const e of edges) {
    const from = nodeById.get(e.source)?.data.workbookName;
    const to = nodeById.get(e.target)?.data.workbookName;
    if (from === undefined || to === undefined || from === to) continue;
    const a = islandOf.get(from), b = islandOf.get(to);
    if (!a || !b) continue;
    const key = `${from}\u0000${to}`;
    const group = groups.get(key);
    if (group) group.edges.push(e);
    else groups.set(key, { a, b, edges: [e] });
  }

  const trunks = new Map<string, Trunk>();
  // Where trunks already cross each side of an island
  const taken = new Map<string, number[]>();
  const crossingsAt = (island: Rect, edge: number, axis: 'x' | 'y') => {
    const key = `${island.x} ${island.y} ${axis} ${edge}`;
    const list = taken.get(key) ?? [];
    taken.set(key, list);
    return list;
  };
  for (const { a, b, edges: links } of groups.values()) {
    if (links.length < MIN_BUNDLE) continue;
    const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
    const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
    if (gapX <= 0 && gapY <= 0) continue;
    const axis = gapY > 0 ? 'y' : 'x';
    const starts = links.map((e) => centre(e.source));
    const ends = links.map((e) => centre(e.target));
    let trunk: Trunk;
    if (axis === 'y') {
      const down = b.y > a.y;
      const y0 = down ? a.y + a.height : a.y, y1 = down ? b.y : b.y + b.height;
      const out = crossingsAt(a, y0, axis), into = crossingsAt(b, y1, axis);
      const [x0, x1] = crossings(mean(starts.map((p) => p.x)), mean(ends.map((p) => p.x)), a.x, a.width, b.x, b.width, out, into);
      trunk = { axis, from: { x: x0, y: y0 }, to: { x: x1, y: y1 } };
    } else {
      const right = b.x > a.x;
      const x0 = right ? a.x + a.width : a.x, x1 = right ? b.x : b.x + b.width;
      const out = crossingsAt(a, x0, axis), into = crossingsAt(b, x1, axis);
      const [y0, y1] = crossings(mean(starts.map((p) => p.y)), mean(ends.map((p) => p.y)), a.y, a.height, b.y, b.height, out, into);
      trunk = { axis, from: { x: x0, y: y0 }, to: { x: x1, y: y1 } };
    }
    for (const e of links) trunks.set(e.id, trunk);
  }
  return trunks;
}

/** One cubic curve between two points that leaves and arrives along the trunk's axis. */
function curve(p: Point, q: Point, axis: 'x' | 'y'): string {
  const bend = axis === 'y' ? { x: 0, y: (q.y - p.y) / 2 } : { x: (q.x - p.x) / 2, y: 0 };
  return `C${p.x + bend.x} ${p.y + bend.y} ${q.x - bend.x} ${q.y - bend.y} ${q.x} ${q.y}`;
}

/** The side of a sheet that faces `towards` along the axis. */
function side(sheet: Rect, towards: Point, axis: 'x' | 'y'): Point {
  const c = middle(sheet);
  return axis === 'y'
    ? { x: c.x, y: towards.y > c.y ? sheet.y + sheet.height : sheet.y }
    : { x: towards.x > c.x ? sheet.x + sheet.width : sheet.x, y: c.y };
}

/** A bundled link: from its sheet to the trunk, along it, and on to the other sheet. */
export function bundlePath(source: Rect, target: Rect, { from, to, axis }: Trunk): {
  path: string;
  /** Its own two ends, where one link can be told from the others. */
  ends: string;
  label: Point;
} {
  const start = side(source, from, axis);
  const end = side(target, to, axis);
  const out = curve(start, from, axis), into = curve(to, end, axis);
  return {
    path: `M${start.x} ${start.y} ${out} ${curve(from, to, axis)} ${into}`,
    ends: `M${start.x} ${start.y} ${out} M${to.x} ${to.y} ${into}`,
    label: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
  };
}
