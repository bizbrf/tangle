import { memo, useContext, useEffect, useState, useCallback, type CSSProperties } from 'react';
import { EdgeLabelRenderer, useInternalNode, type EdgeProps } from '@xyflow/react';
import { SheetCardContext, useCardScale } from './sheetCard';
import { linkShape, useCountPlace } from './linkShape';
import { pointerMoved } from './pointer';
import type { EdgeData, NodeData } from '../../lib/graph';
import type { LinkLanes } from '../../lib/focus';
import { C, alpha } from './constants';
import { EDGE_KINDS, edgeAccentColor } from './edge-helpers';

/** Width of a line that several of Focus's links share, whatever each counts. */
const SHARED_WIDTH = 3;

const FLOW_STYLE_ID = 'tangle-edge-flow';

function ensureFlowStyles() {
  if (document.getElementById(FLOW_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = FLOW_STYLE_ID;
  style.textContent = `
    @keyframes tangle-flow-fwd {
      from { stroke-dashoffset: 24; }
      to   { stroke-dashoffset: 0; }
    }
    @keyframes tangle-flow-rev {
      from { stroke-dashoffset: -24; }
      to   { stroke-dashoffset: 0; }
    }
  `;
  document.head.appendChild(style);
}

function WeightedEdgeImpl({
  id,
  source, target,
  data, style, markerEnd, animated,
}: EdgeProps) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const edgeData = data as EdgeData | undefined;
  const refCount = edgeData?.refCount ?? 1;
  const [hovered, setHovered] = useState(false);
  // Only a pointer that moves hovers: a canvas sliding under a resting one would
  // open the tooltip of whichever link stopped there.
  const onMove = useCallback(() => { if (pointerMoved()) setHovered(true); }, []);
  const onLeave = useCallback(() => setHovered(false), []);

  useEffect(() => { ensureFlowStyles(); }, []);

  const card = useContext(SheetCardContext);
  const cardOpen = !card.exporting && (card.cardNodeId === source || card.cardNodeId === target);
  const cardScale = useCardScale(cardOpen, card.cardNodeId === card.focusNodeId);
  const place = useCountPlace(id, edgeData?.highlighted === true, card);
  if (!sourceNode || !targetNode) return null;
  const { path: edgePath, ends, shared, at } = linkShape(sourceNode, targetNode, edgeData, card, cardScale);
  const bundled = ends !== undefined;
  const { x: labelX, y: labelY } = place ?? at;

  const strokeColor = (style?.stroke as string) ?? C.border;
  const strokeWidth = (style?.strokeWidth as number) ?? 1.5;
  // Pointing at one end of a bundled link shows where it goes along the trunk,
  // unless a selection, path, cycle or search has faded it
  const traced = bundled && hovered && !edgeData!.faded;
  const drawnStyle: CSSProperties = { ...style, ...(traced ? { stroke: edgeAccentColor(edgeData!.edgeKind), strokeWidth: strokeWidth + 1, opacity: 1 } : {}), pointerEvents: 'none' };
  // The arrow belongs to the stretch that ends at the sheet read into
  const ownStretches = shared ? ends!.split(/ (?=M)/) : [edgePath];
  const lastStretch = ownStretches.pop();
  const endsShared = shared !== undefined && !(edgeData!.lanes as LinkLanes).target;

  return (
    <>
      {/* Invisible wide hit area for hover + click. `pointer-events="stroke"`
          makes the transparent stroke hit-testable across browsers — without
          it, Chromium/Firefox on Linux occasionally drop clicks on the edge. */}
      <path
        d={ends ?? edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        pointerEvents="stroke"
        onMouseMove={onMove}
        onMouseLeave={onLeave}
        style={{ cursor: 'default' }}
      />

      {/* Base visible edge */}
      {shared && (
        <path
          data-testid="shared-line"
          d={shared}
          // One width and one colour for all the links on it, so the last one drawn doesn't pass for the whole
          style={{ ...drawnStyle, strokeWidth: SHARED_WIDTH, ...(edgeData!.sharedStroke && !traced && !animated ? { stroke: edgeData!.sharedStroke as string } : {}) }}
          markerEnd={endsShared ? markerEnd as string : undefined}
          fill="none"
        />
      )}
      {/* The stretch out of the sheet that is read, by itself: a path of two parts could show an arrow at each */}
      {ownStretches.map((d) => <path key={d} d={d} style={drawnStyle} fill="none" />)}
      <path
        id={id}
        className="react-flow__edge-path"
        data-mark={edgeData?.mark as string | undefined}
        data-bundled={bundled ? '' : undefined}
        d={lastStretch}
        style={drawnStyle}
        markerEnd={endsShared ? undefined : markerEnd as string}
        fill="none"
      />

      {/* Bidirectional flow animation overlay */}
      {animated && (
        <>
          <path
            d={edgePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeDasharray="12 12"
            style={{
              animation: 'tangle-flow-fwd 0.6s linear infinite',
              opacity: 0.45,
            }}
          />
          <path
            d={edgePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeDasharray="12 12"
            style={{
              animation: 'tangle-flow-rev 0.6s linear infinite',
              opacity: 0.3,
            }}
          />
        </>
      )}

      {/* A traced link runs over the others on the line they share, which are drawn after it */}
      {shared && traced && (
        <EdgeLabelRenderer>
          <svg data-testid="traced-line" data-overlay width={1} height={1} style={{ position: 'absolute', overflow: 'visible', pointerEvents: 'none', zIndex: 5 }}>
            <path d={shared} fill="none" stroke={edgeAccentColor(edgeData!.edgeKind)} strokeWidth={SHARED_WIDTH + 1} />
          </svg>
        </EdgeLabelRenderer>
      )}

      {/* Count badge: on highlighted or hovered links with more than one reference */}
      {refCount > 1 && (edgeData?.highlighted === true || animated || hovered) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            data-testid="link-count"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none', // the link under it takes the pointer, or its tooltip would flicker
              zIndex: 10,
            }}
          >
            <div style={{
              background: C.bgPanel,
              border: `1px solid ${strokeColor}`,
              borderRadius: 99,
              padding: '2px 8px',
              fontSize: 10,
              fontWeight: 700,
              color: strokeColor,
              letterSpacing: '0.03em',
              boxShadow: 'var(--tg-card-shadow)',
              whiteSpace: 'nowrap',
            }}>
              {refCount.toLocaleString()}
            </div>
          </div>
        </EdgeLabelRenderer>
      )}

      {/* Hover tooltip */}
      {hovered && edgeData && (
        <EdgeLabelRenderer>
          <EdgeTooltip
            labelX={labelX}
            labelY={labelY}
            edgeData={edgeData}
            sourceNode={sourceNode}
            targetNode={targetNode}
            strokeColor={strokeColor}
          />
        </EdgeLabelRenderer>
      )}
    </>
  );
}

// Memoized so unaffected edges skip re-render on every selection change.
// React Flow rebuilds the edge array per selection but most edges' inputs are
// referentially equal, so shallow compare cheaply skips them.
export const WeightedEdge = memo(WeightedEdgeImpl);

/* ── Tooltip sub-component ─────────────────────────────────────────────────── */

function EdgeTooltip({
  labelX, labelY, edgeData, sourceNode, targetNode, strokeColor,
}: {
  labelX: number;
  labelY: number;
  edgeData: EdgeData;
  sourceNode: ReturnType<typeof useInternalNode>;
  targetNode: ReturnType<typeof useInternalNode>;
  strokeColor: string;
}) {
  const srcData = sourceNode?.internals?.userNode?.data as NodeData | undefined;
  const tgtData = targetNode?.internals?.userNode?.data as NodeData | undefined;
  const srcLabel = srcData?.sheetName ?? 'Unknown';
  const tgtLabel = tgtData?.sheetName ?? 'Unknown';
  const kindColor = edgeAccentColor(edgeData.edgeKind);
  const scale = useCardScale();

  // Collect first 3 unique cell references
  const cellRanges: string[] = [];
  for (const ref of edgeData.references) {
    for (const cell of ref.targetCells) {
      if (!cellRanges.includes(cell)) cellRanges.push(cell);
      if (cellRanges.length >= 3) break;
    }
    if (cellRanges.length >= 3) break;
  }
  const totalCells = edgeData.references.reduce((n, r) => n + r.targetCells.length, 0);
  const hasMore = totalCells > 3;

  // First formula, truncated; a chart or PivotTable has none, so its name
  const firstFormula = edgeData.references[0]?.formula || (edgeData.references[0]?.sourceCell ?? '');
  const formulaTruncated = firstFormula.length > 60
    ? firstFormula.slice(0, 57) + '...'
    : firstFormula;

  const kindLabel = EDGE_KINDS[edgeData.edgeKind].label;

  return (
    <div
      className="nodrag nopan"
      data-testid="link-tooltip"
      data-overlay
      style={{
        position: 'absolute',
        transformOrigin: '0 0',
        transform: `translate(${labelX}px, ${labelY}px) scale(${scale}) translate(-50%, calc(-100% - 12px))`,
        pointerEvents: 'none',
        zIndex: 200,
      }}
    >
      <div style={{
        background: C.bgPanel,
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: '10px 14px',
        minWidth: 200,
        maxWidth: 320,
        boxShadow: 'var(--tg-glass-shadow)',
      }}>
        {/* Source -> Target header */}
        <div style={{
          fontWeight: 700,
          fontSize: 13,
          color: C.textPrimary,
          marginBottom: 6,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{srcLabel}</span>
          <span style={{ color: strokeColor, flexShrink: 0 }}>→</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tgtLabel}</span>
        </div>

        {/* Kind badge + ref count */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{
            fontSize: 10,
            fontWeight: 600,
            color: kindColor,
            background: alpha(kindColor, 9),
            border: `1px solid ${alpha(kindColor, 20)}`,
            borderRadius: 6,
            padding: '1px 7px',
            letterSpacing: '0.02em',
          }}>
            {kindLabel}
          </span>
          <span style={{ fontSize: 11, color: C.textSecondary }}>
            {edgeData.refCount.toLocaleString()} ref{edgeData.refCount !== 1 ? 's' : ''}
          </span>
        </div>

        {edgeData.mark !== undefined && (
          <div style={{ fontSize: 11, fontWeight: 600, color: C.amber, marginBottom: 4 }}>
            {edgeData.mark === 'new' ? 'New in this version' : 'A formula behind it changed'}
          </div>
        )}

        {/* Cell ranges */}
        {cellRanges.length > 0 && (
          <div style={{ fontSize: 11, color: C.textSecondary, marginBottom: 4 }}>
            <span style={{ color: C.textMuted, marginRight: 4 }}>Cells:</span>
            {cellRanges.join(', ')}{hasMore ? ', ...' : ''}
          </div>
        )}

        {/* First formula */}
        {formulaTruncated && (
          <div style={{
            fontSize: 10,
            color: C.textMuted,
            fontFamily: 'var(--tg-font-mono)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}>
            {formulaTruncated}
          </div>
        )}
      </div>
    </div>
  );
}
