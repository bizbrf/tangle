import { CHANGE_KINDS, CHANGE_KIND_ORDER, type Change, type VersionChanges } from '../../lib/changes';
import { C } from './constants';
import { PaneHeader, PaneSection } from './PaneList';
import { formulaStyle, noteStyle, paneStyle } from './paneStyles';

function place(change: Change): string {
  if (!change.sheet) return change.detail;
  return change.cell ? `${change.sheet}!${change.cell}` : change.sheet;
}

/** The old and new formula (or name target, or query SQL), or what happened in words. */
function Details({ change }: { change: Change }) {
  if (change.before === undefined && change.after === undefined) return <div style={noteStyle}>{change.detail}</div>;
  const missing = change.kind === 'name' ? 'none' : change.kind === 'own-formula' ? 'no formula that reads cells' : 'a value, or a formula that stays on its sheet';
  const line = (label: string, text: string | undefined) => (
    <div style={{ ...noteStyle, display: 'flex', gap: 6 }}>
      <span style={{ width: 28, flexShrink: 0, color: C.textMuted }}>{label}</span>
      <span style={{ minWidth: 0, ...(text === undefined ? {} : formulaStyle) }}>{text ?? missing}</span>
    </div>
  );
  return <>{line('Was', change.before)}{line('Now', change.after)}</>;
}

/**
 * What differs in each workbook whose newer version replaced the loaded one.
 * Clicking a row selects its sheet on the graph and looks up what reads the cell.
 */
export function ChangesPanel({ versions, onClose, onExport, onOpenSheet }: {
  versions: VersionChanges[];
  onClose: () => void;
  onExport: () => void;
  /** Select a sheet on the graph, and look up the cell when there is one. */
  onOpenSheet: (workbook: string, sheet: string, cell: string) => void;
}) {
  const any = versions.some((v) => v.changes.length > 0);
  return (
    <div data-testid="changes-panel" style={paneStyle}>
      <PaneHeader title="Changes" onClose={onClose} onExport={any ? onExport : undefined} exportTestId="changes-export" />
      {versions.map(({ workbook, changes }) => (
        <div key={workbook} role="group" aria-label={workbook} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ padding: '0 4px', lineHeight: 1.45 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, overflowWrap: 'anywhere' }}>{workbook}</div>
            <div style={{ fontSize: 11, color: C.textSecondary, marginTop: 2 }}>
              {changes.length > 0
                ? 'Compared with the version it replaced. Values aren’t compared.'
                : 'Same sheets, formulas and names as the version it replaced. Values, and formulas that read no cells, aren’t compared.'}
            </div>
          </div>
          {CHANGE_KIND_ORDER.filter((kind) => changes.some((c) => c.kind === kind)).map((kind) => (
            <PaneSection
              key={kind}
              testId={`changes-${kind}`}
              {...CHANGE_KINDS[kind]}
              rows={changes.filter((c) => c.kind === kind).map((c) => ({
                text: place(c),
                title: c.after ?? c.before,
                onClick: c.present ? () => onOpenSheet(workbook, c.sheet, c.cell) : undefined,
                note: <Details change={c} />,
              }))}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
