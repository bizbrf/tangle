// The formulas behind a link, or the ones that read a cell; copies of one formula shown once.

import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { EdgeReference } from '../../types';
import { WHOLE_SHEET } from '../../lib/cellGraph';
import { addressBox, groupFormulas, type FormulaGroup } from '../../lib/formulaGroups';
import { C } from './constants';
import { noteStyle, pillStyle } from './paneStyles';

/** Entries shown before "Show all". */
const SHOWN = 10;
/** Ranges named per entry until the rest are asked for. */
const RANGES = 4;

const inlineButton: CSSProperties = { border: 0, padding: 0, background: 'transparent', font: 'inherit', color: C.accent, cursor: 'pointer' };

/** Looks cells up on their sheet; undefined where they can't be. */
type LookUp = ((cells: string) => void) | undefined;

function Line({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 6, fontSize: 11, lineHeight: 1.5, color: C.textMuted }}>
      {label && <span style={{ width: 34, flexShrink: 0 }}>{label}</span>}
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</span>
    </div>
  );
}

function Ranges({ label, ranges, note, lookUp }: { label?: string; ranges: string[]; note?: string; lookUp?: LookUp }) {
  const [all, setAll] = useState(false);
  const more = all ? 0 : ranges.length - RANGES;
  return (
    <Line label={label}>
      <span style={{ fontFamily: 'var(--tg-font-mono)', color: C.textSecondary }}>
        {ranges.slice(0, all ? undefined : RANGES).map((range, i) => (
          <Fragment key={range}>
            {i > 0 && ', '}
            {lookUp && range !== WHOLE_SHEET && addressBox(range)
              ? <button type="button" onClick={() => lookUp(range)} title={`Look up ${range} on its sheet`} style={inlineButton}>{range}</button>
              : range === WHOLE_SHEET ? 'the whole sheet' : range}
          </Fragment>
        ))}
      </span>
      {more > 0 && <> and <button type="button" onClick={() => setAll(true)} style={inlineButton}>{more.toLocaleString()} more</button></>}
      {note && ` · ${note}`}
    </Line>
  );
}

/** A card with one entry per formula: its text, the cells it is in and the cells it reads. */
export function FormulaCard({ groups, limit = SHOWN, sheetName, lookUpCells, lookUpReads }: {
  groups: FormulaGroup[];
  limit?: number;
  /** Given where the entries are on several sheets: what to call each. */
  sheetName?: (nodeId: string) => string;
  /** For the cells an entry is in. */
  lookUpCells?: (group: FormulaGroup) => LookUp;
  /** For the cells the entries read. */
  lookUpReads?: LookUp;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div style={{ borderRadius: 14, background: C.surface, padding: '0 12px', marginTop: 8 }}>
        {groups.slice(0, expanded ? undefined : limit).map((group, i) => {
          const inCells = group.reads.length > 0;
          return (
            <div key={i} data-testid="link-formula" style={{ padding: '10px 0', borderTop: i ? `1px solid ${C.border}` : 'none' }}>
              {/* A chart, a PivotTable or an Access linked table has no formula: its name stands in for it */}
              <div style={{ ...(group.formula ? { fontFamily: 'var(--tg-font-mono)', fontSize: 11 } : { fontSize: 12 }), color: C.textPrimary, overflowWrap: 'anywhere', lineHeight: 1.5, marginBottom: 6 }}>
                {group.formula || group.cells.join(', ')}
              </div>
              {sheetName && group.sheet && <Line label="On"><span style={{ color: C.textSecondary }}>{sheetName(group.sheet)}</span></Line>}
              {group.formula && <Ranges label={inCells ? 'In' : undefined} ranges={group.cells} note={group.count > 1 ? `${group.count.toLocaleString()} cells` : undefined} lookUp={lookUpCells?.(group)} />}
              {inCells && <Ranges label="Reads" ranges={group.reads} lookUp={lookUpReads} />}
            </div>
          );
        })}
      </div>
      {groups.length > limit && (
        <button type="button" onClick={() => setExpanded((on) => !on)} style={{ ...pillStyle, marginTop: 6, marginLeft: 4 }}>
          {expanded ? 'Show fewer' : `Show all ${groups.length.toLocaleString()}`}
        </button>
      )}
    </>
  );
}

export function LinkFormulas({ references, ...card }: { references: EdgeReference[] } & Pick<Parameters<typeof FormulaCard>[0], 'sheetName' | 'lookUpCells' | 'lookUpReads'>) {
  const groups = useMemo(() => groupFormulas(references), [references]);
  if (groups.length === 0) return null;
  return (
    <section data-testid="link-formulas" aria-label="What reads through this link">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '4px 0 0 4px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.textSecondary }}>{groups.every((g) => g.formula) ? 'Formulas' : 'Read by'}</span>
        <span style={{ fontSize: 11, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{groups.length.toLocaleString()}</span>
      </div>
      {groups.some((g) => g.count > 1) && (
        <div style={{ ...noteStyle, color: C.textMuted, marginLeft: 4 }}>A formula copied to other cells is shown once, as its first cell has it.</div>
      )}
      <FormulaCard groups={groups} {...card} />
    </section>
  );
}
