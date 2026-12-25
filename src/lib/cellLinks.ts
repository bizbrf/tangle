// Looking up one cell: which formulas on other sheets read it, and what it reads from them.
// Formulas that read only their own sheet are not kept after parsing, so they are not found here.

import type { Edge } from '@xyflow/react';
import type { EdgeReference } from '../types';
import type { Box } from './cellGraph';
import { addressBox, groupFormulas, type FormulaGroup } from './formulaGroups';
import type { EdgeData } from './graph';

export interface CellLinks {
  /** The other sheet's node. */
  id: string;
  /** The link to it; through a drawn name or table, the part on the other sheet's side. */
  edgeId: string;
  formulas: FormulaGroup[];
}

export interface CellTrace {
  readBy: CellLinks[];
  reads: CellLinks[];
  /** Formulas that read the sheet through a name whose cells their file didn't say, so they may read these. */
  unsure: number;
}

const MAX_COL = 16_384;
const MAX_ROW = 1_048_576;

/** A cell or range as typed, `b4`, `$B$4:$D$9` or `B:B`; null when it isn't one. */
export function parseCells(typed: string): Box | null {
  const text = typed.trim().replace(/^=/, '');
  // A lone 4 is an unfinished B4, not a row
  const box = /[a-z:]/i.test(text) ? addressBox(text) : null;
  if (!box || box.c1 < 1 || box.r1 < 1) return null;
  const fits = (last: number, max: number) => last <= max || last === Infinity;
  return fits(box.c2, MAX_COL) && fits(box.r2, MAX_ROW) ? box : null;
}

const overlaps = (a: Box, b: Box) => a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;

/** What reads `cells` of the sheet `nodeId`, and what those cells read, along the graph's edges. */
export function traceCells(nodeId: string, cells: Box, edges: readonly Edge<EdgeData>[]): CellTrace {
  const unsure = new Set<EdgeReference>();
  const touches = (range: string) => {
    const box = addressBox(range);
    return box !== null && overlaps(box, cells);
  };
  const readsCells = (ref: EdgeReference) => {
    if (ref.targetCells.some(touches)) return true;
    if (ref.targetCells.some((range) => addressBox(range) === null)) unsure.add(ref);
    return false;
  };
  return {
    readBy: follow(nodeId, 'source', 'target', edges, readsCells),
    reads: follow(nodeId, 'target', 'source', edges, (ref) => touches(ref.outputCells ?? ref.sourceCell)),
    unsure: unsure.size,
  };
}

/** Every formula listed under a sheet is on that sheet, whether or not its reference came through a drawn name. */
const onOneSheet = (ref: EdgeReference): EdgeReference => ({ ...ref, sourceNode: undefined });

type End = 'source' | 'target';

/** The references `keep` picks on the node's edges, by the sheet at their other end. */
function follow(nodeId: string, near: End, far: End, edges: readonly Edge<EdgeData>[], keep: (ref: EdgeReference) => boolean): CellLinks[] {
  const found = new Map<string, { edgeId: string; refs: EdgeReference[] }>();
  const add = (edge: Edge<EdgeData>, refs: EdgeReference[]) => {
    if (refs.length === 0 || edge[far] === nodeId) return;
    const entry = found.get(edge[far]);
    if (entry) entry.refs.push(...refs);
    else found.set(edge[far], { edgeId: edge.id, refs });
  };
  // A drawn name or table stands between two sheets, with the same reference on both of its edges
  const between = new Map<string, Set<EdgeReference>>();
  for (const edge of edges) {
    if (edge[near] !== nodeId || !edge.data) continue;
    const refs = edge.data.references.filter(keep);
    const { edgeKind } = edge.data;
    if (edgeKind === 'named-range' || edgeKind === 'table') between.set(edge[far], new Set(refs));
    else add(edge, refs);
  }
  for (const edge of between.size ? edges : []) {
    const refs = between.get(edge[near]);
    if (refs?.size) add(edge, edge.data?.references.filter((ref) => refs.has(ref)) ?? []);
  }
  return [...found].map(([id, { edgeId, refs }]) => ({ id, edgeId, formulas: groupFormulas(refs.map(onOneSheet)) }));
}
