// Which cells have another formula in a newer version of a sheet, among the formulas that read the
// sheet itself. Works on the ranges each formula fills, so a filled column counts as one change.

import type { OwnFormula, OwnFormulas } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { compactBoxes, copyPattern } from './formulaGroups';
import { indexToCol, parseAddress, shiftFormula } from './shiftFormula';

export interface OwnChange {
  /** A cell, or a range the change runs through. */
  cells: string;
  /** The formula each version has in the first of its cells; absent when it isn't one that reads cells of its sheet. */
  before?: string;
  after?: string;
}

/** Changed ranges per sheet, looked at or listed, before the list would be too long to read anyway. */
const MAX_PIECES = 2_000;

const meet = (a: Box, b: Box) => a.c1 <= b.c2 && a.c2 >= b.c1 && a.r1 <= b.r2 && a.r2 >= b.r1;

/** What is left of the boxes outside `cut`. */
function outside(boxes: Box[], cut: Box): Box[] {
  return boxes.flatMap((b) => {
    if (!meet(b, cut)) return [b];
    const r1 = Math.max(b.r1, cut.r1), r2 = Math.min(b.r2, cut.r2);
    return [
      { ...b, r2: cut.r1 - 1 }, { ...b, r1: cut.r2 + 1 },
      { c1: b.c1, c2: cut.c1 - 1, r1, r2 }, { c1: cut.c2 + 1, c2: b.c2, r1, r2 },
    ].filter((p) => p.c1 <= p.c2 && p.r1 <= p.r2);
  });
}

/** What is left of a box outside all of `cuts`. */
const minus = (box: Box, cuts: Box[]) => cuts.filter((cut) => meet(box, cut)).reduce(outside, [box]);

interface Filled { formula: OwnFormula; ranges: Set<string> }

/** A sheet's formulas by what their copies have in common, without those that also read another place. */
function byPattern(own: OwnFormulas | undefined, linking: ReadonlyMap<string, string>): Map<string, Filled> {
  const out = new Map<string, Filled>();
  for (const formula of own?.formulas ?? []) {
    if (linking.has(formula.cell)) continue;
    // All cells of an array have the one text, which doesn't move along with them
    const key = formula.array ? `array\u0000${formula.formula}` : copyPattern(formula.formula, parseAddress(formula.cell)!);
    const known = out.get(key);
    if (known) for (const range of formula.cells) known.ranges.add(range);
    else out.set(key, { formula, ranges: new Set(formula.cells) });
  }
  return out;
}

/** A formula as the copy in one of its cells has it; columns count from 1. */
function formulaAt({ formula, cell, array }: OwnFormula, col: number, row: number): string {
  if (array) return formula;
  const at = parseAddress(cell)!;
  return shiftFormula(formula, col - 1 - at.col, row - at.row);
}

/** The formula that reads its own sheet in each of `cells`, where there is one. */
export function ownFormulasAt(own: OwnFormulas | undefined, cells: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const wanted = new Map(cells.flatMap((cell) => {
    const at = parseAddress(cell);
    return at ? [[cell, { c: at.col + 1, r: at.row }] as const] : [];
  }));
  if (wanted.size === 0) return out;
  for (const formula of own?.formulas ?? []) {
    for (const range of formula.cells) {
      const box = rangeBox(range)!;
      // Looks through the range or the cells, whichever are fewer
      if ((box.c2 - box.c1 + 1) * (box.r2 - box.r1 + 1) < wanted.size) {
        for (let r = box.r1; r <= box.r2; r++) {
          for (let c = box.c1; c <= box.c2; c++) {
            const cell = `${indexToCol(c - 1)}${r}`;
            if (wanted.has(cell)) out.set(cell, formulaAt(formula, c, r));
          }
        }
      } else {
        for (const [cell, { c, r }] of wanted) {
          if (c >= box.c1 && c <= box.c2 && r >= box.r1 && r <= box.r2) out.set(cell, formulaAt(formula, c, r));
        }
      }
    }
  }
  return out;
}

interface Piece { formula: OwnFormula; box: Box }

/**
 * The cells whose own-sheet formula differs, by ranges that had one formula and now have one other. `linkingBefore` and
 * `linkingAfter` are the cells whose formula also reads another sheet or file, which are compared elsewhere, each with
 * the cells its result fills.
 * Null when too much differs to list.
 */
export function compareOwn(before: OwnFormulas | undefined, after: OwnFormulas | undefined, linkingBefore: ReadonlyMap<string, string>, linkingAfter: ReadonlyMap<string, string>): OwnChange[] | null {
  const old = byPattern(before, linkingBefore), now = byPattern(after, linkingAfter);
  const gone: Piece[] = [], added: Piece[] = [];
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(key), b = now.get(key);
    // A range both have can't meet another range of either, so only the others are compared
    const onlyA = [...(a?.ranges ?? [])].filter((r) => !b?.ranges.has(r)).map((r) => rangeBox(r)!);
    const onlyB = [...(b?.ranges ?? [])].filter((r) => !a?.ranges.has(r)).map((r) => rangeBox(r)!);
    if (onlyA.length + onlyB.length > MAX_PIECES) return null;
    for (const [mine, from, others, into] of [[onlyA, a, onlyB, gone], [onlyB, b, onlyA, added]] as const) {
      for (const range of mine) {
        for (const box of minus(range, others)) into.push({ formula: from!.formula, box });
        if (gone.length + added.length > MAX_PIECES) return null;
      }
    }
  }

  const changes = new Map<string, { before?: OwnFormula; after?: OwnFormula; boxes: Box[] }>();
  let listed = 0;
  const add = (was: OwnFormula | undefined, is: OwnFormula | undefined, box: Box) => {
    listed++;
    const key = `${was?.cell ?? ''}|${is?.cell ?? ''}`;
    const entry = changes.get(key);
    if (entry) entry.boxes.push(box);
    else changes.set(key, { before: was, after: is, boxes: [box] });
  };
  for (const g of gone) {
    for (const n of added) {
      if (!meet(g.box, n.box)) continue;
      const both = { c1: Math.max(g.box.c1, n.box.c1), c2: Math.min(g.box.c2, n.box.c2), r1: Math.max(g.box.r1, n.box.r1), r2: Math.min(g.box.r2, n.box.r2) };
      add(g.formula, n.formula, both);
    }
    if (listed > MAX_PIECES) return null;
  }
  const linkBoxes = (cells: ReadonlyMap<string, string>) => compactBoxes([...cells.values()].flatMap((c) => rangeBox(c) ?? []));
  // A cell that began or stopped reading another place is listed with the linking formulas
  if (gone.length) {
    const cuts = [...added.map((p) => p.box), ...linkBoxes(linkingAfter)];
    for (const { formula, box } of gone) {
      for (const left of minus(box, cuts)) add(formula, undefined, left);
      if (listed > MAX_PIECES) return null;
    }
  }
  if (added.length) {
    const cuts = [...gone.map((p) => p.box), ...linkBoxes(linkingBefore)];
    for (const { formula, box } of added) {
      for (const left of minus(box, cuts)) add(undefined, formula, left);
      if (listed > MAX_PIECES) return null;
    }
  }

  return [...changes.values()]
    .flatMap(({ boxes, ...change }) => compactBoxes(boxes).map((box) => ({ ...change, box })))
    .sort((a, b) => a.box.r1 - b.box.r1 || a.box.c1 - b.box.c1)
    .map(({ before: was, after: is, box }) => ({ cells: boxRange(box), before: was && formulaAt(was, box.c1, box.r1), after: is && formulaAt(is, box.c1, box.r1) }));
}
