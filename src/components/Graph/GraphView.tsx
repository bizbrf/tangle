import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  ControlButton,
  useNodesInitialized,
  useNodesState,
  useOptionsStore,
  useReactFlowStoreApi,
  useViewportStore,
  useEdgesState,
  useReactFlow,
  MarkerType,
  type Node,
  type Edge,
  type OnSelectionChangeParams,
  ViewportPortal,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toPng } from 'html-to-image';

import type { SheetReference, WorkbookFile } from '../../types';
import { ARC_ROOM, CANVAS_ASPECT, CAPSULE_H, CAPSULE_W, ISLAND_PAD, ISLAND_TITLE, PHONE_ASPECT, islandBounds, islandOf, titleBox, type Island } from '../../lib/islands';
import { CARD_H, CARD_W, MIN_CARD_ZOOM, SheetCardContext, type SheetCardContextValue } from './sheetCard';
import { pointerMoved } from './pointer';
import { focusLayout, lanesOnTheWay, longestChainThrough, type FocusDepth, type FocusLayout } from '../../lib/focus';
import { parseCells } from '../../lib/cellLinks';
import { applyLayoutAlgorithm, connectSheets, type NodeData, type EdgeData, type LayoutDirection, type LayoutAlgorithm } from '../../lib/graph';
import { cycleLinkKeys, detectCycles, findAllPaths, loopGroups, type PathResult } from '../../lib/pathfinder';
import { findCircularReferences, groupCircular, loopPathIds } from '../../lib/circular';
import { useCompact, useShort } from '../useCompact';
import { C, alpha, displayName } from './constants';
import { edgeStrokeWidth, edgeAccentColor, kindRecord } from './edge-helpers';
import { WeightedEdge } from './WeightedEdge';
import { SheetNode } from './SheetNode';
import { spokenLabel } from './describeNode';
import { DetailPanel } from './DetailPanel';
import { Toolbar, ViewTabs, type LoopEntry, type ViewMode } from './Toolbar';
import { statsWords } from './statsWords';
import { EdgeKindFilterBar, type EdgeKindFilterState } from './EdgeKindFilterBar';
import { Legend } from './Legend';
import { FocusChain } from './FocusChain';
import { StatsPanel } from './StatsPanel';
import { ProblemsPanel } from './ProblemsPanel';
import { ChangesPanel } from './ChangesPanel';
import { EmptyState } from './EmptyState';
import { MatrixView } from './MatrixView';
import { SearchBox } from './SearchBox';
import { glassStyle, pressedStyle, toolbarButtonBaseStyle, toolbarRowStyle } from './toolbarStyles';
import { parseUrlState, withUrlState } from './urlState';
import { emphasisFor, isEdgeEmphasized } from './emphasis';
import { bundleLinks } from '../../lib/bundles';
import { findHubs, type HubCount } from '../../lib/hubs';
import { linksToCsv } from '../../lib/linksCsv';
import { searchModel, type SearchResult } from '../../lib/search';
import { changedLinks, changedSheets, changesToCsv, type VersionChanges } from '../../lib/changes';
import { findProblems, problemsToCsv } from '../../lib/problems';
import { EDGE_KINDS } from './edge-helpers';
import { findDetours } from './detours';
import { fitMaxZoom, viewportForBounds } from './fitViewport';

const nodeTypes = { sheet: SheetNode };
/** What a screen reader says of a sheet after its name. */
const SHEET_KEYS = 'Press Enter to open its details, and Escape to close them. The arrow keys then move it on the graph.';
const ARIA_LABELS = { 'node.a11yDescription.default': SHEET_KEYS, 'node.a11yDescription.keyboardDisabled': SHEET_KEYS };
/** React Flow keeps the canvas still under a drag that begins on an element of this class, and puts the class on every link too. Links cover much of the canvas, so a drag that begins on one moves it. Sheets carry a plain `nopan` for this. */
const NO_PAN = 'nopan:not(.react-flow__edge)';

/** Download `csv` as `<prefix>-<time>.csv`, with a byte order mark so Excel reads it as UTF-8. */
function downloadCsv(prefix: string, csv: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
const edgeTypes = { weighted: WeightedEdge };
// Module-level, so React Flow never sees a new options object.
const defaultEdgeOptions = {
  type: 'default',
  style: { stroke: C.border, strokeWidth: 1.5 },
  markerEnd: { type: MarkerType.ArrowClosed, color: C.border },
};

// ── Main Component ────────────────────────────────────────────────────────────

interface GraphViewProps {
  workbooks: WorkbookFile[];
  /** What changed in workbooks replaced by a newer version, latest first. */
  changes?: VersionChanges[];
  highlightedFile?: string | null;
  /** A sheet to go to, once for each object given. */
  openedSheet?: { workbook: string; sheet: string } | null;
  onHighlightClear?: () => void;
  hiddenFiles?: Set<string>;
  onToggleHidden?: (workbookName: string) => void;
  /** The workbook sidebar floats over the left of the canvas while it is open. */
  sidebarOpen?: boolean;
  /** A message stands in the legend's place, this high. */
  noticeShown?: boolean;
  noticeHeight?: number;
}

/** The right-hand pane: the selection's details, or Statistics when nothing is selected. */
const PANE_WIDTH = 300;
/** The sidebar's right edge, and the right edge of the button that opens it. */
const SIDEBAR_EDGE = 272;
const SIDEBAR_BUTTON_EDGE = 112;
/** The bottom of the header and the link-kind pills below it. */
const HEADER_BOTTOM = 104;
/** On a phone-sized window the header takes a second row, and the pane is a sheet over this share of the height. */
const COMPACT_ROW = 40;
const SHEET_SHARE = 0.44;
/** Past this many links the graph counts as busy: links rest thin and light until a sheet is hovered or picked. */
const BUSY_LINKS = 24;
const BUSY_REST_WIDTH = 1.3;
const BUSY_REST_OPACITY = 0.7;
/** A hub's links at rest on a busy graph: just enough to see where they lead. Its chip has the count. */
const HUB_REST_OPACITY = 0.24;
/** How far from a sheet's middle each of the two links of sheets that read each other stands in Focus. */
const TWO_WAY_SHIFT = 10;
/** Focus's strip at the bottom, the margin under it and a little above. */
const STRIP_FADE = 96;
/** What a fit leaves free at the bottom for the legend, and what a message there needs around it. */
const LEGEND_ROOM = 72;
const NOTICE_MARGIN = 28;
const NO_CHANGES: VersionChanges[] = [];
const NOT_CHANGED = new Map<string, number>();
/** Dashes of a link whose formulas changed. */
const CHANGED_DASH = '7 5';
const NO_HUBS: Map<string, HubCount> = new Map();

type Px = `${number}px`;

const EXPORT_PADDING = 40;
const MAX_EXPORT_SIDE = 16000;
const MAX_EXPORT_PIXELS = 120_000_000;

/**
 * What Export PNG draws, in canvas coordinates: every node, island and label
 * on the canvas, measured on screen so island titles wider than their island
 * and focus headings are kept.
 */
function exportArea(viewport: HTMLElement, zoom: number): { x: number; y: number; width: number; height: number } | null {
  const origin = viewport.getBoundingClientRect();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of viewport.querySelectorAll<HTMLElement>('.react-flow__node, .react-flow__viewport-portal *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top);
    x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
  }
  if (x0 === Infinity) return null;
  // The viewport's own box sits at canvas (0, 0) under its transform
  const toCanvas = (px: number, o: number) => (px - o) / zoom;
  return {
    x: toCanvas(x0, origin.left) - EXPORT_PADDING,
    y: toCanvas(y0, origin.top) - EXPORT_PADDING,
    width: (x1 - x0) / zoom + EXPORT_PADDING * 2,
    height: (y1 - y0) / zoom + EXPORT_PADDING * 2,
  };
}

/** Downloads a picture of part of an element, in its own coordinates, at twice the screen's resolution. */
async function savePng(el: HTMLElement, area: NonNullable<ReturnType<typeof exportArea>>, { name, background }: { name: string; background: string }): Promise<void> {
  // Unless that would pass what a canvas can hold
  const pixelRatio = Math.min(2, MAX_EXPORT_SIDE / Math.max(area.width, area.height), Math.sqrt(MAX_EXPORT_PIXELS / (area.width * area.height)));
  const dataUrl = await toPng(el, {
    // The theme's colour, not var(--tg-bg): a canvas can't read CSS variables and would paint black
    backgroundColor: getComputedStyle(el).getPropertyValue(background).trim() || '#ffffff',
    width: area.width,
    height: area.height,
    pixelRatio,
    // Tooltips and the Matrix's cross-hair are for the screen
    filter: (each) => !(each instanceof HTMLElement && each.dataset.overlay !== undefined),
    style: {
      width: `${area.width}px`,
      height: `${area.height}px`,
      margin: '0',
      transform: `translate(${-area.x}px, ${-area.y}px) scale(1)`,
    },
  });
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${name}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/** Workbook islands drawn under the nodes, in canvas coordinates. */
function IslandLayer({ islands, dimmed }: { islands: Island[]; dimmed: Set<string> | null }) {
  const fade = (id: string): CSSProperties => ({ opacity: dimmed?.has(id) ? 0.45 : 1, transition: 'opacity 0.25s' });
  return (
    <ViewportPortal>
      {islands.map((island) => (
        <section
          key={island.id}
          data-testid="island"
          aria-label={island.title}
          style={{ position: 'absolute', left: island.x, top: island.y, width: island.width, height: island.height, pointerEvents: 'none' }}
        >
          {/* The island lies under the links and its title over them, so each fades on its own */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute', inset: 0, zIndex: -1, boxSizing: 'border-box', borderRadius: 30,
              background: 'var(--tg-island)',
              border: island.external ? `1.5px dashed ${alpha(C.amber, 50)}` : `1px solid ${C.border}`,
              boxShadow: '0 20px 50px rgba(0,0,0,0.05)',
              ...fade(island.id),
            }}
          />
          <div style={{ position: 'absolute', left: ISLAND_TITLE.left - 5, maxWidth: island.width - ISLAND_TITLE.left - 4, boxSizing: 'border-box', padding: '1px 5px', borderRadius: 6, top: 14, background: 'linear-gradient(var(--tg-island), var(--tg-island)), var(--tg-bg)', ...fade(island.id), display: 'flex', alignItems: 'center', gap: ISLAND_TITLE.gap, fontSize: ISLAND_TITLE.fontSize, fontWeight: 600, color: C.textSecondary, whiteSpace: 'nowrap' }}>
            <svg width={ISLAND_TITLE.icon} height={ISLAND_TITLE.icon} viewBox="0 0 24 24" style={{ flexShrink: 0 }} fill="none" stroke={island.external ? C.amber : C.accent} strokeWidth={1.7} strokeLinejoin="round" aria-hidden="true">
              {island.folder ? <path d="M4 5h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /> : <><path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v5h5" /></>}
            </svg>
            <span data-testid="island-name" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{island.title}</span>
            <span data-testid="island-note" style={{ flexShrink: 0, fontWeight: 400, color: C.textMuted }}>{island.note}</span>
          </div>
        </section>
      ))}
    </ViewportPortal>
  );
}
/** Column headings for Focus: what feeds the sheet, what reads from it, and the rest. */
function FocusLabels({ labels, parked }: { labels: FocusLayout['labels']; parked: number }) {
  const style = (x: number, y: number): CSSProperties => ({
    position: 'absolute', transform: `translate(${x}px, ${y}px)`, zIndex: -1, pointerEvents: 'none',
    fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: C.textMuted, whiteSpace: 'nowrap',
  });
  return (
    <ViewportPortal>
      {labels.feedsX !== null && <div data-testid="focus-label" style={style(labels.feedsX, labels.top)}>Feeds it</div>}
      {labels.readsX !== null && <div data-testid="focus-label" style={style(labels.readsX, labels.top)}>Reads from it</div>}
      {labels.parkedY !== null && <div data-testid="focus-label" style={style(0, labels.parkedY)}>Not connected · {parked}</div>}
    </ViewportPortal>
  );
}

type ViewPadding = { top: Px; right: Px; bottom: Px; left: Px };
type FitRequest = { nodes?: { id: string }[]; padding: ViewPadding; maxZoom?: number; duration?: number; /** Canvas y of a heading above the nodes, to keep in view too. */ headingY?: number; /** Canvas y to show down to when that takes a little less zoom at most. */ showToY?: number };

function GraphViewInner({ workbooks, changes = NO_CHANGES, highlightedFile, openedSheet = null, onHighlightClear, hiddenFiles, onToggleHidden, sidebarOpen = false, noticeShown = false, noticeHeight = 0 }: GraphViewProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge<EdgeData>>([]);
  const [selectedNodes, setSelectedNodes] = useState<Node<NodeData>[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<Edge<EdgeData> | null>(null);
  // The cell looked up in a sheet's details; another sheet starts empty.
  const [lookup, setLookup] = useState<{ nodeId: string; cells: string } | null>(null);
  // Derived — kept as a Set so styledEdges/styledNodes can do O(1) hit-tests.
  const selectedNodeIds = useMemo(() => new Set(selectedNodes.map((n) => n.id)), [selectedNodes]);

  // ── Persistent control state (synced to URL) ────────────────────────────────
  const initialParams = useMemo(() => parseUrlState(window.location.search), []);
  const [viewMode, setViewMode] = useState<ViewMode>(initialParams.viewMode);
  const [layoutDirection, setLayoutDirection] = useState<LayoutDirection>(initialParams.dir);
  const [fitEnabled, setFitEnabled] = useState<boolean>(initialParams.fit);
  const toggleFit = useCallback(() => setFitEnabled((f) => !f), []);
  const [hubsFaded, setHubsFaded] = useState<boolean>(initialParams.hubs);
  const toggleHubs = useCallback(() => setHubsFaded((on) => !on), []);

  const [edgeKindFilter, setEdgeKindFilter] = useState<EdgeKindFilterState>(() => kindRecord(true));
  const [showNamedRanges, setShowNamedRanges] = useState(false);
  const [showTables, setShowTables] = useState(false);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [focusDepth, setFocusDepth] = useState<FocusDepth>(1);
  // Sheets focused before the current one, for Back.
  const [focusTrail, setFocusTrail] = useState<string[]>([]);
  const wasFocusedRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [selectedCycleIndex, setSelectedCycleIndex] = useState<number | null>(null);
  const [pathResult, setPathResult] = useState<PathResult | null>(null);
  // The right-hand pane when nothing is selected
  const compact = useCompact();
  const short = useShort();
  // On a phone it would cover half the graph, or a third on its side, so it waits to be asked for
  const [chosenPane, setPane] = useState<'stats' | 'problems' | 'changes' | null>(compact || short ? null : 'stats');
  // Clearing or removing the changed workbooks leaves nothing to list
  const pane = chosenPane === 'changes' && changes.length === 0 ? (compact || short ? null : 'stats') : chosenPane;
  // A newer version of a file just replaced the old one: show what is different
  const [shownChanges, setShownChanges] = useState(changes);
  if (shownChanges !== changes) {
    setShownChanges(changes);
    // Someone who asked for a comparison also hears that nothing differs
    if (changes.some((v) => (v.changes.length > 0 || v.against !== undefined) && !shownChanges.includes(v))) setPane('changes');
  }
  const [layoutAlgorithm, setLayoutAlgorithm] = useState<LayoutAlgorithm>('islands');
  const { getViewport, setViewport, getInternalNode, getNodes, getNodesBounds } = useReactFlow();
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  /** While a box is being drawn around sheets. */
  const drawingBox = useOptionsStore((state) => state.userSelectionActive);
  const nodesInitialized = useNodesInitialized();
  // Fits wait for a render: the nodes they fit may have just been set and not yet
  // reached React Flow, or not yet been measured.
  const pendingFitRef = useRef<FitRequest | null>(null);
  const [fitTick, setFitTick] = useState(0);
  const fitView = useCallback((request: FitRequest) => {
    pendingFitRef.current = request;
    setFitTick((t) => t + 1);
  }, []);
  // The fit the canvas still shows; null once the user pans or zooms away from it.
  const shownFitRef = useRef<FitRequest | null>(null);
  const forgetFit = useCallback(() => { shownFitRef.current = null; }, []);
  const onMove = useCallback((event: unknown) => {
    if (event) forgetFit(); // moves made by the app carry no event
  }, [forgetFit]);
  const canvasRef = useRef<HTMLDivElement>(null);
  // The filter row wraps on a narrow window; the matrix starts below wherever it ends.
  const [filterRowBottom, setFilterRowBottom] = useState(0);
  const filterRowElRef = useRef<HTMLDivElement | null>(null);
  const focusChainRef = useRef<HTMLDivElement>(null);
  const headerBottom = HEADER_BOTTOM + (compact ? COMPACT_ROW : 0);
  /** How far down the header and the filter rows reach right now: they wrap, and Focus adds a row. */
  const chromeBottom = useCallback(() => {
    const row = filterRowElRef.current;
    return Math.max(headerBottom, row ? row.offsetTop + row.offsetHeight : 0);
  }, [headerBottom]);
  const filterRowRef = useCallback((row: HTMLDivElement | null) => {
    filterRowElRef.current = row;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setFilterRowBottom(row.offsetTop + row.offsetHeight));
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  // What the floating chrome leaves of the canvas: fitting and panning keep nodes inside it.
  const paneOpen = pane !== null || selectedNodes.length > 0 || selectedEdge !== null;
  const canvasLeft = compact ? 8 : sidebarOpen ? SIDEBAR_EDGE : 24;
  // What the pane takes of the canvas: its right side, or on a phone its bottom.
  const canvasHeight = useViewportStore((state) => state.height);
  const paneRight = paneOpen && !compact ? PANE_WIDTH : 0;
  const paneBottom = paneOpen && compact ? Math.round(canvasHeight * SHEET_SHARE) + 8 : 0;
  // Islands reach past their sheets: room for the label above and a margin around.
  const islandsShown = layoutAlgorithm === 'islands' && focusNodeId === null;
  const islandTop = islandsShown ? ISLAND_PAD.top + ARC_ROOM : 0;
  const islandSide = islandsShown ? ISLAND_PAD.x : 0;
  const viewPadding = useMemo<ViewPadding>(() => ({
    top: `${headerBottom + (compact || short ? 12 : 24) + islandTop}px`,
    right: `${paneRight + (compact ? 12 : 40 + islandSide)}px`,
    bottom: `${paneBottom + (compact || short ? 24 : LEGEND_ROOM) + islandSide}px`,
    left: `${canvasLeft + (compact ? 4 : 16 + islandSide)}px`,
  }), [compact, short, headerBottom, paneRight, paneBottom, canvasLeft, islandTop, islandSide]);
  const paddingRef = useRef(viewPadding);
  useEffect(() => { paddingRef.current = viewPadding; }, [viewPadding]);
  // A fit of the whole graph measures the islands themselves, so it needs no
  // screen-sized room for them (which grew too big as the graph zoomed out).
  const islandRoomRef = useRef({ shown: islandsShown, top: islandTop, side: islandSide });
  useEffect(() => { islandRoomRef.current = { shown: islandsShown, top: islandTop, side: islandSide }; }, [islandsShown, islandTop, islandSide]);

  // Run a requested fit once its nodes are in React Flow and measured, centered
  // in the canvas the panels leave free (React Flow's fitView centers on the whole canvas).
  useEffect(() => {
    const request = pendingFitRef.current;
    if (!request || !nodesInitialized) return;
    const { width, height } = viewportStore.getState();
    const { minZoom, maxZoom } = optionsStore.getState();
    if (!width || !height) return;
    const ids = request.nodes?.map((n) => n.id) ?? getNodes().map((n) => n.id);
    const shown = ids.filter((id) => getInternalNode(id));
    // A node not yet measured (a file just added) would be left out of the bounds: wait for it.
    if (shown.length === 0 || shown.some((id) => !getInternalNode(id)?.measured.width)) return;
    pendingFitRef.current = null;
    shownFitRef.current = request;
    const px = (value: Px) => parseFloat(value);
    const right = px(request.padding.right), left = px(request.padding.left);
    // Measured as the fit runs: the filter row may have wrapped, and Focus just added its row and the chain strip
    let top = px(request.padding.top) + chromeBottom() - headerBottom;
    // The islands' room at the sides is taken off again below
    const noticeRoom = noticeHeight ? noticeHeight + NOTICE_MARGIN + (islandRoomRef.current.shown ? islandRoomRef.current.side : 0) : 0;
    let bottom = Math.max(px(request.padding.bottom), (focusChainRef.current?.offsetHeight ?? 0) + 32, noticeRoom);
    let bounds = getNodesBounds(shown);
    if (request.headingY !== undefined && request.headingY < bounds.y) {
      bounds = { ...bounds, y: request.headingY, height: bounds.y + bounds.height - request.headingY };
    }
    if (!request.nodes && islandRoomRef.current.shown) {
      // The same nodes and (unfiltered) edges IslandLayer draws the islands from
      const islands = islandBounds(nodes, edges, (n) => ({ width: n.measured?.width ?? CAPSULE_W, height: n.measured?.height ?? CAPSULE_H }));
      if (islands.length) {
        const x0 = Math.min(bounds.x, ...islands.map((i) => i.x));
        const y0 = Math.min(bounds.y, ...islands.map((i) => i.y));
        const x1 = Math.max(bounds.x + bounds.width, ...islands.map((i) => i.x + i.width));
        const y1 = Math.max(bounds.y + bounds.height, ...islands.map((i) => i.y + i.height));
        bounds = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
        const room = islandRoomRef.current;
        top -= room.top; bottom -= room.side; // the sides keep their margin, clear of the zoom buttons
      }
    }
    const viewport = viewportForBounds(
      bounds,
      width,
      height,
      { top, right, bottom, left },
      minZoom,
      Math.min(request.maxZoom ?? fitMaxZoom(width, height), maxZoom),
      request.showToY,
    );
    setViewport(viewport, { duration: request.duration });
  }, [fitTick, nodes, edges, nodesInitialized, optionsStore, viewportStore, getNodes, getInternalNode, getNodesBounds, setViewport, chromeBottom, headerBottom, noticeHeight]);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reorganizeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The algorithm drives the toolbar; the ref also holds the seed so a rebuilt
  // graph (new files, filters, direction) keeps the layout the user picked.
  // A phone's canvas is tall, so workbooks stack there. Read when a graph is laid out:
  // resizing the window past a phone's width leaves sheets where they are.
  const aspectRef = useRef(CANVAS_ASPECT);
  useEffect(() => { aspectRef.current = compact ? PHONE_ASPECT : CANVAS_ASPECT; }, [compact]);
  const layoutRef = useRef<{ algorithm: LayoutAlgorithm; seed: number }>({ algorithm: 'islands', seed: 1 });

  // The graph for the current inputs, before any layout.
  const base = useMemo(
    () => {
      const { nodes, edges } = connectSheets(workbooks, hiddenFiles, showNamedRanges, showTables);
      return { nodes: nodes.map((node) => ({ ...node, ariaLabel: spokenLabel(node.data) })), edges };
    },
    [workbooks, hiddenFiles, showNamedRanges, showTables],
  );

  // Check if any loaded workbook has named ranges / Excel tables (for showing toggles)
  // Names and tables are drawn between the sheets of a link, so ones that no link goes through have nothing to show
  const [hasNamedRanges, hasTables] = useMemo(() => {
    const links = (test: (ref: SheetReference) => unknown) => workbooks.some((wb) => !hiddenFiles?.has(wb.name) && wb.sheets.some((s) => s.references.some(test)));
    return [links((r) => r.namedRangeName), links((r) => r.tableName)];
  }, [workbooks, hiddenFiles]);

  // ── Cycle detection ─────────────────────────────────────────────────────────
  // Circular references (a cell that depends on itself) come from the
  // workbooks' cells; sheet loops from the graph as drawn, so their IDs match
  // nodes on the canvas. The menu lists circular references first.
  const visibleWorkbooks = useMemo(() => workbooks.filter((wb) => !hiddenFiles?.has(wb.name)), [workbooks, hiddenFiles]);
  const circularResult = useMemo(() => findCircularReferences(visibleWorkbooks), [visibleWorkbooks]);
  const problems = useMemo(() => findProblems(visibleWorkbooks, circularResult), [visibleWorkbooks, circularResult]);
  const circularUnchecked = circularResult.unchecked;
  // Each loop's sheets, plus the name and table nodes drawn between them, so
  // selecting it lights the whole path
  const circularGroups = useMemo(() => {
    const between = new Set(base.nodes.filter((n) => n.data.isNamedRange || n.data.isTable).map((n) => n.id));
    return groupCircular(circularResult.circular).map((g) => ({ ...g, pathIds: loopPathIds(g.nodeIds, base.edges, between) }));
  }, [base, circularResult]);
  // A sheet loop that a circular reference already runs through is listed once, as that
  const sheetLoops = useMemo(() => {
    // Compared by sheets only: with Names on, the drawn loop also runs through name nodes
    const between = new Set(base.nodes.filter((n) => n.data.isNamedRange || n.data.isTable).map((n) => n.id));
    const key = (ids: string[]) => ids.filter((id) => !between.has(id)).sort().join('\u0000');
    const covered = new Set(circularGroups.map((g) => key(g.nodeIds)));
    return detectCycles(base.edges).filter((loop) => !covered.has(key(loop)));
  }, [base, circularGroups]);
  // The loops listed under the sheets they tangle: each group of sheets that read
  // each other (every looping sheet, which a sample of loops can miss), then its loops.
  // A group that is just the one loop listed under it gets no row of its own.
  const sheetItems = useMemo(() => {
    const items: Array<{ kind: 'group' | 'sheets'; ids: string[]; nested?: boolean }> = [];
    for (const group of loopGroups(base.edges)) {
      const members = new Set(group.ids);
      const loops = sheetLoops.filter((loop) => members.has(loop[0]));
      if (loops.length === 0) continue; // all of it is a circular reference, listed above
      const nested = !(group.ring && loops.length === 1);
      if (nested) items.push({ kind: 'group', ids: group.ids });
      for (const loop of loops) items.push({ kind: 'sheets', ids: loop, nested });
    }
    return items;
  }, [base, sheetLoops]);
  const cycles = useMemo(() => [...circularGroups.map((g) => g.pathIds), ...sheetItems.map((item) => item.ids)], [circularGroups, sheetItems]);
  const loopEntries = useMemo<LoopEntry[]>(() => {
    const labelById = new Map(base.nodes.map((n) => [n.id, displayName(n.data)]));
    const orderById = new Map(base.nodes.map((n, i) => [n.id, i]));
    // Name and table nodes drawn between sheets light with the group but aren't sheets of it
    const between = new Set(base.nodes.filter((n) => n.data.isNamedRange || n.data.isTable).map((n) => n.id));
    const sheetsOf = (ids: string[]) => ids.filter((id) => !between.has(id));
    const groupLabel = (ids: string[]) => {
      const names = sheetsOf(ids).sort((a, b) => (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0)).map((id) => labelById.get(id) ?? id);
      return names.length <= 4 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
    };
    return [
      ...circularGroups.map((g) => ({ kind: 'circular' as const, label: g.label, more: g.more })),
      ...sheetItems.map((item) => item.kind === 'group'
        ? { kind: 'group' as const, label: groupLabel(item.ids), size: sheetsOf(item.ids).length }
        : { kind: 'sheets' as const, nested: item.nested, label: [...item.ids, item.ids[0]].map((id) => labelById.get(id) ?? id).join(' → ') }),
    ];
  }, [base, circularGroups, sheetItems]);
  const circularCount = circularGroups.reduce((sum, g) => sum + 1 + g.more, 0);

  // A new graph has new cycles — intentional synchronization
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedCycleIndex(null);
  }, [cycles]);

  // Compute the set of node IDs in the currently selected cycle for highlighting
  const cycleHighlightIds = useMemo<Set<string> | null>(() => {
    if (selectedCycleIndex === null || !cycles[selectedCycleIndex]) return null;
    return new Set(cycles[selectedCycleIndex]);
  }, [selectedCycleIndex, cycles]);
  // Only the loop's own links light up, not every link between two of its sheets.
  const cycleLinks = useMemo<Set<string> | null>(() => {
    if (selectedCycleIndex === null || !cycles[selectedCycleIndex]) return null;
    const loop = cycles[selectedCycleIndex];
    // A sheet loop is an ordered ring: only its own links. A cell-level circular reference
    // and a group of sheets are unordered: every link among their sheets.
    if (sheetItems[selectedCycleIndex - circularGroups.length]?.kind === 'sheets') return cycleLinkKeys(loop);
    const ids = new Set(loop);
    return new Set(base.edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => `${e.source}|${e.target}`));
  }, [selectedCycleIndex, cycles, circularGroups, sheetItems, base]);
  const cycleEdgeIds = useMemo<Set<string> | null>(
    () => (cycleLinks ? new Set(base.edges.filter((e) => cycleLinks.has(`${e.source}|${e.target}`)).map((e) => e.id)) : null),
    [cycleLinks, base],
  );

  const handleSelectCycle = useCallback((index: number | null) => {
    setSelectedCycleIndex(index);
    if (index !== null && cycles[index]) {
      const cycle = cycles[index];
      // Try to fit view to the cycle's nodes
      const cycleNodeIds = new Set(cycle);
      const matchingNodes = nodes.filter((n) => cycleNodeIds.has(n.id));
      if (matchingNodes.length > 0) {
        requestAnimationFrame(() => {
          fitView({
            nodes: matchingNodes.map((n) => ({ id: n.id })),
            padding: paddingRef.current,
            maxZoom: 1.25, // one sheet would otherwise fill the window
            duration: 400,
          });
        });
      }
    }
  }, [cycles, nodes, fitView]);

  const clearSelection = useCallback(() => {
    setSelectedNodes([]);
    setSelectedEdge(null);
    setNodes((currentNodes) => {
      let changed = false;
      const nextNodes = currentNodes.map((node) => {
        if (!node.selected) return node;
        changed = true;
        return { ...node, selected: false };
      });
      return changed ? nextNodes : currentNodes;
    });
    setEdges((currentEdges) => {
      let changed = false;
      const nextEdges = currentEdges.map((edge) => {
        if (!edge.selected) return edge;
        changed = true;
        return { ...edge, selected: false };
      });
      return changed ? nextEdges : currentEdges;
    });
  }, [setEdges, setNodes]);

  // A comparison someone asked for shows at once: the details of a selection would cover it. The newest is first.
  const comparison = changes[0]?.against !== undefined ? changes[0] : null;
  const [shownComparison, setShownComparison] = useState(comparison);
  if (shownComparison !== comparison) {
    setShownComparison(comparison);
    if (comparison) clearSelection();
  }

  // Switching between Graph and Matrix starts from a clean slate: nothing selected, no focus.
  const changeView = useCallback((mode: ViewMode) => {
    clearSelection();
    setFocusNodeId(null);
    setFocusTrail([]);
    setPathResult(null);
    setViewMode(mode);
  }, [clearSelection]);

  const selectEdgeById = useCallback((edgeId: string) => {
    setSelectedNodes([]);
    setSelectedEdge(edges.find((e) => e.id === edgeId) ?? null);
    // React Flow's own selected flags too, so the canvas shows what the pane lists
    setNodes((current) => (current.some((n) => n.selected) ? current.map((n) => (n.selected ? { ...n, selected: false } : n)) : current));
    setEdges((current) => current.map((e) => (!!e.selected === (e.id === edgeId) ? e : { ...e, selected: e.id === edgeId })));
  }, [edges, setNodes, setEdges]);

  // ── Path finding handlers ────────────────────────────────────────────────────
  const handleShowPaths = useCallback(() => {
    if (selectedNodes.length !== 2) return;
    const result = findAllPaths(selectedNodes[0].id, selectedNodes[1].id, edges);
    setPathResult(result.pathNodeIds.size > 0 ? result : null);
  }, [selectedNodes, edges]);

  const handleClearPaths = useCallback(() => {
    setPathResult(null);
  }, []);

  /** The part of the canvas the header, the panes and the legend leave free. */
  const clearArea = useCallback(() => {
    const box = canvasRef.current?.getBoundingClientRect();
    const chain = focusChainRef.current?.offsetHeight ?? 0; // Focus has its strip at the bottom, in several rows if need be
    return box && {
      left: canvasLeft + 8, right: box.width - paneRight - (compact ? 8 : 24),
      top: chromeBottom() + 8, bottom: box.height - Math.max(compact ? paneBottom + 8 : short ? 8 : 56, chain && chain + 24),
    };
  }, [canvasLeft, chromeBottom, compact, short, paneRight, paneBottom]);

  /** Whether sheets can be read where they are, so going to them needn't move the sheets around them. */
  const inPlainView = useCallback((ids: string[]) => {
    const area = viewMode === 'graph' && clearArea();
    const { x, y, zoom } = getViewport();
    if (!area || zoom < MIN_CARD_ZOOM) return false;
    return ids.every((id) => {
      const node = getInternalNode(id);
      if (!node?.measured.width) return false;
      const left = node.internals.positionAbsolute.x * zoom + x, top = node.internals.positionAbsolute.y * zoom + y;
      return left >= area.left && top >= area.top
        && left + node.measured.width * zoom <= area.right && top + (node.measured.height ?? 0) * zoom <= area.bottom;
    });
  }, [viewMode, clearArea, getViewport, getInternalNode]);

  // Navigate to a node from the detail panel: select it, pan to it, update detail panel
  const handleNavigateToNode = useCallback((nodeId: string) => {
    const targetNode = nodes.find((n) => n.id === nodeId);
    if (!targetNode) return;

    // Select the target node (deselect everything else)
    setNodes((current) =>
      current.map((n) => ({
        ...n,
        selected: n.id === nodeId,
      })),
    );
    setEdges((current) =>
      current.map((e) => ({ ...e, selected: false })),
    );
    setSelectedNodes([targetNode]);
    setSelectedEdge(null);
    setViewMode('graph');

    if (inPlainView([nodeId])) return; // where its card needs room, it slides as a clicked sheet does
    // Pan to the node
    requestAnimationFrame(() => {
      fitView({ nodes: [{ id: nodeId }], padding: paddingRef.current, maxZoom: Math.max(getViewport().zoom, 1), duration: 400 });
    });
  }, [nodes, setNodes, setEdges, fitView, getViewport, inPlainView]);

  /** Go to a sheet and look up cells on it. */
  const traceCellsOf = useCallback((nodeId: string, cells: string) => {
    setLookup({ nodeId, cells });
    handleNavigateToNode(nodeId);
  }, [handleNavigateToNode]);

  /** Select a link from the pane, and bring both its sheets into view. */
  const openLink = useCallback((edgeId: string) => {
    selectEdgeById(edgeId);
    const edge = edges.find((e) => e.id === edgeId);
    if (!edge || viewMode !== 'graph' || inPlainView([edge.source, edge.target])) return;
    requestAnimationFrame(() => {
      fitView({ nodes: [{ id: edge.source }, { id: edge.target }], padding: paddingRef.current, maxZoom: Math.max(getViewport().zoom, 1), duration: 400 });
    });
  }, [selectEdgeById, edges, viewMode, fitView, getViewport, inPlainView]);

  /** Select several nodes, such as a workbook's sheets, and bring them into view. */
  const showNodes = useCallback((ids: string[]) => {
    const picked = new Set(ids);
    setSelectedNodes(nodes.filter((n) => picked.has(n.id)));
    setSelectedEdge(null);
    // React Flow's own selected flags too, so the canvas shows what the pane lists
    setNodes((current) => current.map((n) => ({ ...n, selected: picked.has(n.id) })));
    setEdges((current) => current.map((e) => (e.selected ? { ...e, selected: false } : e)));
    setViewMode('graph');
    requestAnimationFrame(() => {
      fitView({ nodes: ids.map((id) => ({ id })), padding: paddingRef.current, duration: 400 });
    });
  }, [nodes, setNodes, setEdges, fitView]);

  // Clear paths when selection changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPathResult(null);
  }, [selectedNodeIds]);

  // Auto-fit when a new layout is built or fit is switched on. Not on selection
  // or drag: those also change `nodes`, and refitting would move the canvas
  // under the pointer. A fit waits until the nodes are measured.
  const fitEnabledRef = useRef(fitEnabled);
  const firstFitRef = useRef(false);
  useEffect(() => {
    fitEnabledRef.current = fitEnabled;
    if (fitEnabled) fitView({ padding: paddingRef.current, duration: 300 });
  }, [fitEnabled, fitView]);

  // A message of several lines needs more room than a fit leaves
  useEffect(() => {
    const shown = shownFitRef.current;
    if (noticeHeight + NOTICE_MARGIN > LEGEND_ROOM && shown && fitEnabledRef.current) fitView({ ...shown, padding: paddingRef.current, duration: 200 });
  }, [noticeHeight, fitView]);

  // Opening or closing the sidebar changes the free canvas; refit to it when auto-fit is on.
  useEffect(() => {
    if (fitEnabledRef.current) fitView({ padding: paddingRef.current, duration: 300 });
  }, [canvasLeft, fitView]);

  // A resized window gets the same fit again, unless auto-fit is off or the user has moved the view since.
  // Read from React Flow's store, so the fit runs with the size it has already taken in.
  const windowSize = useViewportStore((state) => `${state.width}x${state.height}`);
  // On a phone, Statistics, Problems and Changes take the bottom of the canvas. A selection's details don't count: its sheet slides clear instead.
  const canvasSize = `${windowSize}${compact && pane !== null ? ' with sheet' : ''}`;
  const selectedRef = useRef(false);
  useEffect(() => { selectedRef.current = selectedNodes.length === 1; }, [selectedNodes]);
  const fittedSizeRef = useRef(canvasSize);
  useEffect(() => {
    if (fittedSizeRef.current === canvasSize) return;
    fittedSizeRef.current = canvasSize;
    const timer = setTimeout(() => {
      const shown = shownFitRef.current;
      // On a phone a picked sheet has just slid clear of its details: leave it there
      if (compact && selectedRef.current) return;
      if (shown && fitEnabledRef.current) fitView({ ...shown, padding: paddingRef.current, duration: 200 });
    }, 120); // once the window's edge has stopped moving
    return () => clearTimeout(timer);
  }, [canvasSize, compact, fitView]);

  // New graph data replaces the canvas. Picking a layout only moves nodes (applyLayout).
  useEffect(() => {
    const { algorithm, seed } = layoutRef.current;
    setNodes(applyLayoutAlgorithm(base.nodes, base.edges, algorithm, layoutDirection, seed, aspectRef.current));
    setEdges(base.edges);
    // The first graph is always fitted, and so is the first after the canvas was
    // emptied (React Flow then starts from its default viewport); later ones only
    // while auto-fit is on.
    const first = !firstFitRef.current;
    firstFitRef.current = base.nodes.length > 0;
    if (fitEnabledRef.current || first) {
      fitView({ padding: paddingRef.current, duration: first ? 0 : 300 });
    }
    // Reset selection & focus when graph data changes — intentional synchronization
    setSelectedNodes([]);
    setSelectedEdge(null);
    setFocusNodeId(null);
    setFocusTrail([]);
    setPathResult(null);
  }, [base, layoutDirection, setNodes, setEdges, fitView]);

  useEffect(() => {
    const search = withUrlState(window.location.search, { viewMode, dir: layoutDirection, fit: fitEnabled, hubs: hubsFaded });
    window.history.replaceState(null, '', `${window.location.pathname}?${search}${window.location.hash}`);
  }, [viewMode, layoutDirection, fitEnabled, hubsFaded]);

  // Locating a file shows it on the canvas, so leave Matrix for it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (highlightedFile) setViewMode('graph');
  }, [highlightedFile]);

  // Highlight file: select its nodes and fit view to them, once per request.
  // Selecting changes `nodes`, so without this guard the effect re-ran forever.
  const locatedFileRef = useRef<string | null>(null);
  useEffect(() => {
    if (!highlightedFile) {
      locatedFileRef.current = null;
      return;
    }
    if (locatedFileRef.current === highlightedFile) return;
    const matchIds = nodes
      .filter((n) => n.data.workbookName === highlightedFile)
      .map((n) => n.id);
    if (matchIds.length === 0) return;
    locatedFileRef.current = highlightedFile;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    showNodes(matchIds);

    // Auto-clear highlight after 3 seconds
    clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      onHighlightClear?.();
    }, 3000);
  }, [highlightedFile, nodes, showNodes, onHighlightClear]);
  useEffect(() => () => clearTimeout(highlightTimerRef.current), []);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Skip when focus is in an input/textarea/select
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const nextView: ViewMode = viewMode === 'graph' ? 'matrix' : 'graph';
      const nextDir: LayoutDirection = layoutDirection === 'LR' ? 'TB' : 'LR';

      // Ctrl+F or / opens search
      if ((e.key === 'f' && (e.ctrlKey || e.metaKey)) || e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      switch (e.key) {
        case 'g': case 'G':
          changeView(nextView);
          break;
        case 'l': case 'L':
          setLayoutDirection(nextDir);
          break;
        case 'f': case 'F':
          toggleFit();
          break;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, layoutDirection, fitEnabled, toggleFit, changeView]);

  // While a search is typed, the sheets its results lead to stay lit and the rest fade.
  const searchResults = useMemo(() => searchModel(visibleWorkbooks, nodes, searchQuery), [visibleWorkbooks, nodes, searchQuery]);
  const searchMatchIds = useMemo(
    // A constant's name leads to its whole workbook, which would light everything
    () => (searchQuery.trim() ? new Set(searchResults.filter((r) => r.kind !== 'name' || r.nodeIds.length === 1).flatMap((r) => r.nodeIds)) : null),
    [searchQuery, searchResults],
  );
  const handleSearchPick = useCallback((result: SearchResult) => {
    setSearchQuery('');
    if (result.cells) traceCellsOf(result.nodeIds[0], result.cells);
    else if (result.nodeIds.length === 1) handleNavigateToNode(result.nodeIds[0]);
    else if (result.nodeIds.length > 1) showNodes(result.nodeIds);
  }, [handleNavigateToNode, traceCellsOf, showNodes]);

  const animateLayoutUpdate = useCallback((nextNodes: Node<NodeData>[], fitTo?: { ids: string[]; headingY: number; showToY?: number }) => {
    setNodes((current) => {
      const nextById = new Map(nextNodes.map((node) => [node.id, node]));
      return current.map((node) => {
        const next = nextById.get(node.id) ?? node;
        return {
          ...next,
          selected: node.selected,
          style: { ...next.style, transition: 'transform 350ms ease-in-out' },
        };
      });
    });
    clearTimeout(reorganizeTimerRef.current);
    reorganizeTimerRef.current = setTimeout(() => {
      fitView({ nodes: fitTo?.ids.map((id) => ({ id })), headingY: fitTo?.headingY, showToY: fitTo?.showToY, padding: paddingRef.current, duration: 350 });
      setNodes((current) =>
        current.map((n) => {
          const s = { ...(n.style ?? {}) } as Record<string, unknown>;
          delete s.transition;
          return { ...n, style: s as CSSProperties };
        }),
      );
    }, 400);
  }, [fitView, setNodes]);

  const applyLayout = useCallback((algorithm: LayoutAlgorithm, seed: number) => {
    // A new layout ends focus; the layout below replaces the focus columns, so nothing animates back.
    wasFocusedRef.current = false;
    setFocusNodeId(null);
    setFocusTrail([]);
    layoutRef.current = { algorithm, seed };
    setLayoutAlgorithm(algorithm);
    animateLayoutUpdate(applyLayoutAlgorithm(base.nodes, base.edges, algorithm, layoutDirection, seed, aspectRef.current));
  }, [animateLayoutUpdate, base, layoutDirection]);

  const nextSeed = () => Date.now() + layoutRef.current.seed + 1;
  const handleResetLayout = useCallback(() => applyLayout('islands', 1), [applyLayout]);
  const handleRandomizeLayout = useCallback(
    () => applyLayout(layoutAlgorithm === 'structured' || layoutAlgorithm === 'islands' ? 'classic' : layoutAlgorithm, nextSeed()),
    [applyLayout, layoutAlgorithm],
  );
  const handleApplyLayoutAlgorithm = useCallback(
    (algorithm: LayoutAlgorithm) => applyLayout(algorithm, algorithm === 'structured' || algorithm === 'islands' ? 1 : nextSeed()),
    [applyLayout],
  );

  // ── Export graph as PNG ──────────────────────────────────────────────────────
  const [exporting, setExporting] = useState(false);
  const handleExportPng = useCallback(() => {
    const failed = (err: unknown) => console.error('Failed to export PNG:', err);
    if (viewMode === 'matrix') {
      const matrix = document.querySelector<HTMLElement>('[data-testid="matrix-sheet"]');
      if (!matrix) return;
      const area = { x: -EXPORT_PADDING, y: -EXPORT_PADDING, width: matrix.offsetWidth + 2 * EXPORT_PADDING, height: matrix.offsetHeight + 2 * EXPORT_PADDING };
      savePng(matrix, area, { name: 'tangle-matrix', background: '--tg-paper' }).catch(failed);
      return;
    }
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport');
    const area = viewport && nodes.length > 0 && exportArea(viewport, getViewport().zoom);
    if (!area) return;
    // Cards are sized for the screen's zoom and would cover sheets, so they close until the picture is taken
    flushSync(() => setExporting(true));
    savePng(viewport, area, { name: 'tangle-export', background: '--tg-bg' }).catch(failed).finally(() => setExporting(false));
  }, [viewMode, nodes, getViewport]);

  // Clean up any pending reorganize timer on unmount
  useEffect(() => {
    return () => clearTimeout(reorganizeTimerRef.current);
  }, []);

  // Focus: the focused sheet's feeders and readers move into columns around it,
  // everything else parks below. Leaving focus puts the chosen layout back.
  const focus = useMemo<FocusLayout | null>(() => {
    if (!focusNodeId || !base.nodes.some((n) => n.id === focusNodeId)) return null;
    return focusLayout(base.nodes, base.edges, focusNodeId, focusDepth);
  }, [base, focusNodeId, focusDepth]);
  useEffect(() => {
    if (focus) {
      wasFocusedRef.current = true;
      animateLayoutUpdate(focus.nodes, { ids: [...focus.level.keys()], headingY: focus.labels.top, showToY: focus.parkedRowEnd ?? undefined });
    } else if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      const { algorithm, seed } = layoutRef.current;
      animateLayoutUpdate(applyLayoutAlgorithm(base.nodes, base.edges, algorithm, layoutDirection, seed, aspectRef.current));
    }
  }, [focus, animateLayoutUpdate, base, layoutDirection]);

  const focusOn = useCallback((id: string) => {
    if (focusNodeId === id) return;
    if (focusNodeId) setFocusTrail((trail) => [...trail, focusNodeId]);
    setFocusNodeId(id);
  }, [focusNodeId]);
  const focusBack = useCallback(() => {
    setFocusNodeId(focusTrail.length > 0 ? focusTrail[focusTrail.length - 1] : null);
    setFocusTrail(focusTrail.slice(0, -1));
  }, [focusTrail]);
  const exitFocus = useCallback(() => {
    setFocusNodeId(null);
    setFocusTrail([]);
  }, []);
  // The longest chain of links through the focused sheet, for the strip at the bottom.
  const focusChain = useMemo(() => {
    if (!focus || !focusNodeId) return [];
    const labels = new Map(base.nodes.map((n) => [n.id, displayName(n.data)]));
    return longestChainThrough(base.nodes, base.edges, focusNodeId).map((id) => ({ id, label: labels.get(id) ?? id }));
  }, [focus, focusNodeId, base]);
  const focusNeighborIds = useMemo(() => (focus ? new Set(focus.level.keys()) : null), [focus]);

  // Escape steps back one at a time: paths, then focus, then the selection and a highlighted
  // loop. An open menu and the search field use it first.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key !== 'Escape' || e.defaultPrevented || tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.stopPropagation(); // React Flow would also drop the selection of a node that has the keyboard
      if (pathResult) setPathResult(null);
      else if (focusNodeId) exitFocus();
      else {
        clearSelection();
        setSelectedCycleIndex(null);
      }
    }
    // On the way down: after an open menu's listener on the window, before React Flow's on the nodes
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [focusNodeId, pathResult, exitFocus, clearSelection]);

  // One selected sheet lights itself and the sheets it links with; the rest fade back.
  const selectionNeighborIds = useMemo(() => {
    if (selectedNodes.length !== 1 || focus) return null;
    const id = selectedNodes[0].id;
    const lit = new Set([id]);
    for (const e of edges) {
      if (e.source === id) lit.add(e.target);
      else if (e.target === id) lit.add(e.source);
    }
    return lit;
  }, [selectedNodes, focus, edges]);

  // Hovering a sheet, with nothing else picked out, lights its own links and fades the rest.
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const onNodeMouseMove = useCallback((_: unknown, node: Node) => { if (pointerMoved()) setHoveredNodeId(node.id); }, []);
  const onNodeMouseLeave = useCallback(() => setHoveredNodeId(null), []);

  const emphasis = useMemo(
    () => emphasisFor(pathResult, searchMatchIds, cycleHighlightIds, focusNeighborIds, selectionNeighborIds, cycleEdgeIds),
    [pathResult, searchMatchIds, cycleHighlightIds, focusNeighborIds, selectionNeighborIds, cycleEdgeIds],
  );
  const softEmphasis = emphasis !== null && (emphasis.nodeIds === focusNeighborIds || emphasis.nodeIds === selectionNeighborIds);

  // On a busy graph a hub's fan of links fades behind a count chip. Counted from the kinds
  // shown; Focus lays a sheet's links out in columns, so it draws them all.
  const hubs = useMemo(() => {
    if (!hubsFaded || focus || edges.length <= BUSY_LINKS) return null;
    return findHubs(edges.filter((e) => edgeKindFilter[e.data?.edgeKind ?? 'internal']));
  }, [hubsFaded, focus, edges, edgeKindFilter]);

  const islands = useMemo(
    () => (islandsShown ? islandBounds(nodes, edges, (n) => ({ width: n.measured?.width ?? CAPSULE_W, height: n.measured?.height ?? CAPSULE_H })) : []),
    [islandsShown, nodes, edges],
  );
  // Links between the same two workbooks share a trunk, on a busy graph
  const trunks = useMemo(
    () => (islands.length > 1 && edges.length > BUSY_LINKS ? bundleLinks(nodes, edges.filter((e) => edgeKindFilter[e.data?.edgeKind ?? 'internal']), islands) : null),
    [islands, nodes, edges, edgeKindFilter],
  );

  // A link drawn by itself goes around the sheets in its way. While a sheet is dragged this can lag a frame behind
  const placedNodes = useDeferredValue(nodes);
  const detours = useMemo(() => (islandsShown ? findDetours(placedNodes, edges) : null), [islandsShown, placedNodes, edges]);

  // While the Changes list is open, the links it is about stand out
  const linkMarks = useMemo(() => (pane === 'changes' ? changedLinks(changes, edges) : null), [pane, changes, edges]);

  // Apply edge filter + styles
  const styledEdges = useMemo(() => {
    const hasSelection = selectedNodeIds.size > 0 || selectedEdge !== null;
    const peekId = !hasSelection && !emphasis && hoveredNodeId ? hoveredNodeId : null;
    // A busy graph draws its links thin and light at rest, so the sheets stay readable;
    // a link lights up, at its full weight, once its sheet is hovered or picked.
    const busy = edges.length > BUSY_LINKS;
    // In Focus, two sheets that read each other have their two links side by side
    const drawn = focus ? new Set(edges.map((e) => `${e.source}|${e.target}`)) : null;
    const column = (edge: Edge<EdgeData>) => {
      if (!focus || !drawn?.has(`${edge.target}|${edge.source}`)) return 0;
      const ahead = (focus.level.get(edge.target) ?? 0) - (focus.level.get(edge.source) ?? 0);
      return ahead > 0 || (ahead === 0 && edge.source < edge.target) ? -TWO_WAY_SHIFT : TWO_WAY_SHIFT;
    };
    // The lit links that run together in Focus: of several kinds, their shared line takes the colour of none
    const litKinds = new Set(focus ? edges.filter((e) => (selectedNodeIds.has(e.source) || selectedNodeIds.has(e.target)) && lanesOnTheWay(focus, e.source, e.target)).map((e) => e.data?.edgeKind) : []);
    const sharedStroke = litKinds.size > 1 ? C.textMuted : undefined;
    return edges.filter((edge) => {
      // The picked link is drawn even when it is filtered out: a sheet's details list those too
      if (edge.id === selectedEdge?.id) return true;
      // Focus hides links to parked sheets, unless a path, cycle or search being shown needs them.
      if (focus && (focus.parked.has(edge.source) || focus.parked.has(edge.target))) {
        const onPath = pathResult?.pathEdgeIds.has(edge.id) ?? false;
        const inCycle = cycleLinks !== null && cycleLinks.has(`${edge.source}|${edge.target}`);
        const searched = searchMatchIds !== null && searchMatchIds.has(edge.source) && searchMatchIds.has(edge.target);
        if (!onPath && !inCycle && !searched) return false;
      }
      const kind = (edge.data as EdgeData | undefined)?.edgeKind ?? 'internal';
      return edgeKindFilter[kind];
    }).map((edge) => {
      const adjacent = selectedNodeIds.has(edge.source) || selectedNodeIds.has(edge.target);
      const isSelectedEdge = selectedEdge?.id === edge.id;
      const peeked = peekId !== null && (edge.source === peekId || edge.target === peekId);
      const highlight = adjacent || isSelectedEdge || peeked;

      const edgeData = edge.data as EdgeData | undefined;
      const refCount = edgeData?.refCount ?? 1;
      const kind = edgeData?.edgeKind ?? 'internal';
      const dimmed = emphasis !== null && !isEdgeEmphasized(emphasis, edge);
      const inCycle = cycleLinks !== null && cycleLinks.has(`${edge.source}|${edge.target}`);
      const inPath = pathResult !== null && pathResult.pathEdgeIds.has(edge.id);
      // Links a path, cycle, search or focus picks out keep their full weight too.
      const emphasized = emphasis !== null && !dimmed;
      const fullWidth = edgeStrokeWidth(refCount);
      const mark = linkMarks?.get(edge.id);
      const resting = busy && !mark && !highlight && !emphasized && !inCycle && !inPath;
      const baseWidth = resting ? Math.min(fullWidth, BUSY_REST_WIDTH) : fullWidth;
      const strokeColor = highlight ? edgeAccentColor(kind) : mark ? C.amber : 'var(--tg-link)';
      const glowColor = edgeAccentColor(kind);
      const arrowSize = Math.max(6, Math.min(6 + (baseWidth - 1.2) * 0.3, 8));

      const lanes = focus ? lanesOnTheWay(focus, edge.source, edge.target) : undefined;
      const dimmedBySelection = (hasSelection || peekId !== null) && !highlight;
      return {
        ...edge,
        type: 'weighted',
        style: {
          stroke: inPath ? edgeAccentColor(kind) : inCycle ? C.amber : strokeColor,
          strokeWidth: inPath ? baseWidth + 1.5 : inCycle ? baseWidth + 1.5 : highlight ? baseWidth + 1 : baseWidth,
          opacity: dimmed ? (softEmphasis ? 0.2 : 0.06) : dimmedBySelection ? (busy ? 0.12 : 0.2) : resting ? (hubs?.linkIds.has(edge.id) ? HUB_REST_OPACITY : BUSY_REST_OPACITY) : 1,
          ...(mark === 'changed' ? { strokeDasharray: CHANGED_DASH } : {}),
          filter: inPath ? `drop-shadow(0 0 ${baseWidth + 3}px ${alpha(glowColor, 53)})` : inCycle ? `drop-shadow(0 0 ${baseWidth + 3}px ${C.amberGlow})` : 'none',
          transition: 'stroke 0.2s, stroke-width 0.2s, opacity 0.2s, filter 0.2s',
        },
        // A selected sheet's links stay solid; only a path or a cycle being traced moves.
        animated: inCycle || inPath,
        // A lit link leaves its bundle, so it can be followed from sheet to sheet
        data: { ...edgeData, mark, highlighted: highlight || inCycle || inPath, trunk: highlight || inCycle || inPath || emphasized || mark ? undefined : trunks?.get(edge.id), detour: detours?.get(edge.id), faded: dimmed || dimmedBySelection, ...(focus ? { column: column(edge), lanes, sharedStroke } : {}) } as EdgeData,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: inCycle ? C.amber : lanes && !lanes.target && !inPath ? sharedStroke ?? strokeColor : strokeColor,
          width: arrowSize,
          height: arrowSize,
        },
      };
    });
  }, [edges, selectedNodeIds, selectedEdge, edgeKindFilter, emphasis, softEmphasis, cycleLinks, pathResult, focus, searchMatchIds, hoveredNodeId, hubs, trunks, detours, linkMarks]);

  // Dim nodes outside the active emphasis
  const styledNodes = useMemo((): Node<NodeData>[] => {
    if (!emphasis) return nodes;
    return nodes.map((node) => {
      const existingTransition = (node.style as Record<string, unknown> | undefined)?.transition as string | undefined;
      return {
        ...node,
        style: {
          ...node.style,
          opacity: emphasis.nodeIds.has(node.id) ? 1 : emphasis.nodeIds === focusNeighborIds ? 0.45 : emphasis.nodeIds === selectionNeighborIds ? 0.4 : 0.08,
          transition: existingTransition ? `${existingTransition}, opacity 0.2s` : 'opacity 0.2s',
        },
      };
    });
  }, [nodes, emphasis, focusNeighborIds, selectionNeighborIds]);

  // ── Export links as CSV: the links on the canvas, one row per formula ──
  const handleExportCsv = useCallback(() => {
    downloadCsv('tangle-links', linksToCsv(nodes, styledEdges as Edge<EdgeData>[], (kind) => EDGE_KINDS[kind].label));
  }, [nodes, styledEdges]);
  const handleExportProblems = useCallback(() => downloadCsv('tangle-problems', problemsToCsv(problems)), [problems]);
  const handleExportChanges = useCallback(() => downloadCsv('tangle-changes', changesToCsv(changes)), [changes]);
  /** Go to a sheet from a list; from one of its cells, with what reads that cell. */
  const openSheet = useCallback((workbook: string, sheet: string, cell: string) => {
    const nodeId = `${workbook}::${sheet}`;
    if (parseCells(cell)) traceCellsOf(nodeId, cell);
    else handleNavigateToNode(nodeId);
  }, [handleNavigateToNode, traceCellsOf]);

  const openedRef = useRef<typeof openedSheet>(null);
  useEffect(() => {
    if (!openedSheet || openedRef.current === openedSheet) return;
    openedRef.current = openedSheet;
    openSheet(openedSheet.workbook, openedSheet.sheet, '');
  }, [openedSheet, openSheet]);

  // Skip the no-op selection events React Flow fires during hover passes —
  // saves a styledEdges/styledNodes recompute on every hovered edge.
  const onSelectionChange = useCallback(
    ({ nodes: sNodes, edges: sEdges }: OnSelectionChangeParams) => {
      const typedNodes = sNodes as Node<NodeData>[];
      const typedEdges = sEdges as Edge<EdgeData>[];
      setSelectedNodes((prev) => {
        if (prev.length !== typedNodes.length) return typedNodes;
        for (let i = 0; i < prev.length; i++) {
          if (prev[i].id !== typedNodes[i].id) return typedNodes;
        }
        return prev;
      });
      const nextEdge = typedNodes.length === 0 && typedEdges.length > 0 ? typedEdges[0] : null;
      setSelectedEdge((prev) => (prev?.id === nextEdge?.id ? prev : nextEdge));
    },
    [],
  );

  const onPaneClick = useCallback(() => {
    clearSelection();
    setSelectedCycleIndex(null);
    setPathResult(null);
  }, [clearSelection]);


  // On a phone a resize doesn't refit a picked sheet, so the slide below follows the window instead.
  const compactSize = compact ? windowSize : null;
  // Selected sheets slide into view, one with its opened card, when the pane, the header or the legend would cover them.
  useEffect(() => {
    const picked = selectedNodes.flatMap((n) => getInternalNode(n.id) ?? []);
    const area = clearArea();
    if (picked.length === 0 || !area || drawingBox) return;
    const vp = getViewport();
    const cardZoom = picked.length === 1 ? Math.max(vp.zoom, MIN_CARD_ZOOM) : 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { internals: { positionAbsolute: at }, measured } of picked) {
      const x = at.x * vp.zoom + vp.x, y = at.y * vp.zoom + vp.y;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + Math.max((measured.width ?? 0) * vp.zoom, CARD_W * cardZoom));
      y1 = Math.max(y1, y + Math.max((measured.height ?? 0) * vp.zoom, CARD_H * cardZoom));
    }
    const { left, right, top, bottom } = area;
    // Sheets too far apart to show together stay where they were picked
    if (picked.length > 1 && (x1 - x0 > right - left || y1 - y0 > bottom - top)) return;
    const dx = x1 > right ? right - x1 : x0 < left ? left - x0 : 0;
    const dy = y1 > bottom ? bottom - y1 : y0 < top ? top - y0 : 0;
    // The smooth path zooms out a little on its way, which would stick when another slide interrupts this one
    if (dx !== 0 || dy !== 0) setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, { duration: 300, interpolate: 'linear' });
  }, [selectedNodes, drawingBox, getInternalNode, getViewport, setViewport, clearArea, compactSize]);

  const fileWords = useMemo(() => statsWords(workbooks), [workbooks]);

  const kindCounts = useMemo(() => {
    const counts: Partial<Record<EdgeData['edgeKind'], number>> = {};
    for (const edge of edges) {
      const kind = (edge.data as EdgeData | undefined)?.edgeKind ?? 'internal';
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    return counts;
  }, [edges]);

  const titles = useMemo(() => (islandsShown ? islands.map(titleBox) : []), [islandsShown, islands]);
  const changed = useMemo(() => (pane === 'changes' ? changedSheets(changes) : NOT_CHANGED), [pane, changes]);
  const sheetCard = useMemo<SheetCardContextValue>(() => ({
    cardNodeId: selectedNodes.length === 1 ? selectedNodes[0].id : null,
    focusNodeId,
    onIslands: islandsShown,
    onFocus: focusOn,
    onClose: clearSelection,
    exporting,
    rightInset: paneRight ? paneRight + 16 : 8,
    hubs: hubs?.counts ?? NO_HUBS,
    changed,
    titles,
  }), [selectedNodes, focusNodeId, islandsShown, clearSelection, focusOn, exporting, paneRight, hubs, changed, titles]);

  // Islands whose sheets are all dimmed fade with them.
  const dimmedIslands = useMemo(() => {
    if (!emphasis) return null;
    const lit = new Set(nodes.filter((n) => emphasis.nodeIds.has(n.id)).map(islandOf));
    return new Set(nodes.map(islandOf).filter((name) => !lit.has(name)));
  }, [nodes, emphasis]);

  if (workbooks.length === 0) return <EmptyState />;

  const visibleBooks = workbooks.filter((wb) => !hiddenFiles?.has(wb.name));
  const shownWorkbooks = visibleBooks.length;
  const sheetCount = visibleBooks.reduce((sum, wb) => sum + wb.sheets.length, 0);
  const countOf = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const subtitle = `${countOf(shownWorkbooks, fileWords.file)}, ${countOf(sheetCount, fileWords.sheet)}, ${styledEdges.length} of ${edges.length} links shown`;
  const headerLeft = compact ? 8 : sidebarOpen ? SIDEBAR_EDGE : SIDEBAR_BUTTON_EDGE;
  const slide = 'left 0.35s cubic-bezier(0.2,0.8,0.2,1)';
  const hasSelection = selectedNodes.length > 0 || selectedEdge !== null;

  const nodeToggle = (on: boolean, color: string, label: string, onClick: () => void) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      style={{ ...toolbarButtonBaseStyle, ...(on ? pressedStyle : { background: 'transparent', color: C.textMuted }) }}
    >
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 2, background: color, opacity: on ? 1 : 0.3 }} />
      {label}
    </button>
  );

  return (
    <SheetCardContext.Provider value={sheetCard}>
    <div ref={canvasRef} style={{ flex: 1, position: 'relative', width: '100%', height: '100%', minWidth: 0, minHeight: 0 }}>
      {/* Sheets moved up under the header fade out, so the title stays readable */}
      {viewMode === 'graph' && (
        <div aria-hidden="true" data-testid="header-fade" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: headerBottom + 8, zIndex: 6, pointerEvents: 'none', background: C.bg, maskImage: 'linear-gradient(to bottom, black 60%, transparent)', WebkitMaskImage: 'linear-gradient(to bottom, black 60%, transparent)' }} />
      )}

      {/* Header: title, tools, statistics, search */}
      <header style={{ position: 'absolute', left: headerLeft, right: 8, top: 8, ...(compact ? { flexWrap: 'wrap', rowGap: COMPACT_ROW - 36 } : { height: 48 }), display: 'flex', alignItems: 'center', gap: 8, zIndex: 40, pointerEvents: 'none', transition: slide }}>
        {/* The first row on a phone; on a wider window one row holds everything */}
        <div style={compact ? { flex: '0 0 100%', height: 48, display: 'flex', alignItems: 'center', gap: 8 } : { display: 'contents' }}>
        <div style={{ paddingLeft: compact ? SIDEBAR_BUTTON_EDGE - 10 : 6, minWidth: 0, overflow: 'hidden', pointerEvents: 'auto' }}>
          <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.015em', color: C.textPrimary }}>Tangle</div>
          <div data-testid="graph-subtitle" style={{ fontSize: 11, color: C.textSecondary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{compact ? countOf(sheetCount, fileWords.sheet) : subtitle}</div>
        </div>
        {/* Graph | Overview, in the header's flow so it never covers the toolbar on a narrow window */}
        <div style={{ flex: 1 }} />
        <div style={{ pointerEvents: 'auto', flexShrink: 0 }}>
          <ViewTabs viewMode={viewMode} onViewModeChange={changeView} />
        </div>
        {!compact && <div style={{ flex: 1 }} />}
        </div>
        <Toolbar
          viewMode={viewMode}
          layoutDirection={layoutDirection}
          onDirectionChange={setLayoutDirection}
          fitEnabled={fitEnabled}
          onFitToggle={toggleFit}
          hubsFaded={hubsFaded}
          onHubsToggle={toggleHubs}
          layoutAlgorithm={layoutAlgorithm}
          onApplyLayoutAlgorithm={handleApplyLayoutAlgorithm}
          onResetLayout={handleResetLayout}
          onRandomizeLayout={handleRandomizeLayout}
          onExportPng={handleExportPng}
          onExportCsv={handleExportCsv}
          loops={loopEntries}
          circularUnchecked={circularUnchecked.length}
          loopWords={fileWords}
          onSelectCycle={handleSelectCycle}
          selectedCycleIndex={selectedCycleIndex}
        />
        <button
          type="button"
          data-testid="stats-toggle"
          onClick={() => {
            if (hasSelection) { clearSelection(); setPane('stats'); } else setPane((p) => (p === 'stats' ? null : 'stats'));
          }}
          aria-pressed={pane === 'stats' && !hasSelection}
          aria-label="Statistics"
          title={pane === 'stats' && !hasSelection ? 'Hide statistics' : 'Show statistics'}
          style={{
            ...glassStyle, width: 42, height: 36, flexShrink: 0, border: 0, borderRadius: 18, padding: 0, cursor: 'pointer', pointerEvents: 'auto',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: pane === 'stats' && !hasSelection ? C.accent : C.textPrimary,
          }}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM15 5v14" /></svg>
        </button>
        <button
          type="button"
          data-testid="problems-toggle"
          onClick={() => {
            if (hasSelection) { clearSelection(); setPane('problems'); } else setPane((p) => (p === 'problems' ? null : 'problems'));
          }}
          aria-pressed={pane === 'problems' && !hasSelection}
          aria-label={`Problems: ${problems.length}`}
          title={pane === 'problems' && !hasSelection ? 'Hide problems' : `Show problems (${problems.length})`}
          style={{
            ...glassStyle, minWidth: 42, height: 36, flexShrink: 0, border: 0, borderRadius: 18, padding: '0 12px', cursor: 'pointer', pointerEvents: 'auto',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums',
            color: pane === 'problems' && !hasSelection ? C.accent : problems.length ? C.amber : C.textPrimary,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>
          {problems.length > 0 && problems.length.toLocaleString()}
        </button>
        <SearchBox inputRef={searchInputRef} query={searchQuery} results={searchResults} access={!fileWords.excel} compact={compact} onQueryChange={setSearchQuery} onPick={handleSearchPick} />
      </header>


      {/* Link kinds, and the named range and table toggles */}
      {/* Stops short of the right-hand pane and wraps, so the pane never covers a filter. */}
      <div ref={filterRowRef} style={{ position: 'absolute', left: canvasLeft, right: paneRight ? paneRight + 16 : 8, top: headerBottom - 38, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8, zIndex: 30, pointerEvents: 'none', transition: slide }}>
        {/* On a phone, held either way, the filters are one row that scrolls sideways, so they don't stack up over the graph */}
        <div data-testid="filter-strip" style={compact || short ? { flex: '0 0 100%', display: 'flex', gap: 8, overflowX: 'auto', scrollbarWidth: 'none', pointerEvents: 'auto', borderRadius: 18 } : { display: 'contents' }}>
        <EdgeKindFilterBar scrolls={compact || short} filter={edgeKindFilter} onFilterChange={setEdgeKindFilter} showNamedRanges={showNamedRanges && hasNamedRanges} showTables={showTables && hasTables} counts={kindCounts} accessOnly={!fileWords.excel} />
        {(hasNamedRanges || hasTables) && (
          <div role="group" aria-label="Show as nodes" style={{ ...toolbarRowStyle, flexShrink: 0 }}>
            {hasNamedRanges && nodeToggle(showNamedRanges, C.emerald, 'Named ranges', () => setShowNamedRanges((v) => !v))}
            {hasTables && nodeToggle(showTables, C.violet, 'Tables', () => setShowTables((v) => !v))}
          </div>
        )}
        </div>
        {/* Focus controls flow with the filters, so neither covers the other on a narrow window */}
        {focusNodeId && (
          <div data-testid="focus-panel" role="toolbar" aria-label="Focus" style={{
            ...glassStyle,
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2,
            padding: '3px 3px 3px 6px', borderRadius: 17, fontSize: 12, pointerEvents: 'auto',
          }}>
            <button
              type="button"
              data-testid="focus-back"
              onClick={focusBack}
              aria-label={focusTrail.length > 0 ? 'Back to the previous sheet' : 'Back to the whole graph'}
              style={{ ...toolbarButtonBaseStyle, background: 'transparent', color: C.textSecondary }}
            >
              ‹ Back
            </button>
            <span style={{ color: C.textSecondary, margin: '0 8px 0 4px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Focused on <strong style={{ color: C.textPrimary }}>{(() => { const n = base.nodes.find((x) => x.id === focusNodeId); return n ? displayName(n.data) : focusNodeId; })()}</strong>
            </span>
            {([[1, 'Neighbours'], [2, 'Two steps'], ['all', 'Everything']] as const).map(([d, label]) => (
              <button
                type="button"
                key={label}
                aria-pressed={focusDepth === d}
                onClick={() => setFocusDepth(d)}
                style={{ ...toolbarButtonBaseStyle, ...(focusDepth === d ? pressedStyle : { background: 'transparent', color: C.textSecondary }) }}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={exitFocus}
              style={{ ...toolbarButtonBaseStyle, marginLeft: 4, background: C.surfaceHi, color: C.textPrimary, fontWeight: 600 }}
            >
              Exit focus
            </button>
          </div>
        )}
      </div>

      {/* A phone has no room for these over an open pane, and its filters already show the colours */}
      {viewMode === 'graph' && !(compact && paneOpen) && !noticeShown && (focus && focusNodeId ? (
        <FocusChain
          ref={focusChainRef}
          steps={focusChain}
          currentId={focusNodeId}
          focusName={focusChain.find((s) => s.id === focusNodeId)?.label ?? focusNodeId}
          left={canvasLeft}
          right={paneRight ? paneRight + 72 : 64}
          onJump={focusOn}
        />
      ) : !compact && !short && <Legend counts={kindCounts} left={canvasLeft} sheetWord={fileWords.sheet} />)}


      {/* Right pane */}
      {paneOpen && (
        <aside
          aria-label={hasSelection ? 'Selection details' : pane === 'problems' ? 'Problems' : pane === 'changes' ? 'Changes' : 'Statistics'}
          style={{
            ...glassStyle,
            position: 'absolute', right: 8, bottom: 8, zIndex: 30, ...(compact ? { left: 8, height: paneBottom - 8 } : { top: 64, width: PANE_WIDTH }),
            boxSizing: 'border-box', borderRadius: 20, overflowY: 'auto',
          }}
        >
          {hasSelection ? (
            <DetailPanel
              selectedNodes={selectedNodes}
              selectedEdge={selectedEdge}
              onClose={clearSelection}
              onToggleHidden={onToggleHidden}
              hiddenFiles={hiddenFiles}
              allEdges={edges}
              allNodes={nodes}
              onNavigateToNode={handleNavigateToNode}
              onOpenLink={openLink}
              onTrace={traceCellsOf}
              ownFormulasOf={({ workbookName, sheetName }) => workbooks.find((wb) => wb.name === workbookName)?.sheets.find((s) => s.sheetName === sheetName)?.ownFormulas}
              lookup={lookup && lookup.nodeId === selectedNodes[0]?.id ? lookup.cells : ''}
              onLookup={(cells) => setLookup({ nodeId: selectedNodes[0].id, cells })}
              pathActive={pathResult !== null}
              onShowPaths={handleShowPaths}
              onClearPaths={handleClearPaths}
            />
          ) : pane === 'problems' ? (
            <ProblemsPanel
              problems={problems}
              hiddenCount={workbooks.length - visibleWorkbooks.length}
              onClose={() => setPane(null)}
              onExport={handleExportProblems}
              onOpenSheet={openSheet}
            />
          ) : pane === 'changes' ? (
            <ChangesPanel versions={changes} linksMarked={!!linkMarks?.size} onClose={() => setPane(null)} onExport={handleExportChanges} onOpenSheet={openSheet} />
          ) : (
            <StatsPanel
              workbooks={workbooks}
              nodes={nodes}
              edges={edges}
              cycleCount={circularCount}
              circularUnchecked={circularUnchecked}
              sheetLoopCount={sheetLoops.length}
              hiddenCount={workbooks.filter((wb) => hiddenFiles?.has(wb.name)).length}
              onClose={() => setPane(null)}
              onNavigateToNode={handleNavigateToNode}
              changeCount={changes.length > 0 ? changes.reduce((sum, v) => sum + v.changes.length, 0) : undefined}
              onShowChanges={() => setPane('changes')}
              showLinkFacts={viewMode === 'matrix'}
            />
          )}
        </aside>
      )}

      {/* Last, so Tab reaches the tools and the pane without passing every sheet first */}
      <ReactFlow
        // Under the matrix the canvas is out of reach: no tabbing into hidden nodes.
        inert={viewMode === 'matrix'}
        aria-hidden={viewMode === 'matrix' || undefined}
        nodes={styledNodes}
        edges={styledEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodesConnectable={false}
        elevateEdgesOnSelect={false} // a selected sheet's links stay under the sheets and the counts
        autoPanOnSelection={false} // the canvas keeps still under a box being drawn
        edgesFocusable={false} // a graph has hundreds; a sheet's details list its links
        deleteKeyCode={null} // the graph shows what the files hold
        ariaLabelConfig={ARIA_LABELS}
        onSelectionChange={onSelectionChange}
        onPaneClick={onPaneClick}
        onMove={onMove}
        onNodeMouseMove={onNodeMouseMove}
        onNodeMouseLeave={onNodeMouseLeave}
        multiSelectionKeyCode="Shift"
        noPanClassName={NO_PAN}
        minZoom={0.15}
        maxZoom={2.5}
        style={{ width: '100%', height: '100%', background: C.bg, '--tg-pane-room': `${paneRight && paneRight + 8}px` } as CSSProperties}
        defaultEdgeOptions={defaultEdgeOptions}
      >
        <Background variant={BackgroundVariant.Dots} color={'var(--tg-canvas-pattern)'} gap={22} size={1} />
        {islandsShown && <IslandLayer islands={islands} dimmed={dimmedIslands} />}
        {focus && <FocusLabels labels={focus.labels} parked={focus.parked.size} />}
        {/* Sheets further down than the strip at the bottom fade out, instead of showing cut off around it. Under the zoom buttons. */}
        {focus && !(compact && paneOpen) && (
          <div aria-hidden="true" data-testid="strip-fade" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: STRIP_FADE, zIndex: 4, pointerEvents: 'none', background: C.bg, maskImage: 'linear-gradient(to top, black 80%, transparent)', WebkitMaskImage: 'linear-gradient(to top, black 80%, transparent)' }} />
        )}
        {/* Over a phone's open sheet they would sit on the selected card; fingers pan and zoom there */}
        {!(compact && paneOpen) && <Controls
          position="bottom-right"
          showInteractive={false}
          showFitView={false}
          onZoomIn={forgetFit}
          onZoomOut={forgetFit}
          style={{ right: paneRight ? paneRight + 12 : compact ? -4 : 4, bottom: compact ? -4 : 4, transition: 'right 0.3s' }}
        >
          <ControlButton
            className="react-flow__controls-fitview"
            onClick={() => fitView({ padding: viewPadding, duration: 300 })}
            title="Fit view"
            aria-label="Fit view"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 30" aria-hidden="true">
              <path d="M3.692 4.63c0-.53.4-.938.939-.938h5.215V0H4.708C2.13 0 0 2.054 0 4.63v5.216h3.692V4.631zM27.354 0h-5.2v3.692h5.17c.53 0 .984.4.984.939v5.215H32V4.631A4.624 4.624 0 0027.354 0zm.954 24.83c0 .532-.4.94-.939.94h-5.215v3.768h5.215c2.577 0 4.631-2.13 4.631-4.707v-5.139h-3.692v5.139zm-23.677.94c-.531 0-.939-.4-.939-.94v-5.138H0v5.139c0 2.577 2.13 4.707 4.708 4.707h5.138V25.77H4.631z" />
            </svg>
          </ControlButton>
        </Controls>}
      </ReactFlow>
      {viewMode === 'matrix' && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 5, background: C.bg }}>
          <MatrixView
            nodes={base.nodes}
            edges={styledEdges}
            selectedEdgeId={selectedEdge?.id ?? null}
            onSelectEdge={selectEdgeById}
            emphasis={emphasis}
            words={fileWords}
            compact={compact}
            pinHeading={!compact && !short}
            style={{
              position: 'absolute', top: Math.max(headerBottom, filterRowBottom + 8), bottom: compact ? paneBottom + 8 : noticeShown ? Math.max(LEGEND_ROOM, noticeHeight + NOTICE_MARGIN) : 16, left: canvasLeft,
              right: paneRight ? paneRight + 32 : compact ? 8 : 16, transition: slide,
            }}
          />
        </div>
      )}
    </div>
    </SheetCardContext.Provider>
  );
}

export function GraphView(props: GraphViewProps) {
  return (
    <ReactFlowProvider>
      <GraphViewInner {...props} />
    </ReactFlowProvider>
  );
}
