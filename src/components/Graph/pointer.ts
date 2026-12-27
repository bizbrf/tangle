/**
 * Tells a pointer that moved from a page that moved under a resting one:
 * browsers send mouse events for both. `movementX` can't tell them apart,
 * because some browsers report no movement for the first real move.
 */
export function trackPointer(target: Pick<EventTarget, 'addEventListener'>): () => boolean {
  let last: { x: number; y: number } | null = null;
  let moved = false;
  // On the way down, so it is up to date before any component hears the event
  const listen = (e: Event) => {
    const { clientX: x, clientY: y } = e as MouseEvent;
    moved = last === null || last.x !== x || last.y !== y;
    last = { x, y };
  };
  // While files are dragged in, only dragover says where the pointer is
  for (const type of ['mousemove', 'dragover']) target.addEventListener(type, listen, { capture: true, passive: true });
  return () => moved;
}

/** Whether the mouse event being handled comes from the pointer itself moving. */
export const pointerMoved: () => boolean = typeof window === 'undefined' ? () => true : trackPointer(window);
