// Rows and columns added to or removed from a workbook's sheets between two versions, and what the old
// version looks like once they are: every formula below an added row stands a row lower, and every
// reference to a cell below it says so. Comparing that with the new version leaves only real changes.

import type { OwnFormula, OwnFormulas, ParsedSheet, SheetReference, WorkbookFile } from '../types';
import { boxRange, rangeBox } from './cellGraph';
import { colToIndex, indexToCol, parseAddress, rewriteReferences, shiftFormula } from './shiftFormula';

export type Axis = 'row' | 'col';

/** `count` lines added before the old line `at`, or removed from it on when negative. */
export interface Move { /** As the new version spells it. */ sheet: string; axis: Axis; at: number; count: number }

const fold = (s: string) => s.normalize('NFC').toLowerCase();

/** Where a sheet's lines went: from line `from` on they stand `by` further, or are gone when null. Lines count from 1. */
type LineMap = Array<{ from: number; by: number | null }>;
type SheetMap = Record<Axis, LineMap>;
type Maps = Map<string, SheetMap>;

const still = (): LineMap => [{ from: 1, by: 0 }];

function newLine(map: LineMap, line: number): number | null {
  let by: number | null = 0;
  for (const part of map) {
    if (part.from > line) break;
    by = part.by;
  }
  return by === null ? null : line + by;
}

function buildMaps(moves: readonly Move[]): Maps {
  const maps: Maps = new Map();
  for (const axis of ['row', 'col'] as const) {
    const bySheet = new Map<string, Move[]>();
    for (const move of moves) if (move.axis === axis) bySheet.set(fold(move.sheet), [...(bySheet.get(fold(move.sheet)) ?? []), move]);
    for (const [sheet, list] of bySheet) {
      const map = still();
      let by = 0;
      for (const { at, count } of [...list].sort((a, b) => a.at - b.at)) {
        if (count < 0) map.push({ from: at, by: null });
        by += count;
        map.push({ from: count < 0 ? at - count : at, by });
      }
      const entry = maps.get(sheet) ?? { row: still(), col: still() };
      entry[axis] = map;
      maps.set(sheet, entry);
    }
  }
  return maps;
}

/** The two ends of a range along one axis after the move, or null when all of it is gone. */
function moveEnds(map: LineMap, a: number, b: number): [number, number] | null {
  let lo = Math.min(a, b), hi = Math.max(a, b);
  // An end on a removed line moves inwards to the nearest one left, as in Excel
  for (let i = 0; i < map.length; i++) {
    const end = i + 1 < map.length ? map[i + 1].from - 1 : Infinity;
    if (map[i].by === null && map[i].from <= lo && lo <= end) lo = end + 1;
  }
  for (let i = map.length - 1; i >= 0; i--) {
    const end = i + 1 < map.length ? map[i + 1].from - 1 : Infinity;
    if (map[i].by === null && map[i].from <= hi && hi <= end) hi = map[i].from - 1;
  }
  if (lo > hi) return null;
  const ends: [number, number] = [newLine(map, lo)!, newLine(map, hi)!];
  return a <= b ? ends : [ends[1], ends[0]];
}

const REF = /^(\$?)([A-Z]*)(\$?)(\d*)$/;
interface End { colFixed: string; col: number; rowFixed: string; row: number }

/** One end of a reference; a whole column has no row (0), a whole row no column (0). */
function endOf(part: string): End {
  const [, a, letters, b, digits] = REF.exec(part)!;
  // In $4 the $ stands before the row, but matches first
  return { colFixed: letters ? a : '', col: letters ? colToIndex(letters) + 1 : 0, rowFixed: letters ? b : a || b, row: Number(digits) };
}

function moveReference(ref: string, map: SheetMap): string {
  const ends = ref.split(':').map(endOf);
  const first = ends[0], last = ends[ends.length - 1];
  const cols = first.col ? moveEnds(map.col, first.col, last.col) : [0, 0];
  const rows = first.row ? moveEnds(map.row, first.row, last.row) : [0, 0];
  if (!cols || !rows) return '#REF!';
  return ends.map((e, i) => `${e.col ? e.colFixed + indexToCol(cols[i] - 1) : ''}${e.row ? `${e.rowFixed}${rows[i]}` : ''}`).join(':');
}

const moveFormula = (formula: string, sheet: string, maps: Maps) => rewriteReferences(formula, (ref, named) => {
  const map = maps.get(fold(named ?? sheet));
  return map ? moveReference(ref, map) : ref;
});

function moveCell(cell: string, map: SheetMap): string | null {
  const at = parseAddress(cell);
  if (!at) return cell;
  const col = newLine(map.col, at.col + 1), row = newLine(map.row, at.row);
  return col === null || row === null ? null : `${indexToCol(col - 1)}${row}`;
}

/** Where a formula's copies start to differ after the move, along one axis: where its own lines or the ones it reads move apart. */
function breaks(axis: Axis, own: SheetMap, formula: string, at: number, sheet: string, maps: Maps): number[] {
  const out = new Set(own[axis].slice(1).map((p) => p.from));
  rewriteReferences(formula, (ref, named) => {
    const map = maps.get(fold(named ?? sheet))?.[axis];
    if (map && map.length > 1) {
      for (const part of ref.split(':')) {
        const end = endOf(part);
        if (axis === 'row' ? !end.row || end.rowFixed : !end.col || end.colFixed) continue;
        const add = (line: number) => out.add(line - (axis === 'row' ? end.row : end.col) + at);
        map.forEach(({ from, by }, i) => {
          if (i > 0) add(from);
          // A range that ends on a removed line gives way by another amount for each of those lines
          if (by === null) for (let line = from + 1; line < map[i + 1].from; line++) add(line);
        });
      }
    }
    return ref;
  });
  return [...out].sort((a, b) => a - b);
}

function runs(lo: number, hi: number, at: number[]): Array<[number, number]> {
  const starts = [lo, ...at.filter((b) => b > lo && b <= hi)];
  return starts.map((start, i) => [start, i + 1 < starts.length ? starts[i + 1] - 1 : hi]);
}

function moveOwn(own: OwnFormulas, sheet: string, maps: Maps): OwnFormulas {
  const map = maps.get(fold(sheet)) ?? { row: still(), col: still() };
  const formulas = own.formulas.flatMap((item): OwnFormula[] => {
    if (item.array) {
      const cell = moveCell(item.cell, map);
      return cell === null ? [] : [{ ...item, cell, cells: item.cells.map((r) => moveReference(r, map)), formula: moveFormula(item.formula, sheet, maps) }];
    }
    const at = parseAddress(item.cell)!;
    const rows = breaks('row', map, item.formula, at.row, sheet, maps), cols = breaks('col', map, item.formula, at.col + 1, sheet, maps);
    return item.cells.flatMap((range) => {
      const box = rangeBox(range)!;
      return runs(box.r1, box.r2, rows).flatMap(([r1, r2]) => runs(box.c1, box.c2, cols).flatMap(([c1, c2]): OwnFormula[] => {
        const row = newLine(map.row, r1), col = newLine(map.col, c1);
        if (row === null || col === null) return [];
        return [{
          formula: moveFormula(shiftFormula(item.formula, c1 - 1 - at.col, r1 - at.row), sheet, maps),
          cell: `${indexToCol(col - 1)}${row}`, cells: [boxRange({ c1: col, c2: col + c2 - c1, r1: row, r2: row + r2 - r1 })], reads: [],
        }];
      }));
    });
  });
  return { ...own, formulas };
}

function moveSheet(sheet: ParsedSheet, maps: Maps): ParsedSheet {
  const map = maps.get(fold(sheet.sheetName));
  const references = sheet.references.flatMap((ref): SheetReference[] => {
    const sourceCell = map ? moveCell(ref.sourceCell, map) : ref.sourceCell;
    if (sourceCell === null) return [];
    return [{
      ...ref, sourceCell, formula: moveFormula(ref.formula, sheet.sheetName, maps),
      ...(map && ref.outputCells ? { outputCells: moveReference(ref.outputCells, map) } : {}),
    }];
  });
  return { ...sheet, references, ...(sheet.ownFormulas ? { ownFormulas: moveOwn(sheet.ownFormulas, sheet.sheetName, maps) } : {}) };
}

/** The workbook as it would be with only these rows and columns added and removed. For comparing: what the formulas read isn't worked out again. */
export function moveLines(file: WorkbookFile, moves: readonly Move[]): WorkbookFile {
  if (moves.length === 0) return file;
  const maps = buildMaps(moves);
  return { ...file, sheets: file.sheets.map((sheet) => moveSheet(sheet, maps)), namedRanges: file.namedRanges.map((n) => ({ ...n, ref: moveFormula(n.ref, n.scopeSheet ?? '', maps) })) };
}

// ── Finding the moves ───────────────────────────────────────────────────────

/** Formula cells looked at per sheet; a sheet with more is compared as it is. */
const MAX_CELLS = 200_000;
/** The most lines added or removed in one place that are looked for, and how many lines ahead have to fit. */
const REACH = 60;
const AHEAD = 40;
/** Places looked at along one side of a sheet. */
const MAX_PLACES = 30;

/** Formulas gone through for weighing moves, over all comparisons: a big workbook gets fewer tries, so the page doesn't stop for long. */
const MAX_WEIGHED = 1_000_000;

/** What a line has in one place: `same` as it is, but for references to its own sheet along the axis; `like` with every reference blanked along it. */
interface Mark { same: string; like: string }
type Lines = Map<number, Map<number, Mark>>;

const blank = (ref: string, axis: Axis) => (axis === 'row' ? ref.replace(/\d+/g, '#') : ref.replace(/[A-Z]+/g, '#'));

/** Copies are compared as if moved to one line across the axis, far enough in that no reference runs off the sheet. */
const MID_COL = 8_000, MID_ROW = 500_000;

/** A sheet's formulas by line and place on the line, with what is typed on the line at place 0, or `typedOnly` that. Null when there are too many. */
function linesOf(sheet: ParsedSheet, axis: Axis, typedOnly = false): Lines | null {
  const lines: Lines = new Map();
  const put = (line: number, place: number, mark: Mark) => {
    const cells = lines.get(line);
    if (cells) cells.set(place, mark);
    else lines.set(line, new Map([[place, mark]]));
  };
  const markOf = (formula: string, at: { col: number; row: number }): Mark => {
    const moved = shiftFormula(formula, axis === 'row' ? MID_COL - at.col : 0, axis === 'col' ? MID_ROW - at.row : 0);
    const own = fold(sheet.sheetName);
    return {
      same: rewriteReferences(moved, (ref, named) => (named === null || fold(named) === own ? blank(ref, axis) : ref)),
      like: rewriteReferences(moved, (ref) => blank(ref, axis)),
    };
  };
  let left = MAX_CELLS;
  const typed = sheet.typed?.[axis];
  typed?.forEach((print, i) => {
    if (print) put(i + 1, 0, { same: String(print), like: String(print) });
  });
  if (typedOnly) return lines;
  for (const { formula, cell, cells } of sheet.ownFormulas?.formulas ?? []) {
    const mark = markOf(formula, parseAddress(cell)!);
    for (const range of cells) {
      const box = rangeBox(range)!;
      left -= (box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1);
      if (left < 0) return null;
      for (let col = box.c1; col <= box.c2; col++) {
        for (let row = box.r1; row <= box.r2; row++) put(axis === 'row' ? row : col, axis === 'row' ? col : row, mark);
      }
    }
  }
  for (const { sourceCell, formula } of sheet.references) {
    const at = parseAddress(sourceCell);
    if (!at) continue;
    if (--left < 0) return null;
    put(axis === 'row' ? at.row : at.col + 1, axis === 'row' ? at.col + 1 : at.row, markOf(formula, at));
  }
  return lines;
}

/** How much of line `a` line `b` has too: 1 for each place, less for a formula that now reads other cells elsewhere. */
function likeness(a: Map<number, Mark>, b: Map<number, Mark> | undefined): number {
  if (!b) return 0;
  let score = 0;
  for (const [place, mark] of a) {
    const other = b.get(place);
    if (other) score += other.same === mark.same ? 1 : other.like === mark.like ? 0.6 : 0;
  }
  return score;
}

interface Place extends Move { /** The first old line the move could be at instead: from there on the lines are alike. */ from: number }

/** Reads two versions of a sheet side by side and notes where the lines of one get ahead of the other's. */
function movesOf(sheet: string, axis: Axis, before: Lines, after: Lines): Place[] {
  const moves: Place[] = [];
  const numbers = [...before.keys()].sort((a, b) => a - b);
  const fits = (n: number, shift: number) => likeness(before.get(n)!, after.get(n + shift)) >= before.get(n)!.size;
  let by = 0;
  for (let i = 0, places = 0; i < numbers.length && places < MAX_PLACES; i++) {
    if (fits(numbers[i], by)) continue;
    places++;
    const ahead = numbers.slice(i, i + AHEAD);
    const fit = (shift: number) => ahead.reduce((sum, n) => sum + likeness(before.get(n)!, after.get(n + shift)), 0);
    let best = by, bestFit = fit(by) + 0.9;
    for (let step = 1; step <= REACH; step++) {
      for (const shift of [by + step, by - step]) {
        const score = fit(shift);
        if (score > bestFit) { best = shift; bestFit = score; }
      }
    }
    if (best === by) continue;
    const count = best - by;
    // Removed lines end where the lines fit again
    if (count < 0) while (i + 1 < numbers.length && !fits(numbers[i], best)) i++;
    let first = i;
    while (first > 0 && fits(numbers[first - 1], best)) first--;
    const at = numbers[i] + Math.min(count, 0);
    const last = moves[moves.length - 1];
    if (at < 1 || (last && at < last.at + Math.max(-last.count, 1))) return []; // no order that Excel could have done
    moves.push({ sheet, axis, at, count, from: Math.max(1, numbers[first] + Math.min(count, 0)) });
    by = best;
  }
  return moves;
}

/**
 * Whether the lines that carry typed-in text or numbers moved along. Formulas alone can't tell a removed row
 * from references that slipped by one, which is a mistake worth listing.
 */
function typedMoved(before: ParsedSheet, after: ParsedSheet, axis: Axis, moves: readonly Move[]): 'surely' | 'yes' | 'maybe' | 'no' {
  const old = before.typed?.[axis], now = after.typed?.[axis];
  if (!old || !now) return 'no';
  const map = buildMaps(moves).get(fold(before.sheetName))![axis];
  let moved = 0, stayed = 0, there = 0;
  for (let i = moves[0].at - 1; i < old.length; i++) {
    if (!old[i]) continue;
    const line = newLine(map, i + 1);
    if (line === null) continue;
    there++;
    if (now[line - 1] === old[i]) moved++;
    if (now[i] === old[i]) stayed++;
  }
  if (moved >= 3 && moved >= there * 0.8 && moved > stayed * 2) return 'surely';
  if (there > 0) return moved > stayed ? 'yes' : 'no';
  // Nothing typed there: the sheet has to have grown or shrunk by as much
  return now.length - old.length === moves.reduce((sum, m) => sum + m.count, 0) ? 'maybe' : 'no';
}

/**
 * The rows and columns added and removed between two versions. `differences` counts what is left to list between
 * two versions besides the moves; moves that would add to that are dropped. The moves don't count themselves: that a
 * row was added is worth a line, also when a total that now misses it stays listed.
 */
export function findMoves(before: WorkbookFile, after: WorkbookFile, differences: (old: WorkbookFile, now: WorkbookFile) => number): Move[] {
  if (before.format === 'access' || after.format === 'access') return [];
  const unexplained = differences(before, after);
  if (unexplained < 2) return []; // nothing to explain
  const moves: Move[] = [];
  const newSheets = new Map(after.sheets.map((s) => [fold(s.sheetName), s]));
  let work = MAX_WEIGHED;
  for (const axis of ['row', 'col'] as const) {
    for (const sheet of before.sheets) {
      const name = fold(sheet.sheetName);
      const now = newSheets.get(name);
      const typed = sheet.typed?.[axis], typedNow = now?.typed?.[axis];
      // Every line that has something typed is where it was
      if (!now || !typed || !typedNow || (typed.length === typedNow.length && typed.every((print, i) => print === typedNow[i]))) continue;
      // Its links read the other sheets where the moves found so far put their cells
      const oldLines = linesOf(moves.length > 0 ? moveSheet(sheet, buildMaps(moves)) : sheet, axis), newLines = linesOf(now, axis);
      if (!oldLines || !newLines) continue;
      let found = movesOf(sheet.sheetName, axis, oldLines, newLines);
      let moved = found.length > 0 ? typedMoved(sheet, now, axis, found) : 'no';
      if (moved === 'no') {
        // With both rows and columns added no formula stands where it did, but what is typed can still tell
        found = movesOf(sheet.sheetName, axis, linesOf(sheet, axis, true)!, linesOf(now, axis, true)!);
        if (found.length > 0 && typedMoved(sheet, now, axis, found) === 'surely') moved = 'surely';
      }
      if (moved === 'no') continue;
      const keep = () => moves.push(...found.map((m) => ({ sheet: now.sheetName, axis: m.axis, at: m.at, count: m.count })));
      // Weighed alone it could look wrong: two sheets that got the same row still read each other as before
      if (moved === 'surely' && found.every((m) => m.from >= m.at)) {
        keep();
        continue;
      }

      // Only the sheet and those that read it can tell whether its lines moved
      const touched = new Set([name, ...before.sheets.filter((s) => s.references.some((r) => !r.targetWorkbook && fold(r.targetSheet) === name)).map((s) => fold(s.sheetName))]);
      const part = (file: WorkbookFile): WorkbookFile => ({ ...file, sheets: file.sheets.filter((s) => touched.has(fold(s.sheetName))) });
      const [was, is] = [part(before), part(after)];
      const size = was.sheets.reduce((sum, s) => sum + s.references.length + (s.ownFormulas?.formulas.length ?? 0), 0);
      const weigh = (tried: Move[]) => {
        work -= size;
        return differences(moveLines(was, [...moves, ...tried]), is);
      };
      if (work < 0) continue;
      const unmoved = weigh([]);
      let best = weigh(found);
      // Which of a run of alike lines was added shows only in what reads them, such as a total below
      for (let i = 0; i < found.length; i++) {
        const { at, from } = found[i];
        for (const other of new Set([at - 1, from + 1, from])) {
          if (work < 0 || other < from || other >= at || (i > 0 && other < found[i - 1].at + Math.max(-found[i - 1].count, 1))) continue;
          const tried = found.map((m, k) => (k === i ? { ...m, at: other } : m));
          const left = weigh(tried);
          if (left < best) { best = left; found = tried; }
        }
      }
      // With formulas alone to go by, the moves have to explain most of what differs
      if (moved === 'surely' || (unmoved > 0 && (moved === 'yes' ? best <= unmoved : best <= unmoved / 2))) keep();
    }
  }
  return moves.length > 0 && differences(moveLines(before, moves), after) <= unexplained ? moves : [];
}

/** A line as Excel heads it: a number, or letters for a column. */
const lineName = (axis: Axis, line: number) => (axis === 'row' ? String(line) : indexToCol(line - 1));

/** What happened, for the list: `Row 12 added`, `Columns C to E of the old version removed`. */
export function describeMoves(moves: readonly Move[]): Array<{ sheet: string; detail: string }> {
  const shifts = new Map<string, number>(); // lines added so far on a sheet, to name the new ones as the new version does
  return [...moves].sort((a, b) => a.at - b.at).map(({ sheet, axis, at, count }) => {
    const key = `${axis}${fold(sheet)}`;
    const by = shifts.get(key) ?? 0;
    shifts.set(key, by + count);
    const n = Math.abs(count), first = count > 0 ? at + by : at;
    const word = axis === 'row' ? 'Row' : 'Column';
    const lines = n === 1 ? `${word} ${lineName(axis, first)}` : `${word}s ${lineName(axis, first)} to ${lineName(axis, first + n - 1)}`;
    return { sheet, detail: count > 0 ? `${lines} added` : `${lines} of the old version removed` };
  });
}
