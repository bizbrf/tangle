// @vitest-environment jsdom
// tests/unit/link-panels.test.tsx
// Covers the selected-link summary: loops of any length, and write links kept out of the read facts.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Edge, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from '../../src/lib/graph';
import { DetailPanel } from '../../src/components/Graph/DetailPanel';
import { LinkFacts, StatsPanel } from '../../src/components/Graph/StatsPanel';

function sheet(id: string): Node<NodeData> {
  return {
    id, position: { x: 0, y: 0 }, type: 'sheet',
    data: { label: id, workbookName: 'Book.xlsx', sheetName: id, isExternal: false, isFileNode: false, isNamedRange: false, isTable: false, sheetCount: 0, outgoingCount: 0, incomingCount: 0, workload: null },
  };
}

function link(source: string, target: string, edgeKind: EdgeData['edgeKind'] = 'internal', refCount = 1): Edge<EdgeData> {
  return { id: `${source}->${target}`, source, target, data: { references: [], refCount, edgeKind } as EdgeData };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function showLink(nodes: Node<NodeData>[], edges: Edge<EdgeData>[], selected: Edge<EdgeData>) {
  act(() => root.render(<DetailPanel selectedNodes={[]} selectedEdge={selected} onClose={() => {}} allEdges={edges} allNodes={nodes} />));
  return host.textContent ?? '';
}

describe('statistics', () => {
  it('STATS-01: a sheet missing from a loaded file is not counted as another file', () => {
    const outside = (id: string, workbookName: string, isFileNode: boolean) => {
      const n = sheet(id);
      return { ...n, data: { ...n.data, workbookName, isExternal: true, isFileNode } };
    };
    const book = { id: '1', name: 'Book.xlsx', originalName: 'Book.xlsx', sheets: [], namedRanges: [], tables: [] };
    act(() => root.render(<StatsPanel workbooks={[book]} nodes={[sheet('A'), outside('Gone', 'Book.xlsx', false), outside('Rates', 'Rates.xlsx', true)]} edges={[]} onClose={() => {}} />));
    expect(host.textContent).toContain('External files1, not loaded');
  });
});

describe('selected link', () => {
  it('LINK-01: a link in a three-sheet loop is marked as in a sheet loop', () => {
    const nodes = ['A', 'B', 'C'].map(sheet);
    const edges = [link('A', 'B'), link('B', 'C'), link('C', 'A')];
    expect(showLink(nodes, edges, edges[0])).toContain('Kind, in a sheet loop');
  });

  it('LINK-02: a link in no loop is not', () => {
    const nodes = ['A', 'B', 'C'].map(sheet);
    const edges = [link('A', 'B'), link('B', 'C')];
    const text = showLink(nodes, edges, edges[0]);
    expect(text).toContain('B reads A');
    expect(text).not.toContain('in a sheet loop');
  });
});

describe('the formulas of a link', () => {
  it('LINK-04: shows ten distinct formulas until asked for all, and a copied one once', () => {
    const nodes = ['A', 'B'].map(sheet);
    const edge = link('A', 'B');
    edge.data!.references = [
      ...Array.from({ length: 300 }, (_, i) => ({ sourceCell: `B${i + 2}`, formula: `A!C${i + 2}`, targetCells: [`C${i + 2}`] })),
      ...Array.from({ length: 11 }, (_, i) => ({ sourceCell: `D${i + 2}`, formula: `A!$C$${i + 2}`, targetCells: [`$C$${i + 2}`] })),
    ];
    showLink(nodes, [edge], edge);
    const shown = () => [...host.querySelectorAll('[data-testid="link-formula"]')].map((el) => el.textContent);
    expect(shown()).toHaveLength(10);
    expect(shown()[0]).toBe('A!C2InB2:B301 · 300 cellsReadsC2:C301');
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Show all 12')!.click());
    expect(shown()).toHaveLength(12);
  });
});

describe('a link into a name', () => {
  it('LINK-05: says which sheet each formula is on, and lists further ranges when asked', () => {
    const nodes = ['Rates', 'Rate', 'Jan', 'Feb'].map(sheet);
    nodes[1].data.isNamedRange = true;
    const edge = link('Rates', 'Rate', 'named-range');
    edge.data!.references = ['Jan', 'Feb'].flatMap((sourceNode) =>
      [2, 4, 6, 8, 10, 12].map((r) => ({ sourceCell: `B${r}`, formula: 'Rate', targetCells: ['A1'], sourceNode })));
    showLink(nodes, [edge], edge);
    const shown = () => [...host.querySelectorAll('[data-testid="link-formula"]')].map((el) => el.textContent);
    expect(shown()).toEqual([
      'RateOnJanInB2, B4, B6, B8 and 2 more · 6 cellsReadsA1',
      'RateOnFebInB2, B4, B6, B8 and 2 more · 6 cellsReadsA1',
    ]);
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === '2 more')!.click());
    expect(shown()[0]).toBe('RateOnJanInB2, B4, B6, B8, B10, B12 · 6 cellsReadsA1');
  });
});

describe('LinkFacts', () => {
  it('LINK-03: write links count for the heaviest link but not as reads', () => {
    const nodes = ['Q', 'T', 'R', 'S'].map(sheet);
    // Q writes T heavily; S reads R; nothing reads Q.
    const edges = [link('Q', 'T', 'writes', 9), link('R', 'S', 'internal', 2)];
    act(() => root.render(<LinkFacts nodes={nodes} edges={edges} />));
    const text = host.textContent ?? '';
    expect(text).toContain('Reads the mostS, 1 sheet');
    expect(text).toContain('Heaviest linkQ writes T, 9');
    expect(text).toContain('Read by nothingQ, T +1');
  });
});
