// @vitest-environment jsdom
// tests/unit/matrix-view.test.tsx
// Covers MatrixView rendering: a hover kept from a bigger matrix, and how write cells read.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Edge, Node } from '@xyflow/react';
import type { EdgeData, NodeData } from '../../src/lib/graph';
import { MatrixView } from '../../src/components/Graph/MatrixView';
import { statsWords } from '../../src/components/Graph/statsWords';
import type { Emphasis } from '../../src/components/Graph/emphasis';

function sheet(id: string): Node<NodeData> {
  return {
    id, position: { x: 0, y: 0 }, type: 'sheet',
    data: { label: id, workbookName: 'Book.xlsx', sheetName: id, isExternal: false, isFileNode: false, isNamedRange: false, isTable: false, sheetCount: 0, outgoingCount: 0, incomingCount: 0, workload: null },
  };
}

function link(source: string, target: string, edgeKind: EdgeData['edgeKind']): Edge<EdgeData> {
  return { id: `${source}->${target}`, source, target, data: { references: [], refCount: 1, edgeKind } as EdgeData };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function render(nodes: Node<NodeData>[], edges: Edge<EdgeData>[], emphasis: Emphasis | null = null, format?: 'access') {
  act(() => root!.render(
    <MatrixView compact={false} pinHeading nodes={nodes} edges={edges} selectedEdgeId={null} onSelectEdge={() => {}} emphasis={emphasis} words={statsWords([{ format }])} style={{}} />,
  ));
}

describe('MatrixView', () => {
  it('MAT-06: a hover on a row that a filter removes does not crash', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    render([sheet('A'), sheet('B')], [link('A', 'B', 'internal')]);
    const grid = host.querySelector('[data-testid="matrix-cell"]')!.parentElement!;
    // 2 sheets give 44px cells; jsdom puts the grid at 0,0. Hover the second row.
    act(() => { grid.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 60 })); });
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(() => render([sheet('A')], [])).not.toThrow();
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('MAT-10: a workbook too short for its name shows the part that tells it apart, or nothing', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const book = (name: string, sheets: number) => Array.from({ length: sheets }, (_, i) => {
      const n = sheet(`${name}-${i}`);
      return { ...n, data: { ...n.data, workbookName: name } };
    });
    // 40 sheets give 18px rows
    render([...book('Entity-01 UK.xlsx', 3), ...book('Entity-02 US.xlsx', 3), ...book('Entity-03 Canada.xlsx', 3), ...book('Group.xlsx', 30), ...book('Rates.xlsx', 1)], []);
    const strip = (name: string) => host!.querySelector(`[title="${name}"]`)!.textContent;
    expect(['Entity-01 UK.xlsx', 'Entity-02 US.xlsx', 'Group.xlsx', 'Rates.xlsx'].map(strip)).toEqual(['01 UK', '02 US', 'Group', '']);
  });

  it('MAT-07: a query write cell says the query writes the table', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    render([sheet('qdel_Old'), sheet('tblClaims')], [link('qdel_Old', 'tblClaims', 'writes')]);
    const cell = host.querySelector('[data-testid="matrix-cell"]')!;
    expect(cell.getAttribute('aria-label')).toMatch(/^qdel_Old writes tblClaims/);
  });

  it('MAT-09: with only databases loaded it speaks of tables, queries and objects', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    render([sheet('tblClaims'), sheet('qryOpen')], [link('tblClaims', 'qryOpen', 'query')], null, 'access');
    expect(host.textContent).toContain('Each row is a table or query');
    expect(host.textContent).toContain('mark objects that read each other');
    expect(host.querySelector('[aria-label="Sort rows"]')!.textContent).toBe('DatabaseMost linksDepth');
    expect(host.textContent).not.toMatch(/sheet|formula|workbook/i);
    render([sheet('A')], []);
    expect(host.querySelector('[aria-label="Sort rows"]')!.textContent).toBe('WorkbookMost linksDepth');
  });

  it('MAT-08: cells dim like graph links: both ends must be emphasized', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const nodes = [sheet('A'), sheet('B'), sheet('C')];
    const edges = [link('A', 'B', 'internal'), link('B', 'C', 'internal')];
    // A search that matches A and B only: A->B stays, B->C fades.
    render(nodes, edges, { nodeIds: new Set(['A', 'B']) });
    const opacity = (name: RegExp) =>
      [...host!.querySelectorAll<HTMLElement>('[data-testid="matrix-cell"]')].find((c) => name.test(c.getAttribute('aria-label')!))!.style.opacity;
    expect(opacity(/^B reads A/)).toBe('1');
    expect(opacity(/^C reads B/)).toBe('0.3');
  });
});
