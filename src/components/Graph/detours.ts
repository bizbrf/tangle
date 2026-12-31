// Leads links around the sheets in their way. A link drawn behind a sheet reads as two:
// one into that sheet and one out of it.

import type { Edge, InternalNode, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from '../../lib/graph';
import { CAPSULE_H, CAPSULE_W } from '../../lib/islands';
import { pointsAlong, type Rect } from './edge-helpers';
import { plainPath } from './linkShape';

type Point = { x: number; y: number };

/** The air a link keeps from a sheet it passes. */
const AIR = 5;
const STEPS = 28;
/** Links times sheets. In a bigger graph no link can be followed by eye anyway, and looking for its way takes too long. */
const MAX_PAIRS = 40_000;

const middle = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** Where a link `towards` a point (or `otherwise`, when that is the sheet's own middle) leaves it: on its flat top or bottom, or in the middle of a round end. */
function border(sheet: Rect, towards: Point, otherwise: Point): Point {
  const c = middle(sheet);
  const to = towards.x === c.x && towards.y === c.y ? otherwise : towards;
  const dx = to.x - c.x, dy = to.y - c.y;
  const half = sheet.height / 2;
  const across = dy ? (dx * half) / Math.abs(dy) : Infinity;
  if (Math.abs(across) <= sheet.width / 2 - half) return { x: c.x + across, y: c.y + Math.sign(dy) * half };
  return { x: c.x + (Math.sign(dx) * sheet.width) / 2, y: c.y };
}

/** Whether a link that meets the sheet at `at` heads away from it there, towards its control point. */
function outward(sheet: Rect, at: Point, control: Point): boolean {
  if (at.y === sheet.y) return control.y < at.y;
  if (at.y === sheet.y + sheet.height) return control.y > at.y;
  return at.x === sheet.x ? control.x < at.x : control.x > at.x;
}

type Way = (a: Point, b: Point) => [Point, Point];

/** Out of the sides level, or up and down, in an S. */
const level: Way = (a, b) => [{ x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }];
const upright: Way = (a, b) => [{ x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }];
/** Bows `out` to one side, in the middle or nearer one end. */
const bow = (out: number, lean: number): Way => (a, b) => {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const side = { x: (-(b.y - a.y) / length) * out * (4 / 3), y: ((b.x - a.x) / length) * out * (4 / 3) };
  const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t + side.x, y: a.y + (b.y - a.y) * t + side.y });
  return [at(0.25 + lean), at(0.75 + lean)];
};
/** The ways around, the plainest first: the control points of a curve from one sheet's middle to the other's. */
const WAYS: Way[] = [level, upright, ...[25, 45, 70, 100, 135].flatMap((out) => [0, -0.2, 0.2].flatMap((lean) => [bow(out, lean), bow(-out, lean)]))];

/** A link that takes one of the ways around, and the middle of it. It `fits` when neither end begins inside its sheet, where the arrow would point back out. */
export function detourPath(source: Rect, target: Rect, way: number): { path: string; label: Point; fits: boolean } {
  const [c1, c2] = WAYS[way](middle(source), middle(target));
  const start = border(source, c1, c2), end = border(target, c2, c1);
  return {
    path: `M${start.x} ${start.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,
    label: { x: (start.x + end.x + 3 * (c1.x + c2.x)) / 8, y: (start.y + end.y + 3 * (c1.y + c2.y)) / 8 },
    fits: outward(source, start, c1) && outward(target, end, c2),
  };
}

/** The sheets a link passes behind. */
export function sheetsBehind(path: string, sheets: Rect[]): number {
  const along = pointsAlong(path);
  if (!along) return 0;
  const points = Array.from({ length: STEPS + 1 }, (_, i) => along(i / STEPS));
  const hit = (r: Rect) => points.some((p) => p.x > r.x - AIR && p.x < r.x + r.width + AIR && p.y > r.y - AIR && p.y < r.y + r.height + AIR);
  return sheets.filter(hit).length;
}

/** For each link that would pass behind a sheet, and has a way around: which one it takes. */
export function findDetours(nodes: Node<NodeData>[], edges: Edge<EdgeData>[]): Map<string, number> {
  const detours = new Map<string, number>();
  if (edges.length * nodes.length > MAX_PAIRS) return detours;
  const sheets = new Map(nodes.map((n) => [n.id, { ...n.position, width: n.measured?.width ?? CAPSULE_W, height: n.measured?.height ?? CAPSULE_H }]));
  const placed = new Map(nodes.map((n) => [n.id, { ...n, measured: sheets.get(n.id)!, internals: { positionAbsolute: n.position } } as unknown as InternalNode]));
  for (const { id, source, target } of edges) {
    const a = sheets.get(source), b = sheets.get(target);
    if (!a || !b || a === b) continue;
    const others = [...sheets.values()].filter((r) => r !== a && r !== b);
    let fewest = sheetsBehind(plainPath(placed.get(source)!, placed.get(target)!)[0], others);
    for (let way = 0; way < WAYS.length && fewest > 0; way++) {
      const { path, fits } = detourPath(a, b, way);
      const behind = fits ? sheetsBehind(path, others) : Infinity;
      if (behind < fewest) {
        fewest = behind;
        detours.set(id, way);
      }
    }
  }
  return detours;
}
