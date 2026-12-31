import { Fragment, memo, useCallback, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { NodeData } from '../../lib/graph';
import { CAPSULE_H, CAPSULE_W } from '../../lib/islands';
import { hubLabel } from '../../lib/hubs';
import { C, accessColor, accessLabel, compactCount, nodeAccent, nodeKind } from './constants';
import { CARD_W, SheetCardContext, useCardScale, usePeekToLeft, usePeekLift } from './sheetCard';
import { pointerMoved } from './pointer';


function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Title, the number shown at the right of the capsule, and the lines under it when it opens. */
function describe(data: NodeData) {
  const kind = nodeKind(data);
  const links = `reads ${data.incomingCount} · feeds ${data.outgoingCount}`;
  switch (kind) {
    case 'table':
      return { title: data.tableName ?? data.label, badge: '', where: `Table in ${data.workbookName}`, meta: `${data.tableRef ?? ''} · ${links}` };
    case 'named-range':
      return { title: data.namedRangeName ?? data.label, badge: '', where: `Named range in ${data.workbookName}`, meta: `${data.namedRangeRef ?? ''} · ${links}` };
    case 'file':
      return { title: data.label, badge: '', where: data.workbookName, meta: ['Not loaded', ...(data.outgoingCount > 0 ? [`feeds ${data.outgoingCount}`] : []), ...(data.incomingCount > 0 ? [`written by ${data.incomingCount}`] : [])].join(' · ') };
    case 'workbook':
      return { title: data.label, badge: String(data.sheetCount ?? ''), where: data.workbookName, meta: `${plural(data.sheetCount ?? 0, 'sheet')} · ${links}` };
    default: {
      if (data.access) {
        // A query can also write, so counted the way its details count them, not as reads and feeds
        return { title: data.sheetName, badge: '', where: data.workbookName, meta: `${plural(data.incomingCount, 'link')} in · ${data.outgoingCount} out` };
      }
      const formulas = data.workload?.totalFormulas ?? 0;
      return {
        title: data.sheetName,
        badge: formulas > 0 ? compactCount(formulas) : '',
        where: data.workbookName,
        meta: `${data.isExternal ? 'Not loaded' : formulas > 0 ? `${formulas.toLocaleString()} formula${formulas === 1 ? '' : 's'}` : 'No formulas'} · ${links}`,
      };
    }
  }
}

/** Stands on a hub's side for its fan of faded links: "38 →" for a sheet 38 others read. */
function HubChip({ side, count, access }: { side: 'feeds' | 'reads'; count: number; access: boolean }) {
  const what = hubLabel(side, count, access);
  return (
    <span
      data-testid="hub-chip"
      title={`${what}. Hover or select to light the links.`}
      aria-label={what}
      style={{
        position: 'absolute', top: '50%', transform: 'translateY(-50%)', ...(side === 'feeds' ? { left: 'calc(100% - 7px)' } : { right: 'calc(100% - 7px)' }),
        height: 18, padding: '0 6px', boxSizing: 'border-box', borderRadius: 9, display: 'flex', alignItems: 'center',
        background: C.textSecondary, color: C.surface, fontSize: 10, fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
      }}
    >
      {side === 'feeds' ? `${count}\u2192` : `\u2192${count}`}
    </span>
  );
}

/** On the corner of a sheet that the Changes pane lists. */
function ChangedMark({ count }: { count: number }) {
  const what = `${plural(count, 'change')} in the new version`;
  return (
    <span
      data-testid="changed-mark"
      title={what}
      aria-label={what}
      style={{
        position: 'absolute', top: -8, right: 10, height: 18, minWidth: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 9, zIndex: 3,
        display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 0 2px ${C.surface}`,
        background: C.amber, color: C.surface, fontSize: 11, fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
      }}
    >
      {compactCount(count)}
    </span>
  );
}

/** A name too long for one line wraps onto a second inside the capsule, and is cut only after that. A line is tall enough for g and y, which overflow would cut. */
const nameStyle: CSSProperties = {
  minWidth: 0, fontSize: 13, fontWeight: 600, lineHeight: 1.25, whiteSpace: 'normal', overflowWrap: 'anywhere',
  overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2,
};

/** With the file's name under it, a sheet's name keeps to one line. */
const oneLine: CSSProperties = { display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

/** The name with places it may wrap: after _ - and ., and where camelCase starts a word (qryUnmapped|Accounts). */
function breakable(name: string) {
  return name.split(/(?<=[_.-])(?=.)|(?<=\p{Ll})(?=\p{Lu})/u).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);
}

const hiddenHandle: CSSProperties = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0, pointerEvents: 'none' };

const stop = (e: MouseEvent) => e.stopPropagation();

/** The box a capsule opens into: a peek while hovered, a card once selected. Readable at any zoom. */
function CardFrame({ nodeId, open, children }: { nodeId: string; open: boolean; children: ReactNode }) {
  const { rightInset, focusNodeId } = useContext(SheetCardContext);
  const scale = useCardScale(true, open && nodeId === focusNodeId);
  // A selected sheet's card slides into view with the canvas; a peek stays put, so near the pane it opens to the left and near the bottom it starts higher
  const toLeft = usePeekToLeft(nodeId, rightInset) && !open;
  const boxRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  // Long names wrap, so how tall it is shows only once it is drawn
  useLayoutEffect(() => setHeight(boxRef.current?.offsetHeight ?? 0), [children]);
  const lift = usePeekLift(nodeId, height);
  return (
    <div
      ref={boxRef}
      data-testid={open ? 'sheet-card' : 'sheet-peek'}
      className={open ? 'nodrag nopan' : undefined}
      onClick={open ? stop : undefined}
      style={{
        position: 'absolute', [toLeft ? 'right' : 'left']: 0, top: open ? 0 : -lift, width: CARD_W, zIndex: 2,
        transform: `scale(${scale})`, transformOrigin: toLeft ? '100% 0' : '0 0',
        boxSizing: 'border-box', borderRadius: open ? 22 : CAPSULE_H / 2,
        background: C.surface,
        boxShadow: open
          ? `0 0 0 2px ${C.accent}, 0 24px 60px rgba(0,0,0,0.18)`
          : `0 0 0 1.5px ${C.accent}, 0 12px 32px rgba(0,0,0,0.14)`,
        // The pointer goes through a peek to the capsules around, so it never blocks the way to them
        pointerEvents: open ? 'auto' : 'none',
        cursor: 'default',
      }}
    >
      {children}
    </div>
  );
}

/** A sheet as a capsule. Hovering peeks at its details; selecting it alone opens a compact card. */
function SheetNodeImpl({ id, data, selected }: NodeProps<Node<NodeData>>) {
  const [hovered, setHovered] = useState(false);
  // Only a pointer that moves peeks: a sheet sliding under a resting one would open there
  const onMove = useCallback(() => { if (pointerMoved()) setHovered(true); }, []);
  const card = useContext(SheetCardContext);
  const kind = nodeKind(data);
  const accent = data.access ? accessColor(data.access) : nodeAccent(data).color;
  const { title, badge, where, meta } = describe(data);
  const open = card.cardNodeId === id;
  const peek = hovered && !open;
  const covered = (peek || open) && !card.exporting; // the card has its own background and ring; the capsule's corners would show around it
  const focused = card.focusNodeId === id;
  const hub = card.hubs.get(id);
  const changes = card.changed.get(id);

  // Off the islands, a sheet whose name others share says which file it is in
  const hint = card.onIslands ? undefined : data.nameHint;

  const row = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: CAPSULE_H, padding: '0 14px', boxSizing: 'border-box' }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: kind === 'table' || kind === 'named-range' ? 2 : '50%', flexShrink: 0, background: accent }} />
      <span title={data.nameHint ? `${title} · ${data.workbookName}` : title} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <span data-testid="sheet-name" style={{ ...nameStyle, ...(hint ? oneLine : {}), color: C.textPrimary }}>{hint ? title : breakable(title)}</span>
        {hint && <span data-testid="name-hint" style={{ ...oneLine, fontSize: 10.5, lineHeight: 1.2, fontWeight: 500, color: C.textMuted }}>{hint}</span>}
      </span>
      {badge && <span style={{ fontSize: 12, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{badge}</span>}
    </div>
  );

  return (
    <div
      data-testid="sheet-node"
      className="nopan"
      data-kind={kind}
      onMouseMove={onMove}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative',
        width: CAPSULE_W,
        height: CAPSULE_H,
        boxSizing: 'border-box',
        borderRadius: CAPSULE_H / 2,
        background: covered ? 'transparent' : C.surface,
        border: kind === 'file' ? `1.5px dashed ${covered ? 'transparent' : accent}` : 'none',
        boxShadow: covered ? 'none' : selected ? `0 0 0 2px ${C.accent}, var(--tg-card-shadow)` : 'var(--tg-card-shadow)',
        cursor: 'pointer',
      }}
    >
      <Handle type="target" position={Position.Left} style={hiddenHandle} />
      {row}
      <Handle type="source" position={Position.Right} style={hiddenHandle} />
      {hub?.reads !== undefined && <HubChip side="reads" count={hub.reads} access={!!data.access} />}
      {hub?.feeds !== undefined && <HubChip side="feeds" count={hub.feeds} access={!!data.access} />}

      {changes !== undefined && !covered && <ChangedMark count={changes} />}
      {covered && (
        <CardFrame nodeId={id} open={open}>
          {row}
          <div style={{ padding: '0 14px 12px 29px', marginTop: -4, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: C.textSecondary }}>
            <span style={{ overflowWrap: 'anywhere' }}>{where}</span>
            {data.access && (
              <span data-testid="access-chip" style={{ fontWeight: 600, color: accessColor(data.access) }}>{accessLabel(data.access)}</span>
            )}
            <span>{meta}</span>
            {changes !== undefined && <span style={{ color: C.amber, fontWeight: 600 }}>{plural(changes, 'change')} in the new version</span>}
            {peek && <span style={{ color: C.accent }}>Click for details</span>}
          </div>
          {open && (
            <div style={{ display: 'flex', gap: 6, padding: '0 14px 12px' }}>
              {!focused && (
                <button
                  type="button"
                  onClick={(e) => { stop(e); card.onFocus(id); }}
                  style={{
                    flex: 1.3, height: 30, border: 0, borderRadius: 15, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    fontSize: 12, fontWeight: 600, background: C.accent, color: 'var(--tg-on-accent)',
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
                    <circle cx="12" cy="12" r="3.5" /><path d="M2 12h5M17 12h5M4 6l4 3M4 18l4-3M20 6l-4 3M20 18l-4-3" />
                  </svg>
                  Focus
                </button>
              )}
              <button
                type="button"
                onClick={(e) => { stop(e); card.onClose(); }}
                style={{ flex: 1, height: 30, border: 0, borderRadius: 15, cursor: 'pointer', fontSize: 12, fontWeight: 600, background: C.surfaceHi, color: C.textPrimary }}
              >
                Close
              </button>
            </div>
          )}
        </CardFrame>
      )}
    </div>
  );
}

// Memoized so unchanged nodes skip re-render on selection events.
export const SheetNode = memo(SheetNodeImpl);
