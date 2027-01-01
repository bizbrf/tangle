// Fitting the graph into the part of the canvas the floating panels leave free.
// React Flow's own fitView centers on the whole canvas and only nudges the graph
// off a panel, so with the Statistics pane open the graph hugged the pane and
// left a wide empty margin on the other side. This centers on the free area.

export type Bounds = { x: number; y: number; width: number; height: number };
export type FitPadding = { top: number; right: number; bottom: number; left: number };
export type Viewport = { x: number; y: number; zoom: number };

// Below this the panels cover the canvas; fit to all of it instead.
const MIN_FREE = 80;
/** How far the zoom may drop to bring in what is below the bounds. */
const SHRINK_FOR_BELOW = 0.85;

/** Fitting a small graph stops at a little over actual size instead of filling the window. On a canvas larger than this both ways it grows with it, up to `limit`. */
const FIT_MAX_ZOOM = { base: 1.25, width: 1440, height: 900, limit: 1.8 };
export const fitMaxZoom = (width: number, height: number) =>
  Math.min(FIT_MAX_ZOOM.limit, FIT_MAX_ZOOM.base * Math.max(1, Math.min(width / FIT_MAX_ZOOM.width, height / FIT_MAX_ZOOM.height)));

export function viewportForBounds(
  bounds: Bounds,
  width: number,
  height: number,
  padding: FitPadding,
  minZoom: number,
  maxZoom: number,
  /** Less important things below the bounds end here: they come into view too when that takes a little less zoom at most. */
  showToY?: number,
): Viewport {
  let { top, right, bottom, left } = padding;
  if (width - left - right < MIN_FREE) left = right = 0;
  if (height - top - bottom < MIN_FREE) top = bottom = 0;
  const freeW = Math.max(1, width - left - right);
  const freeH = Math.max(1, height - top - bottom);
  const fit = Math.min(
    bounds.width > 0 ? freeW / bounds.width : Infinity,
    bounds.height > 0 ? freeH / bounds.height : Infinity,
  );
  let zoom = Math.min(maxZoom, Math.max(minZoom, fit));
  let bottomY = bounds.y + bounds.height;
  if (showToY !== undefined && showToY > bottomY) {
    const zoomWithBelow = Math.min(zoom, freeH / (showToY - bounds.y));
    if (zoomWithBelow >= Math.max(minZoom, zoom * SHRINK_FOR_BELOW)) {
      zoom = zoomWithBelow;
      bottomY = showToY;
    }
  }
  const centerX = bounds.x + bounds.width / 2;
  const centerY = (bounds.y + bottomY) / 2;
  return {
    x: left + freeW / 2 - centerX * zoom,
    y: top + freeH / 2 - centerY * zoom,
    zoom,
  };
}
