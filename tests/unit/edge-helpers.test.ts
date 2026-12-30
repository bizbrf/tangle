// tests/unit/edge-helpers.test.ts
// Environment: node (default from vitest.config.ts — no override needed)
// Covers: edgeStrokeWidth, edgeAccentColor, getNodeIntersection,
//         getEdgePosition from edge-helpers.ts
import { describe, it, expect } from 'vitest'
import type { InternalNode } from '@xyflow/react'
import { Position } from '@xyflow/react'
import { columnPath, lanePath, edgeStrokeWidth, edgeAccentColor, getNodeIntersection, getEdgePosition, labelOutside, placeCounts } from '../../src/components/Graph/edge-helpers'

// ── Helper: build a minimal InternalNode mock ──────────────────────────────

function mockNode(x: number, y: number, width = 190, height = 88): InternalNode {
  return {
    id: 'mock',
    type: 'sheet',
    position: { x, y },
    data: {},
    measured: { width, height },
    internals: {
      positionAbsolute: { x, y },
      z: 0,
      userNode: {} as InternalNode,
      handleBounds: undefined,
    },
  } as unknown as InternalNode
}

// ── EDGE-01: edgeStrokeWidth ──────────────────────────────────────────────────

describe('EDGE-01: edgeStrokeWidth — stroke width scaling', () => {
  it('returns a positive number for refCount=1', () => {
    expect(edgeStrokeWidth(1)).toBeGreaterThan(0)
  })

  it('never exceeds the maximum of 4.5', () => {
    expect(edgeStrokeWidth(1000)).toBe(4.5)
    expect(edgeStrokeWidth(10000)).toBe(4.5)
  })

  it('scales up with higher refCount', () => {
    expect(edgeStrokeWidth(10)).toBeGreaterThan(edgeStrokeWidth(1))
    expect(edgeStrokeWidth(100)).toBeGreaterThan(edgeStrokeWidth(10))
  })

  it('returns a number ≥ 1 for any positive refCount', () => {
    expect(edgeStrokeWidth(1)).toBeGreaterThanOrEqual(1)
    expect(edgeStrokeWidth(5)).toBeGreaterThanOrEqual(1)
    expect(edgeStrokeWidth(20)).toBeGreaterThanOrEqual(1)
  })

  it('result is monotonically non-decreasing as refCount increases', () => {
    const w1 = edgeStrokeWidth(1)
    const w5 = edgeStrokeWidth(5)
    const w20 = edgeStrokeWidth(20)
    expect(w5).toBeGreaterThanOrEqual(w1)
    expect(w20).toBeGreaterThanOrEqual(w5)
  })
})

// ── EDGE-02: edgeAccentColor ──────────────────────────────────────────────────
// v2.0.0: colors now resolve to CSS custom properties so they swap per theme.

describe('EDGE-02: edgeAccentColor — kind to accent token mapping', () => {
  it('returns the cross-sheet token for "internal" edges', () => {
    expect(edgeAccentColor('internal')).toBe('var(--tg-edge-cross-sheet)')
  })

  it('returns the cross-file token for "cross-file" edges', () => {
    expect(edgeAccentColor('cross-file')).toBe('var(--tg-edge-cross-file)')
  })

  it('returns the external token for "external" edges', () => {
    expect(edgeAccentColor('external')).toBe('var(--tg-edge-external)')
  })

  it('returns the named-range token for "named-range" edges', () => {
    expect(edgeAccentColor('named-range')).toBe('var(--tg-edge-named)')
  })

  it('returns the table token for "table" edges', () => {
    expect(edgeAccentColor('table')).toBe('var(--tg-edge-table)')
  })

  it('returns distinct tokens for each edge kind', () => {
    const kinds = ['internal', 'cross-file', 'external', 'named-range', 'table'] as const
    const tokens = kinds.map(edgeAccentColor)
    expect(new Set(tokens).size).toBe(kinds.length)
  })
})

// ── EDGE-04: getNodeIntersection ──────────────────────────────────────────────

describe('EDGE-04: getNodeIntersection — rectangle boundary intersection', () => {
  it('returns center when source and target have the same center', () => {
    const node = mockNode(0, 0)
    const pt = getNodeIntersection(node, node)
    // Center of node: (0 + 190/2, 0 + 88/2) = (95, 44)
    expect(pt.x).toBeCloseTo(95)
    expect(pt.y).toBeCloseTo(44)
  })

  it('exits via right edge when target is directly to the right', () => {
    const src = mockNode(0, 0)
    const tgt = mockNode(400, 0)
    const pt = getNodeIntersection(src, tgt)
    // Right edge of src: x = 0 + 190 = 190, center-y = 44
    expect(pt.x).toBeCloseTo(190)
    expect(pt.y).toBeCloseTo(44)
  })

  it('exits via left edge when target is directly to the left', () => {
    const src = mockNode(400, 0)
    const tgt = mockNode(0, 0)
    const pt = getNodeIntersection(src, tgt)
    // Left edge of src: x = 400, center-y = 44
    expect(pt.x).toBeCloseTo(400)
    expect(pt.y).toBeCloseTo(44)
  })

  it('exits via bottom edge when target is directly below', () => {
    const src = mockNode(0, 0)
    const tgt = mockNode(0, 400)
    const pt = getNodeIntersection(src, tgt)
    // Bottom edge of src: y = 0 + 88 = 88, center-x = 95
    expect(pt.x).toBeCloseTo(95)
    expect(pt.y).toBeCloseTo(88)
  })

  it('exits via top edge when target is directly above', () => {
    const src = mockNode(0, 400)
    const tgt = mockNode(0, 0)
    const pt = getNodeIntersection(src, tgt)
    // Top edge of src: y = 400, center-x = 95
    expect(pt.x).toBeCloseTo(95)
    expect(pt.y).toBeCloseTo(400)
  })

  it('falls back to default node dimensions (190×88) when measured is absent', () => {
    const src = mockNode(0, 0)
    // Remove measured to force default fallback
    const srcNoMeasured = { ...src, measured: undefined } as unknown as InternalNode
    const tgt = mockNode(400, 0)
    const pt = getNodeIntersection(srcNoMeasured, tgt)
    // Right edge at x=190 (default width)
    expect(pt.x).toBeCloseTo(190)
  })
})

// ── EDGE-05: getEdgePosition ──────────────────────────────────────────────────

describe('EDGE-05: getEdgePosition — side classification', () => {
  it('returns Right when intersection point is to the right of node center', () => {
    const node = mockNode(0, 0)
    // Point at right edge midpoint
    const side = getEdgePosition(node, { x: 190, y: 44 })
    expect(side).toBe(Position.Right)
  })

  it('returns Left when intersection point is to the left of node center', () => {
    const node = mockNode(100, 0)
    // Point left of center (center.x = 195)
    const side = getEdgePosition(node, { x: 100, y: 44 })
    expect(side).toBe(Position.Left)
  })

  it('returns Bottom when intersection point is below node center', () => {
    const node = mockNode(0, 0)
    // Point at bottom center
    const side = getEdgePosition(node, { x: 95, y: 88 })
    expect(side).toBe(Position.Bottom)
  })

  it('returns Top when intersection point is above node center', () => {
    const node = mockNode(0, 100)
    // Point above center (center.y = 144)
    const side = getEdgePosition(node, { x: 95, y: 100 })
    expect(side).toBe(Position.Top)
  })
})

describe('labelOutside', () => {
  // A straight link from (0, 0) to (400, 0), written as a curve
  const link = 'M0,0 C133.333,0 266.667,0 400,0'
  const card = (x: number, width: number) => ({ x, y: -50, width, height: 100 })

  it('leaves the label alone when the card is clear of the link', () => {
    expect(labelOutside(link, { x: 0, y: 40, width: 400, height: 100 })).toBeNull()
  })
  it('moves the label to the middle of what a card at the source leaves', () => {
    const at = labelOutside(link, card(-100, 300))!
    expect(at.x).toBeGreaterThan(280)
    expect(at.x).toBeLessThan(320)
    expect(at.y).toBeCloseTo(0)
  })
  it('picks the longer part when the card lies across the link', () => {
    expect(labelOutside(link, card(60, 100))!.x).toBeGreaterThan(200)
  })
  it('gives up when the card covers the whole link', () => {
    expect(labelOutside(link, card(-10, 500))).toBeNull()
  })
  it('reads the space-separated paths of arcs too', () => {
    expect(labelOutside('M0 0 C133.333 0 266.667 0 400 0', card(-100, 300))!.x).toBeGreaterThan(280)
  })
})

describe('lanePath', () => {
  const at = (x: number, y: number) => ({ x, y, width: 176, height: 34 });
  const lane = (x: number) => ({ index: 0, leftX: x - 40, rightX: x + 216, channelY: 117 });

  it('has its own stretch at the sheet, with its count, and joins the shared line', () => {
    const link = lanePath(at(0, 0), at(700, 100), 0, { source: lane(0) }, 28)!;
    expect(link.ends).toBe('M176 17 C176 17 206 17 206 17');
    expect(link.shared).toMatch(/^M206 17 .* 700 117$/);
    expect(link.label).toEqual({ x: 196, y: 17 });
    // The other way round it ends at the sheet
    const back = lanePath(at(700, 100), at(0, 0), 0, { target: lane(0) }, 28)!;
    expect(back.path).toMatch(/^M700 117 .* 176 17$/);
    expect(back.label).toEqual({ x: 198, y: 17 });
  });

  it('runs above everything on its way past a column', () => {
    const { path } = lanePath(at(0, 0), at(700, 100), 0, { source: lane(0), overY: -50 }, 28)!;
    expect(path).toContain(' -50 ');
    expect(path).not.toContain('NaN');
  });

  it('goes straight between two lanes beside each other', () => {
    const link = lanePath(at(0, 0), at(236, 44), 0, { source: lane(0), target: lane(236), beside: true }, 28)!;
    expect(link.shared).toBeUndefined();
    expect(link.path).toMatch(/^M176 17 .* 236 61$/);
  });

  it('is null for a sheet dragged past the line beside it, or over the other', () => {
    expect(lanePath(at(100, 0), at(700, 0), 0, { source: lane(0) }, 28)).toBeNull();
    expect(lanePath(at(0, 0), at(100, 60), 0, { source: lane(0) }, 28)).toBeNull();
  });
});

describe('columnPath', () => {
  const box = (x: number, y: number) => ({ x, y, width: 180, height: 40 });

  it('runs from side to facing side, whichever way the link goes', () => {
    expect(columnPath(box(0, 0), box(240, 100), 0)).toEqual({ path: 'M180 20 C210 20 210 120 240 120', label: { x: 210, y: 70 } });
    expect(columnPath(box(240, 100), box(0, 0), 0)!.path).toBe('M240 120 C210 120 210 20 180 20');
  });

  it('keeps the two links of sheets that read each other apart', () => {
    const there = columnPath(box(0, 0), box(240, 0), -10)!, back = columnPath(box(240, 0), box(0, 0), 10)!;
    expect(back.label.y - there.label.y).toBe(20);
  });

  it('puts the label part of the way along', () => {
    const { label } = columnPath(box(0, 0), box(240, 100), 0, 1)!;
    expect(label).toEqual({ x: 240, y: 120 });
  });

  it('leaves sheets in one column to another shape', () => {
    expect(columnPath(box(0, 0), box(0, 100), 0)).toBeNull();
    expect(columnPath(box(0, 0), box(180, 100), 0)).toBeNull();
  });
});

describe('placeCounts', () => {
  // A straight link from (0, 0) to (400, 0), written as a curve
  const link = (id: string, y = 0) => ({ id, path: `M0,${y} C133.333,${y} 266.667,${y} 400,${y}`, at: { x: 200, y }, text: '7' });
  const box = (x: number, width: number) => ({ x, y: -20, width, height: 40 });

  it('leaves counts that are clear of each other where they are', () => {
    const places = placeCounts([link('a'), link('b', 60)], [], []);
    expect([...places.values()]).toEqual([{ x: 200, y: 0 }, { x: 200, y: 60 }]);
  });
  it('slides the second of two links on one line just past the first', () => {
    const places = placeCounts([link('a'), link('b')], [], []);
    expect(places.get('a')).toEqual({ x: 200, y: 0 });
    const gap = Math.abs(places.get('b')!.x - 200);
    expect(gap).toBeGreaterThan(24);
    expect(gap).toBeLessThan(60);
  });
  it('keeps off a title and off a sheet', () => {
    expect(placeCounts([link('a')], [box(150, 100)], []).get('a')!.x).not.toBeCloseTo(200);
    expect(placeCounts([link('a')], [], [box(150, 100)]).get('a')!.x).not.toBeCloseTo(200);
  });
  it('would sooner stand on a sheet than on a title', () => {
    const { x } = placeCounts([link('a')], [box(-50, 350)], [box(300, 200)]).get('a')!;
    expect(x).toBeGreaterThan(300);
  });
  it('slides along a link that passes other lanes', () => {
    const path = 'M0 0 C20 0 20 0 40 0 C130 0 130 0 220 0 C240 0 240 60 260 60';
    const places = placeCounts([{ id: 'a', path, at: { x: 20, y: 0 }, text: '7' }, { id: 'b', path, at: { x: 20, y: 0 }, text: '12' }], [], []);
    expect(places.get('b')!.x - places.get('a')!.x).toBeGreaterThan(24);
  });
  it('stays put when there is no room anywhere', () => {
    expect(placeCounts([link('a')], [box(-50, 500)], []).get('a')).toEqual({ x: 200, y: 0 });
  });
});
