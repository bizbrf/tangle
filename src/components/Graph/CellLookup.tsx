// Look up a cell of the selected sheet: the formulas that read it, on the sheet itself and on others, and what it reads.

import { useMemo, useState } from 'react';
import type { Edge } from '@xyflow/react';
import type { OwnFormulas } from '../../types';
import type { FormulaGroup } from '../../lib/formulaGroups';
import type { EdgeData } from '../../lib/graph';
import { boxRange } from '../../lib/cellGraph';
import { parseCells, traceCells, type CellLinks } from '../../lib/cellLinks';
import { traceOwn } from '../../lib/ownFormulas';
import { C } from './constants';
import { FormulaCard } from './LinkFormulas';
import { noteStyle, pillStyle } from './paneStyles';

/** Formulas shown per sheet before "Show all". */
const SHOWN = 3;
/** Sheets shown before "Show all". */
const SHEETS = 5;

const hintStyle = { ...noteStyle, color: C.textMuted, margin: '6px 4px 0' };

export function CellLookup({ nodeId, value, onChange, edges, own, sheetLabel, onOpenLink, traceOn }: {
  nodeId: string;
  /** The cell or range as typed. */
  value: string;
  onChange: (value: string) => void;
  edges: Edge<EdgeData>[];
  /** The sheet's formulas that read the sheet itself. */
  own?: OwnFormulas;
  /** What to call a linked sheet, and its workbook when that is another one. */
  sheetLabel: (nodeId: string) => { name: string; workbook: string | null };
  onOpenLink?: (edgeId: string) => void;
  /** Looks up cells of another sheet; undefined for one whose cells can't be. */
  traceOn: (nodeId: string) => ((cells: string) => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const box = useMemo(() => parseCells(value), [value]);
  const trace = useMemo(() => (box ? traceCells(nodeId, box, edges) : null), [box, nodeId, edges]);
  const onSheet = useMemo(() => (box ? traceOwn(own, box) : null), [box, own]);
  const cells = box ? boxRange(box) : '';
  const one = /^[A-Z]+\d+$/.test(cells);

  const here = traceOn(nodeId);
  const heading = (title: string, onThis: number, others: number) => {
    const rest = `${others.toLocaleString()} ${onThis ? 'other' : 'sheet'}${others === 1 ? '' : 's'}`;
    const where = onThis && others ? `this sheet and ${rest}` : onThis ? 'this sheet' : rest;
    return `${cells} ${title === 'Reads' ? (one ? 'reads' : 'read') : one ? 'is read by' : 'are read by'} ${where}`;
  };

  const sheets = (title: string, links: CellLinks[], own: FormulaGroup[]) => links.length + own.length > 0 && (
    <div data-testid={`cell-${title === 'Reads' ? 'reads' : 'read-by'}`} style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: C.textSecondary, marginLeft: 4 }}>{heading(title, own.length, links.length)}</div>
      {own.length > 0 && (
        <div data-testid={title === 'Reads' ? 'own-reads' : 'own-read-by'} style={{ marginTop: links.length > 0 ? 8 : 0 }}>
          {links.length > 0 && <div style={{ fontSize: 12, color: C.textPrimary, padding: '0 4px' }}>This sheet</div>}
          <FormulaCard key={cells} groups={own} limit={SHOWN} {...(title === 'Reads' ? { lookUpReads: here } : { lookUpCells: () => here })} />
        </div>
      )}
      {links.slice(0, expanded ? undefined : SHEETS).map((link) => {
        const { name, workbook } = sheetLabel(link.id);
        return (
          <div key={link.id} style={{ marginTop: 8 }}>
            <button
              type="button"
              onClick={() => onOpenLink?.(link.edgeId)}
              title="Show this link on the graph"
              style={{ display: 'block', border: 0, padding: '0 4px', background: 'transparent', font: 'inherit', fontSize: 12, textAlign: 'left', cursor: 'pointer', color: C.accent, overflowWrap: 'anywhere' }}
            >
              {name}
              {workbook && <span style={{ color: C.textMuted, fontSize: 11 }}> · {workbook}</span>}
            </button>
            <FormulaCard key={cells} groups={link.formulas} limit={SHOWN} {...(title === 'Reads' ? { lookUpReads: traceOn(link.id) } : { lookUpCells: () => traceOn(link.id) })} />
          </div>
        );
      })}
      {links.length > SHEETS && (
        <button type="button" onClick={() => setExpanded((on) => !on)} style={{ ...pillStyle, marginTop: 8, marginLeft: 4 }}>
          {expanded ? 'Show fewer' : `Show all ${links.length.toLocaleString()} sheets`}
        </button>
      )}
    </div>
  );

  return (
    <section data-testid="cell-lookup" aria-label="Look up a cell">
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, borderRadius: 14, background: C.surface, padding: '0 6px 0 12px', height: 40 }}>
        <span style={{ fontSize: 12, color: C.textPrimary, whiteSpace: 'nowrap', flex: 1 }}>Look up a cell</span>
        <input
          type="text"
          data-testid="cell-lookup-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            if (value) onChange('');
            else e.currentTarget.blur();
          }}
          placeholder="B4 or B4:D9"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          aria-label="Cell or range on this sheet, such as B4 or B4:D9"
          style={{ width: 116, height: 28, boxSizing: 'border-box', border: `1px solid ${C.border}`, borderRadius: 9, padding: '0 9px', background: C.surfaceHi, fontFamily: 'var(--tg-font-mono)', fontSize: 12, color: C.textPrimary, caretColor: C.accent }}
        />
      </label>
      <div aria-live="polite">
        {value.trim() && !trace && <div style={hintStyle}>Type a cell or range, such as B4 or B4:D9.</div>}
        {trace && onSheet && (
          <>
            {trace.readBy.length + onSheet.readBy.length === 0 && <div style={hintStyle}>No formula reads {cells}.</div>}
            {sheets('Read by', trace.readBy, onSheet.readBy)}
            {sheets('Reads', trace.reads, onSheet.reads)}
            {own?.cut && <div style={hintStyle}>This sheet has too many different formulas to keep them all, so some that read it here may be missing.</div>}
            {trace.unsure > 0 && (
              <div style={hintStyle}>
                {trace.unsure === 1 ? '1 formula reads' : `${trace.unsure.toLocaleString()} formulas read`} this sheet through a name whose cells aren’t known, so {trace.unsure === 1 ? 'it isn’t' : 'they aren’t'} listed.
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
