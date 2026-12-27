import { describe, expect, it } from 'vitest';
import { trackPointer } from '../../src/components/Graph/pointer';

/** A mouse event as a browser that reports no movement would send it. */
const mouse = (type: string, clientX: number, clientY: number) =>
  Object.assign(new Event(type), { clientX, clientY, movementX: 0, movementY: 0 });

describe('trackPointer', () => {
  it('takes the first event for a move, whatever movement the browser reports', () => {
    const page = new EventTarget();
    const moved = trackPointer(page);
    page.dispatchEvent(mouse('mousemove', 10, 20));
    expect(moved()).toBe(true);
  });

  it('takes an event at the same spot for the page moving under the pointer', () => {
    const page = new EventTarget();
    const moved = trackPointer(page);
    page.dispatchEvent(mouse('mousemove', 10, 20));
    page.dispatchEvent(mouse('mousemove', 10, 20));
    expect(moved()).toBe(false);
    page.dispatchEvent(mouse('mousemove', 10, 21));
    expect(moved()).toBe(true);
  });

  it('knows where the pointer dropped files', () => {
    const page = new EventTarget();
    const moved = trackPointer(page);
    page.dispatchEvent(mouse('mousemove', 10, 20));
    page.dispatchEvent(mouse('dragover', 300, 200));
    page.dispatchEvent(mouse('mousemove', 300, 200));
    expect(moved()).toBe(false);
  });
});
