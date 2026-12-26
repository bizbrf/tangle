// The formulas that read their own sheet, for looking up a cell. A big model has hundreds of
// thousands, nearly all copies of a few, so copies are kept as one formula and the cells it fills.

import type { ExcelTable, OwnFormula, OwnFormulas } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { compactBoxes, copyPattern, type FormulaGroup } from './formulaGroups';
import { parseAddress, shiftFormula } from './shiftFormula';

/** Different formulas kept per sheet; past it the sheet is marked as cut. */
export const MAX_OWN_FORMULAS = 50_000;

/** A range that stays put however the formula is copied: `$` before each part. */
export const pinned = (range: string) => range.replace(/\$/g, '').replace(/[A-Z]+|\d+/gi, '$$$&');

/** The cells a table reference reads, as they move when its formula is copied: with `@` or `#This Row` the row goes along. */
export function tableRange(table: ExcelTable, spec: string, range: string): string {
  const thisRow = spec.trim().startsWith('@') || /#this row/i.test(spec);
  return thisRow && range !== table.cells ? range.replace(/\$/g, '').replace(/[A-Z]+/gi, '$$$&') : pinned(range);
}

/** Gathers one sheet's formulas while it is parsed. */
export class OwnFormulaList {
  private groups = new Map<string, { item: Omit<OwnFormula, 'cells'>; boxes: Box[]; open: Map<number, Box> }>();
  private cut = false;

  /**
   * `moving` are ranges as the formula writes them, `$` and all; `fixed` are ranges it reaches through
   * names and tables, from pinned() or tableRange(). `alone` keeps a formula apart from its copies.
   */
  add(cell: string, formula: string, moving: readonly string[], fixed: readonly string[], output?: string, alone = false) {
    if (moving.length + fixed.length === 0) return;
    const at = parseAddress(cell);
    if (!at) return;
    const single = alone || output !== undefined;
    // The same text reads other cells in another table: [@Rate]. The row that moves along is left out.
    const elsewhere = fixed.length ? fixed.join().replace(/([A-Z])\d+/g, '$1') : '';
    const key = single ? cell : `${copyPattern(formula, at)}\u0000${elsewhere}`;
    let group = this.groups.get(key);
    if (!group) {
      if (this.groups.size >= MAX_OWN_FORMULAS) {
        this.cut = true;
        return;
      }
      const reads = [...new Set([...(single ? moving.map(pinned) : moving), ...(single ? fixed.map(pinned) : fixed)])];
      this.groups.set(key, (group = { item: { formula, cell, reads, ...(output ? { array: true as const } : {}) }, boxes: [], open: new Map() }));
    }
    const box = output ? rangeBox(output) : null;
    if (box) {
      group.boxes.push(box);
      return;
    }
    // Sheets are read row by row, so a filled column grows one cell at a time
    const col = at.col + 1;
    const run = group.open.get(col);
    if (run && run.r2 === at.row - 1) run.r2 = at.row;
    else {
      const start = { c1: col, c2: col, r1: at.row, r2: at.row };
      group.boxes.push(start);
      group.open.set(col, start);
    }
  }

  result(): OwnFormulas | undefined {
    if (this.groups.size === 0) return undefined;
    const formulas = [...this.groups.values()].map(({ item, boxes }) => ({ ...item, cells: compactBoxes(boxes).map(boxRange) }));
    return { formulas, ...(this.cut ? { cut: true } : {}) };
  }
}

/** One end of a range along one axis: where it is for the first cell, and whether it moves with a copy. */
interface End { at: number; moves: boolean }
interface Read { cols: [End, End]; rows: [End, End] }

function readOf(range: string): Read | null {
  const ends = range.split(':').map((part) => /^(\$?)([A-Z]*)(\$?)(\d*)$/i.exec(part));
  const box = rangeBox(range);
  if (!box || ends.some((e) => !e)) return null;
  const [a, b] = [ends[0]!, ends[ends.length - 1]!];
  const number = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  // In $4 the $ stands before the row, but matches first
  const row = (e: RegExpExecArray): End => ({ at: Number(e[4]), moves: !(e[3] || (!e[2] && e[1])) });
  const col = (e: RegExpExecArray): End => ({ at: number(e[2]), moves: !e[1] });
  const all: [End, End] = [{ at: 1, moves: false }, { at: Infinity, moves: false }];
  return { cols: a[2] ? [col(a), col(b)] : all, rows: a[4] ? [row(a), row(b)] : all };
}

/** Of the copies from `lo` to `hi`, the runs whose range meets `from`..`to`, along one axis; `first` is where the formula stands. */
function meets(ends: [End, End], first: number, lo: number, hi: number, from: number, to: number): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  // The range meets when its lower end is at or before `to` and its upper end at or after `from`. A copy can
  // turn a range such as B$5:B2 round, so either end can be the lower one.
  for (const low of ends) {
    for (const high of ends) {
      let a = lo, b = hi;
      if (low.moves) b = Math.min(b, to - low.at + first);
      else if (low.at > to) continue;
      if (high.moves) a = Math.max(a, from - high.at + first);
      else if (high.at < from) continue;
      if (a <= b) runs.push([a, b]);
    }
  }
  runs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of runs) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** All a range covers over the copies from `lo` to `hi`. */
function covers(ends: [End, End], first: number, lo: number, hi: number): [number, number] {
  const all = ends.flatMap((e) => (e.moves ? [e.at + lo - first, e.at + hi - first] : [e.at]));
  return [Math.min(...all), Math.max(...all)];
}

/** How many cells the boxes cover together. */
function cellCount(boxes: Box[]): number {
  if (boxes.length === 1) return (boxes[0].c2 - boxes[0].c1 + 1) * (boxes[0].r2 - boxes[0].r1 + 1);
  const cols = [...new Set(boxes.flatMap((b) => [b.c1, b.c2 + 1]))].sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i + 1 < cols.length; i++) {
    const here = boxes.filter((b) => b.c1 <= cols[i] && b.c2 >= cols[i]).sort((a, b) => a.r1 - b.r1);
    let rows = 0, end = 0;
    for (const b of here) {
      rows += Math.max(0, b.r2 - Math.max(b.r1, end + 1) + 1);
      end = Math.max(end, b.r2);
    }
    total += rows * (cols[i + 1] - cols[i]);
  }
  return total;
}

/** The sheet's formulas that read `cells`, and what the formulas in `cells` read, on the sheet itself. */
export function traceOwn(own: OwnFormulas | undefined, cells: Box): { readBy: FormulaGroup[]; reads: FormulaGroup[] } {
  const readBy: FormulaGroup[] = [];
  const reads: FormulaGroup[] = [];
  for (const { formula, cell, cells: filled, reads: ranges, array } of own?.formulas ?? []) {
    const at = parseAddress(cell)!;
    const first = { col: at.col + 1, row: at.row };
    const parsed = ranges.map(readOf).filter((r) => r !== null);
    /** The entry for some of the cells a formula fills: its text and what it reads, from there. */
    const entry = (boxes: Box[], count: number): FormulaGroup => {
      const found = compactBoxes(boxes);
      const seen = boxes.flatMap((b) => parsed.map((r) => {
        const [c1, c2] = covers(r.cols, first.col, b.c1, b.c2);
        const [r1, r2] = covers(r.rows, first.row, b.r1, b.r2);
        return { c1, c2, r1, r2 };
      }));
      return {
        formula: !array ? shiftFormula(formula, found[0].c1 - first.col, found[0].r1 - first.row) : formula,
        cells: found.map(boxRange), count, reads: compactBoxes(seen).map(boxRange),
      };
    };
    const reading: Box[] = [];
    const inside: Box[] = [];
    let readingCount = 0;
    for (const range of filled) {
      const box = rangeBox(range)!;
      const hits = parsed.flatMap((r) => meets(r.cols, first.col, box.c1, box.c2, cells.c1, cells.c2).flatMap(([c1, c2]) =>
        meets(r.rows, first.row, box.r1, box.r2, cells.r1, cells.r2).map(([r1, r2]) => ({ c1, c2, r1, r2 }))));
      if (hits.length) {
        reading.push(...hits);
        readingCount += cellCount(hits);
      }
      const both = { c1: Math.max(box.c1, cells.c1), c2: Math.min(box.c2, cells.c2), r1: Math.max(box.r1, cells.r1), r2: Math.min(box.r2, cells.r2) };
      if (both.c1 <= both.c2 && both.r1 <= both.r2) inside.push(both);
    }
    if (reading.length) readBy.push(entry(reading, readingCount));
    if (inside.length) reads.push(entry(inside, inside.reduce((n, b) => n + cellCount([b]), 0)));
  }
  return { readBy, reads };
}
