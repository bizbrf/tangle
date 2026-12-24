import { useSyncExternalStore } from 'react';

/**
 * Windows narrower than this get the phone layout: the header takes two rows,
 * the pane on the right becomes a sheet along the bottom, and the sidebar
 * opens over the graph instead of beside it.
 */
const COMPACT_QUERY = '(max-width: 760px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(COMPACT_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

const isCompact = () => window.matchMedia(COMPACT_QUERY).matches;

/** Whether the window is phone-sized. */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, isCompact);
}
