// The formulas behind the selected link, copies of one formula shown once.

import { useMemo, useState } from 'react';
import type { EdgeReference } from '../../types';
import { groupFormulas } from '../../lib/formulaGroups';
import { C } from './constants';
import { noteStyle, pillStyle } from './paneStyles';

/** Entries shown before "Show all". */
const SHOWN = 10;
/** Ranges named per entry; the rest are counted, and listed on hover. */
const RANGES = 4;

function Ranges({ label, ranges, note }: { label?: string; ranges: string[]; note?: string }) {
  const more = ranges.length - RANGES;
  return (
    <div title={more > 0 ? ranges.join(', ') : undefined} style={{ display: 'flex', gap: 6, fontSize: 11, lineHeight: 1.5, color: C.textMuted }}>
      {label && <span style={{ width: 34, flexShrink: 0 }}>{label}</span>}
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <span style={{ fontFamily: 'var(--tg-font-mono)', color: C.textSecondary }}>{ranges.slice(0, RANGES).join(', ')}</span>
        {more > 0 && ` and ${more.toLocaleString()} more`}
        {note && ` · ${note}`}
      </span>
    </div>
  );
}

export function LinkFormulas({ references }: { references: EdgeReference[] }) {
  const [expanded, setExpanded] = useState(false);
  const groups = useMemo(() => groupFormulas(references), [references]);
  if (groups.length === 0) return null;
  return (
    <section data-testid="link-formulas" aria-label="Formulas">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '4px 0 0 4px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.textSecondary }}>Formulas</span>
        <span style={{ fontSize: 11, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{groups.length.toLocaleString()}</span>
      </div>
      {groups.some((g) => g.count > 1) && (
        <div style={{ ...noteStyle, color: C.textMuted, marginLeft: 4 }}>A formula copied to other cells is shown once, as its first cell has it.</div>
      )}
      <div style={{ borderRadius: 14, background: C.surface, padding: '0 12px', marginTop: 8 }}>
        {groups.slice(0, expanded ? undefined : SHOWN).map((group, i) => {
          const inCells = group.reads.length > 0;
          return (
            <div key={i} data-testid="link-formula" style={{ padding: '10px 0', borderTop: i ? `1px solid ${C.border}` : 'none' }}>
              {group.formula && (
                <div style={{ fontFamily: 'var(--tg-font-mono)', fontSize: 11, color: C.textPrimary, overflowWrap: 'anywhere', lineHeight: 1.5, marginBottom: 6 }}>
                  {group.formula}
                </div>
              )}
              <Ranges label={inCells ? 'In' : undefined} ranges={group.cells} note={group.count > 1 ? `${group.count.toLocaleString()} cells` : undefined} />
              {inCells && <Ranges label="Reads" ranges={group.reads} />}
            </div>
          );
        })}
      </div>
      {groups.length > SHOWN && (
        <button type="button" onClick={() => setExpanded((on) => !on)} style={{ ...pillStyle, marginTop: 6, marginLeft: 4 }}>
          {expanded ? 'Show fewer' : `Show all ${groups.length.toLocaleString()}`}
        </button>
      )}
    </section>
  );
}
