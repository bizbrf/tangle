import { useCallback, useSyncExternalStore } from 'react';
import { getBezierPath, useReactFlowStoreApi, type InternalNode, type ReactFlowStoreApi } from '@xyflow/react';
import { CARD_H, CARD_W, cardScaleAt, type SheetCardContextValue } from './sheetCard';
import { bundlePath, type Trunk } from '../../lib/bundles';
import { detourPath } from './detours';
import type { EdgeData } from '../../lib/graph';
import { FOCUS_CARD_H, FOCUS_CARD_W, type LinkLanes } from '../../lib/focus';
import { columnPath, countWidth, lanePath, getNodeIntersection, getEdgePosition, labelOutside, placeCounts, type Rect } from './edge-helpers';

/** Half the width of a link's count, with a little air. */
const LABEL_ROOM = 14;

type Box = { x: number; y: number; w: number; h: number };

function rectOf(node: InternalNode) {
  const { x, y, w, h } = boxOf(node);
  return { x, y, width: w, height: h };
}

function boxOf(node: InternalNode): Box {
  return {
    x: node.internals.positionAbsolute.x,
    y: node.internals.positionAbsolute.y,
    w: node.measured?.width ?? 0,
    h: node.measured?.height ?? 0,
  };
}

/**
 * A link between two sheets in the same row, or the same column, that are not
 * neighbours would run straight through the sheets between them. It arcs over
 * the row (or beside the column) instead, `shift` further in or out so that two sheets that read
 * each other show both arcs. In a lane it keeps to the gap beside it. Returns [path, labelX, labelY].
 */
function skipArc(sourceNode: InternalNode, targetNode: InternalNode, shift = 0, inLane = false): [string, number, number] | null {
  const a = boxOf(sourceNode);
  const b = boxOf(targetNode);
  if (!a.w || !b.w) return null;
  const ay = a.y + a.h / 2, by = b.y + b.h / 2;
  const ax = a.x + a.w / 2, bx = b.x + b.w / 2;
  // Only sheets in one workbook share an island row; between islands a plain curve is shorter and crosses no labels.
  const sameBook = (sourceNode.data as { workbookName?: string }).workbookName === (targetNode.data as { workbookName?: string }).workbookName;
  if (sameBook && Math.abs(ay - by) < 4 && Math.abs(bx - ax) > a.w * 1.5) {
    const top = Math.min(a.y, b.y) - 26 - Math.min(Math.abs(bx - ax) / 7, 60) + shift * 1.4;
    const dir = Math.sign(bx - ax);
    const path = `M${ax} ${a.y} C${ax + dir * 30} ${top} ${bx - dir * 30} ${top} ${bx} ${b.y - 3}`;
    return [path, (ax + bx) / 2, top + (Math.min(a.y, b.y) - top) * 0.25];
  }
  if (Math.abs(ax - bx) < 4 && Math.abs(by - ay) > a.h * 1.5) {
    const right = Math.max(a.x + a.w, b.x + b.w);
    const bend = 34 + (inLane ? 0 : Math.abs(by - ay) / 6) + shift;
    const path = `M${right} ${ay} C${right + bend} ${ay} ${right + bend} ${by} ${right + 3} ${by}`;
    return [path, right + bend * 0.75, (ay + by) / 2 + shift];
  }
  return null;
}

type OpenCard = Pick<SheetCardContextValue, 'cardNodeId' | 'focusNodeId' | 'exporting'>;

/** How a link is drawn, and where along it its count and tooltip stand when nothing else is in the way. */
export function linkShape(source: InternalNode, target: InternalNode, data: EdgeData | undefined, { cardNodeId, focusNodeId, exporting }: OpenCard, cardScale: number): {
  path: string;
  /** Of a bundled link: its own two ends, off the shared trunk. In Focus, off the line that a lane's links share. */
  ends?: string;
  /** In Focus: the stretch along that line, drawn by itself. */
  shared?: string;
  at: { x: number; y: number };
} {
  // An exported picture has capsules only
  const cardNode = exporting ? undefined : cardNodeId === source.id ? source : cardNodeId === target.id ? target : undefined;
  const trunk = data?.trunk as Trunk | undefined;
  const bundled = trunk ? bundlePath(rectOf(source), rectOf(target), trunk) : null;
  // Focus draws its links between columns; the focused sheet stands there as its open card,
  // which grows downwards, so a link stays level with the middle it was laid out around
  const shift = data?.column as number | undefined;
  const inColumn = (node: InternalNode) => ({
    ...rectOf(node),
    ...(node === cardNode && node.id === focusNodeId ? { width: FOCUS_CARD_W * cardScale, height: FOCUS_CARD_H } : {}),
  });
  // Its links meet at its side, so their counts stand nearer the other end, clear of each other
  const labelAt = source.id === focusNodeId ? 0.65 : target.id === focusNodeId ? 0.35 : 0.5;
  const through = shift !== undefined && data?.lanes ? lanePath(inColumn(source), inColumn(target), shift, data.lanes as LinkLanes, countWidth(data.refCount.toLocaleString())) : null;
  const column = through ?? (shift !== undefined ? columnPath(inColumn(source), inColumn(target), shift, labelAt) : null);
  const around = !bundled && data?.detour !== undefined ? detourPath(rectOf(source), rectOf(target), data.detour as number) : null;
  const arc = !bundled && !through && !around ? skipArc(source, target, shift, !!data?.lanes) : null;
  const [path, midX, midY] = (bundled && [bundled.path, bundled.label.x, bundled.label.y] as const) || (around && [around.path, around.label.x, around.label.y] as const) || arc || (column && [column.path, column.label.x, column.label.y] as const) || floatingPath(source, target);

  // The open card of a sheet at either end covers part of the link; its count moves onto the rest.
  const card = cardNode && { ...cardNode.internals.positionAbsolute, width: CARD_W * cardScale, height: CARD_H * cardScale };
  const inTheClear = column && !arc && card && (midX > card.x + card.width + LABEL_ROOM || midX < card.x - LABEL_ROOM);
  const clear = card && !inTheClear ? labelOutside(path, card) : null;
  return { path, ends: bundled?.ends ?? through?.ends, shared: through?.shared, at: clear ?? { x: midX, y: midY } };
}

/** A link between two sheets, drawn by itself, with nothing in its way: [path, labelX, labelY, ...]. */
export function plainPath(source: InternalNode, target: InternalNode) {
  return skipArc(source, target) ?? floatingPath(source, target);
}

/** A curve between the points where the line from one sheet's middle to the other's leaves each. */
function floatingPath(source: InternalNode, target: InternalNode) {
  const from = getNodeIntersection(source, target);
  const to = getNodeIntersection(target, source);
  return getBezierPath({
    sourceX: from.x, sourceY: from.y, sourcePosition: getEdgePosition(source, from),
    targetX: to.x, targetY: to.y, targetPosition: getEdgePosition(target, to),
  });
}

type Places = ReturnType<typeof placeCounts>;
let last: { key: unknown[]; places: Places } | null = null;

/** The places of all the counts on show. Every lit link asks for them, so they are worked out once per change. */
function countPlaces({ nodesStore, edgesStore, viewportStore }: ReactFlowStoreApi, card: SheetCardContextValue): Places {
  const { nodes, nodeLookup } = nodesStore.getState();
  const { edges } = edgesStore.getState();
  const { transform } = viewportStore.getState();
  const open = card.exporting ? undefined : nodeLookup.get(card.cardNodeId ?? '');
  const focused = card.cardNodeId === card.focusNodeId;
  const scale = open ? cardScaleAt(transform[2], focused) : 1;
  const key = [nodes, edges, card, scale];
  if (last && key.every((part, i) => part === last!.key[i])) return last.places;
  const links = edges.flatMap((edge) => {
    const data = edge.data as EdgeData | undefined;
    const source = nodeLookup.get(edge.source), target = nodeLookup.get(edge.target);
    if (!data?.highlighted || data.refCount <= 1 || !source || !target) return [];
    const { path, at } = linkShape(source, target, data, card, scale);
    return [{ id: edge.id, path, at, text: data.refCount.toLocaleString() }];
  });
  const [w, h] = focused ? [FOCUS_CARD_W, FOCUS_CARD_H] : [CARD_W, CARD_H];
  const keepOff: Rect[] = open ? [...card.titles, { ...open.internals.positionAbsolute, width: w * scale, height: h * scale }] : card.titles;
  const places = placeCounts(links, keepOff, [...nodeLookup.values()].filter((node) => node !== open).map(rectOf));
  last = { key, places };
  return places;
}

/** Where a lit link's count stands so that it covers no other count, title or sheet; undefined for a link at rest. */
export function useCountPlace(id: string, lit: boolean, card: SheetCardContextValue) {
  const stores = useReactFlowStoreApi();
  // It depends on the sheets, the links and the zoom, which React Flow keeps in a store each
  const subscribe = useCallback((changed: () => void) => {
    if (!lit) return () => {};
    const stops = [stores.nodesStore, stores.edgesStore, stores.viewportStore].map((store) => store.subscribe(changed));
    return () => stops.forEach((stop) => stop());
  }, [stores, lit]);
  return useSyncExternalStore(subscribe, () => (lit ? countPlaces(stores, card).get(id) : undefined));
}
