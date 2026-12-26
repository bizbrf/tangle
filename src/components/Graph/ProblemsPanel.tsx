import { PROBLEM_KINDS, PROBLEM_KIND_ORDER, problemPlace, problemRows, type Problem, type ProblemKind } from '../../lib/problems';
import { C } from './constants';
import { PaneHeader, PaneSection } from './PaneList';
import { formulaStyle, noteStyle, paneStyle } from './paneStyles';

/** Ranges named in a row whose formula is copied about. */
const RANGES = 3;

const ERRORS = new Set<ProblemKind>(['circular', 'broken', 'missing-file']);

/** Where a row's cells are: the first ranges, and how many more there are. */
function placeOf(p: Problem): string {
  const [first, ...rest] = p.cell.split(', ');
  const more = rest.length - (RANGES - 1);
  return [problemPlace({ ...p, cell: first }), ...rest.slice(0, RANGES - 1)].join(', ') + (more > 0 ? ` +${more}` : '');
}

/**
 * Everything in the loaded workbooks that needs a look, grouped by kind, with
 * a CSV export. Clicking a row with a sheet selects that sheet on the graph
 * and looks up what reads the cell.
 */
export function ProblemsPanel({ problems, hiddenCount = 0, onClose, onExport, onOpenSheet }: {
  problems: Problem[];
  /** Workbooks hidden in Tangle, which the list leaves out. */
  hiddenCount?: number;
  onClose: () => void;
  onExport: () => void;
  /** Select a sheet on the graph, and look up the cell when there is one. */
  onOpenSheet: (workbook: string, sheet: string, cell: string) => void;
}) {
  const kinds = PROBLEM_KIND_ORDER.filter((k) => problems.some((p) => p.kind === k));

  return (
    <div data-testid="problems-panel" style={paneStyle}>
      <PaneHeader title="Problems" onClose={onClose} onExport={problems.length > 0 ? onExport : undefined} exportTestId="problems-export" />

      {problems.length === 0 ? (
        <div style={{ padding: '0 4px', fontSize: 12, color: C.textSecondary, lineHeight: 1.5 }}>
          No problems found. Tangle checked for circular references, #REF! errors, links to files that aren’t loaded,
          INDIRECT it can’t follow, sheets hidden in Excel and files linked to nothing.
        </div>
      ) : kinds.map((kind) => (
        <PaneSection
          key={kind}
          testId={`problems-${kind}`}
          {...PROBLEM_KINDS[kind]}
          warn={ERRORS.has(kind)}
          count={problems.filter((p) => p.kind === kind).length}
          rows={problemRows(problems.filter((p) => p.kind === kind)).map(({ problem: p, count }) => ({
            text: placeOf(p),
            title: p.formula ? `=${p.formula}` : undefined,
            onClick: p.sheet ? () => onOpenSheet(p.workbook, p.sheet, p.cell.split(', ')[0]) : undefined,
            note: kind !== 'unchecked' && (
              <div style={{ ...noteStyle, ...(p.note?.startsWith('=') ? formulaStyle : {}) }}>{p.note ?? p.detail}</div>
            ),
            aside: count > 1 ? `${count.toLocaleString()} cells` : undefined,
          }))}
        />
      ))}

      {hiddenCount > 0 && (
        <div style={{ padding: '0 4px', fontSize: 11, color: C.textMuted }}>
          {hiddenCount} workbook{hiddenCount === 1 ? ' is' : 's are'} hidden in Tangle and not checked here.
        </div>
      )}
    </div>
  );
}
