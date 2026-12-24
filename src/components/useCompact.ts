import { useSyncExternalStore } from 'react';

/**
 * Windows like these get the phone layout: the header takes two rows, the pane
 * on the right becomes a sheet along the bottom, and the sidebar opens over the
 * graph instead of beside it. A phone on its side is too short to stack them,
 * and just wide enough for the usual layout, so it keeps that.
 */
const COMPACT_QUERY = '(max-width: 600px), (max-width: 760px) and (min-height: 560px)';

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
