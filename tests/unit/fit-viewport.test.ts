import { describe, expect, it } from 'vitest';
import { fitMaxZoom, viewportForBounds } from '../../src/components/Graph/fitViewport';

// Screen position of a graph point under a viewport.
const toScreen = (v: { x: number; y: number; zoom: number }, px: number, py: number) => ({ x: px * v.zoom + v.x, y: py * v.zoom + v.y });

describe('viewportForBounds', () => {
  const pad = { top: 120, right: 340, bottom: 80, left: 40 };

  it('centers a tall graph in the free area, not the whole canvas', () => {
    // Height limits the zoom, so the graph is narrower than the free area.
    const bounds = { x: 0, y: 0, width: 400, height: 1000 };
    const v = viewportForBounds(bounds, 1280, 720, pad, 0.1, 2);
    const tl = toScreen(v, 0, 0);
    const br = toScreen(v, 400, 1000);
    const left = tl.x - pad.left;
    const right = 1280 - pad.right - br.x;
    expect(Math.abs(left - right)).toBeLessThan(1);
    expect(tl.y).toBeCloseTo(pad.top, 5);
    expect(br.y).toBeCloseTo(720 - pad.bottom, 5);
  });

  it('centers a wide graph vertically in the free area', () => {
    const bounds = { x: -500, y: 200, width: 2000, height: 100 };
    const v = viewportForBounds(bounds, 1280, 720, pad, 0.1, 2);
    const tl = toScreen(v, -500, 200);
    const br = toScreen(v, 1500, 300);
    expect(tl.x).toBeCloseTo(pad.left, 5);
    expect(br.x).toBeCloseTo(1280 - pad.right, 5);
    expect(Math.abs((tl.y - pad.top) - (720 - pad.bottom - br.y))).toBeLessThan(1);
  });

  it('caps the zoom and still centers a small graph', () => {
    const bounds = { x: 10, y: 10, width: 100, height: 50 };
    const v = viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25);
    expect(v.zoom).toBe(1.25);
    const c = toScreen(v, 60, 35);
    expect(c.x).toBeCloseTo(pad.left + (1280 - pad.left - pad.right) / 2, 5);
    expect(c.y).toBeCloseTo(pad.top + (720 - pad.top - pad.bottom) / 2, 5);
  });

  it('keeps the minimum zoom for a huge graph', () => {
    const v = viewportForBounds({ x: 0, y: 0, width: 100000, height: 100000 }, 1280, 720, pad, 0.15, 2);
    expect(v.zoom).toBe(0.15);
  });

  it('handles an empty or single-point graph without dividing by zero', () => {
    const v = viewportForBounds({ x: 5, y: 5, width: 0, height: 0 }, 1280, 720, pad, 0.1, 1.25);
    expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
    expect(v.zoom).toBe(1.25);
  });

  it('brings what is below into view when there is room there', () => {
    const bounds = { x: 0, y: 0, width: 900, height: 200 };
    const plain = viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25);
    const v = viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25, 330);
    expect(v.zoom).toBe(plain.zoom);
    expect(toScreen(v, 0, 330).y).toBeLessThanOrEqual(720 - pad.bottom);
    expect(toScreen(v, 0, 0).y - pad.top).toBeCloseTo(720 - pad.bottom - toScreen(v, 0, 330).y, 5);
    // A little further down, the zoom gives way; the bounds stay whole
    const near = viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25, 540);
    expect(near.zoom).toBeLessThan(plain.zoom);
    expect(near.zoom).toBeGreaterThan(plain.zoom * 0.85);
    expect(toScreen(near, 0, 540).y).toBeCloseTo(720 - pad.bottom, 5);
    // Too far down, or already inside the bounds: the bounds alone are centered
    expect(viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25, 2000)).toEqual(plain);
    expect(viewportForBounds(bounds, 1280, 720, pad, 0.1, 1.25, 100)).toEqual(plain);
  });

  it('falls back to the whole canvas when the panels leave no room', () => {
    const v = viewportForBounds({ x: 0, y: 0, width: 200, height: 100 }, 300, 200, pad, 0.1, 2);
    expect(Number.isFinite(v.zoom) && v.zoom > 0).toBe(true);
    const c = toScreen(v, 100, 50);
    expect(c.x).toBeGreaterThan(0);
    expect(c.x).toBeLessThan(300);
  });
});

describe('fitMaxZoom', () => {
  it('stays near actual size in an ordinary window and grows with a large one, up to a limit', () => {
    for (const [width, height] of [[1280, 720], [1440, 900], [2560, 800]]) expect(fitMaxZoom(width, height)).toBe(1.25)
    // A phone held upright is tall, not large
    expect(fitMaxZoom(430, 932)).toBe(1.25)
    expect(fitMaxZoom(1920, 1080)).toBeCloseTo(1.5)
    expect(fitMaxZoom(2560, 1440)).toBe(1.8)
  })
})
