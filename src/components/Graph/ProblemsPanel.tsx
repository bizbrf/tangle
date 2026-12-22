import { useState, type CSSProperties } from 'react';
import { PROBLEM_KINDS, PROBLEM_KIND_ORDER, problemPlace, type Problem, type ProblemKind } from '../../lib/problems';
import { C } from './constants';

/** Rows shown per kind before "Show all"; the CSV always has every row. */
const SHOWN = 25;

const ERRORS = new Set<ProblemKind>(['circular', 'broken', 'missing-file']);

const pillStyle: CSSProperties = {
  height: 26, padding: '0 10px', border: 0, borderRadius: 13, background: C.surface, color: C.textSecondary,
  fontSize: 11, fontWeight: 600, cursor: 'pointer',
};

const noteStyle: CSSProperties = { fontSize: 11, color: C.textSecondary, marginTop: 2, overflowWrap: 'anywhere', lineHeight: 1.4 };

/** A formula is cut after two lines; hovering the row shows all of it. */
const formulaStyle: CSSProperties = {
  fontFamily: 'var(--tg-font-mono)', overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2,
};

/**
 * Everything in the loaded workbooks that needs a look, grouped by kind, with
 * a CSV export. Clicking a row with a sheet selects that sheet on the graph.
 */
export function ProblemsPanel({ problems, hiddenCount = 0, onClose, onExport, onOpenSheet }: {
  problems: Problem[];
  /** Workbooks hidden in Tangle, which the list leaves out. */
  hiddenCount?: number;
  onClose: () => void;
  onExport: () => void;
  /** Select a sheet on the graph. */
  onOpenSheet: (workbook: string, sheet: string) => void;
}) {
  const [expanded, setExpanded] = useState<Set<ProblemKind>>(new Set());
  const kinds = PROBLEM_KIND_ORDER.filter((k) => problems.some((p) => p.kind === k));

  return (
    <div data-testid="problems-panel" style={{ fontSize: 13, padding: '18px 16px 16px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px' }}>
        <span style={{ flex: 1, fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: C.textPrimary }}>Problems</span>
        {problems.length > 0 && (
          <button type="button" data-testid="problems-export" onClick={onExport} title="Download every problem as a CSV file" style={pillStyle}>
            Export CSV
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Hide problems" title="Hide problems" style={pillStyle}>Hide</button>
      </div>

      {problems.length === 0 ? (
        <div style={{ padding: '0 4px', fontSize: 12, color: C.textSecondary, lineHeight: 1.5 }}>
          No problems found. Tangle checked for circular references, #REF! errors, links to files that aren’t loaded,
          INDIRECT it can’t follow, sheets hidden in Excel and files linked to nothing.
        </div>
      ) : kinds.map((kind) => {
        const rows = problems.filter((p) => p.kind === kind);
        const shown = expanded.has(kind) ? rows : rows.slice(0, SHOWN);
        const { label, about } = PROBLEM_KINDS[kind];
        return (
          <section key={kind} data-testid={`problems-${kind}`} aria-label={label}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '0 0 2px 4px' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ERRORS.has(kind) ? C.amber : C.textSecondary }}>{label}</span>
              <span style={{ fontSize: 11, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{rows.length.toLocaleString()}</span>
            </div>
            <div style={{ fontSize: 11, color: C.textMuted, margin: '0 0 8px 4px', lineHeight: 1.4 }}>{about}</div>
            <div style={{ borderRadius: 14, background: C.surface, padding: '0 12px' }}>
              {shown.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!p.sheet}
                  onClick={() => onOpenSheet(p.workbook, p.sheet)}
                  title={p.formula ? `=${p.formula}` : undefined}
                  style={{
                    display: 'block', width: '100%', padding: '8px 0', border: 0, borderTop: i ? `1px solid ${C.border}` : 'none',
                    background: 'transparent', textAlign: 'left', font: 'inherit', cursor: p.sheet ? 'pointer' : 'default',
                  }}
                >
                  <div style={{ fontSize: 12, color: p.sheet ? C.accent : C.textPrimary, overflowWrap: 'anywhere' }}>{problemPlace(p)}</div>
                  {kind !== 'unchecked' && (
                    <div style={{ ...noteStyle, ...(p.note?.startsWith('=') ? formulaStyle : {}) }}>{p.note ?? p.detail}</div>
                  )}
                </button>
              ))}
            </div>
            {rows.length > SHOWN && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(kind)) next.delete(kind); else next.add(kind);
                  return next;
                })}
                style={{ ...pillStyle, marginTop: 6, marginLeft: 4 }}
              >
                {expanded.has(kind) ? 'Show fewer' : `Show all ${rows.length.toLocaleString()}`}
              </button>
            )}
          </section>
        );
      })}

      {hiddenCount > 0 && (
        <div style={{ padding: '0 4px', fontSize: 11, color: C.textMuted }}>
          {hiddenCount} workbook{hiddenCount === 1 ? ' is' : 's are'} hidden in Tangle and not checked here.
        </div>
      )}
    </div>
  );
}
