import { useSyncExternalStore } from 'react';

/** A hook that says whether the window matches a media query. */
function mediaHook(query: string): () => boolean {
  const subscribe = (onChange: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  };
  const matches = () => window.matchMedia(query).matches;
  return () => useSyncExternalStore(subscribe, matches);
}

/**
 * Whether the window is phone-sized. The header then takes two rows, the pane
 * on the right becomes a sheet along the bottom, and the sidebar opens over the
 * graph instead of beside it. A phone on its side is too short to stack them,
 * and just wide enough for the usual layout, so it keeps that.
 */
export const useCompact = mediaHook('(max-width: 600px), (max-width: 760px) and (min-height: 560px)');

/**
 * Whether the window is as short as a phone on its side. The link filters then
 * keep to one row, there is no legend, and no pane is open to start with.
 */
export const useShort = mediaHook('(max-height: 480px)');
