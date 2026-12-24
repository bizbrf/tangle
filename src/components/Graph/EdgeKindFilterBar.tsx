import type { EdgeKind } from '../../lib/graph';
import { C } from './constants';
import { EDGE_KINDS, edgeAccentColor, kindRecord, visibleEdgeKinds } from './edge-helpers';
import { pressedStyle, toolbarButtonBaseStyle, toolbarDividerStyle, toolbarRowStyle } from './toolbarStyles';

export type EdgeKindFilterState = Record<EdgeKind, boolean>;

export function EdgeKindFilterBar({ filter, onFilterChange, showNamedRanges, showTables, counts, accessOnly, scrolls }: {
  filter: EdgeKindFilterState;
  onFilterChange: (f: EdgeKindFilterState) => void;
  showNamedRanges?: boolean;
  showTables?: boolean;
  /** Links of each kind in the graph, shown beside its label. */
  counts?: Partial<Record<EdgeKind, number>>;
  /** Only Access databases are loaded. */
  accessOnly?: boolean;
  /** It sits in a row that scrolls sideways, so it stays on one line. */
  scrolls?: boolean;
}) {
  const crossOnly = !filter.internal && filter['cross-file'] && !filter.external;
  const visibleKinds = visibleEdgeKinds({ counts: counts ?? {}, showNamedRanges, showTables, accessOnly });

  function toggleKind(kind: EdgeKind) {
    onFilterChange({ ...filter, [kind]: !filter[kind] });
  }

  function setCrossFileOnly() {
    onFilterChange({ ...kindRecord(false), 'cross-file': true });
  }

  function setAll() {
    onFilterChange({ ...kindRecord(true), 'named-range': filter['named-range'], table: filter.table });
  }

  return (
    <div role="group" aria-label="Link kinds" style={{ ...toolbarRowStyle, ...(scrolls ? { flexShrink: 0 } : { flexWrap: 'wrap' }) }}>
      {/* Per-kind toggles */}
      {visibleKinds.map((kind) => {
        const { label, color } = EDGE_KINDS[kind];
        const on = filter[kind];
        return (
          <button
            type="button"
            data-testid={`edge-filter-${kind}`}
            key={kind}
            aria-pressed={on}
            onClick={() => toggleKind(kind)}
            style={{
              ...toolbarButtonBaseStyle,
              ...(on ? pressedStyle : { background: 'transparent', color: C.textMuted }),
            }}
          >
            <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: color, opacity: on ? 1 : 0.3 }} />
            {label}
            {counts?.[kind] !== undefined && (
              <span style={{ color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{counts[kind]}</span>
            )}
          </button>
        );
      })}

      {/* Divider */}
      <div aria-hidden="true" style={toolbarDividerStyle} />

      {/* Presets */}
      <button
        type="button"
        onClick={crossOnly ? setAll : setCrossFileOnly}
        style={{
          ...toolbarButtonBaseStyle,
          background: 'transparent',
          color: crossOnly ? edgeAccentColor('cross-file') : C.textSecondary,
        }}
      >
        {crossOnly ? 'Show all' : 'Cross-file only'}
      </button>
    </div>
  );
}
