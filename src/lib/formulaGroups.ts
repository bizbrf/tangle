// The formulas behind a link, with copies shown once. Filling a formula across a row or
// down a column writes it again in each cell with its relative references moved along;
// one entry with the cells it fills says the same, and lets a formula that breaks the pattern stand out.

import type { EdgeReference } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { parseAddress, shiftFormula } from './shiftFormula';

export interface FormulaGroup {
  /** The formula as its first cell has it, without the leading =; an Access query's SQL. */
  formula: string;
  /** The cells it fills, as ranges. An Access query has its clause (FROM), a linked table those words. */
  cells: string[];
  /** How many cells that is. */
  count: number;
  /** The ranges all of them read through this link. */
  reads: string[];
  /** The sheet it is on, by node id, where a link gathers several (EdgeReference.sourceNode). */
  sheet?: string;
}

// Copies are compared as if moved to one far-off cell: far enough that no reference runs off the sheet.
const FAR_COL = 20_000;
const FAR_ROW = 2_000_000;

/** Excel ignores case outside text, and some programs write references in lower case. */
export function upperCase(formula: string): string {
  return formula.replace(/"(?:[^"]|"")*"|[^"]+/g, (part) => (part.startsWith('"') ? part : part.toUpperCase()));
}

/** What copies of a formula have in common: the formula as it would be in one far-off cell. References in lower case stay as they are. */
export function copyPattern(formula: string, at: { col: number; row: number }): string {
  return shiftFormula(formula, FAR_COL - at.col, FAR_ROW - at.row);
}

/** One entry per distinct formula, in the order the first of each comes. */
export function groupFormulas(references: readonly EdgeReference[]): FormulaGroup[] {
  const groups = new Map<string, { formula: string; sheet?: string; inCells: boolean; cells: Set<string>; reads: Set<string> }>();
  for (const { sourceCell, outputCells, formula, targetCells, sourceNode } of references) {
    const at = parseAddress(sourceCell);
    const pattern = at ? copyPattern(upperCase(formula), at) : `${sourceCell}\u0000${formula}`;
    const key = `${sourceNode ?? ''}\u0000${pattern}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { formula, sheet: sourceNode, inCells: at !== null, cells: new Set(), reads: new Set() }));
    group.cells.add(outputCells ?? sourceCell);
    for (const cells of targetCells) group.reads.add(cells);
  }
  return [...groups.values()].map(({ formula, sheet, inCells, cells, reads }) => ({
    formula, cells: inCells ? compactRanges(cells) : [...cells], count: cells.size, reads: compactRanges(reads), ...(sheet ? { sheet } : {}),
  }));
}

/** An address in a formula as a box. Letters alone are a name whose cells aren't known (Tax), not a column, which is A:A. */
export function addressBox(address: string): Box | null {
  return /\d|:/.test(address) ? rangeBox(address) : null;
}

/** Joins ranges that touch or overlap: first down each column, then across. Anything that isn't a range follows, as it is. */
export function compactRanges(ranges: Iterable<string>): string[] {
  const boxes: Box[] = [];
  const other = new Set<string>();
  for (const range of ranges) {
    const box = addressBox(range);
    if (box) boxes.push(box);
    else other.add(range);
  }
  return [...compactBoxes(boxes).map(boxRange), ...other];
}

/** The same for boxes. */
export function compactBoxes(boxes: Box[]): Box[] {
  const down = join(boxes, (b) => `${b.c1}:${b.c2}`, 'r1', 'r2');
  const across = join(down, (b) => `${b.r1}:${b.r2}`, 'c1', 'c2');
  across.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
  return across;
}

/** Joins boxes of the same extent one way that touch or overlap the other way, from `lo` to `hi`. */
function join(boxes: Box[], extent: (b: Box) => string, lo: 'r1' | 'c1', hi: 'r2' | 'c2'): Box[] {
  const lanes = new Map<string, Box[]>();
  for (const box of boxes) {
    const lane = lanes.get(extent(box));
    if (lane) lane.push(box);
    else lanes.set(extent(box), [box]);
  }
  const out: Box[] = [];
  for (const lane of lanes.values()) {
    lane.sort((a, b) => a[lo] - b[lo]);
    let last: Box | null = null;
    for (const box of lane) {
      if (last && box[lo] <= last[hi] + 1) last[hi] = Math.max(last[hi], box[hi]);
      else out.push((last = { ...box }));
    }
  }
  return out;
}
