import type { Edge, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from './graph';
import { CAPSULE_H, CAPSULE_W, pushTo } from './islands';

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };

/** The stretch that links between the same two workbooks share, from one island's edge to the other's. */
export interface Trunk {
  from: Point;
  to: Point;
  /** Which way it leaves the first island and enters the second. */
  axis: 'x' | 'y';
  /** The straight stretch it takes beside the islands that stand in its way, from one end to the other. */
  lane?: [Point, Point];
  /** How the link gets from its sheet to the trunk, and from the trunk to the other sheet: places in `FANS`. Left out where both go straight. */
  fans?: [number, number];
}

/** Fewer links than this between two workbooks are drawn one by one. */
export const MIN_BUNDLE = 3;
/** The trunk stays this far from an island's rounded corners. */
const CORNER = 30;
/** Two trunks at the same side of an island stand at least this far apart. */
const SPACING = 24;
/** A lane runs this far from the islands beside it: the middle of the gap between two. */
const BESIDE = 20;
/** Trunks that take the same gap run this far apart, unless they come from or go to the same workbook. */
const LANE_SPACING = 8;
/** How much further a trunk goes for a lane of its own. */
const OWN_LANE = 60;
/** How much further it goes to join one from or to the same workbook, and to run in the middle of a gap. */
const TIDY = 12;
/** Further out of the way than this, a trunk runs straight after all. */
const MAX_DETOUR = 1500;
/** Lanes tried for one trunk, the nearest first. */
const MAX_LANES = 16;

const middle = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const middleOf = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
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

/** A rectangle by where it lies along a trunk (`u`) and across it (`v`). */
interface Span { u0: number; u1: number; v0: number; v1: number }

const spanOf = (r: Rect, axis: 'x' | 'y'): Span => (axis === 'y'
  ? { u0: r.y, u1: r.y + r.height, v0: r.x, v1: r.x + r.width }
  : { u0: r.x, u1: r.x + r.width, v0: r.y, v1: r.y + r.height });

const pointAt = (u: number, v: number, axis: 'x' | 'y'): Point => (axis === 'y' ? { x: v, y: u } : { x: u, y: v });

/** Steps along a line close enough together that no island fits between two. */
const STEP = 30;

/** Whether the trunk's curve from (u0, v0) to (u1, v1), or the straight line, runs through one of `others`. */
function crosses(u0: number, v0: number, u1: number, v1: number, others: Span[], straight = false): boolean {
  const inReach = others.filter((o) => o.u1 > Math.min(u0, u1) && o.u0 < Math.max(u0, u1) && o.v1 > Math.min(v0, v1) && o.v0 < Math.max(v0, v1));
  if (inReach.length === 0) return false;
  const steps = Math.ceil((1.5 * Math.max(Math.abs(u1 - u0), Math.abs(v1 - v0))) / STEP);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = u0 + (u1 - u0) * (straight ? t : 1.5 * t * (1 - t) + t ** 3), v = v0 + (v1 - v0) * (straight ? t : t * t * (3 - 2 * t));
    if (inReach.some((o) => u > o.u0 && u < o.u1 && v > o.v0 && v < o.v1)) return true;
  }
  return false;
}

/** A lane in use: where it runs, and the two islands it joins. */
interface Lane { v: number; lo: number; hi: number; ends: Rect[] }

/**
 * A trunk past islands that stand between its two would run through them, as
 * if it read or fed their sheets. This leads it along the nearest gap beside
 * them. Null when no gap runs all the way.
 */
function laneBeside(trunk: Trunk, ends: [Rect, Rect], others: Span[], lanes: Lane[]): Trunk | null {
  const { axis } = trunk;
  const [a, b] = ends.map((r) => spanOf(r, axis));
  const [u0, v0, u1] = axis === 'y' ? [trunk.from.y, trunk.from.x, trunk.to.y] : [trunk.from.x, trunk.from.y, trunk.to.x];
  const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
  const between = others.filter((o) => o.u1 > lo && o.u0 < hi);
  const turn = Math.min(BESIDE * 2, (hi - lo) / 3) * Math.sign(u1 - u0);
  const near = (v: number, s: Span) => clamp(v, s.v0 + CORNER, s.v1 - CORNER);
  const detour = (v: number) => Math.abs(v - near(v, a)) + Math.abs(v - near(v, b)) + Math.abs(v - v0) / 100;
  const tried = new Map<number, number>();
  for (const o of between) {
    for (const middle of [o.v0 - BESIDE, o.v1 + BESIDE]) {
      for (const aside of [0, LANE_SPACING, -LANE_SPACING]) {
        const v = middle + aside;
        tried.set(v, Math.min(tried.get(v) ?? Infinity, detour(v) + (aside ? TIDY : 0)));
      }
    }
  }
  // Beside the lanes already in use, for when the gaps nearby are full
  for (const l of lanes) for (const v of [l.v - LANE_SPACING, l.v + LANE_SPACING]) if (!tried.has(v)) tried.set(v, detour(v) + TIDY);
  let best: number | null = null, cost = MAX_DETOUR, count = 0;
  for (const [v, way] of [...tried].sort((p, q) => p[1] - q[1] || p[0] - q[0])) {
    if (way - TIDY >= cost || count === MAX_LANES) break;
    if (between.some((o) => v > o.v0 - LANE_SPACING && v < o.v1 + LANE_SPACING)) continue;
    count++;
    if (crosses(u0, near(v, a), u0 + turn, v, between) || crosses(u1 - turn, v, u1, near(v, b), between)) continue;
    const beside = lanes.filter((l) => l.hi > lo && l.lo < hi && Math.abs(l.v - v) < LANE_SPACING);
    const joins = (l: Lane) => l.ends.some((end) => ends.includes(end));
    const total = way + (beside.some((l) => !joins(l)) ? OWN_LANE : beside.some((l) => l.v === v) ? -TIDY : 0);
    if (total < cost) [best, cost] = [v, total];
  }
  if (best === null) return null;
  lanes.push({ v: best, lo, hi, ends });
  return {
    axis,
    from: pointAt(u0, near(best, a), axis),
    to: pointAt(u1, near(best, b), axis),
    lane: [pointAt(u0 + turn, best, axis), pointAt(u1 - turn, best, axis)],
  };
}

/**
 * Bundles the links that run from one workbook's island to another's: each
 * leaves its sheet, joins the trunk at the island's edge, and fans out again
 * inside the other island. Links between islands that overlap, which happens
 * once sheets are dragged, stay as they are. Links that would run through a
 * third island go beside it, however few they are.
 */
export function bundleLinks(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  islands: (Rect & { workbookName: string })[],
): Map<string, Trunk> {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const islandOf = new Map(islands.map((i) => [i.workbookName, i]));
  const rects = new Map(nodes.map((n): [string, Rect] => [n.id, { ...n.position, width: n.measured?.width ?? CAPSULE_W, height: n.measured?.height ?? CAPSULE_H }]));
  const centre = (id: string): Point => middle(rects.get(id)!);
  const sheetsIn = new Map<string, string[]>();
  for (const n of nodes) pushTo(sheetsIn, n.data.workbookName, n.id);
  // Inside its two islands a link keeps clear of the other sheets
  const fanned = (id: string, end: Point, axis: 'x' | 'y') => clearestFan(rects.get(id)!, end, axis,
    sheetsIn.get(nodeById.get(id)!.data.workbookName)!.filter((other) => other !== id).map((other) => rects.get(other)!));
  const fansOut = edges.length * nodes.length <= MAX_PAIRS;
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
  const crossingsAt = (island: Rect, edge: number, axis: 'x' | 'y', keep: boolean) => {
    const key = `${island.x} ${island.y} ${axis} ${edge}`;
    const list = taken.get(key) ?? [];
    if (!keep) return [...list];
    taken.set(key, list);
    return list;
  };
  const lanes = { x: [], y: [] } as Record<'x' | 'y', Lane[]>;
  for (const { a, b, edges: links } of groups.values()) {
    const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
    const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
    if (gapX <= 0 && gapY <= 0) continue;
    const axis = gapY > 0 ? 'y' : 'x';
    const many = links.length >= MIN_BUNDLE;
    const others = islands.filter((i) => i !== a && i !== b).map((i) => spanOf(i, axis));
    const starts = links.map((e) => centre(e.source));
    const ends = links.map((e) => centre(e.target));
    let trunk: Trunk;
    if (axis === 'y') {
      const down = b.y > a.y;
      const y0 = down ? a.y + a.height : a.y, y1 = down ? b.y : b.y + b.height;
      const out = crossingsAt(a, y0, axis, many), into = crossingsAt(b, y1, axis, many);
      const [x0, x1] = crossings(mean(starts.map((p) => p.x)), mean(ends.map((p) => p.x)), a.x, a.width, b.x, b.width, out, into);
      trunk = { axis, from: { x: x0, y: y0 }, to: { x: x1, y: y1 } };
    } else {
      const right = b.x > a.x;
      const x0 = right ? a.x + a.width : a.x, x1 = right ? b.x : b.x + b.width;
      const out = crossingsAt(a, x0, axis, many), into = crossingsAt(b, x1, axis, many);
      const [y0, y1] = crossings(mean(starts.map((p) => p.y)), mean(ends.map((p) => p.y)), a.y, a.height, b.y, b.height, out, into);
      trunk = { axis, from: { x: x0, y: y0 }, to: { x: x1, y: y1 } };
    }
    const along = (p: Point) => (axis === 'y' ? [p.y, p.x] as const : [p.x, p.y] as const);
    // A few links are drawn each on its own, so each has to be clear
    const blocked = many
      ? crosses(...along(trunk.from), ...along(trunk.to), others)
      : starts.some((start, i) => crosses(...along(start), ...along(ends[i]), others, true));
    const beside = blocked ? laneBeside(trunk, [a, b], others, lanes[axis]) : null;
    if (!beside && !many) continue;
    const led = beside ?? trunk;
    for (const e of links) {
      const fans: [number, number] = fansOut ? [fanned(e.source, led.from, axis), fanned(e.target, led.to, axis)] : [0, 0];
      trunks.set(e.id, fans[0] || fans[1] ? { ...led, fans } : led);
    }
  }
  return trunks;
}

type Curve = [Point, Point, Point, Point];

/** One cubic curve between two points that leaves and arrives along the trunk's axis. */
function curve(p: Point, q: Point, axis: 'x' | 'y'): Curve {
  const bend = axis === 'y' ? { x: 0, y: (q.y - p.y) / 2 } : { x: (q.x - p.x) / 2, y: 0 };
  return [p, { x: p.x + bend.x, y: p.y + bend.y }, { x: q.x - bend.x, y: q.y - bend.y }, q];
}

/** The side of a sheet that faces `towards` along the axis. */
function side(sheet: Rect, towards: Point, axis: 'x' | 'y'): Point {
  const c = middle(sheet);
  return axis === 'y'
    ? { x: c.x, y: towards.y > c.y ? sheet.y + sheet.height : sheet.y }
    : { x: towards.x > c.x ? sheet.x + sheet.width : sheet.x, y: c.y };
}

/**
 * The ways between a sheet and the trunk's end at its island's edge, the plainest first: straight
 * there, or out of one of the sheet's other sides, along the gap between it and the next sheets,
 * and over to the trunk within `turn` of the edge.
 */
const FANS: ({ out: 1 | -1; turn: number } | null)[] = [null, ...[40, 18].flatMap((turn) => [{ out: -1 as const, turn }, { out: 1 as const, turn }])];
/** How far from the sheet's side such a way runs: inside the gap between columns, or rows, and clear of the island's edge. */
const GAP = { y: 14, x: 12 };
/** What the corner out of the sheet takes of that way. */
const CORNER_OUT = 16;

/** One of the `FANS` from a sheet to the trunk's end, as curves. */
function fan(sheet: Rect, end: Point, axis: 'x' | 'y', way: number): Curve[] {
  const around = FANS[way];
  if (!around) return [curve(side(sheet, end, axis), end, axis)];
  const s = spanOf(sheet, axis);
  const e = spanOf({ ...end, width: 0, height: 0 }, axis);
  const at = (u: number, v: number) => pointAt(u, v, axis);
  const u = (s.u0 + s.u1) / 2, edge = around.out > 0 ? s.v1 : s.v0, v = edge + around.out * GAP[axis];
  const dir = Math.sign(e.u0 - u) || 1;
  const leave = u + dir * CORNER_OUT;
  const turn = e.u0 - dir * Math.min(around.turn, Math.max(0, Math.abs(e.u0 - leave)));
  return [
    [at(u, edge), at(u, v), at(u, v), at(leave, v)],
    [at(leave, v), at(leave, v), at(turn, v), at(turn, v)],
    curve(at(turn, v), end, axis),
  ];
}

/** The air a link keeps from a sheet it passes. */
const AIR = 4;
/** At most this far between the points looked at along a curve: less than the height of a sheet, so none is missed. */
const FAN_STEP = 30;
/** Links times sheets. In a bigger graph no link can be followed by eye anyway, and looking for its way takes too long. */
const MAX_PAIRS = 20_000;

function pointOn([a, b, c, d]: Curve, t: number): Point {
  const n = 1 - t;
  const mix = (axis: 'x' | 'y') => n * n * n * a[axis] + 3 * n * n * t * b[axis] + 3 * n * t * t * c[axis] + t * t * t * d[axis];
  return { x: mix('x'), y: mix('y') };
}

/** Points along a curve, at most `FAN_STEP` apart. A curve never moves faster than three times its longest leg. */
function pointsOn(c: Curve): Point[] {
  const longest = Math.max(...[1, 2, 3].map((i) => Math.hypot(c[i].x - c[i - 1].x, c[i].y - c[i - 1].y)));
  const steps = Math.max(8, Math.ceil((3 * longest) / FAN_STEP));
  return Array.from({ length: steps + 1 }, (_, i) => pointOn(c, i / steps));
}

/** Straight there when nothing is in the way; else the one of the `FANS` that passes behind the fewest other sheets in the island, and the shortest of those. */
function clearestFan(sheet: Rect, end: Point, axis: 'x' | 'y', others: Rect[]): number {
  let best = 0, fewest = Infinity, shortest = Infinity;
  for (let way = 0; way < FANS.length; way++) {
    const points = fan(sheet, end, axis, way).flatMap(pointsOn);
    const behind = others.filter((r) => points.some((p) => p.x > r.x - AIR && p.x < r.x + r.width + AIR && p.y > r.y - AIR && p.y < r.y + r.height + AIR)).length;
    if (way === 0 && behind === 0) return 0;
    const length = points.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
    if (behind < fewest || (behind === fewest && best > 0 && length < shortest)) [best, fewest, shortest] = [way, behind, length];
  }
  return best;
}

const drawn = (curves: Curve[]) => curves.map(([, b, c, d]) => `C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`).join(' ');
const reversed = (curves: Curve[]) => curves.map(([a, b, c, d]): Curve => [d, c, b, a]).reverse();

/** A bundled link: from its sheet to the trunk, along it, and on to the other sheet. */
export function bundlePath(source: Rect, target: Rect, { from, to, axis, lane, fans }: Trunk): {
  path: string;
  /** Its own two ends, where one link can be told from the others. */
  ends: string;
  label: Point;
} {
  const out = fan(source, from, axis, fans?.[0] ?? 0), into = reversed(fan(target, to, axis, fans?.[1] ?? 0));
  const start = out[0][0];
  const along = lane ? `${drawn([curve(from, lane[0], axis)])} L${lane[1].x} ${lane[1].y} ${drawn([curve(lane[1], to, axis)])}` : drawn([curve(from, to, axis)]);
  return {
    path: `M${start.x} ${start.y} ${drawn(out)} ${along} ${drawn(into)}`,
    ends: `M${start.x} ${start.y} ${drawn(out)} M${to.x} ${to.y} ${drawn(into)}`,
    label: middleOf(...(lane ?? [from, to])),
  };
}
