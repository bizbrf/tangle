import { createContext } from 'react';
import { useNodesStore, useViewportStore } from '@xyflow/react';
import type { HubCount } from '../../lib/hubs';
import type { Rect } from './edge-helpers';

/** Size of a sheet's opened card in flow units; it overflows the capsule's measured box. */
export const CARD_W = 236;
export const CARD_H = 150;

/** Cards, peeks and tooltips never draw smaller than this share of full size, however far the graph is zoomed out. */
export const MIN_CARD_ZOOM = 0.9;

/** The focused sheet's card has a column on either side, and its details are in the pane as well. */
const MAX_FOCUS_CARD_SCALE = 1.1;

/** How much to enlarge a card drawn on the canvas so its text stays readable at the current zoom. A caller with no card
 *  open passes false, so zooming doesn't draw it again. The focused sheet's card stays off the column beside it. */
export function useCardScale(open = true, focused = false): number {
  return useViewportStore((state) => (open ? cardScaleAt(state.transform[2], focused) : 1));
}

export function cardScaleAt(zoom: number, focused: boolean): number {
  return Math.min(Math.max(1, MIN_CARD_ZOOM / zoom), focused ? MAX_FOCUS_CARD_SCALE : Infinity);
}

/** Whether a peek opened from this sheet's left edge would run under the pane, or off the canvas. */
export function usePeekToLeft(nodeId: string, rightInset: number): boolean {
  const x = useNodesStore((state) => state.nodeLookup.get(nodeId)?.internals.positionAbsolute.x ?? 0);
  return useViewportStore((state) => {
    const [left, , zoom] = state.transform;
    return x * zoom + left + CARD_W * Math.max(zoom, MIN_CARD_ZOOM) > state.width - rightInset;
  });
}

/** The strip along the bottom of the canvas that the legend stands on. */
const LEGEND_STRIP = 56;

/** How far up a peek of this height has to move, in flow units, to end above the legend instead of under it or off the canvas. */
export function usePeekLift(nodeId: string, height: number): number {
  const y = useNodesStore((state) => state.nodeLookup.get(nodeId)?.internals.positionAbsolute.y ?? 0);
  return useViewportStore((state) => {
    const [, top, zoom] = state.transform;
    const bottom = y * zoom + top + height * Math.max(zoom, MIN_CARD_ZOOM);
    return Math.max(0, bottom - (state.height - LEGEND_STRIP)) / zoom;
  });
}

/** What a sheet capsule needs from the canvas to open its card and act on it. */
export interface SheetCardContextValue {
  /** The one selected node, which shows its card; null with no or several selected. */
  cardNodeId: string | null;
  focusNodeId: string | null;
  /** Sheets sit on islands that carry their workbook's name, so capsules needn't repeat it. */
  onIslands: boolean;
  /** Focus on this sheet; while focused, focusing another one remembers the last for Back. */
  onFocus: (nodeId: string) => void;
  onClose: () => void;
  /** Width of the canvas's right side that the pane covers. */
  rightInset: number;
  /** A picture of the graph is being taken: sheets show as capsules. */
  exporting: boolean;
  /** Hubs whose resting links are faded to a count chip. */
  hubs: Map<string, HubCount>;
  /** While the Changes pane is open, how many of its changes are on each sheet. */
  changed: Map<string, number>;
  /** Where the islands' titles stand; link counts keep off them. */
  titles: Rect[];
}

export const SheetCardContext = createContext<SheetCardContextValue>({
  cardNodeId: null,
  focusNodeId: null,
  onIslands: false,
  onFocus: () => {},
  onClose: () => {},
  rightInset: 0,
  exporting: false,
  hubs: new Map(),
  changed: new Map(),
  titles: [],
});
