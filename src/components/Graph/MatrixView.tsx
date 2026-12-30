import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import type { Edge, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from '../../lib/graph';
import { buildMatrix, cellKey, type MatrixSort } from '../../lib/matrix';
import { distinguishingNames } from '../../lib/names';
import { C, compactCount, displayName } from './constants';
import { EDGE_KINDS, edgeAccentColor } from './edge-helpers';
import { isEdgeEmphasized, type Emphasis } from './emphasis';
import type { StatsWords } from './statsWords';
import { glassStyle, pressedStyle, toolbarButtonBaseStyle, toolbarRowStyle } from './toolbarStyles';

const SORTS: MatrixSort[] = ['workbook', 'links', 'depth'];

const ROW_HEAD = 190;
const COMPACT_ROW_HEAD = 116;
const COL_HEAD = 112;
/** How far left of its column a slanted name can start: its line height, turned. */
const COL_NAME_LEAN = 12;
const BAND_STRIP = 18;
/** Nearly solid, so cells don't show through the heads they scroll under. */
const SOLID = 'var(--tg-menu)';
const BAND = 'var(--tg-island, rgba(0,0,0,0.03))';
const cross: CSSProperties = { position: 'absolute', background: C.accentDim, pointerEvents: 'none' };

interface MatrixViewProps {
  nodes: Node<NodeData>[];
  /** Links to draw, already filtered by kind. */
  edges: Edge<EdgeData>[];
  selectedEdgeId: string | null;
  onSelectEdge: (edgeId: string) => void;
  /** The graph's active highlight (path, search, cycle or focus); what it leaves out fades. */
  emphasis: Emphasis | null;
  /** What the loaded files are made of: sheets in workbooks, or objects in databases. */
  words: Pick<StatsWords, 'excel' | 'file' | 'sheet' | 'loop'>;
  /** On a phone the sheets' names take less of the width. */
  compact: boolean;
  /** The heading and sort buttons stay above the grid; in a small window they scroll away with it. */
  pinHeading: boolean;
  style: CSSProperties;
}

/** How a cell reads: a query's write edge runs from the query (column) into the table (row). */
function relation(kind: EdgeData['edgeKind'] | undefined, row: string, col: string): string {
  return kind === 'writes' ? `${col} writes ${row}` : `${row} reads ${col}`;
}

/** Room one capital letter takes along the strip that names each workbook. */
const BAND_CHAR = 6.6;

/** What a workbook's strip says: its name, or when that is too long the part that tells it from the others, or nothing when only a letter or two would show. */
function bandLabel(workbookName: string, short: string | undefined, length: number): string {
  const name = workbookName.replace(/\.(xls[xmb]?|xlt[xm]?|xlam?|accdb|mdb)$/i, '');
  if (length < BAND_CHAR * 5) return '';
  return name.length * BAND_CHAR > length ? short ?? name : name;
}

/** Who reads whom: one row and one column per sheet; a filled cell means the row reads from the column. */
export function MatrixView({ nodes, edges, selectedEdgeId, onSelectEdge, emphasis, words, compact, pinHeading, style }: MatrixViewProps) {
  const [sort, setSort] = useState<MatrixSort>('workbook');
  const [hoverAt, setHover] = useState<{ row: number; col: number } | null>(null);
  const matrix = useMemo(() => buildMatrix(nodes, edges, sort), [nodes, edges, sort]);
  const { order, cells, bands, reads, readBy } = matrix;
  const shortNames = useMemo(() => distinguishingNames(bands.map((b) => b.workbookName)), [bands]);
  const sortLabel: Record<MatrixSort, string> = { workbook: words.file[0].toUpperCase() + words.file.slice(1), links: 'Most links', depth: 'Depth' };
  const n = order.length;
  // A hover kept from a larger matrix (a filter just removed sheets) is dropped, not looked up.
  const hover = hoverAt && hoverAt.row < n && hoverAt.col < n ? hoverAt : null;
  const S = Math.max(18, Math.min(44, Math.floor(560 / Math.max(n, 1))));
  const inset = S > 30 ? 3 : 1.5;
  const gridW = n * S;
  const rowHead = compact ? COMPACT_ROW_HEAD : ROW_HEAD;
  const margin = compact ? 12 : 24;
  const left = BAND_STRIP + rowHead;

  const viewRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // Data flows from the first sheets to later ones, so the corner a big matrix opens on is often empty.
  // Bring in the picked link, or the first link when none is in view; once per
  // set of links and pick, so scrolling away stays possible.
  const shown = useRef({ links: '', picked: null as string | null });
  useLayoutEffect(() => {
    const view = viewRef.current;
    const box = view?.getBoundingClientRect();
    const grid = gridRef.current?.getBoundingClientRect();
    if (!view || !box || !grid) return;
    const links = JSON.stringify([order.map((node) => node.id), [...cells.keys()]]);
    const pickedNow = selectedEdgeId !== shown.current.picked;
    if (!pickedNow && links === shown.current.links) return;
    shown.current = { links, picked: selectedEdgeId };
    const at = new Map(order.map((node, i) => [node.id, i]));
    const places = [...cells.values()].flatMap((cell) => {
      const row = at.get(cell.reader);
      const col = at.get(cell.source);
      return row === undefined || col === undefined ? [] : [{ row, col, picked: cell.edgeId === selectedEdgeId }];
    });
    // Where the grid shows, clear of the names along its top and left
    const room = { left: box.left + left, right: box.left + view.clientWidth, top: box.top + COL_HEAD, bottom: box.top + view.clientHeight };
    const inView = ({ row, col }: { row: number; col: number }) =>
      grid.left + col * S >= room.left && grid.left + (col + 1) * S <= room.right && grid.top + row * S >= room.top && grid.top + (row + 1) * S <= room.bottom;
    const picked = pickedNow ? places.find((p) => p.picked) : undefined;
    if (picked ? inView(picked) : places.some(inView)) return;
    const to = picked ?? places.sort((a, b) => a.row - b.row || a.col - b.col)[0];
    if (!to) return;
    // Two rows or columns of what comes before it, where there is room for them
    const lead = (space: number) => Math.max(0, Math.min(2 * S, space - S));
    if (grid.top + to.row * S < room.top || grid.top + (to.row + 1) * S > room.bottom) view.scrollTop += grid.top + to.row * S - room.top - lead(room.bottom - room.top);
    if (grid.left + to.col * S < room.left || grid.left + (to.col + 1) * S > room.right) view.scrollLeft += grid.left + to.col * S - room.left - lead(room.right - room.left);
  }, [order, cells, selectedEdgeId, S, left]);

  const onGridMove = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const col = Math.floor((e.clientX - box.left) / S);
    const row = Math.floor((e.clientY - box.top) / S);
    if (row < 0 || col < 0 || row >= n || col >= n) return setHover(null);
    if (hover?.row !== row || hover?.col !== col) setHover({ row, col });
  };

  const faded = (id: string) => emphasis !== null && !emphasis.nodeIds.has(id);
  const hoverCell = hover ? cells.get(cellKey(order[hover.row].id, order[hover.col].id)) : undefined;

  // Only filled cells are drawn, from an id-to-position index, and not again on every hover move.
  const grid = useMemo(() => {
    const at = new Map(order.map((node, i) => [node.id, i]));
    const out = [];
    for (const cell of cells.values()) {
      const i = at.get(cell.reader);
      const j = at.get(cell.source);
      if (i === undefined || j === undefined) continue;
      const on = cell.edgeId === selectedEdgeId;
      const dimmed = emphasis !== null && !isEdgeEmphasized(emphasis, { id: cell.edgeId, source: cell.source, target: cell.reader });
      const label = `${relation(cell.kind, displayName(order[i].data), displayName(order[j].data))}, ${cell.refCount.toLocaleString()} reference${cell.refCount === 1 ? '' : 's'}`;
      out.push(
        <button
          type="button"
          key={cell.edgeId}
          data-testid="matrix-cell"
          aria-label={label}
          aria-pressed={on}
          onClick={() => onSelectEdge(cell.edgeId)}
          style={{
            position: 'absolute', left: j * S + inset, top: i * S + inset, width: S - 2 * inset, height: S - 2 * inset,
            padding: 0, border: 0, borderRadius: S > 30 ? 10 : 4, cursor: 'pointer',
            background: edgeAccentColor(cell.kind), color: '#fff', fontSize: S > 30 ? 13 : 10, fontWeight: 700,
            outline: cell.circular ? `2px dashed ${C.amber}` : 'none', outlineOffset: 2,
            boxShadow: on ? `0 0 0 2px ${C.bg}, 0 0 0 4px ${C.accent}` : '0 2px 6px rgba(0,0,0,0.12)',
            opacity: dimmed ? 0.3 : 1,
          }}
        >
          {S >= 24 ? compactCount(cell.refCount) : ''}
        </button>,
      );
    }
    return out;
  }, [cells, order, S, inset, selectedEdgeId, emphasis, onSelectEdge]);

  const heading = (
    <div style={{ padding: `20px ${margin}px ${pinHeading ? 8 : 0}px`, flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, letterSpacing: '-0.01em', color: C.textPrimary }}>Who reads whom</h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: C.textSecondary, textWrap: 'balance' }}>
            {words.excel
              ? "Each row is a sheet. A filled cell means that row's formulas read from the column's sheet."
              : "Each row is a table or query. A filled cell means it reads from the column's, or that the column's query writes to it."}
          </p>
        </div>
        <div role="group" aria-label="Sort rows" style={{ ...toolbarRowStyle, padding: 3, flexWrap: 'wrap' }}>
          {SORTS.map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={sort === s}
              onClick={() => setSort(s)}
              style={{ ...toolbarButtonBaseStyle, ...(sort === s ? pressedStyle : { background: 'transparent', color: C.textSecondary }) }}
            >
              {sortLabel[s]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ ...glassStyle, background: SOLID, borderRadius: 24, overflow: 'hidden', display: 'flex', flexDirection: 'column', ...style }}>
      {pinHeading && heading}
      <div ref={viewRef} data-testid="matrix-view" style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'auto' }}>
        {!pinHeading && heading}
        <div style={{ position: 'relative', margin: `${pinHeading ? 0 : 8}px ${margin}px 24px`, width: left + gridW + 88 }}>
          {/* Column heads stay in view while the rows scroll under them */}
          <div data-testid="matrix-heads" style={{ position: 'sticky', top: 0, zIndex: 3, height: COL_HEAD, background: SOLID, borderRadius: 10 }}>
            {hover && <div aria-hidden="true" style={{ ...cross, left: left + hover.col * S, top: 0, width: S, height: COL_HEAD, borderRadius: '8px 8px 0 0' }} />}
            {order.map((c, i) => {
              const on = hover?.col === i;
              return (
                <div
                  key={c.id}
                  data-testid="matrix-col"
                  style={{
                    position: 'absolute', left: left + i * S + S / 2 - 6, top: COL_HEAD - 14, width: COL_HEAD + 20, height: 14,
                    transformOrigin: '0 100%', transform: 'rotate(-55deg)', fontSize: S >= 30 ? 12 : 10,
                    fontWeight: on ? 700 : 500, color: on ? C.textPrimary : C.textSecondary, whiteSpace: 'nowrap',
                    overflow: 'hidden', textOverflow: 'ellipsis', opacity: faded(c.id) ? 0.35 : 1, pointerEvents: 'none',
                  }}
                >
                  {displayName(c.data)}
                </div>
              );
            })}
            <div style={{ position: 'absolute', left: left + gridW + 6, top: COL_HEAD - 18, width: 44, textAlign: 'center', fontSize: 11, color: C.textMuted }}>Reads</div>
            {/* The corner covers column names sliding left past the row heads. It stops short of the first
                column, whose slanted name starts a little to the left of its cells. */}
            <div style={{ position: 'sticky', left: 0, width: left - COL_NAME_LEAN, height: COL_HEAD, background: SOLID, borderRadius: 10 }} />
          </div>

          <div style={{ position: 'relative', height: n * S + 28 }}>
            {bands.map((b, i) => i % 2 === 0 && (
              <div key={b.workbookName} aria-hidden="true" style={{ position: 'absolute', left, top: b.start * S, width: gridW, height: b.count * S, background: BAND }} />
            ))}

            {/* Row heads stay in view while the columns scroll under them */}
            <div style={{ position: 'sticky', left: 0, zIndex: 2, width: left, height: n * S + 28, background: SOLID }}>
              {bands.map((b, i) => (
                <div key={b.workbookName} style={{ position: 'absolute', left: 0, top: b.start * S, width: left, height: b.count * S, borderRadius: '10px 0 0 10px', background: i % 2 ? 'transparent' : BAND }}>
                  <div
                    title={b.workbookName}
                    style={{
                      width: BAND_STRIP, height: '100%',
                      writingMode: 'vertical-rl', transform: 'rotate(180deg)', textAlign: 'center', overflow: 'hidden',
                      whiteSpace: 'nowrap', textOverflow: 'ellipsis', fontSize: 9, fontWeight: 600, letterSpacing: 0.4,
                      textTransform: 'uppercase', color: b.external ? C.amber : C.textMuted,
                    }}
                  >
                    {bandLabel(b.workbookName, shortNames.get(b.workbookName), b.count * S)}
                  </div>
                </div>
              ))}
              {hover && <div aria-hidden="true" style={{ ...cross, left: BAND_STRIP, top: hover.row * S, width: rowHead, height: S, borderRadius: '8px 0 0 8px' }} />}
              {order.map((r, i) => {
                const on = hover?.row === i;
                return (
                  <div
                    key={r.id}
                    data-testid="matrix-row"
                    title={`${r.data.label} · ${r.data.workbookName}`}
                    style={{
                      position: 'absolute', left: BAND_STRIP, top: i * S, width: rowHead - 12, height: S, opacity: faded(r.id) ? 0.35 : 1,
                      display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-end', overflow: 'hidden',
                    }}
                  >
                    <span style={{ maxWidth: '100%', fontSize: S >= 30 ? 13 : 11, fontWeight: on ? 700 : 600, color: on ? C.textPrimary : C.textSecondary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {displayName(r.data)}
                    </span>
                    {S >= 40 && (
                      <span style={{ maxWidth: '100%', fontSize: 11, color: C.textMuted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.data.workbookName}</span>
                    )}
                  </div>
                );
              })}
              <div style={{ position: 'absolute', left: BAND_STRIP, top: n * S + 6, width: rowHead - 12, textAlign: 'right', fontSize: 11, color: C.textMuted }}>Read by</div>
            </div>

            {/* Hover cross-hair over the grid */}
            {hover && (
              <>
                <div aria-hidden="true" style={{ ...cross, left, top: hover.row * S, width: gridW, height: S, borderRadius: '0 8px 8px 0' }} />
                <div aria-hidden="true" style={{ ...cross, left: left + hover.col * S, top: 0, width: S, height: n * S, borderRadius: '0 0 8px 8px' }} />
              </>
            )}

            {/* Grid: empty cells are a background pattern, so a big model stays light */}
            <div
              ref={gridRef}
              onMouseMove={onGridMove}
              onMouseLeave={() => setHover(null)}
              style={{
                position: 'absolute', left, top: 0, width: gridW, height: n * S, borderRadius: 6,
                backgroundImage: `linear-gradient(to right, ${C.border} 1px, transparent 1px), linear-gradient(to bottom, ${C.border} 1px, transparent 1px)`,
                backgroundSize: `${S}px ${S}px`,
                boxShadow: `inset 0 0 0 1px ${C.border}`,
              }}
            >
              {grid}
            </div>

            {/* Row and column totals */}
            {order.map((node, i) => (
              <div key={node.id}>
                <div style={{ position: 'absolute', left: left + gridW + 6, top: i * S, width: 44, height: S, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: C.textSecondary, opacity: faded(node.id) ? 0.35 : 1 }}>
                  {reads.get(node.id) ?? '·'}
                </div>
                <div style={{ position: 'absolute', left: left + i * S, top: n * S + 6, width: S, textAlign: 'center', fontSize: 10, color: C.textSecondary }}>
                  {readBy.get(node.id) ?? '·'}
                </div>
              </div>
            ))}

            {/* Tooltip */}
            {hover && (
              <div
                role="status"
                style={{
                  ...glassStyle, background: SOLID, position: 'absolute', zIndex: 4, pointerEvents: 'none', width: 220, padding: '9px 12px', borderRadius: 12,
                  left: Math.min(left + (hover.col + 1) * S + 8, left + gridW - 100), top: hover.row * S - 4,
                  display: 'flex', flexDirection: 'column', gap: 2,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, color: C.textPrimary }}>
                  {relation(hoverCell?.kind, displayName(order[hover.row].data), displayName(order[hover.col].data))}
                </span>
                <span style={{ fontSize: 11, color: C.textSecondary }}>
                  {hoverCell
                    ? `${hoverCell.refCount.toLocaleString()} reference${hoverCell.refCount === 1 ? '' : 's'} · ${EDGE_KINDS[hoverCell.kind].label}${hoverCell.circular ? ` · ${words.loop}` : ''}`
                    : hover.row === hover.col ? `Same ${words.sheet}` : 'No link'}
                </span>
              </div>
            )}
          </div>
        </div>

        <p style={{ margin: `0 ${margin}px 20px`, fontSize: 12, color: C.textMuted }}>
          Hover a cell to trace its row and column. {words.excel ? 'Click a filled cell to see its formulas.' : 'Click a filled cell for its details.'} Dashed rings mark {words.sheet}s that read each other in a loop.
        </p>
      </div>
    </div>
  );
}
