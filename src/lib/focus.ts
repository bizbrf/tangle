import type { Node, Edge } from '@xyflow/react';
import type { EdgeData, NodeData } from './graph';
import { CAPSULE_H, CAPSULE_W, forwardEdges, layoutScore, pushTo } from './islands';
import { compareSheets } from './sheetOrder';

/** How far from the focused sheet to follow links: one step, two, or all the way. */
export type FocusDepth = 1 | 2 | 'all';

/** Width of the focused sheet's open card, which the columns leave room for. */
export const FOCUS_CARD_W = 236;
export const FOCUS_CARD_H = 118;
const COLUMN_GAP = 60;
const ROW_STEP = 56;
/** More sheets than this in one column stand in lanes side by side. */
const MAX_IN_LANE = 9;
/** Between two lanes: room for a link to bend, and for its count. */
export const LANE_GAP = 44;
const LANE_STEP = CAPSULE_W + LANE_GAP;
const PARK_GAP_X = 14;
const PARK_STEP_Y = 46;

/** Where a sheet stands among the lanes of its column, for the links that pass the lanes beside it. */
export interface Lane {
  /** How many lanes stand to its left and right. */
  left: number;
  right: number;
  /** Half a row, towards the middle of the column: from the gap in one lane to the gap in the next. */
  half: number;
}

/** Of a link's two sheets, those that stand in lanes. */
export interface LinkLanes { source?: Lane; target?: Lane }

export interface FocusLayout {
  nodes: Node<NodeData>[];
  /** Of the sheets in a column that is split into lanes. */
  lanes: Map<string, Lane>;
  /** Steps from the focused sheet: negative for sheets that feed it, positive for sheets that read from it. */
  level: Map<string, number>;
  /** Sheets with no path to or from the focused one, parked in rows below. */
  parked: Set<string>;
  /** Where the first parked row ends, in canvas coordinates; null when nothing is parked. */
  parkedRowEnd: number | null;
  /** Where to label the columns and the parked rows, in canvas coordinates. */
  labels: { feedsX: number | null; readsX: number | null; top: number; parkedY: number | null };
}

/** Steps along links from `start`, upstream (towards what feeds it) or downstream. */
function steps(start: string, edges: Edge<EdgeData>[], downstream: boolean, limit: number): Map<string, number> {
  const seen = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let step = 1; step <= limit && frontier.length > 0; step++) {
    const next: string[] = [];
    for (const e of edges) {
      const [from, to] = downstream ? [e.source, e.target] : [e.target, e.source];
      if (frontier.includes(from) && !seen.has(to)) {
        seen.set(to, step);
        next.push(to);
      }
    }
    frontier = next.sort();
  }
  seen.delete(start);
  return seen;
}

/**
 * Orders the sheets in each focus column so links cross as little as possible:
 * each sheet moves towards the average row of the sheets it links to in other
 * columns (the barycenter heuristic), sweeping out from the focused sheet and
 * back, keeping the arrangement with the fewest crossings. Columns start in tab
 * order, so the result is the same every time.
 */
function orderColumns(columns: Map<number, string[]>, edges: Edge<EdgeData>[], focusId: string): void {
  const levelOf = new Map<string, number>([[focusId, 0]]);
  for (const [l, ids] of columns) for (const id of ids) levelOf.set(id, l);
  const links = edges.filter((e) => e.source !== e.target && levelOf.has(e.source) && levelOf.has(e.target));
  if (links.length > 600) return;
  const neighbours = new Map<string, string[]>();
  for (const e of links) {
    pushTo(neighbours, e.source, e.target);
    pushTo(neighbours, e.target, e.source);
  }
  // Rows as whole numbers centred on the focused sheet, and the columns' x as their level.
  const rowOf = (ids: string[]) => ids.map((_, i) => i - (ids.length - 1) / 2);
  const layout = () => {
    const position = new Map<string, { x: number; y: number }>([[focusId, { x: 0, y: 0 }]]);
    for (const [l, ids] of columns) rowOf(ids).forEach((r, i) => position.set(ids[i], { x: l * CAPSULE_W * 1.4, y: r * CAPSULE_H * 1.5 }));
    return position;
  };
  const levels = [...columns.keys()].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  const snapshot = () => new Map([...columns].map(([l, ids]) => [l, [...ids]]));
  let best = snapshot();
  let bestScore = layoutScore(layout(), links);
  for (let sweep = 0; sweep < 8 && bestScore > 0; sweep++) {
    const pass = sweep % 2 === 0 ? levels : [...levels].reverse();
    for (const l of pass) {
      const ids = columns.get(l)!;
      if (ids.length < 2) continue;
      const position = layout();
      const at = (id: string) => position.get(id)!.y;
      const centre = new Map(ids.map((id) => {
        const others = (neighbours.get(id) ?? []).filter((n) => levelOf.get(n) !== l);
        return [id, others.length > 0 ? others.reduce((sum, n) => sum + at(n), 0) / others.length : at(id)];
      }));
      ids.sort((a, b) => centre.get(a)! - centre.get(b)! || at(a) - at(b) || a.localeCompare(b));
    }
    const score = layoutScore(layout(), links);
    if (score < bestScore) {
      bestScore = score;
      best = snapshot();
    }
  }
  for (const [l, ids] of best) columns.set(l, ids);
}

/**
 * How many lanes a column of `count` sheets takes, so that Focus shows it as large as it can:
 * one more lane makes it wider and lower. A canvas is about twice as wide as it is high.
 */
function laneCount(count: number): number {
  if (count <= MAX_IN_LANE) return 1;
  const size = (lanes: number) => Math.max((lanes * LANE_STEP + FOCUS_CARD_W + 2 * COLUMN_GAP + CAPSULE_W) / 2, Math.ceil(count / lanes) * ROW_STEP);
  let lanes = 1;
  while (size(lanes + 1) < size(lanes)) lanes++;
  return lanes;
}

/**
 * Lays the graph out around one sheet: the sheets that feed it in columns to
 * its left, the sheets that read from it in columns to its right, one column
 * per step, and every other sheet parked in rows underneath. A long column is
 * split into lanes, each half a row off the next, so links pass between the sheets.
 */
export function focusLayout(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  focusId: string,
  depth: FocusDepth,
): FocusLayout {
  const limit = depth === 'all' ? Infinity : depth;
  const level = new Map<string, number>([[focusId, 0]]);
  for (const [id, step] of steps(focusId, edges, true, limit)) level.set(id, step);
  for (const [id, step] of steps(focusId, edges, false, limit)) if (!level.has(id)) level.set(id, -step);

  const columns = new Map<number, string[]>();
  const sorted = [...nodes].sort(compareSheets);
  for (const { id } of sorted) {
    const l = level.get(id);
    if (l) pushTo(columns, l, id);
  }

  orderColumns(columns, edges, focusId);

  // A step can have no sheets: with F and A reading each other, B that feeds A is two steps up and none is one step up
  const levels = [...columns.keys()].sort((a, b) => a - b);
  const feeding = levels.filter((l) => l < 0), reading = levels.filter((l) => l > 0);
  const lanesIn = new Map(levels.map((l) => [l, laneCount(columns.get(l)!.length)]));
  const widthOf = (l: number) => (lanesIn.get(l)! - 1) * LANE_STEP + CAPSULE_W;
  // Each column's left side: those that feed the sheet from 0 on, then the sheet, then those that read it
  const columnX = new Map<number, number>();
  let x = 0;
  for (const l of feeding) {
    columnX.set(l, x);
    x += widthOf(l) + COLUMN_GAP;
  }
  const focusX = x;
  x += FOCUS_CARD_W;
  for (const l of reading) {
    columnX.set(l, x + COLUMN_GAP);
    x += COLUMN_GAP + widthOf(l);
  }
  const fullWidth = x;
  const focusY = 0;
  const midY = focusY + FOCUS_CARD_H / 2;

  const lanes = new Map<string, Lane>();
  const position = new Map<string, { x: number; y: number }>([[focusId, { x: focusX, y: focusY }]]);
  let minY = focusY;
  let maxY = focusY + FOCUS_CARD_H;
  for (const [l, ids] of columns) {
    const across = lanesIn.get(l)!;
    const rows = Math.ceil(ids.length / across);
    const height = (rows - 1 + (across > 1 ? 0.5 : 0)) * ROW_STEP;
    ids.forEach((id, i) => {
      // Along each row, so sheets that belong side by side stay together
      const lane = i % across;
      const fromTop = (Math.floor(i / across) + (lane % 2) / 2) * ROW_STEP;
      const y = midY - CAPSULE_H / 2 - height / 2 + fromTop;
      position.set(id, { x: columnX.get(l)! + lane * LANE_STEP, y });
      if (across > 1) lanes.set(id, { left: lane, right: across - 1 - lane, half: fromTop < height / 2 ? ROW_STEP / 2 : -ROW_STEP / 2 });
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y + CAPSULE_H);
    });
  }

  const rowWidth = Math.max(fullWidth, 3 * CAPSULE_W + 2 * PARK_GAP_X);
  const parked = new Set<string>();
  const parkedY = maxY + 90;
  let px = 0;
  let py = parkedY;
  for (const n of sorted) {
    if (level.has(n.id)) continue;
    if (px > 0 && px + CAPSULE_W > rowWidth) {
      px = 0;
      py += PARK_STEP_Y;
    }
    position.set(n.id, { x: px, y: py });
    parked.add(n.id);
    px += CAPSULE_W + PARK_GAP_X;
  }

  return {
    nodes: nodes.map((n) => ({ ...n, position: position.get(n.id)! })),
    lanes,
    level,
    parked,
    parkedRowEnd: parked.size > 0 ? parkedY + CAPSULE_H : null,
    labels: {
      feedsX: columnX.get(feeding[feeding.length - 1]) ?? null,
      readsX: columnX.get(reading[0]) ?? null,
      top: minY - 30,
      parkedY: parked.size > 0 ? parkedY - 26 : null,
    },
  };
}

/** The lanes a link passes on its way, or undefined when neither sheet stands in a lane. */
export function lanesOnTheWay({ lanes, level }: Pick<FocusLayout, 'lanes' | 'level'>, sourceId: string, targetId: string): LinkLanes | undefined {
  const source = lanes.get(sourceId), target = lanes.get(targetId);
  if (!source && !target) return undefined;
  if (!source || !target || level.get(sourceId) !== level.get(targetId)) return { source, target };
  // Within one column only the lanes between the two are in the way
  const between = Math.max(0, Math.abs(target.left - source.left) - 1);
  return { source: { ...source, left: between, right: between } };
}

/**
 * The longest run of links through a sheet, from the first input that feeds
 * into it to the last sheet that reads from it, as node ids in flow order.
 * Links that close a cycle are left out, so the chain always ends. Ties go to
 * the sheet whose tab comes first, so the same graph gives the same chain.
 */
export function longestChainThrough(nodes: Node<NodeData>[], edges: Edge<EdgeData>[], id: string): string[] {
  const ids = [...nodes].sort(compareSheets).map((n) => n.id);
  const rank = new Map(ids.map((n, i) => [n, i]));
  const byRank = (a: string, b: string) => rank.get(a)! - rank.get(b)!;
  if (!ids.includes(id)) return [];
  const present = new Set(ids);
  const flow = forwardEdges(nodes, edges).filter((e) => present.has(e.source) && present.has(e.target));
  const out = new Map<string, string[]>(ids.map((n) => [n, []]));
  const indeg = new Map<string, number>(ids.map((n) => [n, 0]));
  for (const e of flow) {
    out.get(e.source)!.push(e.target);
    indeg.set(e.target, indeg.get(e.target)! + 1);
  }
  for (const list of out.values()) list.sort(byRank);
  // Kahn's order, first tab first.
  const order: string[] = [];
  const ready = ids.filter((n) => indeg.get(n) === 0);
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const t of out.get(n)!) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) {
        ready.push(t);
        ready.sort(byRank);
      }
    }
  }
  // Longest path into each node, and out of it.
  const into = new Map<string, number>(ids.map((n) => [n, 0]));
  const prev = new Map<string, string>();
  for (const n of order) {
    for (const t of out.get(n)!) {
      if (into.get(n)! + 1 > into.get(t)!) {
        into.set(t, into.get(n)! + 1);
        prev.set(t, n);
      }
    }
  }
  const from = new Map<string, number>(ids.map((n) => [n, 0]));
  const next = new Map<string, string>();
  for (const n of [...order].reverse()) {
    for (const t of out.get(n)!) {
      if (from.get(t)! + 1 > from.get(n)!) {
        from.set(n, from.get(t)! + 1);
        next.set(n, t);
      }
    }
  }
  const chain = [id];
  for (let p = prev.get(id); p !== undefined; p = prev.get(p)) chain.unshift(p);
  for (let q = next.get(id); q !== undefined; q = next.get(q)) chain.push(q);
  return chain;
}
