// Which cells have another formula in a newer version of a sheet, among the formulas that read the
// sheet itself. Works on the ranges each formula fills, so a filled column counts as one change.

import type { OwnFormula, OwnFormulas } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { compactBoxes, copyPattern } from './formulaGroups';
import { parseAddress, shiftFormula } from './shiftFormula';

export interface OwnChange {
  /** A cell, or a range the change runs through. */
  cells: string;
  /** The formula each version has in the first of its cells; absent when it isn't one that reads cells of its sheet. */
  before?: string;
  after?: string;
}

/** Changed ranges looked at per sheet, before the list would be too long to read anyway. */
const MAX_PIECES = 2_000;

/** What is left of the boxes outside `cut`. */
function outside(boxes: Box[], cut: Box): Box[] {
  return boxes.flatMap((b) => {
    if (cut.c1 > b.c2 || cut.c2 < b.c1 || cut.r1 > b.r2 || cut.r2 < b.r1) return [b];
    const r1 = Math.max(b.r1, cut.r1), r2 = Math.min(b.r2, cut.r2);
    return [
      { ...b, r2: cut.r1 - 1 }, { ...b, r1: cut.r2 + 1 },
      { c1: b.c1, c2: cut.c1 - 1, r1, r2 }, { c1: cut.c2 + 1, c2: b.c2, r1, r2 },
    ].filter((p) => p.c1 <= p.c2 && p.r1 <= p.r2);
  });
}

const minus = (boxes: Box[], cuts: Box[]) => cuts.reduce(outside, boxes);

interface Filled { formula: OwnFormula; ranges: Set<string> }

/** A sheet's formulas by what their copies have in common, without those that also read another place. */
function byPattern(own: OwnFormulas | undefined, linking: ReadonlySet<string>): Map<string, Filled> {
  const out = new Map<string, Filled>();
  for (const formula of own?.formulas ?? []) {
    if (linking.has(formula.cell)) continue;
    const key = `${formula.array ? 'array' : ''}\u0000${copyPattern(formula.formula, parseAddress(formula.cell)!)}`;
    const known = out.get(key);
    if (known) for (const range of formula.cells) known.ranges.add(range);
    else out.set(key, { formula, ranges: new Set(formula.cells) });
  }
  return out;
}

interface Piece { formula: OwnFormula; box: Box }

/**
 * The cells whose own-sheet formula differs, by ranges that had one formula and now have one other. `linkingBefore` and
 * `linkingAfter` are the cells whose formula also reads another sheet or file, which are compared elsewhere.
 * Null when too much differs to list.
 */
export function compareOwn(before: OwnFormulas | undefined, after: OwnFormulas | undefined, linkingBefore: ReadonlySet<string>, linkingAfter: ReadonlySet<string>): OwnChange[] | null {
  const old = byPattern(before, linkingBefore), now = byPattern(after, linkingAfter);
  const gone: Piece[] = [], added: Piece[] = [];
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(key), b = now.get(key);
    // A range both have can't meet another range of either, so only the others are compared
    const onlyA = [...(a?.ranges ?? [])].filter((r) => !b?.ranges.has(r)).map((r) => rangeBox(r)!);
    const onlyB = [...(b?.ranges ?? [])].filter((r) => !a?.ranges.has(r)).map((r) => rangeBox(r)!);
    if (onlyA.length + onlyB.length > MAX_PIECES) return null;
    if (a) for (const box of minus(onlyA, onlyB)) gone.push({ formula: a.formula, box });
    if (b) for (const box of minus(onlyB, onlyA)) added.push({ formula: b.formula, box });
    if (gone.length + added.length > MAX_PIECES) return null;
  }

  const changes = new Map<string, { before?: OwnFormula; after?: OwnFormula; boxes: Box[] }>();
  const add = (was: OwnFormula | undefined, is: OwnFormula | undefined, box: Box) => {
    const key = `${was?.cell ?? ''}|${is?.cell ?? ''}`;
    const entry = changes.get(key);
    if (entry) entry.boxes.push(box);
    else changes.set(key, { before: was, after: is, boxes: [box] });
  };
  for (const g of gone) {
    for (const n of added) {
      const both = { c1: Math.max(g.box.c1, n.box.c1), c2: Math.min(g.box.c2, n.box.c2), r1: Math.max(g.box.r1, n.box.r1), r2: Math.min(g.box.r2, n.box.r2) };
      if (both.c1 <= both.c2 && both.r1 <= both.r2) add(g.formula, n.formula, both);
    }
  }
  const linkBoxes = (cells: ReadonlySet<string>) => compactBoxes([...cells].flatMap((c) => rangeBox(c) ?? []));
  // A cell that began or stopped reading another place is listed with the linking formulas
  if (gone.length) {
    const cuts = [...added.map((p) => p.box), ...linkBoxes(linkingAfter)];
    for (const { formula, box } of gone) for (const left of minus([box], cuts)) add(formula, undefined, left);
  }
  if (added.length) {
    const cuts = [...gone.map((p) => p.box), ...linkBoxes(linkingBefore)];
    for (const { formula, box } of added) for (const left of minus([box], cuts)) add(undefined, formula, left);
  }

  const as = (formula: OwnFormula | undefined, first: Box) => {
    if (!formula || formula.array) return formula?.formula;
    const at = parseAddress(formula.cell)!;
    return shiftFormula(formula.formula, first.c1 - 1 - at.col, first.r1 - at.row);
  };
  return [...changes.values()]
    .flatMap(({ boxes, ...change }) => compactBoxes(boxes).map((box) => ({ ...change, box })))
    .sort((a, b) => a.box.r1 - b.box.r1 || a.box.c1 - b.box.c1)
    .map(({ before: was, after: is, box }) => ({ cells: boxRange(box), before: as(was, box), after: as(is, box) }));
}
