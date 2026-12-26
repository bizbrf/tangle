// The parts the Problems and Changes panes share: a heading with buttons, and
// sections of clickable rows, long ones cut until asked for.

import { useState, type ReactNode } from 'react';
import { C } from './constants';
import { pillStyle } from './paneStyles';

/** Rows shown per section before "Show all"; the CSV always has every row. */
const SHOWN = 25;

export function PaneHeader({ title, onClose, onExport, exportTestId }: {
  title: string;
  onClose: () => void;
  /** Absent when there is nothing to export. */
  onExport?: () => void;
  exportTestId: string;
}) {
  const what = title.toLowerCase();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px' }}>
      <span style={{ flex: 1, fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: C.textPrimary }}>{title}</span>
      {onExport && (
        <button type="button" data-testid={exportTestId} onClick={onExport} title={`Download all ${what} as a CSV file`} style={pillStyle}>
          Export CSV
        </button>
      )}
      <button type="button" onClick={onClose} aria-label={`Hide ${what}`} title={`Hide ${what}`} style={pillStyle}>Hide</button>
    </div>
  );
}

export interface PaneRow {
  text: string;
  /** Beside the text: how many cells the row stands for. */
  aside?: string;
  /** Under the text. */
  note?: ReactNode;
  title?: string;
  /** Absent when there is nothing to show on the graph. */
  onClick?: () => void;
}

export function PaneSection({ testId, label, about, warn = false, rows, count = rows.length }: {
  testId: string;
  label: string;
  about: string;
  /** The section is about errors. */
  warn?: boolean;
  /** What there is, when a row can stand for several. */
  count?: number;
  rows: PaneRow[];
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, SHOWN);
  return (
    <section data-testid={testId} aria-label={label}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '0 0 2px 4px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: warn ? C.amber : C.textSecondary }}>{label}</span>
        <span style={{ fontSize: 11, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{count.toLocaleString()}</span>
      </div>
      <div style={{ fontSize: 11, color: C.textMuted, margin: '0 0 8px 4px', lineHeight: 1.4 }}>{about}</div>
      <div style={{ borderRadius: 14, background: C.surface, padding: '0 12px' }}>
        {shown.map((row, i) => (
          <button
            key={i}
            type="button"
            disabled={!row.onClick}
            onClick={row.onClick}
            title={row.title}
            style={{
              display: 'block', width: '100%', padding: '8px 0', border: 0, borderTop: i ? `1px solid ${C.border}` : 'none',
              background: 'transparent', textAlign: 'left', font: 'inherit', cursor: row.onClick ? 'pointer' : 'default',
            }}
          >
            <div style={{ fontSize: 12, color: row.onClick ? C.accent : C.textPrimary, overflowWrap: 'anywhere' }}>
              {row.text}
              {row.aside && <span style={{ color: C.textMuted, fontSize: 11 }}> · {row.aside}</span>}
            </div>
            {row.note}
          </button>
        ))}
      </div>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setExpanded((on) => !on)} style={{ ...pillStyle, marginTop: 6, marginLeft: 4 }}>
          {expanded ? 'Show fewer' : `Show all ${rows.length.toLocaleString()}`}
        </button>
      )}
    </section>
  );
}
