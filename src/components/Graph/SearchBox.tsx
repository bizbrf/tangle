import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { SearchKind, SearchResult } from '../../lib/search';
import { C } from './constants';
import { glassStyle, menuStyle } from './toolbarStyles';

/** Rows in the list; the count beside the field says how many there are in all. */
const SHOWN = 50;

const KINDS: Record<SearchKind, { label: string; color: string }> = {
  sheet: { label: 'Sheet', color: C.accent },
  workbook: { label: 'Workbook', color: C.accent },
  file: { label: 'File', color: C.amber },
  name: { label: 'Name', color: C.emerald },
  table: { label: 'Table', color: C.violet },
  cell: { label: 'Cell', color: C.accent },
};

/** The match in bold, so it is clear why a row is listed. */
function Match({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query);
  // Lower-casing can change a name's length (İ), and then the place no longer lines up
  if (at === -1 || text.toLowerCase().length !== text.length) return <>{text}</>;
  return <>{text.slice(0, at)}<b style={{ fontWeight: 700, color: C.accent }}>{text.slice(at, at + query.length)}</b>{text.slice(at + query.length)}</>;
}

/** The search field and the list under it: type, pick with the arrows or the mouse, and the canvas goes there. */
export function SearchBox({ inputRef, query, results, access, compact, onQueryChange, onPick }: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  results: SearchResult[];
  /** Only databases are loaded, so sheets are called objects and workbooks databases. */
  access: boolean;
  /** On a phone the field takes what its row has left. */
  compact: boolean;
  onQueryChange: (query: string) => void;
  onPick: (result: SearchResult) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = results.slice(0, SHOWN);
  const current = Math.min(active, shown.length - 1);
  const typed = query.trim() !== '';
  const showList = open && typed;

  useEffect(() => {
    if (showList) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [showList, current]);

  const change = (value: string) => {
    onQueryChange(value);
    setActive(0);
    setOpen(true);
  };
  const pick = (result: SearchResult) => {
    setOpen(false);
    inputRef.current?.blur();
    onPick(result);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // Enter confirms the Japanese, Chinese or Korean word being typed
    if (e.key === 'Escape') {
      change('');
      e.currentTarget.blur();
    } else if (e.key === 'Enter') {
      if (current >= 0) pick(shown[current]);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length > 0) {
      e.preventDefault(); // the arrows would move the text cursor
      if (!showList) setOpen(true);
      else setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    }
  };
  const kindLabel = (kind: SearchKind) => (access && kind === 'sheet' ? 'Object' : access && kind === 'workbook' ? 'Database' : KINDS[kind].label);
  const what = access ? 'Search objects and databases' : 'Search sheets, workbooks, names and tables, or a cell such as Inputs!B4';

  return (
    <div style={{ position: 'relative', ...(compact ? { flex: '1 1 0', minWidth: 60 } : { width: 210, minWidth: 36, flexShrink: 1 }), pointerEvents: 'auto' }}>
      <label
        data-testid="search-bar"
        style={{ ...glassStyle, display: 'flex', alignItems: 'center', gap: 6, height: 36, padding: '0 12px', boxSizing: 'border-box', borderRadius: 18, color: C.textSecondary }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></svg>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && current >= 0 ? `${listId}-${current}` : undefined}
          value={query}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          placeholder={access || compact ? 'Search' : 'Search sheets, names…'}
          aria-label={what}
          title={`${what} (/)`}
          style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', fontSize: 13, color: C.textPrimary, caretColor: C.accent }}
        />
        {typed && (
          <span data-testid="search-count" style={{ fontSize: 11, fontWeight: 600, color: results.length > 0 ? C.accent : C.textMuted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {results.length.toLocaleString()}
          </span>
        )}
      </label>
      {showList && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Search results"
          data-testid="search-results"
          onMouseDown={(e) => e.preventDefault()} // keeps the field focused, so the list stays open for the click
          style={{ ...menuStyle, width: 320, maxWidth: 'calc(100vw - 16px)', maxHeight: 'min(420px, calc(100vh - 80px))', overflowY: 'auto', boxSizing: 'border-box', padding: 6 }}
        >
          {shown.length === 0 && (
            <div style={{ padding: '8px 10px', fontSize: 12, color: C.textSecondary }}>Nothing is named like “{query.trim()}”.</div>
          )}
          {shown.map((r, i) => (
            <div
              key={r.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(r)}
              title={r.detail}
              style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 10px', borderRadius: 10, cursor: 'pointer', background: i === current ? C.surfaceHi : 'transparent' }}
            >
              <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: r.kind === 'name' || r.kind === 'table' ? 2 : '50%', flexShrink: 0, background: KINDS[r.kind].color }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: C.textPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><Match text={r.label} query={query.trim().toLowerCase()} /></span>
                <span style={{ display: 'block', fontSize: 11, color: C.textSecondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.detail}</span>
              </span>
              <span style={{ fontSize: 11, color: C.textMuted, flexShrink: 0 }}>{kindLabel(r.kind)}</span>
            </div>
          ))}
          {results.length > shown.length && (
            <div style={{ padding: '6px 10px 4px', fontSize: 11, color: C.textMuted }}>The best {SHOWN} of {results.length.toLocaleString()}. Type more to narrow them down.</div>
          )}
        </div>
      )}
    </div>
  );
}
